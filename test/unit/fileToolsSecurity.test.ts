// test/unit/fileToolsSecurity.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeMockFile } from "../../src/mock/mockFiles.js";
import { registerFileTools } from "../../src/mcp/tools/files.js";
import { answerFileCommand } from "../harness/fileEditor.js";

describe("File MCP Tools Security Seams (registerFileTools)", () => {
  let originalEnv: string | undefined;
  let originalProjectRoot: string | undefined;
  let createdDirs: string[] = [];
  let registeredTools: Map<string, { schema: any; handler: (params: any) => Promise<any> }>;
  let sentCommands: Array<{ command: string; params: any; timeoutMs?: number }>;
  let activeFilename: string;

  function makeTempDir(prefix = "mcp-tools-sec-"): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    const real = fs.realpathSync(dir);
    createdDirs.push(real);
    return real;
  }

  beforeEach(() => {
    originalEnv = process.env.ASEPRITE_ALLOWED_PATHS;
    originalProjectRoot = process.env.ASEPRITE_PROJECT_ROOT;
    registeredTools = new Map();
    sentCommands = [];
    activeFilename = "untitled.aseprite";

    const fakeServer: any = {
      tool: (name: string, _desc: string, schema: any, handler: any) => {
        registeredTools.set(name, { schema, handler });
      },
    };

    const fakeDispatcher: any = {
      send: async (command: string, params: any, timeoutMs?: number) => {
        sentCommands.push({ command, params, timeoutMs });
        if (command === "aseprite_status") {
          return { hasActiveSprite: true, filename: activeFilename, revision: 1 };
        }
        return answerFileCommand(command, params, { width: 8, height: 8, frames: 1, revision: 2 }) ?? { success: true, ...params, revision: 2 };
      },
    };

    const fakeStateTracker: any = {
      getRevision: () => 1,
    };

    registerFileTools(fakeServer, fakeDispatcher, fakeStateTracker);
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.ASEPRITE_ALLOWED_PATHS;
    } else {
      process.env.ASEPRITE_ALLOWED_PATHS = originalEnv;
    }
    if (originalProjectRoot === undefined) {
      delete process.env.ASEPRITE_PROJECT_ROOT;
    } else {
      process.env.ASEPRITE_PROJECT_ROOT = originalProjectRoot;
    }

    for (const dir of createdDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }
    createdDirs = [];
  });

  it("open_sprite rejects relative paths and paths outside allowed root without calling dispatcher.send", async () => {
    const allowedDir = makeTempDir("mcp-allowed-");
    const outsideDir = makeTempDir("mcp-outside-");
    process.env.ASEPRITE_ALLOWED_PATHS = allowedDir;

    const outsideFile = path.join(outsideDir, "sprite.aseprite");
    fs.writeFileSync(outsideFile, "fake-content");

    const openHandler = registeredTools.get("open_sprite")!.handler;

    // Relative path
    const relRes = await openHandler({ filePath: "relative.aseprite" });
    expect(relRes.isError).toBe(true);
    expect(sentCommands.find((c) => c.command === "open_sprite")).toBeUndefined();

    // Outside path
    const outRes = await openHandler({ filePath: outsideFile });
    expect(outRes.isError).toBe(true);
    expect(sentCommands.find((c) => c.command === "open_sprite")).toBeUndefined();
  });

  it("save_sprite_as and export_png resolve relative paths against the explicit project root", async () => {
    const allowedDir = makeTempDir("mcp-allowed-");
    process.env.ASEPRITE_ALLOWED_PATHS = allowedDir;
    process.env.ASEPRITE_PROJECT_ROOT = allowedDir;

    const saveAsHandler = registeredTools.get("save_sprite_as")!.handler;
    const exportHandler = registeredTools.get("export_png")!.handler;

    const saveRes = await saveAsHandler({ filePath: "out.aseprite", overwrite: false });
    expect(saveRes.isError).toBeUndefined();
    expect(fs.existsSync(path.join(allowedDir, "out.aseprite"))).toBe(true);

    const expRes = await exportHandler({ outputPath: "out.png", overwrite: false });
    expect(expRes.isError).toBeUndefined();
    expect(fs.readdirSync(allowedDir).sort()).toEqual(["out.aseprite", "out.png"]);
  });

  it("save_sprite rejects when active sprite has no filename or filename is outside root without sending save_sprite", async () => {
    const allowedDir = makeTempDir("mcp-allowed-");
    process.env.ASEPRITE_ALLOWED_PATHS = allowedDir;

    const saveHandler = registeredTools.get("save_sprite")!.handler;

    // Active sprite has empty filename
    activeFilename = "";
    const emptyRes = await saveHandler({});
    expect(emptyRes.isError).toBe(true);
    expect(sentCommands.find((c) => c.command === "save_sprite_copy")).toBeUndefined();

    // Active sprite has relative or outside filename
    activeFilename = "untitled.aseprite";
    const outsideRes = await saveHandler({});
    expect(outsideRes.isError).toBe(true);
    expect(sentCommands.find((c) => c.command === "save_sprite_copy")).toBeUndefined();
  });

  it("sends canonicalized paths to dispatcher when target resides inside allowed root", async () => {
    const allowedDir = makeTempDir("mcp-allowed-");
    process.env.ASEPRITE_ALLOWED_PATHS = allowedDir;

    const validAseFile = path.join(allowedDir, "drawing.aseprite");
    writeMockFile(validAseFile, { width: 8, height: 8, frames: 1 });
    const canonicalAse = fs.realpathSync(validAseFile);

    // 1. open_sprite
    const openHandler = registeredTools.get("open_sprite")!.handler;
    const openRes = await openHandler({ filePath: validAseFile });
    expect(openRes.isError).toBeUndefined();
    const openCmd = sentCommands.find((c) => c.command === "open_sprite");
    expect(openCmd).toBeDefined();
    expect(openCmd!.params.filePath).toBe(canonicalAse);

    // 2. save_sprite_as
    const validSaveTarget = path.join(allowedDir, "new_art.aseprite");
    const saveAsHandler = registeredTools.get("save_sprite_as")!.handler;
    const saveRes = await saveAsHandler({ filePath: validSaveTarget, overwrite: false });
    expect(saveRes.isError).toBeUndefined();
    const saveCmd = sentCommands.find((c) => c.command === "save_sprite_copy");
    expect(path.dirname(saveCmd!.params.filePath)).toBe(allowedDir);
    expect(sentCommands.find((c) => c.command === "mark_sprite_saved")!.params.filePath).toBe(validSaveTarget);

    // 3. export_png
    const validExportTarget = path.join(allowedDir, "output.png");
    const exportHandler = registeredTools.get("export_png")!.handler;
    const exportRes = await exportHandler({ outputPath: validExportTarget, scale: 2, overwrite: false });
    expect(exportRes.isError).toBeUndefined();
    const expCmd = sentCommands.find((c) => c.command === "export_png");
    expect(path.dirname(expCmd!.params.outputPath)).toBe(allowedDir);
    expect(expCmd!.params.scale).toBe(2);
    expect(JSON.parse(exportRes.content[0].text).outputPath).toBe(validExportTarget);

    // 4. save_sprite with valid active filename
    activeFilename = canonicalAse;
    const saveHandler = registeredTools.get("save_sprite")!.handler;
    const saveSpriteRes = await saveHandler({});
    expect(saveSpriteRes.isError).toBeUndefined();
    const saveSpriteCmd = sentCommands.filter((c) => c.command === "save_sprite_copy").at(-1);
    expect(saveSpriteCmd!.params.expectedFilePath).toBe(canonicalAse);
  });
});
