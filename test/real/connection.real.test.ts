/** Who may talk to the real editor, and who the real editor talks to. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { createProof } from "../../src/bridge/handshake.js";
import { BRIDGE_PROTOCOL_VERSION } from "../../src/bridge/protocol.js";
import { BridgeState } from "../../src/bridge/state.js";
import { BridgeWebSocketServer } from "../../src/bridge/wsServer.js";
import { RawConnection, bridgeIdentity, clientIdentity } from "../harness/rawConnection.js";
import { REPO, RealEditor, hasRealEditor, sleep } from "./harness/editor.js";

describe.skipIf(!hasRealEditor)("connection of the real editor", () => {
  let editor: RealEditor | undefined;
  let intruder: WebSocketServer | undefined;
  afterEach(async () => {
    for (const socket of intruder?.clients ?? []) socket.terminate();
    intruder?.close();
    await editor?.stop();
    editor = intruder = undefined;
  });

  it("the extension tells nothing to a program that took the port, and then finds the real daemon", async () => {
    const received: string[] = [];
    intruder = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise((resolve) => intruder!.once("listening", resolve));
    const { port } = intruder.address() as { port: number };
    let proof: ((nonce: string) => string) | null = null;
    intruder.on("connection", (socket) => socket.on("message", (raw) => {
      received.push(raw.toString());
      const { data } = JSON.parse(raw.toString());
      socket.send(JSON.stringify(proof
        ? { event: "challenge", data: { bridgeProtocolVersion: BRIDGE_PROTOCOL_VERSION, nonce: "0".repeat(64), proof: proof(data.nonce) } }
        : { event: "hello_ack", data: { bridgeProtocolVersion: BRIDGE_PROTOCOL_VERSION, sessionId: "guess", resyncRequired: false } }));
      proof = (nonce) => createProof("not-the-token-0123456789", "daemon", { role: "bridge", port, connectionNonce: nonce, daemonNonce: "0".repeat(64) });
    }));

    editor = await RealEditor.start({ port, withDaemon: false, withServer: false });
    // The token does not exist yet: the extension waits for it instead of connecting without one.
    await sleep(1500);
    expect(received).toEqual([]);
    execFileSync(process.execPath, [path.join(REPO, "dist/bridge/setupToken.js")], { env: editor.env });
    const deadline = Date.now() + 30_000;
    while (received.length < 2 && Date.now() < deadline) await sleep(100);
    expect(received.length).toBeGreaterThanOrEqual(2);
    await sleep(500);
    for (const text of received) {
      const { event, data } = JSON.parse(text);
      expect(event).toBe("hello");
      expect(data).toEqual({ bridgeProtocolVersion: BRIDGE_PROTOCOL_VERSION, role: "bridge", nonce: expect.stringMatching(/^[0-9a-f]{64}$/) });
      expect(text).not.toContain(editor.token);
    }
    expect(new Set(received).size, "a nonce was used twice").toBe(received.length);

    for (const socket of intruder.clients) socket.terminate();
    await new Promise((resolve) => intruder!.close(resolve));
    await editor.startDaemon();
    editor.client = await editor.connectClient();
    await editor.waitConnected();
    expect((await editor.ok("new_sprite", { width: 4, height: 4 })).success).toBe(true);
  });

  it("every connection of the extension uses a new number, even when the other side hangs up at once", async () => {
    const received: string[] = [];
    intruder = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise((resolve) => intruder!.once("listening", resolve));
    intruder.on("connection", (socket) => socket.on("message", (raw) => { received.push(JSON.parse(raw.toString()).data.nonce); socket.close(); }));
    editor = await RealEditor.start({ port: (intruder.address() as { port: number }).port, withDaemon: false, withServer: false });
    execFileSync(process.execPath, [path.join(REPO, "dist/bridge/setupToken.js")], { env: editor.env });
    const deadline = Date.now() + 40_000;
    while (received.length < 8 && Date.now() < deadline) await sleep(100);
    expect(received.length).toBeGreaterThanOrEqual(8);
    expect(new Set(received).size).toBe(received.length);
  });

  it("a false extension is refused while the real one keeps working, and the token is in no log", async () => {
    editor = await RealEditor.start();
    const intruding = await RawConnection.open(editor.port);
    await expect(intruding.authenticate("bridge", "not-the-token-0123456789", bridgeIdentity())).rejects.toThrow(/does not know the access token/);
    intruding.send({ event: "authenticate", data: { ...bridgeIdentity(), proof: "0".repeat(64) } });
    expect(await intruding.closed).toEqual({ code: 1008, reason: "Invalid bridge authentication" });
    await editor.ok("new_sprite", { width: 4, height: 4 });
    expect(editor.daemonLog()).toContain("Invalid bridge authentication");
    expect(editor.daemonLog()).not.toContain(editor.token);
  });

  it("another program with the token keeps to the rules that it states, on the real disk", async () => {
    editor = await RealEditor.start();
    const document = { id: (await editor.ok("new_sprite", { width: 4, height: 4 })).documentId };
    const ask = async (access: object, command: string, params: object): Promise<any> => {
      const program = await RawConnection.open(editor!.port);
      await program.authenticate("client", editor!.token, clientIdentity({ access }));
      program.send({ id: "raw", command, params, document });
      let answer = await program.next();
      while (answer && answer.id !== "raw") answer = await program.next();
      program.socket.terminate();
      return answer;
    };
    const outside = path.join(editor.home, "outside.png");
    const folders = [editor.workspace];
    expect(await ask({ readOnly: false, folders }, "export_png", { outputPath: outside })).toMatchObject({ error: { code: "PATH_NOT_ALLOWED" } });
    expect(await ask({ readOnly: true, folders }, "export_png", { outputPath: path.join(editor.workspace, "a.png") })).toMatchObject({ error: { code: "READ_ONLY" } });
    expect(await ask({ readOnly: true, folders }, "set_pixel", { x: 0, y: 0, color: "#FF0000FF" })).toMatchObject({ error: { code: "READ_ONLY" } });
    expect(await ask({ readOnly: false, folders }, "export_png", { outputPath: path.join(editor.workspace, "a.png") })).toMatchObject({ success: true });
    expect(fs.existsSync(outside)).toBe(false);
  });

  it("the extension checks the rules again before writing, without counting on the daemon", async () => {
    editor = await RealEditor.start({ withDaemon: false, withServer: false });
    execFileSync(process.execPath, [path.join(REPO, "dist/bridge/setupToken.js")], { env: editor.env });
    const dispatcher = new CommandDispatcher();
    const daemon = new BridgeWebSocketServer(dispatcher, new BridgeState(), { host: "127.0.0.1", port: editor.port, token: editor.token });
    await daemon.start();
    try {
      const deadline = Date.now() + 25_000;
      while (!dispatcher.isConnected() && Date.now() < deadline) await sleep(100);
      const free = { readOnly: false, folders: [editor.workspace] };
      const inside = path.join(editor.workspace, "a.png");
      const { documentId: id } = await dispatcher.send<{ documentId: string }>("new_sprite", { width: 4, height: 4 }, 8000, { access: free });
      const document = { id };
      await expect(dispatcher.send("export_png", { outputPath: inside }, 8000, { document })).rejects.toMatchObject({ code: "READ_ONLY" });
      await expect(dispatcher.send("set_pixel", { x: 0, y: 0, color: "#FF0000FF" }, 8000, { access: { ...free, readOnly: true }, document })).rejects.toMatchObject({ code: "READ_ONLY" });
      for (const outputPath of [path.join(editor.home, "a.png"), `${editor.workspace}-other/a.png`, `${editor.workspace}/../a.png`]) {
        await expect(dispatcher.send("export_png", { outputPath }, 8000, { access: free, document }), outputPath).rejects.toMatchObject({ code: "PATH_NOT_ALLOWED" });
      }
      await expect(dispatcher.send("get_sprite_info", {}, 8000)).resolves.toMatchObject({ width: 4 });
      await dispatcher.send("render_animation_gif", { frameNumbers: [1] }, 8000, { access: { readOnly: true, folders: [] } });
      await dispatcher.send("export_png", { outputPath: inside }, 8000, { access: free, document });
      expect(fs.existsSync(inside)).toBe(true);
    } finally { await daemon.close(); }
  });

  it("the extension comes back on its own when the daemon is restarted", async () => {
    editor = await RealEditor.start();
    await editor.ok("new_sprite", { width: 4, height: 4 });
    editor.daemon!.kill("SIGKILL");
    await new Promise((resolve) => editor!.daemon!.once("exit", resolve));
    await editor.startDaemon();
    await editor.waitConnected();
    expect((await editor.ok("aseprite_status")).hasActiveSprite).toBe(true);
  });

  it("the packaged extension starts its own daemon and connects without asking anything", async () => {
    editor = await RealEditor.start({ packaged: true, withDaemon: false, withServer: false, env: { ASEPRITE_MCP_DAEMON_IDLE_MS: "10000" } });
    // No MCP server yet: it would start a daemon of its own.
    const deadline = Date.now() + 25_000;
    let connected = false;
    while (!connected) {
      if (Date.now() > deadline) throw new Error("The packaged extension did not connect");
      await sleep(200);
      const visitor = await RawConnection.open(editor.port).catch(() => null);
      if (!visitor) continue;
      const answer = await visitor.authenticate("client", editor.token, clientIdentity());
      connected = answer?.data?.status?.connected === true;
      visitor.socket.terminate();
    }
    editor.client = await editor.connectClient();
    await editor.waitConnected();
    expect((await editor.ok("new_sprite", { width: 4, height: 4 })).success).toBe(true);
  });
});
