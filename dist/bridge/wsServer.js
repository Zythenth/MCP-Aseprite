/**
 * src/bridge/wsServer.ts
 * Local WebSocket server strictly bound to 127.0.0.1:32123
 * Manages socket lifecycle, loopback IP security checks, and keepalive heartbeat.
 */
import { createHash } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { createServer } from "node:http";
import { logger } from "../logger.js";
import { ownBuild, parseBuild } from "./build.js";
import { BRIDGE_PROTOCOL_VERSION, SHARED_BRIDGE_PROTOCOL_VERSION, DEFAULT_BRIDGE_HOST, DEFAULT_BRIDGE_PORT, isBridgeProtocolCompatible, isBridgeEventMessage, isBridgeRequestMessage, BridgeError, BridgeErrorCode, } from "./protocol.js";
import { MAX_BRIDGE_PAYLOAD_BYTES, MAX_COMMAND_TIMEOUT_MS, MAX_PENDING_COMMANDS, MIN_COMMAND_TIMEOUT_MS, } from "../config.js";
import { MAX_HANDSHAKE_MESSAGE_LENGTH, createNonce, createProof, isNonce, isProof } from "./handshake.js";
import { ensureBridgeToken } from "./token.js";
import { MAX_ACCESS_BYTES, combineAccessRules, daemonAccessRules, parseAccessRules, refuseCommand } from "./accessRules.js";
/** Refusals because of the token before the user is told to restart Aseprite. */
const REFUSALS_TO_ADVISE = 3;
/** How long a command waits for the user to finish a stroke. */
const USER_STROKE_MS = 3_000;
/** Everything that a connection may send until it proves the token. */
const MAX_HANDSHAKE_BYTES = MAX_ACCESS_BYTES + 4 * MAX_HANDSHAKE_MESSAGE_LENGTH;
const TOKEN_UNAVAILABLE = {
    code: "TOKEN_UNAVAILABLE",
    closeCode: 1011,
    reason: "The access token cannot be read",
    advice: { code: "TOKEN_UNAVAILABLE", message: "The daemon cannot read the access token. Create a new one with: npm run setup:token -- --rotate. Then restart Aseprite." },
};
export class BridgeWebSocketServer {
    static MAX_PENDING_HANDSHAKES = MAX_PENDING_COMMANDS;
    static MAX_PEER_CONNECTIONS = MAX_PENDING_COMMANDS;
    static REJECTION_GRACE_MS = 1000;
    /** Room for every handshake and peer, and a few more that are leaving. */
    static MAX_TCP_CONNECTIONS = MAX_PENDING_COMMANDS * 2 + 32;
    wss = null;
    http = null;
    activeSocket = null;
    peerSockets = new Set();
    pendingHandshakes = new Set();
    /** Every connection that has not proved who it is, the oldest first. */
    unproven = new Set();
    heartbeatTimer = null;
    host;
    port;
    pingIntervalMs;
    maxPayload;
    resolveToken;
    handshakeTimeoutMs;
    allowRemote;
    allowedRemoteIps;
    accessLimits;
    peerAccess = new WeakMap();
    /** Extensions refused because of the token, since the last one that was not. */
    refusedProofs = 0;
    peerIds = new WeakMap();
    onRetire;
    dispatcher;
    state;
    constructor(dispatcher, state, options = {}) {
        this.dispatcher = dispatcher;
        this.state = state;
        this.host = options.host || DEFAULT_BRIDGE_HOST;
        this.port = options.port !== undefined ? options.port : DEFAULT_BRIDGE_PORT;
        this.pingIntervalMs = options.pingIntervalMs || 15000;
        this.maxPayload = options.maxPayload !== undefined ? options.maxPayload : MAX_BRIDGE_PAYLOAD_BYTES;
        this.accessLimits = options.accessLimits ?? daemonAccessRules();
        this.onRetire = options.onRetire;
        const { token } = options;
        this.resolveToken = token !== undefined ? () => token : ensureBridgeToken;
        this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 5000;
        this.allowRemote = options.allowRemote === true;
        this.allowedRemoteIps = new Set(options.allowedRemoteIps ?? []);
        if (this.allowRemote && this.resolveToken().length < 32) {
            throw new Error("Remote bridge mode requires a token of at least 32 characters.");
        }
        if (!this.allowRemote && !this.isLoopbackAddress(this.host)) {
            throw new Error("Refusing non-loopback bridge bind without explicit remote mode.");
        }
        if (this.allowRemote && this.allowedRemoteIps.size === 0) {
            throw new Error("Remote bridge mode requires an explicit allowedRemoteIps allowlist.");
        }
    }
    async start() {
        return new Promise((resolve, reject) => {
            try {
                let started = false;
                this.resolveToken();
                // Whoever connects and says nothing is dropped, and cannot take every connection of the process.
                const http = createServer({ headersTimeout: this.handshakeTimeoutMs, requestTimeout: this.handshakeTimeoutMs, connectionsCheckingInterval: 1000 }, (_request, response) => {
                    response.writeHead(426, { "Content-Type": "text/plain" }).end("Upgrade Required");
                });
                http.maxConnections = BridgeWebSocketServer.MAX_TCP_CONNECTIONS;
                // The limits above start with the first byte. The WebSocket library clears this one when it takes over.
                http.on("connection", (socket) => {
                    socket.setTimeout(this.handshakeTimeoutMs, () => socket.destroy());
                    this.unproven.add(socket);
                    socket.once("close", () => this.unproven.delete(socket));
                    // A handshake takes milliseconds. When there is no room, whoever has been silent the longest leaves, not whoever arrives.
                    if (this.unproven.size > BridgeWebSocketServer.MAX_PENDING_HANDSHAKES) {
                        const [oldest] = this.unproven;
                        this.unproven.delete(oldest);
                        oldest.destroy();
                    }
                });
                this.http = http;
                this.wss = new WebSocketServer({
                    server: http,
                    maxPayload: this.maxPayload,
                    verifyClient: ({ req }, decide) => {
                        if (this.isBrowserRequest(req)) {
                            logger.warn(`Refused a browser connection to the bridge (origin ${JSON.stringify(req.headers.origin?.slice(0, 120))})`);
                            decide(false, 403, "Browser connections are not allowed");
                            return;
                        }
                        decide(true);
                    },
                });
                this.wss.on("listening", () => {
                    started = true;
                    const addr = this.wss?.address();
                    const actualPort = typeof addr === "object" && addr !== null ? addr.port : this.port;
                    logger.info(`Bridge WebSocket server listening on ${this.host}:${actualPort}${this.allowRemote ? " (authenticated private remote mode)" : " (loopback)"}`);
                    this.startHeartbeat();
                    resolve();
                });
                this.wss.on("error", (err) => {
                    logger.error(`Bridge WebSocket server startup error: ${err.message}`, { code: err.code });
                    if (err.code === "EADDRINUSE") {
                        logger.error(`Port ${this.port} is already in use. Ensure no other instance is running.`);
                    }
                    if (!started) {
                        this.wss = null;
                        this.http = null;
                        reject(err);
                    }
                });
                this.wss.on("connection", (socket, req) => {
                    this.handleConnection(socket, req);
                });
                http.listen(this.port, this.host);
            }
            catch (err) {
                reject(err);
            }
        });
    }
    /**
     * Browsers always send the origin of the page, which is never a ws:// address. The WebSocket client of
     * the editor sends the address of this server as its origin; other programs send none.
     */
    isBrowserRequest(req) {
        const { origin, host } = req.headers;
        return origin !== undefined && (host === undefined || origin !== `ws://${host}`);
    }
    isLoopbackAddress(ip) {
        if (!ip)
            return false;
        return (ip === "127.0.0.1" ||
            ip === "::ffff:127.0.0.1" ||
            ip === "::1" ||
            ip === "localhost");
    }
    handleConnection(socket, req) {
        const remoteIp = req.socket.remoteAddress;
        const normalizedIp = remoteIp?.replace(/^::ffff:/, "");
        const allowedRemote = this.allowRemote && normalizedIp !== undefined && this.allowedRemoteIps.has(normalizedIp);
        if (!this.isLoopbackAddress(remoteIp) && !allowedRemote) {
            logger.warn(`Security alert: Terminated unauthorized bridge connection from ${remoteIp}`);
            socket.terminate();
            return;
        }
        if (this.pendingHandshakes.size >= BridgeWebSocketServer.MAX_PENDING_HANDSHAKES) {
            logger.warn(`Rejected bridge connection from ${remoteIp}: too many pending handshakes`);
            socket.close(1013, "Too many pending bridge handshakes");
            return;
        }
        logger.debug(`Bridge connection candidate accepted from ${remoteIp}; awaiting hello`);
        socket.isAlive = true;
        this.pendingHandshakes.add(socket);
        let promoted = false;
        let role = "candidate";
        let cleanedUp = false;
        let rejected = false;
        let transcript = null;
        const cleanupCandidate = () => {
            if (cleanedUp)
                return;
            cleanedUp = true;
            clearTimeout(handshakeTimer);
            req.socket.off("data", limitBytes);
            this.pendingHandshakes.delete(socket);
        };
        // The large messages that commands need are only for whoever proved that it knows the token.
        let handshakeBytes = 0;
        const limitBytes = (chunk) => {
            handshakeBytes += chunk.length;
            if (handshakeBytes <= MAX_HANDSHAKE_BYTES)
                return;
            logger.warn(`Dropped a connection from ${remoteIp} that sent too much before authenticating`);
            socket.terminate();
        };
        req.socket.on("data", limitBytes);
        // Aseprite's IXWebSocket reconnects immediately when a connection opens
        // and the server closes it straight away. Tell a rejected extension why
        // first, giving it one UI tick to stop its native socket; programs that
        // ignore the message still receive a bounded close.
        const rejectCandidate = ({ code, closeCode, reason, advice }, isBridge) => {
            rejected = true;
            cleanupCandidate();
            logger.warn(`Rejected bridge connection from ${remoteIp}: ${reason}`);
            const retryAfterMs = isBridge ? BridgeWebSocketServer.REJECTION_GRACE_MS : 0;
            const rejection = {
                event: "hello_rejected",
                data: { code, retryAfterMs },
            };
            if (socket.readyState === WebSocket.OPEN)
                socket.send(JSON.stringify(rejection));
            // An editor that was held answers the question of an earlier connection once, and then the right one.
            const once = code === "AUTHENTICATION_FAILED" && isBridge && ++this.refusedProofs < REFUSALS_TO_ADVISE;
            if (isBridge && advice && !once && !this.isConnected() && this.state.getConnectionIssue()?.code !== advice.code) {
                this.state.setConnectionIssue(advice);
                this.broadcastPeerStatus();
            }
            if (!isBridge) {
                socket.close(closeCode, reason);
                return;
            }
            const closeTimer = setTimeout(() => {
                if (socket.readyState === WebSocket.OPEN)
                    socket.close(closeCode, reason);
            }, retryAfterMs);
            socket.once("close", () => clearTimeout(closeTimer));
            socket.once("error", () => clearTimeout(closeTimer));
        };
        const handshakeTimer = setTimeout(() => {
            if (!promoted)
                rejectCandidate({ code: "INVALID_HANDSHAKE", closeCode: 1008, reason: "Bridge hello timeout" }, false);
        }, this.handshakeTimeoutMs);
        socket.on("pong", () => {
            socket.isAlive = true;
        });
        const receive = (data, isBinary) => {
            if (rejected)
                return;
            if (isBinary) {
                if (!promoted) {
                    rejectCandidate({ code: "INVALID_HANDSHAKE", closeCode: 1003, reason: "Bridge hello must be text JSON" }, false);
                }
                else {
                    logger.warn("Received unexpected binary frame over bridge WebSocket; ignoring");
                }
                return;
            }
            const raw = data.toString("utf-8");
            if (!promoted) {
                if (!transcript) {
                    const hello = this.parseHello(raw);
                    if (!hello.ok) {
                        rejectCandidate(hello, hello.isBridge);
                        return;
                    }
                    const token = this.currentToken();
                    if (!token) {
                        rejectCandidate(TOKEN_UNAVAILABLE, hello.role === "bridge");
                        return;
                    }
                    transcript = { role: hello.role, port: this.getPort(), connectionNonce: hello.nonce, daemonNonce: createNonce() };
                    const challenge = {
                        event: "challenge",
                        data: {
                            bridgeProtocolVersion: BRIDGE_PROTOCOL_VERSION,
                            nonce: transcript.daemonNonce,
                            proof: createProof(token, "daemon", transcript),
                        },
                    };
                    socket.send(JSON.stringify(challenge));
                    return;
                }
                const handshake = this.parseAuthentication(raw, transcript);
                if (!handshake.ok) {
                    rejectCandidate(handshake, transcript.role === "bridge");
                    return;
                }
                if (handshake.role === "client") {
                    if (this.peerSockets.size >= BridgeWebSocketServer.MAX_PEER_CONNECTIONS) {
                        rejectCandidate({ code: "BRIDGE_BUSY", closeCode: 1013, reason: "Too many shared MCP bridge peers" }, false);
                        return;
                    }
                    cleanupCandidate();
                    this.unproven.delete(req.socket);
                    promoted = true;
                    role = "peer";
                    this.peerSockets.add(socket);
                    // Only who has the identifier can come back as the same client, so it is not written anywhere.
                    const client = createHash("sha256").update(handshake.data.clientId).digest("hex").slice(0, 16);
                    this.peerIds.set(socket, client);
                    this.peerAccess.set(socket, combineAccessRules(handshake.access, this.accessLimits));
                    const acknowledgement = {
                        event: "peer_ack",
                        data: {
                            bridgeProtocolVersion: BRIDGE_PROTOCOL_VERSION,
                            sharedBridgeProtocolVersion: SHARED_BRIDGE_PROTOCOL_VERSION,
                            daemon: this.describeSelf(),
                            status: this.state.getStatus(),
                        },
                    };
                    socket.send(JSON.stringify(acknowledgement));
                    logger.info(`Shared MCP bridge peer connected from ${remoteIp} (client ${client})`);
                    return;
                }
                if (this.activeSocket &&
                    (this.activeSocket.readyState === WebSocket.OPEN ||
                        this.activeSocket.readyState === WebSocket.CONNECTING)) {
                    rejectCandidate({ code: "BRIDGE_BUSY", closeCode: 1008, reason: "Another Aseprite bridge is already connected" }, true);
                    return;
                }
                cleanupCandidate();
                this.unproven.delete(req.socket);
                promoted = true;
                role = "bridge";
                this.activeSocket = socket;
                const sync = this.state.handleHello(handshake.data);
                this.state.setConnected(true, remoteIp);
                this.refusedProofs = 0;
                this.dispatcher.setActiveSocket(socket);
                const acknowledgement = {
                    event: "hello_ack",
                    data: {
                        bridgeProtocolVersion: BRIDGE_PROTOCOL_VERSION,
                        sessionId: handshake.data.sessionId,
                        resyncRequired: sync.resyncRequired,
                    },
                };
                socket.send(JSON.stringify(acknowledgement));
                logger.info(`Bridge client authenticated from ${remoteIp} (Aseprite ${handshake.data.asepriteVersion}, session ${handshake.data.sessionId})`);
                this.broadcastPeerStatus();
                return;
            }
            if (role === "peer") {
                this.handlePeerRequest(socket, raw);
                return;
            }
            this.dispatcher.handleIncomingMessage(raw);
            this.broadcastBridgeEvent(raw);
        };
        socket.on("message", (data, isBinary) => {
            try {
                receive(data, isBinary);
            }
            catch (error) {
                // One connection must never end the process that serves the others.
                logger.error(`Unexpected error in a bridge connection: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
                if (role !== "bridge")
                    socket.close(1011, "Unexpected error in the bridge daemon");
            }
        });
        socket.on("close", (code, reason) => {
            cleanupCandidate();
            const reasonStr = reason ? reason.toString("utf-8") : "";
            logger.info(`Bridge connection closed (code: ${code}, reason: '${reasonStr || "normal"}')`);
            if (role === "peer") {
                this.forgetPeer(socket);
            }
            else if (this.activeSocket === socket) {
                this.activeSocket = null;
                this.state.setConnected(false);
                this.dispatcher.clearActiveSocket("Bridge socket closed");
                this.broadcastPeerStatus();
            }
        });
        socket.on("error", (err) => {
            cleanupCandidate();
            logger.error(`Bridge socket error: ${err.message}`);
            if (role === "peer") {
                this.forgetPeer(socket);
            }
            else if (this.activeSocket === socket) {
                this.activeSocket = null;
                this.state.setConnected(false);
                this.dispatcher.clearActiveSocket(`Bridge socket error: ${err.message}`);
                this.broadcastPeerStatus();
            }
        });
    }
    /** Read for each connection. An unreadable file refuses that connection and leaves the others alone. */
    currentToken() {
        try {
            return this.resolveToken();
        }
        catch (error) {
            logger.error(`Refused a connection because the access token cannot be read: ${error instanceof Error ? error.message : String(error)}`);
            return null;
        }
    }
    /** First message: who wants to connect. Nothing in it is trusted yet. */
    parseHello(raw) {
        const envelope = this.parseEnvelope(raw, "hello");
        if (!envelope)
            return { ok: false, isBridge: false, code: "INVALID_HANDSHAKE", closeCode: 1002, reason: "First message must be a valid bridge hello" };
        const { bridgeProtocolVersion, role, nonce } = envelope;
        const isBridge = role !== "client";
        if (!isBridgeProtocolCompatible(bridgeProtocolVersion)) {
            return {
                ok: false,
                isBridge,
                code: "INCOMPATIBLE_PROTOCOL",
                closeCode: 1002,
                reason: `Incompatible bridge protocol; server requires ${BRIDGE_PROTOCOL_VERSION}`,
                advice: { code: "EXTENSION_INCOMPATIBLE", message: "The Aseprite extension is from another version of aseprite-mcp. Install the extension of this version and restart Aseprite." },
            };
        }
        if ((role !== "bridge" && role !== "client") || !isNonce(nonce)) {
            return { ok: false, isBridge, code: "INVALID_HANDSHAKE", closeCode: 1002, reason: "Invalid role or nonce in bridge hello" };
        }
        return { ok: true, role, nonce };
    }
    /** Second message: the proof of the token for the role announced in the hello, and who is connecting. */
    parseAuthentication(raw, transcript) {
        const data = this.parseEnvelope(raw, "authenticate", transcript.role === "client" ? MAX_ACCESS_BYTES + MAX_HANDSHAKE_MESSAGE_LENGTH : undefined);
        const token = this.currentToken();
        if (!token)
            return { ok: false, ...TOKEN_UNAVAILABLE };
        if (!data || !isProof(token, "connection", transcript, data.proof)) {
            return {
                ok: false,
                code: "AUTHENTICATION_FAILED",
                closeCode: 1008,
                reason: "Invalid bridge authentication",
                advice: { code: "EXTENSION_TOKEN_DIFFERS", message: "The Aseprite extension uses another access token. Save the work, restart Aseprite, and check that ASEPRITE_BRIDGE_TOKEN is the same everywhere or not set at all." },
            };
        }
        const invalid = (reason) => ({ ok: false, code: "INVALID_HANDSHAKE", closeCode: 1002, reason });
        if (transcript.role === "client") {
            if (data.sharedBridgeProtocolVersion !== SHARED_BRIDGE_PROTOCOL_VERSION)
                return invalid("Incompatible shared bridge relay protocol");
            if (typeof data.clientId !== "string" || data.clientId.length < 8 || data.clientId.length > 160) {
                return invalid("Invalid shared bridge client identifier");
            }
            const access = parseAccessRules(data.access);
            if (!access)
                return invalid("Invalid access rules in shared bridge hello");
            return { ok: true, role: "client", access, data: { sharedBridgeProtocolVersion: data.sharedBridgeProtocolVersion, clientId: data.clientId } };
        }
        if (typeof data.asepriteVersion !== "string" || data.asepriteVersion.length < 1 || data.asepriteVersion.length > 64) {
            return invalid("Invalid Aseprite version in bridge hello");
        }
        if (!Number.isSafeInteger(data.apiVersion) || data.apiVersion < 0)
            return invalid("Invalid API version in bridge hello");
        if (typeof data.sessionId !== "string" || data.sessionId.length < 8 || data.sessionId.length > 128) {
            return invalid("Invalid session identifier in bridge hello");
        }
        if (!Number.isSafeInteger(data.revision) || data.revision < 0)
            return invalid("Invalid revision in bridge hello");
        if (!data.capabilities || typeof data.capabilities !== "object" || Array.isArray(data.capabilities)) {
            return invalid("Invalid capabilities in bridge hello");
        }
        const capabilities = Object.entries(data.capabilities);
        if (capabilities.length > 64 ||
            capabilities.some(([name, enabled]) => name.length < 1 || name.length > 64 || typeof enabled !== "boolean")) {
            return invalid("Invalid capabilities in bridge hello");
        }
        const extension = parseBuild(data.extension);
        return {
            ok: true,
            role: "bridge",
            data: {
                bridgeProtocolVersion: isBridgeProtocolCompatible(data.bridgeProtocolVersion) ? data.bridgeProtocolVersion : BRIDGE_PROTOCOL_VERSION,
                asepriteVersion: data.asepriteVersion,
                apiVersion: data.apiVersion,
                sessionId: data.sessionId,
                revision: data.revision,
                capabilities: Object.fromEntries(capabilities),
                ...(extension ? { extension: { ...extension, installedAs: data.extension.installedAs === "extension" ? "extension" : "script" } } : {}),
                ...(data.simulated === true ? { simulated: true } : {}),
            },
        };
    }
    parseEnvelope(raw, event, maxLength = MAX_HANDSHAKE_MESSAGE_LENGTH) {
        if (raw.length > maxLength)
            return null;
        try {
            const message = JSON.parse(raw);
            const data = message?.event === event ? message.data : undefined;
            return data && typeof data === "object" && !Array.isArray(data) ? data : null;
        }
        catch {
            return null;
        }
    }
    handlePeerRequest(socket, raw) {
        let message;
        try {
            message = JSON.parse(raw);
        }
        catch {
            socket.close(1002, "Shared bridge request must be valid JSON");
            return;
        }
        // A server with other code asks for the place, and starts its own daemon there.
        if (message?.event === "retire" && this.onRetire) {
            logger.info("Another version of the server asked to take the place of this daemon.");
            this.onRetire();
            return;
        }
        if (!isBridgeRequestMessage(message)) {
            socket.close(1002, "Invalid shared bridge request");
            return;
        }
        const request = message;
        if (request.timeoutMs !== undefined &&
            (request.timeoutMs < MIN_COMMAND_TIMEOUT_MS || request.timeoutMs > MAX_COMMAND_TIMEOUT_MS)) {
            this.sendPeerResponse(socket, {
                id: request.id,
                success: false,
                error: {
                    code: BridgeErrorCode.INVALID_PARAMS,
                    message: `Invalid command timeout: expected ${MIN_COMMAND_TIMEOUT_MS}..${MAX_COMMAND_TIMEOUT_MS} ms`,
                },
            });
            return;
        }
        const access = this.peerAccess.get(socket) ?? { readOnly: true, folders: [] };
        const refusal = refuseCommand(request.command, request.params, access);
        if (refusal) {
            logger.warn(`Refused a command of a shared MCP bridge peer: ${refusal.message}`);
            this.sendPeerResponse(socket, { id: request.id, success: false, error: { code: refusal.code, message: refusal.message } });
            return;
        }
        void this.sendWhenUserIsFree(() => socket.readyState === WebSocket.OPEN, request.command, request.params, request.timeoutMs, { access, document: request.document, client: this.peerIds.get(socket), operation: request.operation })
            .then((result) => {
            this.sendPeerResponse(socket, { id: request.id, success: true, result });
        })
            .catch((error) => {
            const bridgeError = error instanceof BridgeError
                ? error
                : new BridgeError(error instanceof Error ? error.message : "Shared bridge command failed");
            this.sendPeerResponse(socket, {
                id: request.id,
                success: false,
                error: {
                    code: bridgeError.code,
                    message: bridgeError.message,
                    details: bridgeError.details,
                },
            });
        });
    }
    /** A stroke takes a moment: waiting for it spares the client an answer that only says so. It ends when `isAsked` does. */
    async sendWhenUserIsFree(isAsked, ...[command, params, timeoutMs, extras]) {
        const started = Date.now();
        const patience = Math.min(USER_STROKE_MS, (timeoutMs ?? 2 * USER_STROKE_MS) / 2);
        for (;;) {
            try {
                return await this.dispatcher.send(command, params, timeoutMs && timeoutMs - (Date.now() - started), extras);
            }
            catch (error) {
                if (!(error instanceof BridgeError) || ![BridgeErrorCode.USER_DRAWING, BridgeErrorCode.PAINTING].includes(error.code) || Date.now() - started >= patience)
                    throw error;
                await new Promise((resolve) => setTimeout(resolve, 100));
                // The client may have asked somewhere else by now, and heard that nothing was done.
                if (!isAsked())
                    throw error;
            }
        }
    }
    /** What the client had reserved in the editor is free for the others at once. */
    forgetPeer(socket) {
        if (!this.peerSockets.delete(socket))
            return;
        const client = this.peerIds.get(socket);
        // It may already be back in another connection.
        if (![...this.peerSockets].some((other) => this.peerIds.get(other) === client))
            this.dispatcher.notify("client_left", { client });
    }
    sendPeerResponse(socket, response) {
        if (socket.readyState === WebSocket.OPEN)
            socket.send(JSON.stringify(response));
    }
    broadcastBridgeEvent(raw) {
        let message;
        try {
            message = JSON.parse(raw);
        }
        catch {
            return;
        }
        if (!isBridgeEventMessage(message))
            return;
        for (const peer of this.peerSockets) {
            if (peer.readyState === WebSocket.OPEN)
                peer.send(raw);
        }
    }
    broadcastPeerStatus() {
        const message = {
            event: "peer_state",
            data: { status: this.state.getStatus() },
        };
        const serialized = JSON.stringify(message);
        for (const peer of this.peerSockets) {
            if (peer.readyState === WebSocket.OPEN)
                peer.send(serialized);
        }
    }
    startHeartbeat() {
        if (this.heartbeatTimer)
            clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = setInterval(() => {
            if (this.activeSocket) {
                if (this.activeSocket.isAlive === false) {
                    logger.warn("Bridge client heartbeat failed (no pong response); terminating socket");
                    this.activeSocket.terminate();
                    this.activeSocket = null;
                    this.state.setConnected(false);
                    this.dispatcher.clearActiveSocket("Heartbeat timeout");
                    this.broadcastPeerStatus();
                }
                else {
                    this.activeSocket.isAlive = false;
                    this.activeSocket.ping();
                }
            }
            for (const peer of this.peerSockets) {
                if (peer.isAlive === false) {
                    peer.terminate();
                    this.forgetPeer(peer);
                }
                else {
                    peer.isAlive = false;
                    peer.ping();
                }
            }
        }, this.pingIntervalMs);
    }
    describeSelf = ownBuild;
    /** Frees the port. Who is connected stays connected. */
    stopListening() {
        this.http?.close();
    }
    async close() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
        if (this.activeSocket) {
            this.activeSocket.terminate();
            this.activeSocket = null;
        }
        for (const socket of this.pendingHandshakes)
            socket.terminate();
        this.pendingHandshakes.clear();
        for (const socket of this.peerSockets)
            socket.terminate();
        this.peerSockets.clear();
        this.state.setConnected(false);
        this.dispatcher.clearActiveSocket("Server stopping");
        if (this.wss) {
            return new Promise((resolve) => {
                this.wss.close(() => {
                    this.wss = null;
                    this.http.closeAllConnections?.();
                    this.http.close(() => {
                        logger.info("Bridge WebSocket server closed");
                        this.http = null;
                        resolve();
                    });
                });
            });
        }
    }
    isConnected() {
        return this.activeSocket !== null && this.activeSocket.readyState === WebSocket.OPEN;
    }
    getPeerCount() {
        return this.peerSockets.size;
    }
    getPort() {
        if (this.wss) {
            const addr = this.wss.address();
            if (typeof addr === "object" && addr !== null) {
                return addr.port;
            }
        }
        return this.port;
    }
}
export async function startWsServer(port, host, dispatcher, state, optionsOrToken) {
    const activeDispatcher = dispatcher || new (await import("./dispatcher.js")).CommandDispatcher();
    const activeState = state || new (await import("./state.js")).BridgeState();
    const extraOptions = typeof optionsOrToken === "string"
        ? { token: optionsOrToken }
        : optionsOrToken || {};
    const server = new BridgeWebSocketServer(activeDispatcher, activeState, { port, host, ...extraOptions });
    await server.start();
    return server;
}
//# sourceMappingURL=wsServer.js.map