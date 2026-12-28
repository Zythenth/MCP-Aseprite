/** Where the work in progress of each sprite is kept. The whole path, with the editor, is in test/real/work.real.test.ts. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeState } from "../../src/bridge/state.js";
import { ApprovalState } from "../../src/mcp/approvalState.js";
import { DocumentWork, workFolder } from "../../src/mcp/documentWork.js";

const HERO = "/art/hero.aseprite";
const image = () => ({ width: 2, height: 1, data: new Uint8Array([1, 2, 3, 255, 9, 9, 9, 128]) });
const reference = {
  canonicalPath: "/art/walk.png", basename: "walk.png", sizeBytes: 10, mimeType: "image/png" as const, width: 1, height: 1, hasAlpha: false,
  detectedPalette: [], evidenceHash: "a".repeat(64), recordedAt: "2026-01-01T00:00:00.000Z",
};

describe("the work in progress of each sprite", () => {
  let folder: string;
  let state: BridgeState;
  beforeEach(() => {
    folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "work-")), "work");
    state = new BridgeState();
  });
  afterEach(() => { vi.useRealTimers(); fs.rmSync(path.dirname(folder), { recursive: true, force: true }); });

  const activate = (target: BridgeState, documentId: string | null, filename = HERO, open?: string[]): void => {
    target.setConnected(true, "127.0.0.1");
    target.setDocument(documentId, 1, { filename, width: 2, height: 1, colorMode: "rgb", layersCount: 1, framesCount: 1, activeLayer: "Layer 1", activeFrame: 1 }, open);
  };
  const checkpoint = (work: DocumentWork, label = "one"): void => {
    work.reviews.addCheckpoint({ label, revision: 1, frameNumber: 1, image: image() });
    work.save();
  };
  const labels = (work: DocumentWork): string[] => work.reviews.listCheckpoints().map(({ label }) => label);
  /** Makes the folders look as if another server had written them. Without `pid`, one that ended. */
  const abandon = (pid = spawnSync(process.execPath, ["-e", ""]).pid, age = 0): string[] => fs.readdirSync(folder).map((name) => {
    const abandoned = path.join(folder, name.replace(/\.\d+-/, `.${pid}-`));
    fs.renameSync(path.join(folder, name), abandoned);
    const time = new Date(Date.now() - age);
    fs.utimesSync(path.join(abandoned, "work.json"), time, time);
    return abandoned;
  });
  const restarted = (documentId: string, filename = HERO): DocumentWork => {
    const next = new BridgeState();
    const work = new DocumentWork(next, folder);
    activate(next, documentId, filename);
    return work;
  };

  it("is separate for each sprite, and a reference loaded before any sprite goes to the first one", () => {
    const work = new DocumentWork(state, folder);
    work.workflow.registerLoadedReference(reference);
    activate(state, "doc-a");
    expect(work.workflow.getLoadedReferences()).toHaveLength(1);
    checkpoint(work);
    activate(state, "doc-b", "/art/other.aseprite");
    expect(work.workflow.getLoadedReferences()).toHaveLength(0);
    expect(labels(work)).toEqual([]);
    activate(state, "doc-a");
    expect(labels(work)).toEqual(["one"]);
  });

  it("a dropped connection takes nothing away", () => {
    const work = new DocumentWork(state, null);
    activate(state, "doc-a");
    checkpoint(work);
    state.setConnected(false);
    expect(labels(work)).toEqual([]);
    activate(state, "doc-a");
    expect(labels(work)).toEqual(["one"]);
  });

  it("comes back from the disk with its images, to the same sprite or to its file, and only from a server that ended", () => {
    activate(state, "doc-a");
    checkpoint(new DocumentWork(state, folder));
    abandon(process.ppid);
    const beside = restarted("doc-a");
    expect(labels(beside), "its server is still running").toEqual([]);
    vi.setSystemTime(Date.now() + 25_000);
    expect(labels(beside), "it was another program with the same number").toEqual(["one"]);
    vi.useRealTimers();

    abandon();
    const work = restarted("doc-a");
    expect(labels(work)).toEqual(["one"]);
    expect(work.reviews.getCheckpoint(work.reviews.listCheckpoints()[0].id)!.image).toEqual(image());
    expect(fs.readdirSync(folder), "the new server is the owner now").toHaveLength(1);

    abandon();
    expect(labels(restarted("doc-z", "/art/other.aseprite"))).toEqual([]);
    expect(labels(restarted("doc-z", HERO)), "the same file, in an editor that was restarted").toEqual(["one"]);
  });

  it("never goes to an unsaved sprite with the same name", () => {
    activate(state, "doc-a", "Sprite-0001");
    checkpoint(new DocumentWork(state, folder));
    abandon();
    expect(labels(restarted("doc-z", "Sprite-0001"))).toEqual([]);
  });

  it("a copy of the file that is open beside the first one does not take its work", () => {
    const work = new DocumentWork(state, folder);
    activate(state, "doc-a");
    checkpoint(work);
    activate(state, "doc-b", HERO, ["doc-a", "doc-b"]);
    expect(labels(work)).toEqual([]);
    activate(state, "doc-c", HERO, ["doc-c"]);
    expect(labels(work), "closed and opened again").toEqual(["one"]);
  });

  it("another program that got the number of the server does not hide the work", () => {
    activate(state, "doc-a");
    checkpoint(new DocumentWork(state, folder));
    abandon(process.ppid, 60_000);
    expect(labels(restarted("doc-a"))).toEqual(["one"]);
  });

  it("a new name goes to the disk at once, without another tool call", () => {
    const work = new DocumentWork(state, folder);
    activate(state, "doc-a", "Sprite-0001");
    checkpoint(work);
    activate(state, "doc-a", HERO);
    abandon();
    expect(labels(restarted("doc-z", HERO))).toEqual(["one"]);
  });

  it("each image is written once, and leaves the disk with what used it", () => {
    const work = new DocumentWork(state, folder);
    activate(state, "doc-a");
    checkpoint(work);
    const [name] = fs.readdirSync(folder);
    const files = (): string[] => fs.readdirSync(path.join(folder, name));
    const [first] = files().filter((file) => file.endsWith(".png"));
    fs.utimesSync(path.join(folder, name, first), 1, 1);
    checkpoint(work, "two");
    expect(files()).toHaveLength(3);
    expect(fs.statSync(path.join(folder, name, first)).mtimeMs).toBe(1000);
    work.reviews.deleteCheckpoint(work.reviews.listCheckpoints().find(({ label }) => label === "one")!.id);
    work.save();
    expect(files()).toHaveLength(2);
    expect(files()).not.toContain(first);
    work.reviews.deleteCheckpoint(work.reviews.listCheckpoints()[0].id);
    work.save();
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  it("a folder that another server took is written again with every image", () => {
    const work = new DocumentWork(state, folder);
    activate(state, "doc-a");
    checkpoint(work);
    abandon();
    checkpoint(work, "two");
    const own = fs.readdirSync(folder).find((name) => name.includes(`.${process.pid}-`))!;
    expect(fs.readdirSync(path.join(folder, own)).filter((name) => name.endsWith(".png"))).toHaveLength(2);
  });

  it("only the images of the work that is taken are read", () => {
    activate(state, "doc-a");
    checkpoint(new DocumentWork(state, folder));
    const [abandoned] = abandon();
    for (const name of fs.readdirSync(abandoned)) if (name.endsWith(".png")) fs.writeFileSync(path.join(abandoned, name), "damaged");
    const warned = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(labels(restarted("doc-z", "/art/other.aseprite"))).toEqual([]);
    expect(warned.mock.calls.flat().join(" ")).not.toContain("cannot be read");
    warned.mockRestore();
  });

  it("a sprite closed without a file is let go, and so are the oldest closed ones, which come back from the disk", () => {
    const work = new DocumentWork(state, folder);
    activate(state, "doc-new", "Sprite-0001");
    checkpoint(work);
    for (let number = 0; number < 12; number++) {
      activate(state, `doc-${number}`, `/art/${number}.aseprite`, [`doc-${number}`]);
      checkpoint(work, String(number));
    }
    expect(fs.readdirSync(folder)).toHaveLength(12);
    expect((work as any).works.size).toBe(11);
    activate(state, "doc-again", "/art/0.aseprite", ["doc-again"]);
    expect(labels(work)).toEqual(["0"]);
  });

  it("a tool keeps to the sprite it read, also when the user goes to another one meanwhile", () => {
    let ofCall: string | null = null;
    const work = new DocumentWork(state, null, () => ofCall);
    activate(state, "doc-a");
    checkpoint(work);
    ofCall = "doc-a";
    state.setDocument("doc-b", 9, { ...state.getActiveSprite()!, filename: "/art/other.aseprite" });
    expect(labels(work)).toEqual(["one"]);
    expect(work.workflow.getRevision()).toBe(1);
    ofCall = null;
    expect(labels(work)).toEqual([]);
    expect(work.workflow.getRevision()).toBe(9);
  });

  it("damaged, foreign and old work is left out without stopping anything", () => {
    activate(state, "doc-a");
    checkpoint(new DocumentWork(state, folder));
    const [abandoned] = abandon();
    const file = path.join(abandoned, "work.json");
    const content = fs.readFileSync(file, "utf8");
    const changed = (change: object): string => JSON.stringify({ ...JSON.parse(content), ...change });
    for (const bad of [
      "{", "null", "{}", content.replace('"format":1', '"format":99'), content.replace(/"\$png":"[^"]+"/, '"$png":"../../secret.png"'), content.replace(/"\$png":"[^"]+"/, '"$png":"0000000000000000.png"'),
      changed({ reviews: 5 }), changed({ livePainting: { run: { title: "x" }, snapshots: null } }), changed({ workflow: undefined }),
    ]) {
      fs.writeFileSync(file, bad);
      const work = restarted("doc-a");
      expect(labels(work), bad.slice(0, 20)).toEqual([]);
      expect(work.livePainting.getSummary()).toBeNull();
      checkpoint(work, "two");
      expect(labels(work)).toEqual(["two"]);
      for (const name of fs.readdirSync(folder)) if (path.join(folder, name) !== abandoned) fs.rmSync(path.join(folder, name), { recursive: true });
    }
    fs.writeFileSync(file, content);
    fs.writeFileSync(path.join(folder, "notes.txt"), "mine");
    fs.utimesSync(file, 1, 1);
    expect(labels(restarted("doc-a"))).toEqual([]);
    expect(fs.readdirSync(folder)).toEqual(["notes.txt"]);
  });

  it("a folder that cannot be written does not stop a tool", () => {
    fs.writeFileSync(folder, "a file where the folder should be");
    const work = new DocumentWork(state, folder);
    activate(state, "doc-a");
    checkpoint(work);
    expect(labels(work)).toEqual(["one"]);
    expect(work.problem()).toContain("would not survive a restart");
  });

  it("the folder can be changed or switched off", () => {
    expect(workFolder({})).toBe(path.join(os.homedir(), ".aseprite-mcp", "work"));
    expect(workFolder({ ASEPRITE_MCP_WORK_DIR: "/tmp/elsewhere" })).toBe(path.resolve("/tmp/elsewhere"));
    expect(workFolder({ ASEPRITE_MCP_WORK_DIR: "" })).toBeNull();
  });
});

it("a human approval is for one sprite, even when another one is at the same revision", () => {
  const approvals = new ApprovalState();
  const { approvalId } = approvals.record({ decision: "approved", feedback: "", revision: 3, documentId: "doc-a" });
  expect(() => approvals.validate(approvalId, "doc-b", 3)).toThrow("stale");
  expect(() => approvals.validate(approvalId, "doc-a", 4)).toThrow("stale");
  expect(approvals.validate(approvalId, "doc-a", 3)).toMatchObject({ approvalId });
});
