#!/usr/bin/env node
import { installStdoutGuard, logger } from "../logger.js";
installStdoutGuard();
import { config } from "../config.js";
import { CommandDispatcher } from "./dispatcher.js";
import { BridgeState } from "./state.js";
import { BridgeWebSocketServer } from "./wsServer.js";
const RETIRE_LIMIT_MS = 10_000;
function parseIdleTimeout(value) {
    if (!value || !/^\d+$/.test(value.trim()))
        return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 100 ? parsed : null;
}
async function main() {
    const dispatcher = new CommandDispatcher();
    const state = new BridgeState();
    dispatcher.on("bridge_event", ({ event, data }) => state.handleBridgeEvent(event, data));
    const server = new BridgeWebSocketServer(dispatcher, state, {
        host: config.host,
        port: config.port,
        allowRemote: config.remoteMode,
        allowedRemoteIps: config.remotePeers,
        onRetire: () => retire(),
    });
    let shuttingDown = false;
    let idleTimer = null;
    const shutdown = async (signal) => {
        if (shuttingDown)
            return;
        shuttingDown = true;
        logger.info(`Persistent bridge daemon received ${signal}; shutting down.`);
        if (idleTimer)
            clearInterval(idleTimer);
        await server.close();
        process.exit(0);
    };
    /** Lets the commands that are running end first. */
    const retire = () => {
        server.stopListening();
        const deadline = Date.now() + RETIRE_LIMIT_MS;
        const wait = setInterval(() => {
            if (dispatcher.getPendingCount() > 0 && Date.now() < deadline)
                return;
            clearInterval(wait);
            void shutdown("a request for its place");
        }, 20);
    };
    process.on("SIGINT", () => void shutdown("SIGINT"));
    process.on("SIGTERM", () => void shutdown("SIGTERM"));
    await server.start();
    logger.info(`Persistent Aseprite bridge daemon listening on ws://${config.host}:${config.port}.`);
    const idleTimeoutMs = parseIdleTimeout(process.env.ASEPRITE_MCP_DAEMON_IDLE_MS);
    if (idleTimeoutMs !== null) {
        let idleSince = Date.now();
        idleTimer = setInterval(() => {
            if (server.getPeerCount() > 0) {
                idleSince = Date.now();
            }
            else if (Date.now() - idleSince >= idleTimeoutMs) {
                void shutdown("idle timeout");
            }
        }, Math.min(500, idleTimeoutMs));
    }
}
main().catch((error) => {
    logger.error("Persistent Aseprite bridge daemon failed:", error);
    process.exit(1);
});
//# sourceMappingURL=daemon.js.map