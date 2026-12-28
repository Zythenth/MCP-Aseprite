import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bridgeTokenPath, ensureBridgeToken, readBridgeToken, rotateBridgeToken } from "../../src/bridge/token.js";

describe("access token file", () => {
  let home: string;
  const mode = (file: string) => fs.statSync(file).mode & 0o777;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "ase-token-"));
    vi.spyOn(os, "homedir").mockReturnValue(home);
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    vi.stubEnv("ASEPRITE_BRIDGE_TOKEN", "");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("is created once, is long and random, and leaves nothing else behind", () => {
    expect(readBridgeToken()).toBeUndefined();
    const token = ensureBridgeToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(ensureBridgeToken()).toBe(token);
    expect(fs.readdirSync(path.dirname(bridgeTokenPath()))).toEqual(["bridge-token"]);
    rotateBridgeToken();
    expect(readBridgeToken()).not.toBe(token);
    expect(fs.readdirSync(path.dirname(bridgeTokenPath()))).toEqual(["bridge-token"]);
  });

  it.skipIf(process.platform === "win32")("only the user can read it, and an open one is closed again", () => {
    ensureBridgeToken();
    expect(mode(bridgeTokenPath())).toBe(0o600);
    expect(mode(path.dirname(bridgeTokenPath()))).toBe(0o700);
    fs.chmodSync(bridgeTokenPath(), 0o644);
    readBridgeToken();
    expect(mode(bridgeTokenPath())).toBe(0o600);
  });

  it("ASEPRITE_BRIDGE_TOKEN replaces it", () => {
    vi.stubEnv("ASEPRITE_BRIDGE_TOKEN", "chosen-by-the-user-0123456789");
    expect(ensureBridgeToken()).toBe("chosen-by-the-user-0123456789");
    expect(fs.existsSync(bridgeTokenPath())).toBe(false);
  });

  it("a damaged file is explained and never replaced on its own", () => {
    ensureBridgeToken();
    for (const content of ["", "short", "with spaces in the middle of it"]) {
      fs.writeFileSync(bridgeTokenPath(), content);
      expect(() => ensureBridgeToken()).toThrow(/is not valid.*--rotate/);
      expect(fs.readFileSync(bridgeTokenPath(), "utf8")).toBe(content);
    }
  });

  it("programs that start together agree on one token, and the installer never prints it", async () => {
    const script = path.resolve("dist/bridge/setupToken.js");
    const env = { ...process.env, HOME: home, USERPROFILE: home, ASEPRITE_BRIDGE_TOKEN: "" };
    const probe = `import("${new URL(`file://${path.resolve("dist/bridge/token.js")}`)}").then((m) => console.log(m.ensureBridgeToken()))`;
    const runs = await Promise.all(Array.from({ length: 6 }, () => promisify(execFile)(process.execPath, ["-e", probe], { env })));
    const tokens = new Set(runs.map(({ stdout }) => stdout.trim()));
    expect(tokens.size).toBe(1);
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [script], { env });
    expect(stdout).toContain(path.join(".aseprite-mcp", "bridge-token"));
    expect(stdout + stderr).not.toContain([...tokens][0]);
    expect(readBridgeToken()).toBe([...tokens][0]);
  });
});
