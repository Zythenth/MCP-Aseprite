import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { refuseCommand } from "../../src/bridge/accessRules.js";
import { ArtLibrary } from "../../src/library/library.js";
import { belongsToLibrary } from "../../src/library/ownership.js";
import { writeTextSafely } from "../../src/security/safeWrite.js";
import { emptyAseprite, flatFrame } from "../harness/libraryArt.js";

describe("files that only the art library writes", () => {
  let root: string;
  let version: string;

  beforeEach(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "art-owner-")));
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { references: "library/references", standards: "library/standards", trials: "library/trials", index: "library/index.json", items: "art/{type}/{assetId}" } }));
    const library = new ArtLibrary(root);
    const entry = await library.submit({ assetId: "crab", subject: { type: "unit" }, frames: [flatFrame(8, 8, [9, 9, 9, 255])], durationsMs: [100], tags: [], artFile: { extension: "aseprite", bytes: emptyAseprite(8, 8, 1) } });
    await library.recordPersonDecision("crab", 1, { decision: "approved", shown: { tags: [], frames: 1, scale: 8 }, artHash: entry.card!.artHash, candidateHash: entry.candidateHash! });
    version = path.join(root, entry.folder);
    for (const folder of ["docs/versions/old", "sketches", "library/references", "art/unit"]) fs.mkdirSync(path.join(root, folder), { recursive: true });
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const kept = (): string[] => [
    ...["art.aseprite", "sheet.png", "decision.png", "extra.png"].map((name) => path.join(version, name)),
    ...["art/unit/crab/crab.aseprite", "art/unit/crab/new.png", "art/unit/crab/versions/new.png", "library.json", "library/index.json", "library/references/plate.png", "LIBRARY/References/plate.png"].map((name) => path.join(root, name)),
  ];
  const free = (): string[] => ["docs/chart.png", "docs/versions/chart.png", "sketches/crab.aseprite", "crab.png", "art/unit/draft.png", "library/notes.png"].map((name) => path.join(root, name));

  it("tells what the library keeps from the work beside it", () => {
    expect(kept().filter((file) => !belongsToLibrary(file))).toEqual([]);
    expect(free().filter(belongsToLibrary)).toEqual([]);
  });

  it("refuses them in the server and in the daemon, and says what to do", async () => {
    const before = fs.readFileSync(path.join(version, "art.aseprite"));
    for (const file of kept()) await expect(writeTextSafely({ path: file, overwrite: true }, "x"), file).rejects.toMatchObject({ code: "ART_LIBRARY", message: expect.stringMatching(/library_submit/) });
    expect(fs.readFileSync(path.join(version, "art.aseprite"))).toEqual(before);
    const refusal = (command: string, field: string, file: string) => refuseCommand(command, { [field]: file }, { readOnly: false, folders: [root] })?.message ?? null;
    expect(refusal("save_sprite_copy", "filePath", path.join(version, ".mcp-0011223344556677.tmp.aseprite"))).toMatch(/library_submit/);
    expect(refusal("export_png", "outputPath", path.join(version, "sheet.png"))).toMatch(/library_submit/);
    expect(refusal("save_sprite_copy", "filePath", path.join(root, "sketches", "crab.aseprite"))).toBeNull();
    // Looking at approved art is what it is there for.
    expect(refusal("open_sprite", "filePath", path.join(version, "art.aseprite"))).toBeNull();
  });

  it("still knows a frozen version when library.json has a mistake, and ignores the library.json of other programs", () => {
    fs.writeFileSync(path.join(root, "library.json"), "{");
    expect(belongsToLibrary(path.join(version, "art.aseprite"))).toBe(true);
    const other = path.join(root, "sketches");
    fs.writeFileSync(path.join(other, "library.json"), JSON.stringify({ name: "Some board library", version: "1.0.0" }));
    fs.mkdirSync(path.join(other, "references"));
    expect(belongsToLibrary(path.join(other, "references", "a.png"))).toBe(false);
  });

  it("leaves the files of a version read-only", () => {
    for (const name of ["art.aseprite", "sheet.png", "candidate.json"]) expect(fs.statSync(path.join(version, name)).mode & 0o222, name).toBe(0);
  });
});
