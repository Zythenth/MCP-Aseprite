/** Plain WebSocket connections to the daemon, to speak the handshake by hand or to break it. */
import { randomUUID } from "node:crypto";
import { WebSocket, type ClientOptions } from "ws";
import { ConnectionHandshake } from "../../src/bridge/handshake.js";
import { BRIDGE_PROTOCOL_VERSION, SHARED_BRIDGE_PROTOCOL_VERSION, type BridgeRole } from "../../src/bridge/protocol.js";
import { readBridgeToken } from "../../src/bridge/token.js";

export const bridgeIdentity = (changes: Record<string, unknown> = {}) => ({
  bridgeProtocolVersion: BRIDGE_PROTOCOL_VERSION,
  asepriteVersion: "1.3.15",
  apiVersion: 32,
  sessionId: randomUUID(),
  revision: 1,
  capabilities: { changeJournal: true },
  ...changes,
});

export const clientIdentity = (changes: Record<string, unknown> = {}) => ({
  sharedBridgeProtocolVersion: SHARED_BRIDGE_PROTOCOL_VERSION,
  clientId: `test-${randomUUID()}`,
  ...changes,
});

export class RawConnection {
  /** Every text frame received, in order. */
  readonly frames: string[] = [];
  /** Every text frame sent, in order. */
  readonly sent: string[] = [];
  readonly closed: Promise<{ code: number; reason: string }>;
  private waiting: Array<() => void> = [];
  private read = 0;

  private constructor(readonly socket: WebSocket, private readonly port: number) {
    this.closed = new Promise((resolve) => socket.on("close", (code, reason) => {
      resolve({ code, reason: reason.toString("utf-8") });
      for (const wake of this.waiting.splice(0)) wake();
    }));
    socket.on("message", (raw) => {
      this.frames.push(raw.toString());
      for (const wake of this.waiting.splice(0)) wake();
    });
  }

  static async open(port: number, options: ClientOptions = {}): Promise<RawConnection> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`, options);
    const connection = new RawConnection(socket, port);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    socket.on("error", () => {});
    return connection;
  }

  send(message: unknown): void {
    const text = JSON.stringify(message);
    this.sent.push(text);
    this.socket.send(text);
  }

  /** The next message, or null when the connection closed without one. */
  async next(): Promise<any> {
    while (this.read >= this.frames.length) {
      if (this.socket.readyState === WebSocket.CLOSED) return null;
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    return JSON.parse(this.frames[this.read++]);
  }

  /** Runs the handshake and returns the answer of the daemon. */
  async authenticate(role: BridgeRole, token: string, identity: object): Promise<any> {
    const handshake = new ConnectionHandshake(role, this.port, token);
    this.send(handshake.hello());
    this.send(handshake.answer(await this.next(), identity));
    return this.next();
  }
}

/** An extension that the daemon accepted, as a plain socket. */
export async function connectBridge(port: number, token = readBridgeToken()!): Promise<WebSocket> {
  const connection = await RawConnection.open(port);
  const answer = await connection.authenticate("bridge", token, bridgeIdentity());
  if (answer?.event !== "hello_ack") throw new Error(`The daemon refused the bridge: ${JSON.stringify(answer)}`);
  return connection.socket;
}
