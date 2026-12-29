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
import { SharedBridgeClient } from "../../src/bridge/sharedClient.js";
import { BridgeWebSocketServer } from "../../src/bridge/wsServer.js";
import { RawConnection, bridgeIdentity, clientIdentity } from "../harness/rawConnection.js";
import { REPO, RealEditor, SLACK, hasRealEditor, sleep } from "./harness/editor.js";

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
    expect(await editor.lua("return _G.__ASEPRITE_MCP_BRIDGE.statusText")).toContain("Is Node.js installed?");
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
    // The WebSocket of the editor takes twice as long to come back on Windows: close to 40 seconds for eight times.
    const deadline = Date.now() + 40_000 * SLACK;
    while (received.length < 8 && Date.now() < deadline) await sleep(100);
    expect(received.length).toBeGreaterThanOrEqual(8);
    expect(new Set(received).size).toBe(received.length);
  }, 60_000 * SLACK);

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
    const slowest = { took: 0, steps: "" };
    for (let round = 0; round < 3; round++) {
      let took = 0;
      const steps = await editor.watchConnection(async () => {
        editor!.daemon!.kill("SIGKILL");
        await new Promise((resolve) => editor!.daemon!.once("exit", resolve));
        await editor!.startDaemon();
        const since = Date.now();
        await editor!.waitConnected();
        took = Date.now() - since;
      });
      console.log(`The extension came back ${took} ms after the daemon.\n${steps}`);
      expect((await editor.ok("aseprite_status")).hasActiveSprite).toBe(true);
      if (took > slowest.took) Object.assign(slowest, { took, steps });
    }
    // It tries every second. Windows only tells that the daemon fell when the extension writes to it, every three seconds.
    // There it comes back in 2.5 to 3.4 seconds, and took from 8.2 to 9.4 in 3 of 13 times, which nobody explained yet.
    expect(slowest.took, slowest.steps).toBeLessThan(process.platform === "win32" ? 15_000 : 3_000 * SLACK);
  });

  it("closing the window does not end the bridge, and the menu brings it back in a corner", async () => {
    editor = await RealEditor.start();
    const bridge = "_G.__ASEPRITE_MCP_BRIDGE";
    const [x, y, width, middleX, middleY] = JSON.parse(await editor.lua(`local b = ${bridge}.dialog.bounds return "[" .. table.concat({ b.x, b.y, b.width, app.window.width // 2, app.window.height // 2 }, ",") .. "]"`));
    expect(x).toBeGreaterThan(middleX - width / 4);
    expect(y).toBeLessThan(middleY / 2);
    await editor.lua(`${bridge}.dialog.bounds = Rectangle(40, 50, ${bridge}.dialog.bounds.width, ${bridge}.dialog.bounds.height) ${bridge}.dialog:close()`);
    expect(await editor.lua(`return ${bridge}.dialog`)).toBe("nil");
    expect((await editor.ok("new_sprite", { width: 4, height: 4 })).success).toBe(true);
    await sleep(3500);
    expect((await editor.ok("set_pixel", { x: 1, y: 1, color: "#FF0000FF" })).pixelsModified).toBe(1);
    await editor.lua("app.command.AsepriteMcpBridge()");
    expect(await editor.lua(`return ${bridge}.dialog.bounds.x .. "," .. ${bridge}.dialog.bounds.y .. " " .. ${bridge}.statusText`)).toMatch(/^40,50 Connected/);
    await editor.lua("app.command.AsepriteMcpBridge()");
  });

  it("the window tells when the editor was built without WebSocket", async () => {
    editor = await RealEditor.start();
    await editor.lua("WebSocket = nil");
    editor.daemon!.kill("SIGKILL");
    await expect.poll(() => editor!.lua("return _G.__ASEPRITE_MCP_BRIDGE.statusText"), { timeout: 15_000 }).toContain("without WebSocket");
  });

  it("a daemon with other code gives its place, and the editor and the other conversation find the new one", async () => {
    const old = fs.mkdtempSync(path.join(REPO, "node_modules/.old-daemon-"));
    try {
      fs.cpSync(path.join(REPO, "dist"), old, { recursive: true });
      fs.appendFileSync(path.join(old, "bridge/dispatcher.js"), "\n// other code\n");
      editor = await RealEditor.start({ daemonPath: path.join(old, "bridge/daemon.js"), withServer: false, env: { ASEPRITE_MCP_DAEMON_IDLE_MS: "3000" } });
      const ended = new Promise((resolve) => editor!.daemon!.once("exit", resolve));
      editor.client = await editor.connectClient();
      await ended;
      await editor.waitConnected();
      await editor.ok("new_sprite", { width: 4, height: 4 });
      const { parts, warnings } = await editor.ok("aseprite_status");
      expect(parts.daemon).toBe(parts.server);
      expect(parts.extension).toMatch(/^0\.\d+\.\d+ \(\w{12}\), extension$/);
      expect(warnings).toBeUndefined();
    } finally { fs.rmSync(old, { recursive: true, force: true }); }
  });

  it("aseprite_status tells when the extension is another build, and when a window holds the editor", async () => {
    const other = path.join(REPO, "node_modules/.other-bridge.lua");
    fs.writeFileSync(other, fs.readFileSync(path.join(REPO, "lua/aseprite-bridge.lua"), "utf8").replace(/(BRIDGE_BUILD = "[^"]*", )"\w+"/, '$1"abcabcabcabc"'));
    try {
      editor = await RealEditor.start({ bridgePath: other });
      expect((await editor.ok("aseprite_status")).warnings).toEqual([expect.stringContaining("Install the extension of this version")]);
      const cut = path.join(editor.workspace, "cut.aseprite");
      await editor.lua(`local s = Sprite(16, 16) s:saveCopyAs(${JSON.stringify(cut)}) s:close()`);
      fs.writeFileSync(cut, fs.readFileSync(cut).subarray(0, -40));
      const dispatcher = new CommandDispatcher();
      const peer = new SharedBridgeClient(dispatcher, new BridgeState(), { host: "127.0.0.1", port: editor.port, token: editor.token, access: editor.access });
      await peer.connect();
      const opening = dispatcher.send("open_sprite", { filePath: cut }, 4_000).catch((error) => error);
      await sleep(500);
      const status = await editor.call("aseprite_status");
      expect(status.json).toMatchObject({ connected: true, answering: false, code: "ASEPRITE_NOT_ANSWERING", message: expect.stringContaining("window") });
      expect((await editor.call("new_sprite", { width: 4, height: 4 })).json).toMatchObject({ code: "EDITOR_WAITING" });
      expect((await opening).message).toMatch(/window open/);
      await peer.close();
    } finally { fs.rmSync(other, { force: true }); }
  });

  it("all works when the name of the user and of the files have accents, spaces and parentheses", async () => {
    editor = await RealEditor.start({ packaged: true, userName: "João (Conceição) ", withDaemon: false, withServer: false, env: { ASEPRITE_MCP_DAEMON_IDLE_MS: "20000" } });
    const status = () => editor!.lua("return _G.__ASEPRITE_MCP_BRIDGE.statusText");
    try { await expect.poll(status, { timeout: 20_000 }).toMatch(/^Connected/); } catch {
      // What the functions of Lua see, which only Windows can tell.
      const seen = await editor.lua(`
        local home, config = os.getenv("USERPROFILE") or os.getenv("HOME"), app.fs.userConfigPath
        local function bytes(text) return (text:gsub("[\\128-\\255]", function(byte) return string.format("<%02X>", byte:byte()) end)) end
        local function opens(path) local file = io.open(path, "rb") if file then file:close() end return tostring(file ~= nil) end
        return table.concat({ _G.__ASEPRITE_MCP_BRIDGE.statusText, "home " .. bytes(home), "config " .. bytes(config), "ini in UTF-8 " .. opens(app.fs.joinPath(config, "aseprite.ini")),
          "plain token " .. opens(home .. "/.aseprite-mcp/bridge-token") }, "; ")`);
      throw new Error(`${seen}; token on the disk: ${fs.existsSync(path.join(editor.home, ".aseprite-mcp/bridge-token"))}`);
    }
    // Pictures, GIF and slices go through files that Lua reads, in the folder of the user or beside the art.
    editor.client = await editor.connectClient();
    await editor.waitConnected();
    await editor.ok("new_sprite", { width: 200, height: 200 });
    await editor.ok("draw_rectangle", { x: 20, y: 20, width: 90, height: 90, color: "#FF0000FF", filled: true });
    const { images } = await editor.call("get_canvas");
    expect(images).toHaveLength(1);
    await editor.ok("create_frame", {});
    await editor.ok("export_animation", { format: "gif", outputPath: "Ação (1).gif", loop: false });
    expect(fs.readFileSync(path.join(editor.workspace, "Ação (1).gif")).includes("NETSCAPE2.0")).toBe(false);
    await editor.ok("save_sprite_as", { filePath: "Coração.aseprite" });
    expect(fs.readdirSync(editor.workspace).sort()).toEqual(["Ação (1).gif", "Coração.aseprite"].sort());
    expect(fs.readdirSync(path.join(editor.home, process.platform === "win32" ? "AppData/Local/Temp" : ".")).filter((name) => name.startsWith("ase_mcp_"))).toEqual([]);
  });

  // On Windows the extension says that it cannot, when the accents are not in the name of the user, and the unit tests check that.
  it.skipIf(process.platform === "win32")("the packaged extension starts its daemon from a folder with accents, spaces, parentheses and quotes", async () => {
    editor = await RealEditor.start({ packaged: true, extensionFolder: "Ação do João (x86) $HOME `id` & 'teste'", withDaemon: false, withServer: false, env: { ASEPRITE_MCP_DAEMON_IDLE_MS: "8000" } });
    await expect.poll(() => editor!.lua("return _G.__ASEPRITE_MCP_BRIDGE.statusText"), { timeout: 20_000 }).toMatch(/^Connected/);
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
