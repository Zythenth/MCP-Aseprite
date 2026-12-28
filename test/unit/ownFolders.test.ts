import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { refuseCommand } from "../../src/bridge/accessRules.js";
import { belongsToServer } from "../../src/security/ownFolders.js";
import { writeTextSafely } from "../../src/security/safeWrite.js";

let root: string;
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "own-folders-"))); });
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });

it("writes nothing in the folders of the server, even inside an allowed one", async () => {
  const kept = path.join(root, "Work", "approvals", "id", "shown.png");
  fs.mkdirSync(path.dirname(kept), { recursive: true });
  fs.writeFileSync(kept, "what a person sees");
  vi.stubEnv("ASEPRITE_MCP_WORK_DIR", path.join(root, "Work"));

  await expect(writeTextSafely({ path: kept, overwrite: true }, "x")).rejects.toMatchObject({ code: "SERVER_FOLDER" });
  expect(refuseCommand("export_png", { outputPath: kept }, { readOnly: false, folders: [root] })?.message).toMatch(/keeps its own records/);
  expect(fs.readFileSync(kept, "utf8")).toBe("what a person sees");

  const free = path.join(root, "Workshop.txt");
  await writeTextSafely({ path: free, overwrite: true }, "x");
  expect(fs.existsSync(free)).toBe(true);
});

it("knows its folders by any name that the disk accepts for them", () => {
  const home = path.join(os.homedir(), ".aseprite-mcp");
  expect(belongsToServer(path.join(home, "approvals", "x", "answer.json"), {})).toBe(true);
  expect(belongsToServer(path.join(home.toUpperCase(), "bridge-token"), {})).toBe(true);
  expect(belongsToServer(`${home}-notes.png`, {})).toBe(false);
  if (process.platform === "win32") return;
  fs.mkdirSync(path.join(root, "real"));
  fs.symlinkSync(path.join(root, "real"), path.join(root, "link"));
  expect(belongsToServer(path.join(root, "real", "x.png"), { ASEPRITE_MCP_WORK_DIR: path.join(root, "link") })).toBe(true);
});
