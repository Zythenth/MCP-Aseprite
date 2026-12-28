/** What the daemon refuses, whatever program sends the command. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { daemonAccessRules, type AccessRules } from "../../src/bridge/accessRules.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { SharedBridgeClient } from "../../src/bridge/sharedClient.js";
import { BridgeState } from "../../src/bridge/state.js";
import { BridgeWebSocketServer } from "../../src/bridge/wsServer.js";
import { startMockBridge, type MockBridgeInstance } from "../../src/mock/index.js";
import { TestHarness } from "../harness/mcpHarness.js";
import { RawConnection, clientIdentity } from "../harness/rawConnection.js";

const TOKEN = "correct-token-0123456789-abcdefghij";
const linksAllowed = ((): boolean => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ase-link-"));
  try { fs.symlinkSync("nowhere", path.join(folder, "link")); return true; } catch { return false; } finally { fs.rmSync(folder, { recursive: true, force: true }); }
})();

describe("access rules enforced by the daemon", () => {
  let base: string;
  let inside: string;
  let outside: string;
  let server: BridgeWebSocketServer;
  let bridge: MockBridgeInstance;
  let open: RawConnection[];

  const start = async (limits: ReturnType<typeof daemonAccessRules> = { readOnly: false, folders: null }): Promise<void> => {
    server = new BridgeWebSocketServer(new CommandDispatcher(), new BridgeState(), { host: "127.0.0.1", port: 0, token: TOKEN, accessLimits: limits });
    await server.start();
    bridge = await startMockBridge({ host: "127.0.0.1", port: server.getPort(), token: TOKEN });
  };
  /** Any program that knows the token, not only the MCP server of this project. */
  const program = async (access?: unknown): Promise<(command: string, params?: object, extra?: object) => Promise<any>> => {
    const connection = await RawConnection.open(server.getPort());
    open.push(connection);
    expect(await connection.authenticate("client", TOKEN, clientIdentity(access === undefined ? {} : { access }))).toMatchObject({ event: "peer_ack" });
    let count = 0;
    return async (command, params = {}, extra = {}) => {
      const id = `raw_${++count}`;
      const { documentId } = bridge.engine;
      connection.send({ id, command, params, document: { id: documentId }, ...extra });
      for (;;) {
        const answer = await connection.next();
        if (answer === null || answer.id === id) return answer;
      }
    };
  };
  const rules = (changes: Partial<AccessRules> = {}): AccessRules => ({ readOnly: false, folders: [inside], ...changes });

  beforeEach(() => {
    open = [];
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ase-access-")));
    inside = path.join(base, "project");
    outside = path.join(base, "private");
    for (const folder of [inside, outside]) fs.mkdirSync(folder);
    fs.writeFileSync(path.join(outside, "art.aseprite"), "private");
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
  });
  afterEach(async () => {
    for (const { socket } of open) socket.terminate();
    await bridge.stop();
    await server.close();
    vi.restoreAllMocks();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it("refuses files outside the folders, and accepts the ones inside", async () => {
    await start();
    const send = await program(rules());
    for (const outputPath of [path.join(outside, "a.png"), path.join(inside, "..", "private", "a.png"), `${inside}-other${path.sep}a.png`, "a.png", path.join(inside, "missing", "a.png")]) {
      expect(await send("export_png", { outputPath }), outputPath).toMatchObject({ success: false, error: { code: "PATH_NOT_ALLOWED" } });
    }
    for (const command of ["open_sprite", "load_reference_image"]) {
      expect(await send(command, { filePath: path.join(outside, "art.aseprite") }), command).toMatchObject({ success: false, error: { code: "PATH_NOT_ALLOWED" } });
    }
    expect(await send("save_sprite_copy", { filePath: path.join(outside, "a.aseprite") })).toMatchObject({ error: { code: "PATH_NOT_ALLOWED" } });
    expect(await send("export_png", { outputPath: path.join(inside, "script.lua") })).toMatchObject({ error: { code: "PATH_NOT_ALLOWED", message: expect.stringContaining("only .ase") } });
    expect(await send("export_png", { outputPath: path.join(inside, "a.png") })).toMatchObject({ success: true });
    expect(fs.readdirSync(outside)).toEqual(["art.aseprite"]);
    expect(await send("set_pixel", { x: 0, y: 0, color: "#FF0000FF" })).toMatchObject({ success: true });
  });

  it.skipIf(!linksAllowed)("follows links before deciding, and never writes through one", async () => {
    await start();
    fs.symlinkSync(outside, path.join(inside, "folder"));
    fs.symlinkSync(path.join(outside, "art.aseprite"), path.join(inside, "art.aseprite"));
    fs.symlinkSync(path.join(outside, "new.png"), path.join(inside, "dangling.png"));
    const send = await program(rules());
    for (const outputPath of ["folder/a.png", "dangling.png", "art.aseprite"]) {
      expect(await send("export_png", { outputPath: path.join(inside, outputPath) }), outputPath).toMatchObject({ error: { code: "PATH_NOT_ALLOWED" } });
    }
    expect(await send("open_sprite", { filePath: path.join(inside, "art.aseprite") })).toMatchObject({ error: { code: "PATH_NOT_ALLOWED" } });
    expect(fs.readdirSync(outside)).toEqual(["art.aseprite"]);
  });

  it("a read-only connection changes nothing, whatever it adds to the command", async () => {
    await start();
    const send = await program(rules({ readOnly: true }));
    const before = bridge.engine.revision;
    for (const [command, params] of [
      ["set_pixel", { x: 0, y: 0, color: "#FF0000FF" }], ["create_frame", {}], ["undo", {}], ["set_selection", { x: 0, y: 0, width: 2, height: 2 }], ["new_sprite", { width: 4, height: 4 }],
      ["export_png", { outputPath: path.join(inside, "a.png") }], ["render_animation_gif", { frameNumbers: [1], outputPath: path.join(inside, "a.gif") }],
    ] as const) {
      expect(await send(command, params, { access: { readOnly: false, folders: [base] } }), command).toMatchObject({ success: false, error: { code: "READ_ONLY" } });
    }
    expect(bridge.engine.revision).toBe(before);
    expect(fs.readdirSync(inside)).toEqual([]);
    for (const command of ["aseprite_status", "list_layers", "get_canvas"]) expect(await send(command), command).toMatchObject({ success: true });
    expect(await send("render_animation_gif", { frameNumbers: [1] })).toMatchObject({ success: true });
  });

  it("a program that states no rules paints but touches no file, and unknown commands stop here", async () => {
    await start();
    const send = await program();
    expect(await send("export_png", { outputPath: path.join(inside, "a.png") })).toMatchObject({ error: { code: "PATH_NOT_ALLOWED", message: expect.stringContaining("no folder is allowed") } });
    expect(await send("set_pixel", { x: 0, y: 0, color: "#FF0000FF" })).toMatchObject({ success: true });
    expect(await send("run_script", {})).toMatchObject({ error: { code: "UNKNOWN_COMMAND" } });
    for (const access of [null, { readOnly: "no", folders: [] }, { readOnly: false, folders: ["relative"] }, { readOnly: false, folders: inside }]) {
      const connection = await RawConnection.open(server.getPort());
      open.push(connection);
      expect(await connection.authenticate("client", TOKEN, clientIdentity({ access })), JSON.stringify(access)).toMatchObject({ event: "hello_rejected" });
    }
  });

  it.skipIf(process.platform === "win32")("a name longer than the disk allows is refused, and the daemon stays up", async () => {
    await start();
    const send = await program(rules());
    for (const command of ["export_png", "save_sprite_copy"]) {
      const file = path.join(inside, `${"n".repeat(300)}.png`);
      expect(await send(command, { [command === "export_png" ? "outputPath" : "filePath"]: file })).toMatchObject({ success: false, error: { code: "PATH_NOT_ALLOWED", message: expect.stringContaining("longer than this disk allows") } });
    }
    expect(await send("aseprite_status")).toMatchObject({ success: true });
  });

  it("hundreds of folders connect, and too many of them are explained before connecting", async () => {
    await start();
    const folders = Array.from({ length: 1001 }, (_, index) => path.join(inside, `folder-${index}-${"x".repeat(60)}`));
    for (const folder of folders) fs.mkdirSync(folder);
    const connect = async (count: number): Promise<SharedBridgeClient> => {
      vi.stubEnv("ASEPRITE_ALLOWED_PATHS", folders.slice(0, count).join(path.delimiter));
      const client = new SharedBridgeClient(new CommandDispatcher(), new BridgeState(), { host: "127.0.0.1", port: server.getPort(), token: TOKEN });
      await client.connect();
      return client;
    };
    try {
      for (const count of [65, 1000]) await (await connect(count)).close();
      await expect(connect(1001)).rejects.toThrow(/ASEPRITE_ALLOWED_PATHS has 1001 folders/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("the limits of the daemon hold for a program that asks for everything", async () => {
    await start({ readOnly: false, folders: [inside] });
    const send = await program(rules({ folders: [path.parse(base).root] }));
    expect(await send("export_png", { outputPath: path.join(outside, "a.png") })).toMatchObject({ error: { code: "PATH_NOT_ALLOWED" } });
    expect(await send("export_png", { outputPath: path.join(inside, "a.png") })).toMatchObject({ success: true });
    const narrow = await program(rules({ folders: [outside] }));
    expect(await narrow("export_png", { outputPath: path.join(outside, "a.png") })).toMatchObject({ error: { code: "PATH_NOT_ALLOWED" } });
    await bridge.stop();
    await server.close();
    await start({ readOnly: true, folders: null });
    expect(await (await program(rules()))("set_pixel", { x: 0, y: 0, color: "#FF0000FF" })).toMatchObject({ error: { code: "READ_ONLY" } });
  });

  it("reads the limits of the daemon from its environment, and a mistake closes the access", async () => {
    await start();
    expect(daemonAccessRules({})).toEqual({ readOnly: false, folders: null });
    expect(daemonAccessRules({ ASEPRITE_DAEMON_ALLOWED_PATHS: inside, ASEPRITE_DAEMON_READ_ONLY: "1" })).toEqual({ readOnly: true, folders: [inside] });
    expect(daemonAccessRules({ ASEPRITE_DAEMON_ALLOWED_PATHS: path.join(base, "missing") })).toEqual({ readOnly: true, folders: [] });
    expect(daemonAccessRules({ ASEPRITE_DAEMON_READ_ONLY: "maybe" })).toEqual({ readOnly: true, folders: [] });
  });
});

describe.skipIf(!linksAllowed)("exports of the MCP server through links that were already there", () => {
  let harness: TestHarness;
  let outside: string;
  beforeEach(async () => {
    harness = new TestHarness();
    await harness.setup();
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ase-outside-")));
    fs.writeFileSync(path.join(outside, "victim"), "private");
    await harness.callTool("new_sprite", { width: 4, height: 4 });
    fs.mkdirSync(harness.file("out"));
  });
  afterEach(async () => {
    await harness.teardown();
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it("export_engine_assets writes all of its files inside, or none", async () => {
    for (const [name, target] of [["art.tres", "victim"], ["art.engine.json", "victim"], ["art.tres", "new"], ["art.engine.json", "new"]]) {
      const link = path.join(harness.file("out"), name);
      fs.symlinkSync(path.join(outside, target), link);
      for (const overwrite of [true, false]) {
        const result = await harness.callTool("export_engine_assets", { outputDirectory: harness.file("out"), baseName: "art", overwrite });
        expect(result.isError, `${name} -> ${target}`).toBe(true);
      }
      expect(fs.readdirSync(harness.file("out"))).toEqual([name]);
      fs.rmSync(link);
    }
    expect(fs.readFileSync(path.join(outside, "victim"), "utf8")).toBe("private");
    expect(fs.readdirSync(outside)).toEqual(["victim"]);
    expect((await harness.callTool("export_engine_assets", { outputDirectory: harness.file("out"), baseName: "art" })).isError).toBeFalsy();
    expect(fs.readdirSync(harness.file("out")).sort()).toEqual(["art.engine.json", "art.tres", "art_spritesheet.png"]);
  });

  it("batch_export_sprites stops before opening anything when it could not come back to the active document", async () => {
    fs.mkdirSync(harness.file("in"));
    fs.writeFileSync(path.join(harness.file("in"), "art.aseprite"), "simulated");
    fs.writeFileSync(path.join(outside, "open.aseprite"), "simulated");
    await harness.dispatcher.send("open_sprite", { filePath: path.join(outside, "open.aseprite") });
    const result = await harness.callTool("batch_export_sprites", { inputDirectory: harness.file("in"), outputDirectory: harness.file("out") });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("could not be opened again");
    expect((await harness.dispatcher.send<{ filename: string }>("aseprite_status")).filename).toContain("open.aseprite");
  });

  it("batch_export_sprites creates no folder outside", async () => {
    fs.mkdirSync(path.join(harness.file("in"), "units"), { recursive: true });
    fs.writeFileSync(path.join(harness.file("in"), "units", "art.aseprite"), "simulated");
    for (const target of [outside, path.join(outside, "missing")]) {
      const link = path.join(harness.file("out"), "units");
      fs.symlinkSync(target, link);
      expect((await harness.callTool("batch_export_sprites", { inputDirectory: harness.file("in"), outputDirectory: harness.file("out") })).isError).toBe(true);
      fs.rmSync(link);
    }
    expect(fs.readdirSync(outside)).toEqual(["victim"]);
  });
});
