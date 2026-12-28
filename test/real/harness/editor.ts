/**
 * Starts a real Aseprite with the real Lua bridge, the real daemon and the real MCP server
 * over stdio. Nothing here is simulated. On Linux it runs under Xvfb, where the tests can also
 * send mouse and keyboard events and read the screen. On Windows and macOS it opens on the desktop.
 */
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { readLabel } from "../../harness/readLabel.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, "../../..");
export const ASEPRITE_BIN = process.env.ASEPRITE_BIN ?? "";
export const hasRealEditor = ASEPRITE_BIN !== "" && fs.existsSync(ASEPRITE_BIN);
/** Whether the tests can use the mouse and the keyboard, and see the screen. */
export const hasScreen = process.platform === "linux";
/** The shared computers with Windows and macOS are slower, and count as used the memory that a program already gave back. */
export const SLACK = process.platform === "linux" ? 1 : 3;

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface ToolResult {
  isError: boolean;
  json: any;
  text: string;
  images: Array<{ data: string; mimeType: string }>;
  ms: number;
}

export interface CelDump {
  frame: number;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  imageId: number;
  count: number;
  pixels: Array<[number, number, string | number]>;
}

export interface SpriteDump {
  width: number;
  height: number;
  colorMode: string;
  filename: string;
  isModified: boolean;
  layers: Array<{
    name: string; path: string; isGroup: boolean; isTilemap: boolean; isVisible: boolean;
    isEditable: boolean; opacity: number; blendMode: string; cels: CelDump[];
  }>;
  durations: number[];
  tags: Array<{ name: string; from: number; to: number; repeats: number }>;
  palette: string[];
}

export interface EditorOptions {
  /** Name of the folder of the extension. */
  extensionFolder?: string;
  /** Name of the user, in the path of the folder that has everything of the editor. */
  userName?: string;
  /** Another daemon, as when an old one is still running. */
  daemonPath?: string;
  /** Lua bridge under test; MCP_TEST_BRIDGE overrides the default to compare versions. */
  bridgePath?: string;
  env?: Record<string, string>;
  withServer?: boolean;
  /** Installs the packaged extension, with its own copy of the daemon, instead of the bridge script alone. */
  packaged?: boolean;
  port?: number;
  withDaemon?: boolean;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

let profileFolders: string[] | undefined;

/** Windows keeps the place of its folders relative to USERPROFILE, and Aseprite ends at once when they are not there. */
function makeUserFolder(home: string): void {
  if (process.platform !== "win32") return;
  profileFolders ??= [...execFileSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders"], { encoding: "utf8" }).matchAll(/%USERPROFILE%\\([^\r\n]+)/gi)].map(([, folder]) => folder.trim());
  for (const folder of ["AppData\\Local\\Temp", "AppData\\LocalLow", "AppData\\Roaming", "Desktop", "Documents", ...profileFolders]) fs.mkdirSync(path.join(home, folder), { recursive: true });
}

const sha1 = (value: string) => createHash("sha1").update(value).digest("hex");

/** Pixels of one cel as a "x,y" -> color map, in canvas coordinates. */
export function celPixels(sprite: SpriteDump, layer: string, frame = 1): Record<string, string | number> {
  const found = sprite.layers.find((item) => item.name === layer || item.path === layer);
  if (!found) throw new Error(`Layer '${layer}' not in dump: ${sprite.layers.map((l) => l.path).join(", ")}`);
  const cel = found.cels.find((item) => item.frame === frame);
  return Object.fromEntries((cel?.pixels ?? []).map(([x, y, color]) => [`${x},${y}`, color]));
}

export class RealEditor {
  public readonly home: string;
  public readonly workspace: string;
  public env: Record<string, string> = {};
  public port = 0;
  public aseprite!: ChildProcess;
  public daemon: ChildProcess | null = null;
  public client!: Client;
  private readonly probeDir: string;
  private readonly framebuffer: string;
  private xvfb!: ChildProcess;
  private readonly clients: Client[] = [];
  /** Clients that did not read the sprite since a script of the test ran in the editor. */
  private readonly outdated = new Set<Client>();
  /** Reads the sprite before a call, when the test may have changed it: tools refuse to change what was not read. */
  public readsFirst = true;
  private probeCount = 0;
  private readonly dumpSource = fs.readFileSync(path.join(HERE, "dump.lua"), "utf8");

  private constructor(private readonly options: EditorOptions) {
    this.home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `ase-real-home-${options.userName ?? ""}`)));
    this.workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "ase-real-work-")));
    makeUserFolder(this.home);
    this.probeDir = path.join(this.home, "probe");
    this.framebuffer = path.join(this.home, "fb");
  }

  /** Where the editor of this test keeps its preferences and extensions. */
  private get config(): string {
    return path.join(this.home, process.platform === "win32" && this.options.userName ? "AppData/Roaming/Aseprite" : ".config/aseprite");
  }

  public static async start(options: EditorOptions = {}): Promise<RealEditor> {
    if (!hasRealEditor) throw new Error("ASEPRITE_BIN must point to a real Aseprite executable.");
    const editor = new RealEditor(options);
    try {
      await editor.boot();
      return editor;
    } catch (error) {
      await editor.stop();
      throw error;
    }
  }

  private installExtensions(): void {
    const { config } = this;
    const bridge = path.join(config, "extensions", this.options.extensionFolder ?? "bridge");
    const probe = path.join(config, "extensions/probe");
    for (const directory of [bridge, probe, this.probeDir, this.framebuffer]) fs.mkdirSync(directory, { recursive: true });
    if (this.options.packaged) {
      execFileSync("python3", ["-I", "-m", "zipfile", "-e", path.join(REPO, "dist/aseprite-mcp-bridge.aseprite-extension"), bridge]);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO, "extension/package.json"), "utf8"));
    const script = path.basename(manifest.contributes.scripts[0].path);
    fs.copyFileSync(this.options.bridgePath ?? process.env.MCP_TEST_BRIDGE ?? path.join(REPO, "lua/aseprite-bridge.lua"), path.join(bridge, script));
    fs.writeFileSync(path.join(bridge, "package.json"), JSON.stringify(manifest));
    fs.copyFileSync(path.join(HERE, "probe/package.json"), path.join(probe, "package.json"));
    fs.writeFileSync(
      path.join(probe, "probe.lua"),
      fs.readFileSync(path.join(HERE, "probe/probe.lua"), "utf8").replace("@PROBE_DIR@", this.probeDir.replaceAll("\\", "/"))
    );
    // The editor stores script permissions under the SHA-1 of the script path.
    const trusted = [[bridge, script], [probe, "probe.lua"]].flatMap(([folder, file]) => ["/", "/./", ...(path.sep === "\\" ? ["\\", "\\.\\", "\\./"] : [])].map((between) => `${folder}${between}${file}`));
    trusted.push("internal");
    fs.writeFileSync(
      path.join(config, "aseprite.ini"),
      `[script_access]\n${trusted.map((entry) => `${sha1(entry)} = 31`).join("\n")}\n[updater]\nis_active = 0\n[general]\nshow_home = 0\n`
    );
  }

  private async startDisplay(): Promise<string> {
    const xvfb = spawn(
      "Xvfb",
      // Without -noreset it starts again when the last program leaves, and takes with it the one that is arriving.
      ["-displayfd", "3", "-screen", "0", "1280x800x24", "-nolisten", "tcp", "-noreset", "-fbdir", this.framebuffer],
      { stdio: ["ignore", "ignore", "ignore", "pipe"] }
    );
    this.xvfb = xvfb;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Xvfb did not start")), 10_000);
      xvfb.once("error", reject);
      (xvfb.stdio[3] as NodeJS.ReadableStream).once("data", (data: Buffer) => {
        clearTimeout(timer);
        resolve(`:${data.toString().trim()}`);
      });
    });
  }

  private async boot(): Promise<void> {
    this.installExtensions();
    const display = hasScreen ? await this.startDisplay() : "";
    this.port = this.options.port ?? await freePort();
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([name, value]) => value !== undefined && !/^(ASEPRITE_|https?_proxy$)/i.test(name))
    ) as Record<string, string>;
    this.env = {
      ...inherited,
      HOME: this.home,
      USERPROFILE: this.home,
      XDG_CONFIG_HOME: path.join(this.home, ".config"),
      ASEPRITE_USER_FOLDER: this.config,
      APPDATA: path.dirname(this.config),
      ...(process.platform === "win32" && this.options.userName ? { TEMP: path.join(this.home, "AppData/Local/Temp"), TMP: path.join(this.home, "AppData/Local/Temp") } : {}),
      ...(display ? { DISPLAY: display } : {}),
      ASEPRITE_PORT: String(this.port),
      ASEPRITE_ALLOWED_PATHS: this.workspace,
      ASEPRITE_PROJECT_ROOT: this.workspace,
      // Painting in steps has its own tests. The other ones prepare their sprites at once.
      ASEPRITE_PAINTING_STEPS: "off",
      ASEPRITE_TOOLSETS: "all",
      ...this.options.env,
    };
    if (this.options.withDaemon !== false) await this.startDaemon();
    this.startAseprite();
    if (this.options.withServer !== false) {
      this.client = await this.connectClient();
      await this.waitConnected();
    }
  }

  public async startDaemon(): Promise<void> {
    const log = fs.openSync(path.join(this.home, "daemon.log"), "a");
    this.daemon = spawn(process.execPath, [this.options.daemonPath ?? path.join(REPO, "dist/bridge/daemon.js")], { env: this.env, stdio: ["ignore", log, log] });
    for (let attempt = 0; attempt < 100; attempt++) {
      const open = await new Promise<boolean>((resolve) => {
        const socket = net.connect(this.port, "127.0.0.1", () => { socket.destroy(); resolve(true); });
        socket.once("error", () => resolve(false));
      });
      if (this.daemon.exitCode !== null) throw new Error(`The daemon of the test ended, and another program may have its port:\n${this.daemonLog()}`);
      if (open) return;
      await sleep(50);
    }
    throw new Error(`Daemon did not open its port:\n${this.daemonLog()}`);
  }

  /** Rules of the MCP servers that these tests start. */
  public get access(): { readOnly: boolean; folders: string[] } {
    return { readOnly: false, folders: [this.workspace] };
  }

  /** Access token that the programs of this test home share. */
  public get token(): string {
    return fs.readFileSync(path.join(this.home, ".aseprite-mcp/bridge-token"), "utf8").trim();
  }

  public startAseprite(): void {
    const log = fs.openSync(path.join(this.home, "aseprite.log"), "a");
    this.aseprite = spawn(ASEPRITE_BIN, [], { env: this.env, stdio: ["ignore", log, log] });
  }

  public daemonLog(): string {
    try { return fs.readFileSync(path.join(this.home, "daemon.log"), "utf8"); } catch { return ""; }
  }

  public get isAlive(): boolean {
    return this.aseprite.exitCode === null && this.aseprite.signalCode === null;
  }

  /** Opens another MCP server process, as a second conversation would. */
  public async connectClient(env: Record<string, string> = {}): Promise<Client> {
    const client = new Client({ name: "real-editor-tests", version: "1.0.0" });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [path.join(REPO, "dist/index.js")],
      env: { ...this.env, ...env },
      stderr: "ignore",
    }));
    this.clients.push(client);
    return client;
  }

  public async waitConnected(client = this.client, timeoutMs = 25_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const status = await this.call("aseprite_status", {}, client);
      if (status.json?.connected) return;
      if (Date.now() > deadline) throw new Error(`Bridge did not connect: ${status.text}\n${this.daemonLog()}\n${await this.describe()}`);
      await sleep(100);
    }
  }

  /** Runs an action and tells, with the time of each one, what the extension did to connect meanwhile. */
  public async watchConnection(action: () => Promise<void>): Promise<string> {
    const since = Date.now();
    const steps: string[] = [];
    // The values are kept aside, so that writing them calls the function that takes note.
    await this.lua(`local state, kept, watched = _G.__ASEPRITE_MCP_BRIDGE, {}, { statusText = "", reconnectTimer = "next try in ", reconnectTries = "tries ", connectionGeneration = "connection " }
      probeSteps = {}
      for key in pairs(watched) do kept[key] = rawget(state, key) rawset(state, key, nil) end
      setmetatable(state, { __index = kept, __newindex = function(own, key, value)
        if not watched[key] then return rawset(own, key, value) end
        kept[key] = value
        if value ~= nil then table.insert(probeSteps, watched[key] .. (type(value) == "userdata" and value.interval or tostring(value))) end
      end })`);
    const read = async (): Promise<void> => {
      const said = await this.lua("local said = table.concat(probeSteps, \"; \") probeSteps = {} return said");
      if (said) steps.push(`${Date.now() - since} ms: ${said}`);
    };
    let over = false;
    const done = action().finally(() => { over = true; });
    while (!over) { await read(); await sleep(50); }
    await done;
    await read();
    await this.lua("local state = _G.__ASEPRITE_MCP_BRIDGE local kept = getmetatable(state).__index setmetatable(state, nil) for key, value in pairs(kept) do state[key] = value end");
    return steps.join("\n");
  }

  /** What is known about an editor that did not connect. */
  private async describe(): Promise<string> {
    const attempt = async (action: () => string | Promise<string>): Promise<string> => { try { return await action(); } catch (error) { return String(error); } };
    const files = (folder: string): string => fs.readdirSync(folder, { recursive: true }).map(String).filter((name) => !name.includes("node_modules")).slice(0, 40).join(", ");
    return [
      `Editor: ${this.isAlive ? "running" : `ended (${this.aseprite.exitCode ?? this.aseprite.signalCode})`}`,
      `Scripts: ${await attempt(async () => `answered ${await this.lua("return tostring(app.version) .. ' ' .. app.fs.userConfigPath", 3000)}`)}`,
      `User folder: ${await attempt(() => files(this.config))}`,
      `Output: ${await attempt(() => fs.readFileSync(path.join(this.home, "aseprite.log"), "utf8").slice(-2000))}`,
      ...(this.isAlive ? [] : [`Other ways to start it:\n${await attempt(() => this.tryOtherWays())}`]),
      ...(process.platform === "win32" ? [`Screen: ${await attempt(() => this.smallScreen())}`] : []),
    ].join("\n");
  }

  private static ways: Promise<string> | undefined;

  /** Starts an editor that ended by itself in other ways, once for each file of tests, to tell what it does not accept. */
  private tryOtherWays(): Promise<string> {
    return RealEditor.ways ??= (async () => {
      const usual = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined)) as Record<string, string>;
      const changed = Object.keys(this.env).filter((name) => this.env[name] !== usual[name]);
      const without = (name: string): Record<string, string> => {
        const { [name]: _, ...rest } = this.env;
        return usual[name] === undefined ? rest : { ...rest, [name]: usual[name] };
      };
      const attempt = (action: () => string): string => { try { return action(); } catch (error) { return String(error).slice(0, 500); } };
      const start = (name: string, env: Record<string, string>, args: string[] = [], cwd = process.cwd()) => {
        const since = Date.now(), way = { name, output: "", ended: "", child: spawn(ASEPRITE_BIN, args, { env, cwd, stdio: ["ignore", "pipe", "pipe"] }) };
        for (const stream of [way.child.stdout!, way.child.stderr!]) stream.on("data", (data) => { way.output = `${way.output}${data}`.slice(-600); });
        way.child.once("error", (error) => { way.ended = String(error); });
        way.child.once("exit", (code, signal) => { way.ended = `ended (${code ?? signal}) after ${Date.now() - since} ms`; });
        return way;
      };
      type Way = ReturnType<typeof start>;
      const finish = async (ways: Way[], ms: number): Promise<string[]> => {
        for (const deadline = Date.now() + ms; Date.now() < deadline && ways.some(({ ended }) => !ended);) await sleep(50);
        const results = ways.map(({ name, ended, output }) => `- ${name}: ${ended || `running after ${ms} ms`} ${output}`);
        for (const { child } of ways) child.kill("SIGKILL");
        return results;
      };
      // Alone, because every editor writes the same log from the start.
      const results = await finish([start("the same again, telling more", this.env, ["--verbose"])], 5000);
      for (const file of fs.readdirSync(this.config).filter((entry) => /\.(log|dmp)$/i.test(entry))) results.push(`${file}: ${attempt(() => /dmp$/i.test(file) ? `${fs.statSync(path.join(this.config, file)).size} bytes` : fs.readFileSync(path.join(this.config, file), "utf8").slice(-3000))}`);
      results.push(...await finish([
        start("with the environment of the computer", usual), start("from the folder of the program", this.env, [], path.dirname(ASEPRITE_BIN)),
        ...changed.map((name) => start(`without ${name}`, without(name))),
      ], 6000));
      if (process.platform === "win32") {
        results.push(`Windows says: ${attempt(() => execFileSync("powershell", ["-NoProfile", "-Command", "Get-WinEvent -MaxEvents 6 -FilterHashtable @{LogName='Application'; Level=1,2,3} | ForEach-Object { $_.ProviderName + ': ' + $_.Message.Substring(0, [Math]::Min(500, $_.Message.Length)) }"], { encoding: "utf8", timeout: 8000 }))}`);
      }
      return results.join("\n");
    })();
  }

  /** The desktop of Windows in a few shades of gray, as a PNG in base64 that fits in a log. */
  private smallScreen(): string {
    const file = path.join(this.home, "screen.png");
    execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Drawing, System.Windows.Forms; $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $image = New-Object Drawing.Bitmap $area.Width, $area.Height; [Drawing.Graphics]::FromImage($image).CopyFromScreen(0, 0, 0, 0, $area.Size); $image.Save('${file}')`]);
    const { width, height, data } = PNG.sync.read(fs.readFileSync(file));
    const small = new PNG({ width: width >> 1, height: height >> 1 });
    for (let y = 0; y < small.height; y++) for (let x = 0; x < small.width; x++) {
      const from = (y * 2 * width + x * 2) * 4, to = (y * small.width + x) * 4;
      small.data.fill(Math.round((data[from] + data[from + 1] + data[from + 2]) / 3 / 51) * 51, to, to + 3);
      small.data[to + 3] = 255;
    }
    return PNG.sync.write(small, { colorType: 0 }).toString("base64");
  }

  public async call(name: string, args: Record<string, unknown> = {}, client = this.client): Promise<ToolResult> {
    if (this.outdated.delete(client) && this.readsFirst) await client.callTool({ name: "aseprite_status", arguments: {} });
    const startedAt = performance.now();
    const raw: any = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
    const text = raw.content.filter((item: any) => item.type === "text").map((item: any) => item.text).join("\n");
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    const images = raw.content.filter((item: any) => item.type === "image");
    // The number of a result is only in its picture.
    if (json?.intervention && images.length > 0) json.intervention.resultId = readLabel(images[0].data);
    return {
      isError: Boolean(raw.isError),
      json,
      text,
      images,
      ms: performance.now() - startedAt,
    };
  }

  /** Calls a tool and fails the test when it reports an error. */
  public async ok(name: string, args: Record<string, unknown> = {}, client = this.client): Promise<any> {
    const result = await this.call(name, args, client);
    if (result.isError) throw new Error(`${name} failed: ${result.text}`);
    return result.json;
  }

  /** Runs Lua inside the editor, outside the bridge. */
  public async lua(code: string, timeoutMs = 15_000): Promise<string> {
    for (const client of this.clients) this.outdated.add(client);
    const output = path.join(this.probeDir, "out.txt");
    fs.rmSync(output, { force: true });
    fs.writeFileSync(path.join(this.probeDir, "cmd.tmp"), `-- ${++this.probeCount}\n${code}`);
    // Windows does not replace or remove a file that the editor is reading at this moment.
    const patiently = async (action: () => void): Promise<void> => {
      for (let attempt = 1; ; attempt++) {
        try { return action(); } catch (error) { if (attempt === 50) throw error; }
        await sleep(5);
      }
    };
    await patiently(() => fs.renameSync(path.join(this.probeDir, "cmd.tmp"), path.join(this.probeDir, "cmd.lua")));
    const deadline = Date.now() + timeoutMs;
    while (!fs.existsSync(output)) {
      if (!this.isAlive) throw new Error("Aseprite is no longer running");
      if (Date.now() > deadline) throw new Error("Probe timed out");
      await sleep(5);
    }
    // Another editor, started later, would do it again.
    await patiently(() => fs.rmSync(path.join(this.probeDir, "cmd.lua"), { force: true }));
    const text = fs.readFileSync(output, "utf8");
    const split = text.indexOf("\n");
    if (text.slice(0, split) !== "OK") throw new Error(`Probe error: ${text.slice(split + 1)}`);
    return text.slice(split + 1);
  }

  /** Current state of a sprite in the live editor. */
  public async sprite(expression = "app.sprite"): Promise<SpriteDump> {
    return JSON.parse(await this.lua(`${this.dumpSource}\nreturn describeSprite(${expression})`));
  }

  /** Undo and redo steps available in the active sprite. */
  public async history(): Promise<{ undo: number; redo: number }> {
    const [undo, redo] = (await this.lua("local h=app.sprite.undoHistory return h.undoSteps..','..h.redoSteps")).split(",").map(Number);
    return { undo, redo };
  }

  /** Opens a saved file in a separate process that never saw the live document. */
  public readFile(file: string): SpriteDump {
    const script = path.join(this.home, "read-file.lua");
    if (!fs.existsSync(script)) {
      fs.writeFileSync(script, `${this.dumpSource}\nlocal s=app.open(app.params["f"])\nif not s then print("CANNOT_OPEN") return end\nlocal o=io.open(app.params["o"],"wb") o:write(describeSprite(s)) o:close()`);
    }
    const reader = path.join(this.home, "reader");
    fs.mkdirSync(reader, { recursive: true });
    makeUserFolder(reader);
    const answer = path.join(reader, `answer-${++this.probeCount}.json`);
    const output = execFileSync(ASEPRITE_BIN, ["-b", "--script-param", `f=${file}`, "--script-param", `o=${answer}`, "--script", script], {
      env: { ...process.env, HOME: reader, USERPROFILE: reader, XDG_CONFIG_HOME: reader, ASEPRITE_USER_FOLDER: path.join(reader, "aseprite") },
      encoding: "utf8",
    });
    if (!fs.existsSync(answer)) throw new Error(`File cannot be read back: ${output.slice(0, 200)}`);
    try { return JSON.parse(fs.readFileSync(answer, "utf8")); } finally { fs.rmSync(answer, { force: true }); }
  }

  /** Writes a copy of the live sprite and reads that copy in another process. */
  public async onDisk(expression = "app.sprite"): Promise<SpriteDump> {
    const file = path.join(this.home, `copy-${++this.probeCount}.aseprite`);
    await this.lua(`${expression}:saveCopyAs(${JSON.stringify(file)})`);
    try { return this.readFile(file); } finally { fs.rmSync(file, { force: true }); }
  }

  /** Sends real mouse and keyboard events. */
  public input(...commands: string[]): void {
    execFileSync("python3", ["-I", path.join(HERE, "input.py"), this.env.DISPLAY, ...commands]);
  }

  /** Raw screen content (BGRX), read straight from the framebuffer. */
  public screen(): { width: number; height: number; stride: number; data: Buffer } {
    const raw = fs.readFileSync(path.join(this.framebuffer, "Xvfb_screen0"));
    const width = raw.readUInt32BE(16);
    const height = raw.readUInt32BE(20);
    const stride = raw.readUInt32BE(48);
    const offset = raw.readUInt32BE(0) + raw.readUInt32BE(76) * 12;
    return { width, height, stride, data: raw.subarray(offset, offset + stride * height) };
  }

  public saveScreen(file: string): void {
    const { width, height, stride, data } = this.screen();
    const png = new PNG({ width, height });
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const source = y * stride + x * 4;
        const target = (y * width + x) * 4;
        png.data[target] = data[source + 2];
        png.data[target + 1] = data[source + 1];
        png.data[target + 2] = data[source];
        png.data[target + 3] = 255;
      }
    }
    fs.writeFileSync(file, PNG.sync.write(png));
  }

  /** Holds the editor in the middle of whatever it does, as a computer without a moment to spare, until it is let go. */
  public hold(held: boolean): void {
    if (process.platform !== "win32") { this.aseprite.kill(held ? "SIGSTOP" : "SIGCONT"); return; }
    const action = held ? "NtSuspendProcess" : "NtResumeProcess";
    execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -Namespace Held -Name Editor -MemberDefinition '[DllImport(\"ntdll.dll\")] public static extern int ${action}(IntPtr process);'; exit [Held.Editor]::${action}((Get-Process -Id ${this.aseprite.pid}).Handle)`]);
  }

  /** Resident memory of a process in megabytes. */
  public memoryOf({ pid }: { pid?: number }): number {
    if (process.platform === "win32") {
      return Number(execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).WorkingSet64`], { encoding: "utf8" })) / 1024 / 1024;
    }
    return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" })) / 1024;
  }

  public async stop(): Promise<void> {
    for (const client of this.clients) await client.close().catch(() => undefined);
    for (const child of [this.aseprite, this.daemon, this.xvfb]) {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
    // A daemon that a server started is nobody's child, and Windows does not remove the folder where it runs.
    if (process.platform === "win32") {
      try { execFileSync("powershell", ["-NoProfile", "-Command", `Get-NetTCPConnection -State Listen -LocalPort ${this.port} | Where-Object { $_.OwningProcess -ne ${process.pid} } | ForEach-Object { Stop-Process -Force -Id $_.OwningProcess }`], { stdio: "ignore" }); } catch { /* there is none */ }
    }
    // The daemon that the packaged extension starts is nobody's child, and runs from this folder.
    if (this.options.packaged) {
      try {
        if (process.platform !== "win32") execFileSync("pkill", ["-KILL", "-f", `${this.home}/`]);
        else execFileSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(this.home)}*' } | ForEach-Object { Stop-Process -Force -Id $_.ProcessId }`]);
      } catch { /* there is none */ }
    }
    await sleep(50);
    // They may still be writing.
    for (const directory of [this.home, this.workspace]) fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
