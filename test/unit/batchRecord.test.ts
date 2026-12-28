import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { registerBatchExportTools } from "../../src/mcp/tools/batchExport.js";
import { BatchRecord } from "../../src/export/batchRecord.js";
import { writeMockFile } from "../../src/mock/mockFiles.js";

let root: string, exported: string[], cutAt: number;
const environment = { ...process.env };
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "batch-")));
  for (const name of ["in", "out", "records"]) fs.mkdirSync(path.join(root, name));
  for (let number = 0; number < 30; number++) writeMockFile(path.join(root, "in", `art${String(number).padStart(2, "0")}.aseprite`), { width: 8, height: 8, frames: 1 });
  process.env.ASEPRITE_ALLOWED_PATHS = process.env.ASEPRITE_PROJECT_ROOT = root;
  exported = [];
  cutAt = Infinity;
});
afterEach(() => { process.env = { ...environment }; fs.rmSync(root, { recursive: true, force: true }); });

/** A server that has just started, with the records that the one before left. */
async function batch(args: object = {}): Promise<any> {
  let handler: any;
  const dispatcher = { send: async (_: string, params: any) => {
    if (exported.length >= cutAt) throw new Error("the editor is gone");
    exported.push(path.basename(params.filePath));
    writeMockFile(params.outputPath, { width: 8, height: 8, frames: 1 });
    return { width: 8, height: 8, frames: 1 };
  } };
  registerBatchExportTools({ tool: (...all: any[]) => { handler = all.at(-1); } } as any, dispatcher as any, path.join(root, "records"));
  const result = await handler({ inputDirectory: "in", outputDirectory: "out", format: "png", scales: [1], spacing: 0, overwrite: false, ...args });
  return JSON.parse(result.content[0].text);
}
const files = (): string[] => fs.readdirSync(path.join(root, "out"));

it("goes on from where it was cut, and neither repeats nor skips a file", async () => {
  for (const cut of [4, 5, 17, 23]) {
    cutAt = cut;
    expect((await batch()).error).toContain(`${cut} of 30 files are done`);
  }
  cutAt = Infinity;
  expect(await batch()).toMatchObject({ success: true, alreadyDone: 23 });
  expect(exported.length).toBe(30);
  expect(new Set(exported).size).toBe(30);
  expect(files()).toHaveLength(30);
  expect(await batch(), "when the answer was lost").toMatchObject({ success: true, alreadyDone: 30 });
  expect(exported.length).toBe(30);
});

it("does all of it again when asked to overwrite, and also that goes on after a cut", async () => {
  await batch();
  cutAt = 30 + 12;
  expect((await batch({ overwrite: true })).success).toBe(false);
  cutAt = Infinity;
  expect(await batch({ overwrite: true })).toMatchObject({ success: true, alreadyDone: 12 });
  expect(exported.length).toBe(60);
});

it("takes no file for its own when it changed, or when its source did", async () => {
  cutAt = 3;
  await batch();
  cutAt = Infinity;
  fs.writeFileSync(path.join(root, "out/art01.png"), "of a person");
  expect((await batch()).error).toMatch(/Refusing to overwrite 1 .*art01\.png/s);
  fs.rmSync(path.join(root, "out/art01.png"));
  writeMockFile(path.join(root, "in/art02.aseprite"), { width: 9, height: 9, frames: 1 });
  expect((await batch()).error).toMatch(/Refusing to overwrite 1 .*art02\.png/s);
  expect(fs.readFileSync(path.join(root, "out/art00.png"))).toBeTruthy();
});

it("ignores a line that was cut, and a file that was written down and never appeared", () => {
  const folder = path.join(root, "records"), output = path.join(root, "out/a.png");
  new BatchRecord(folder, "job").add({ output, source: "s", sourceHash: "h", hash: "x", frames: 1 });
  const [file] = fs.readdirSync(folder);
  fs.appendFileSync(path.join(folder, file), '{"finished":tr');
  const again = new BatchRecord(folder, "job");
  expect([again.complete, again.done(output, "h")]).toEqual([false, null]);
  again.finish();
  expect(new BatchRecord(folder, "job").complete).toBe(true);
  expect(new BatchRecord(folder, "other job").complete).toBe(false);
});
