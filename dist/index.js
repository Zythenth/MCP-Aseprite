#!/usr/bin/env node
// 1. EARLY STDOUT GUARD (Must be the very first import and execution)
import { installStdoutGuard, logger } from "./logger.js";
installStdoutGuard();
// 2. Core Dependencies and Configuration
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { config } from "./config.js";
import { createMcpServer } from "./mcp/server.js";
import { DaemonConnection } from "./bridge/connection.js";
import { CommandDispatcher } from "./bridge/dispatcher.js";
import { BridgeState } from "./bridge/state.js";
/** How long the end of the process may wait for the connections to close. */
const SHUTDOWN_LIMIT_MS = 1_500;
async function main() {
    logger.info(`Starting ${config.serverName} v${config.serverVersion}...`);
    // 3. Instantiate Bridge State and Correlated Command Dispatcher
    const dispatcher = new CommandDispatcher();
    const state = new BridgeState();
    // Forward unsolicited bridge events to the state tracker
    dispatcher.on("bridge_event", ({ event, data }) => {
        state.handleBridgeEvent(event, data);
    });
    // 4. Initialize MCP Server before binding the bridge port. This guarantees that
    // a client can obtain aseprite_status and the actionable port-conflict state.
    logger.info("Initializing MCP server...");
    const server = createMcpServer(dispatcher, state);
    const transport = new StdioServerTransport();
    await server.connect(transport);
    logger.info(`${config.serverName} connected to stdio transport successfully.`);
    const connection = new DaemonConnection(dispatcher, state, { host: config.host, port: config.port });
    // 5. Graceful Shutdown and Lifecycle Hooks
    let isShuttingDown = false;
    const shutdown = async (reason) => {
        if (isShuttingDown)
            return;
        isShuttingDown = true;
        logger.info(`${reason}. Starting graceful shutdown...`);
        setTimeout(() => process.exit(0), SHUTDOWN_LIMIT_MS).unref();
        try {
            // Whoever sends its last requests and closes the input still gets the answers.
            while (dispatcher.getPendingCount() > 0)
                await new Promise((resolve) => setTimeout(resolve, 20));
            await connection.close();
            await server.close();
        }
        catch (err) {
            logger.error("Error encountered during graceful shutdown:", err);
        }
        finally {
            process.exit(0);
        }
    };
    process.on("SIGINT", () => void shutdown("Received SIGINT"));
    process.on("SIGTERM", () => void shutdown("Received SIGTERM"));
    // A client ends a conversation by closing the input, and may be gone without sending a signal.
    process.stdin.once("end", () => void shutdown("The client closed the input"));
    process.stdin.once("close", () => void shutdown("The client closed the input"));
    process.on("uncaughtException", (error) => {
        logger.error("Uncaught exception in server process:", error);
        process.exit(1);
    });
    process.on("unhandledRejection", (reason) => {
        logger.error("Unhandled promise rejection in server process:", reason);
    });
    await connection.start();
}
main().catch((err) => {
    logger.error("Fatal initialization error in main():", err);
    process.exit(1);
});
//# sourceMappingURL=index.js.map