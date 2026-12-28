/**
 * src/bridge/handshake.ts
 * Both ends of a connection prove that they know the access token without sending it.
 *
 *   connection -> hello        { role, nonce }
 *   daemon     -> challenge    { nonce, proof }     the connection checks it before saying anything else
 *   connection -> authenticate { proof, ...identity }
 *   daemon     -> hello_ack | peer_ack | hello_rejected
 *
 * A proof covers who sends it, the role, the port and both nonces, so it is useless in the other
 * direction, in another role, on another port or in another connection.
 */
import { type BridgeAuthenticateMessage, type BridgeHelloMessage, type BridgeRole } from "./protocol.js";
export declare const MAX_HANDSHAKE_MESSAGE_LENGTH: number;
export interface HandshakeTranscript {
    role: BridgeRole;
    port: number;
    /** Nonce of the side that opened the connection. */
    connectionNonce: string;
    daemonNonce: string;
}
export declare function createNonce(): string;
export declare function isNonce(value: unknown): value is string;
export declare function createProof(token: string, sender: "daemon" | "connection", transcript: HandshakeTranscript): string;
export declare function isProof(token: string, sender: "daemon" | "connection", transcript: HandshakeTranscript, value: unknown): boolean;
/** The program that answered on the bridge port is not a daemon that this connection can trust. */
export declare class UntrustedDaemonError extends Error {
    readonly name = "UntrustedDaemonError";
}
/** The side that opens the connection. */
export declare class ConnectionHandshake {
    private readonly role;
    private readonly port;
    private readonly token;
    private readonly nonce;
    constructor(role: BridgeRole, port: number, token: string);
    hello(): BridgeHelloMessage;
    /** Checks the daemon first; `identity` is sent only to a daemon that knows the token. */
    answer<T extends object>(message: unknown, identity: T): BridgeAuthenticateMessage<T>;
}
//# sourceMappingURL=handshake.d.ts.map