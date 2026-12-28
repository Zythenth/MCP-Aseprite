/**
 * src/bridge/wsServer.ts
 * Local WebSocket server strictly bound to 127.0.0.1:32123
 * Manages socket lifecycle, loopback IP security checks, and keepalive heartbeat.
 */
import { daemonAccessRules } from "./accessRules.js";
import type { CommandDispatcher } from "./dispatcher.js";
import type { BridgeState } from "./state.js";
export interface WsServerOptions {
    host?: string;
    port?: number;
    pingIntervalMs?: number;
    maxPayload?: number;
    /** Called when a server with other code asks for the place of this daemon. */
    onRetire?: () => void;
    /** Replaces the token of the current user, for tests. A connection without the token is never accepted. */
    token?: string;
    handshakeTimeoutMs?: number;
    allowRemote?: boolean;
    allowedRemoteIps?: string[];
    /** Limits for every connection. By default, the ones in the environment of the daemon. */
    accessLimits?: ReturnType<typeof daemonAccessRules>;
}
export declare class BridgeWebSocketServer {
    private static readonly MAX_PENDING_HANDSHAKES;
    private static readonly MAX_PEER_CONNECTIONS;
    private static readonly REJECTION_GRACE_MS;
    /** Room for every handshake and peer, and a few more that are leaving. */
    private static readonly MAX_TCP_CONNECTIONS;
    private wss;
    private http;
    private activeSocket;
    private readonly peerSockets;
    private readonly pendingHandshakes;
    /** Every connection that has not proved who it is, the oldest first. */
    private readonly unproven;
    private heartbeatTimer;
    private readonly host;
    private readonly port;
    private readonly pingIntervalMs;
    private readonly maxPayload;
    private readonly resolveToken;
    private readonly handshakeTimeoutMs;
    private readonly allowRemote;
    private readonly allowedRemoteIps;
    private readonly accessLimits;
    private readonly peerAccess;
    /** Extensions refused because of the token, since the last one that was not. */
    private refusedProofs;
    private readonly peerIds;
    private readonly onRetire?;
    private readonly dispatcher;
    private readonly state;
    constructor(dispatcher: CommandDispatcher, state: BridgeState, options?: WsServerOptions);
    start(): Promise<void>;
    /**
     * Browsers always send the origin of the page, which is never a ws:// address. The WebSocket client of
     * the editor sends the address of this server as its origin; other programs send none.
     */
    private isBrowserRequest;
    private isLoopbackAddress;
    private handleConnection;
    /** Read for each connection. An unreadable file refuses that connection and leaves the others alone. */
    private currentToken;
    /** First message: who wants to connect. Nothing in it is trusted yet. */
    private parseHello;
    /** Second message: the proof of the token for the role announced in the hello, and who is connecting. */
    private parseAuthentication;
    private parseEnvelope;
    private handlePeerRequest;
    /** A stroke takes a moment: waiting for it spares the client an answer that only says so. It ends when `isAsked` does. */
    private sendWhenUserIsFree;
    /** What the client had reserved in the editor is free for the others at once. */
    private forgetPeer;
    private sendPeerResponse;
    private broadcastBridgeEvent;
    private broadcastPeerStatus;
    private startHeartbeat;
    private readonly describeSelf;
    /** Frees the port. Who is connected stays connected. */
    stopListening(): void;
    close(): Promise<void>;
    isConnected(): boolean;
    getPeerCount(): number;
    getPort(): number;
}
export declare function startWsServer(port?: number, host?: string, dispatcher?: CommandDispatcher, state?: BridgeState, optionsOrToken?: string | {
    token?: string;
    pingIntervalMs?: number;
    maxPayload?: number;
    handshakeTimeoutMs?: number;
}): Promise<BridgeWebSocketServer>;
//# sourceMappingURL=wsServer.d.ts.map