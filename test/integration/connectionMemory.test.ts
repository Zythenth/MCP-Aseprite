/** A program that sends and never reads must not make the daemon keep its answers in memory. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebSocket, WebSocketServer } from "ws";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { BridgeState } from "../../src/bridge/state.js";
import { BridgeWebSocketServer } from "../../src/bridge/wsServer.js";
import { RawConnection, clientIdentity } from "../harness/rawConnection.js";

const TOKEN = "correct-token-0123456789-abcdefghij";
const LIMIT_BYTES = 16 * 1024 * 1024;

describe("memory of the daemon", () => {
  let server: BridgeWebSocketServer;
  beforeEach(async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    server = new BridgeWebSocketServer(new CommandDispatcher(), new BridgeState(), { host: "127.0.0.1", port: 0, token: TOKEN });
    await server.start();
  });
  afterEach(async () => {
    await server.close();
    vi.restoreAllMocks();
  });

  it("drops whoever sends a large message before authenticating, without keeping it", async () => {
    const connection = await RawConnection.open(server.getPort());
    const [received] = (server as unknown as { wss: WebSocketServer }).wss.clients as Set<WebSocket>;
    const { _socket: transport } = received as unknown as { _socket: { bytesRead: number } };
    connection.socket.send("x".repeat(8 * 1024 * 1024));
    await connection.closed;
    expect(transport.bytesRead).toBeGreaterThan(1024 * 1024);
    expect(transport.bytesRead).toBeLessThan(4 * 1024 * 1024);
    expect(await (await RawConnection.open(server.getPort())).authenticate("client", TOKEN, clientIdentity())).toMatchObject({ event: "peer_ack" });
  });

  for (const authenticated of [false, true]) {
    it(`stays small with ${authenticated ? "a client" : "a connection that never says who it is and"} that sends pings and reads nothing`, async () => {
      const connection = await RawConnection.open(server.getPort());
      if (authenticated) await connection.authenticate("client", TOKEN, clientIdentity());
      const [received] = (server as unknown as { wss: WebSocketServer }).wss.clients as Set<WebSocket>;
      (connection.socket as unknown as { _socket: { pause(): void } })._socket.pause();
      const payload = Buffer.alloc(100);
      let largest = 0;
      let sent = 0;
      const isOpen = (): boolean => received.readyState === received.OPEN && connection.socket.readyState === connection.socket.OPEN;
      for (const deadline = Date.now() + 4_000; Date.now() < deadline && isOpen() && largest < LIMIT_BYTES; ) {
        for (let index = 0; index < 5_000; index++, sent++) connection.socket.ping(payload);
        await new Promise((resolve) => setTimeout(resolve, 5));
        largest = Math.max(largest, received.bufferedAmount);
      }
      const dropped = !isOpen();
      connection.socket.terminate();
      if (!dropped) expect(sent * payload.length, "too few pings to prove anything").toBeGreaterThan(LIMIT_BYTES);
      expect(largest).toBeLessThan(LIMIT_BYTES);
    }, 15_000);
  }
});
