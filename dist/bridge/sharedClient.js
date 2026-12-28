import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { MAX_BRIDGE_PAYLOAD_BYTES, READ_ONLY } from "../config.js";
import { logger } from "../logger.js";
import { SHARED_BRIDGE_PROTOCOL_VERSION, isBridgeProtocolCompatible, } from "./protocol.js";
import { ConnectionHandshake } from "./handshake.js";
import { ensureBridgeToken } from "./token.js";
import { ownAccessRules } from "./accessRules.js";
function isStatusResult(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value))
        return false;
    const status = value;
    return (typeof status.connected === "boolean" &&
        typeof status.hasActiveSprite === "boolean" &&
        typeof status.filename === "string" &&
        typeof status.width === "number" &&
        typeof status.height === "number" &&
        typeof status.colorMode === "string" &&
        (status.documentId === null || typeof status.documentId === "string") &&
        typeof status.layersCount === "number" &&
        typeof status.framesCount === "number" &&
        typeof status.activeLayer === "string" &&
        typeof status.activeFrame === "number" &&
        Number.isSafeInteger(status.revision) &&
        status.revision >= 0);
}
export class SharedBridgeClient extends EventEmitter {
    socket = null;
    closing = false;
    dispatcher;
    state;
    host;
    port;
    token;
    handshakeTimeoutMs;
    access;
    constructor(dispatcher, state, options) {
        super();
        this.dispatcher = dispatcher;
        this.state = state;
        this.host = options.host;
        this.port = options.port;
        this.token = options.token;
        this.access = options.access;
        this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 5_000;
    }
    async connect() {
        if (this.socket?.readyState === WebSocket.OPEN)
            return;
        this.closing = false;
        const access = this.access ?? ownAccessRules(READ_ONLY);
        const handshake = new ConnectionHandshake("client", this.port, this.token ?? ensureBridgeToken());
        const socket = new WebSocket(`ws://${this.host}:${this.port}`, {
            maxPayload: MAX_BRIDGE_PAYLOAD_BYTES,
        });
        this.socket = socket;
        await new Promise((resolve, reject) => {
            let authenticating = false;
            let acknowledged = false;
            let settled = false;
            const finish = (error) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(handshakeTimer);
                if (error)
                    reject(error);
                else
                    resolve();
            };
            const handshakeTimer = setTimeout(() => {
                socket.close(1008, "Shared bridge handshake timeout");
                finish(new Error("Timed out while connecting to the shared Aseprite bridge owner"));
            }, this.handshakeTimeoutMs);
            socket.on("open", () => socket.send(JSON.stringify(handshake.hello())));
            socket.on("message", (data, isBinary) => {
                if (isBinary) {
                    socket.close(1003, "Shared bridge messages must be text JSON");
                    return;
                }
                const raw = data.toString("utf-8");
                let message;
                try {
                    message = JSON.parse(raw);
                }
                catch {
                    socket.close(1002, "Invalid shared bridge JSON");
                    return;
                }
                if (!acknowledged) {
                    const rejection = message;
                    if (rejection?.event === "hello_rejected") {
                        finish(new Error(this.explainRejection(rejection.data?.code)));
                        return;
                    }
                    if (!authenticating) {
                        const identity = {
                            sharedBridgeProtocolVersion: SHARED_BRIDGE_PROTOCOL_VERSION,
                            clientId: `mcp-${process.pid}-${randomUUID()}`,
                            access,
                        };
                        try {
                            socket.send(JSON.stringify(handshake.answer(message, identity)));
                            authenticating = true;
                        }
                        catch (error) {
                            finish(error);
                            socket.close(1008, "Untrusted daemon");
                        }
                        return;
                    }
                    const ack = message;
                    if (ack?.event !== "peer_ack" ||
                        !ack.data ||
                        !isBridgeProtocolCompatible(ack.data.bridgeProtocolVersion) ||
                        ack.data.sharedBridgeProtocolVersion !== SHARED_BRIDGE_PROTOCOL_VERSION ||
                        !isStatusResult(ack.data.status)) {
                        socket.close(1002, "Invalid shared bridge acknowledgement");
                        finish(new Error("Port owner is not a compatible aseprite-mcp shared bridge"));
                        return;
                    }
                    acknowledged = true;
                    this.applyOwnerStatus(ack.data.status);
                    finish();
                    return;
                }
                const stateMessage = message;
                if (stateMessage?.event === "peer_state") {
                    if (!stateMessage.data || !isStatusResult(stateMessage.data.status)) {
                        socket.close(1002, "Invalid shared bridge state update");
                        return;
                    }
                    this.applyOwnerStatus(stateMessage.data.status);
                    return;
                }
                this.dispatcher.handleIncomingMessage(raw);
            });
            socket.on("close", (code, reason) => {
                const reasonText = reason.toString("utf-8") || "connection closed";
                this.deactivate(`Shared bridge owner disconnected (${code}: ${reasonText})`);
                if (!acknowledged) {
                    // Daemons before the current handshake refuse it with this text only.
                    finish(new Error(this.explainRejection(/^Incompatible bridge protocol/.test(reasonText) ? "INCOMPATIBLE_PROTOCOL" : undefined)));
                }
                if (!this.closing)
                    this.emit("disconnect", { code, reason: reasonText });
            });
            socket.on("error", (error) => {
                logger.debug(`Shared bridge peer socket error: ${error.message}`);
                if (!acknowledged)
                    finish(error);
            });
        });
    }
    /** The other side is not trusted yet, so its own words are never repeated here. */
    explainRejection(code) {
        switch (code) {
            case "INCOMPATIBLE_PROTOCOL":
                return `The aseprite-mcp daemon running on port ${this.port} is from another version. Close Aseprite, end that Node.js process and try again.`;
            case "AUTHENTICATION_FAILED":
                return `The daemon on port ${this.port} uses another access token. Check that ASEPRITE_BRIDGE_TOKEN is the same everywhere or not set at all.`;
            case "TOKEN_UNAVAILABLE":
                return `The daemon on port ${this.port} cannot read the access token. Create a new one with: npm run setup:token -- --rotate`;
            case "BRIDGE_BUSY":
                return `The daemon on port ${this.port} has no room for another client.`;
            default:
                return `The program on port ${this.port} closed the connection before the handshake ended.`;
        }
    }
    applyOwnerStatus(status) {
        const socket = this.socket;
        if (status.connected && socket?.readyState === WebSocket.OPEN) {
            this.dispatcher.setActiveSocket(socket);
            this.state.applyStatus(status, `shared:${this.host}:${this.port}`);
            return;
        }
        if (this.dispatcher.isConnected()) {
            this.dispatcher.clearActiveSocket("Shared bridge owner reports that Aseprite is disconnected");
        }
        this.state.applyStatus(status);
    }
    deactivate(reason) {
        if (this.dispatcher.isConnected())
            this.dispatcher.clearActiveSocket(reason);
        this.state.setConnected(false);
        this.socket = null;
    }
    isConnected() {
        return this.socket?.readyState === WebSocket.OPEN;
    }
    async close() {
        this.closing = true;
        const socket = this.socket;
        if (!socket || socket.readyState === WebSocket.CLOSED) {
            this.deactivate("Shared bridge peer stopped");
            return;
        }
        await new Promise((resolve) => {
            socket.once("close", () => resolve());
            socket.close(1000, "Shared bridge peer stopped");
        });
    }
}
//# sourceMappingURL=sharedClient.js.map