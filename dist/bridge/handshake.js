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
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { BRIDGE_PROTOCOL_VERSION, isBridgeProtocolCompatible, } from "./protocol.js";
/** Same text in the Lua bridge; change both together. */
const PROOF_CONTEXT = "aseprite-mcp handshake 2";
export const MAX_HANDSHAKE_MESSAGE_LENGTH = 16 * 1024;
export function createNonce() {
    return randomBytes(32).toString("hex");
}
export function isNonce(value) {
    return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
export function createProof(token, sender, transcript) {
    const { role, port, connectionNonce, daemonNonce } = transcript;
    return createHmac("sha256", token)
        .update([PROOF_CONTEXT, sender, role, port, connectionNonce, daemonNonce].join("\n"))
        .digest("hex");
}
export function isProof(token, sender, transcript, value) {
    if (typeof value !== "string")
        return false;
    const expected = Buffer.from(createProof(token, sender, transcript));
    const received = Buffer.from(value);
    return expected.length === received.length && timingSafeEqual(expected, received);
}
/** The program that answered on the bridge port is not a daemon that this connection can trust. */
export class UntrustedDaemonError extends Error {
    name = "UntrustedDaemonError";
}
/** The side that opens the connection. */
export class ConnectionHandshake {
    role;
    port;
    token;
    nonce = createNonce();
    constructor(role, port, token) {
        this.role = role;
        this.port = port;
        this.token = token;
    }
    hello() {
        return { event: "hello", data: { bridgeProtocolVersion: BRIDGE_PROTOCOL_VERSION, role: this.role, nonce: this.nonce } };
    }
    /** Checks the daemon first; `identity` is sent only to a daemon that knows the token. */
    answer(message, identity) {
        const challenge = message;
        const data = challenge?.event === "challenge" ? challenge.data : undefined;
        if (!data || !isBridgeProtocolCompatible(data.bridgeProtocolVersion) || !isNonce(data.nonce)) {
            throw new UntrustedDaemonError(`The program on port ${this.port} is not a compatible aseprite-mcp daemon.`);
        }
        const transcript = { role: this.role, port: this.port, connectionNonce: this.nonce, daemonNonce: data.nonce };
        if (!isProof(this.token, "daemon", transcript, data.proof)) {
            throw new UntrustedDaemonError(`The program on port ${this.port} does not know the access token, so nothing was sent to it. ` +
                "Another program may be using the port, or ASEPRITE_BRIDGE_TOKEN differs between the two.");
        }
        return { event: "authenticate", data: { ...identity, proof: createProof(this.token, "connection", transcript) } };
    }
}
//# sourceMappingURL=handshake.js.map