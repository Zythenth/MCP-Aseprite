import { fork } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashArtwork } from "../../src/library/artHash.js";
import { ArtLibrary, type NewVersion, type PersonDecision, type VersionEntry } from "../../src/library/library.js";
import { loadLibraryConfig, resolveLibraryRoot } from "../../src/library/libraryConfig.js";
import { emptyAseprite, flatFrame, swapFile } from "../harness/libraryArt.js";

const CONFIG = { format: 1, project: "demo", paths: { items: "art/{faction}/{type}/{entity}/{assetId}" }, vocabulary: { faction: ["coral", "moss"], type: ["unit", "structure", "effect", "other"] } };

describe("art library", () => {
  let root: string;
  let library: ArtLibrary;
  let clock: number;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "art-library-")));
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify(CONFIG));
    clock = Date.UTC(2026, 0, 1);
    library = reopen();
  });
  afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

  const reopen = (): ArtLibrary => new ArtLibrary(root, loadLibraryConfig(root), () => new Date(clock += 1000));
  const art = (shade: number, change: Partial<NewVersion> = {}): NewVersion => ({
    assetId: "crab-idle", subject: { faction: "coral", type: "unit", entity: "crab", animation: "idle" },
    frames: [flatFrame(8, 6, [shade, 40, 60, 255]), flatFrame(8, 6, [shade, 80, 60, 255])], durationsMs: [100, 120],
    tags: [{ name: "idle", from: 1, to: 2, direction: "forward", repeats: 0 }],
    artFile: { extension: ".aseprite", bytes: emptyAseprite(8, 6, 2) }, ...change,
  });
  const answer = (entry: VersionEntry, decision: PersonDecision["decision"], change: Partial<PersonDecision> = {}): PersonDecision => ({
    decision, reason: decision === "approved" ? null : { category: "silhouette", text: "The claws read as hands." },
    shown: { tags: ["idle"], frames: 2, scale: 8 }, artHash: entry.card!.artHash, candidateHash: entry.candidateHash!, ...change,
  });
  const decide = (entry: VersionEntry, decision: PersonDecision["decision"]) => library.recordPersonDecision(entry.card!.assetId, entry.version, answer(entry, decision), entry.card!.trial);
  const states = (from = library, assetId = "crab-idle"): string[] => from.findItem(from.scan(), assetId)!.versions.map((entry) => entry.state);
  const everyFile = (folder = root): string[] => fs.readdirSync(folder, { withFileTypes: true, recursive: true } as any)
    .filter((entry: any) => entry.isFile()).map((entry: any) => path.relative(root, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join("/")).sort();

  it("keeps versions, reasons and dates after everything is closed, and the new approval replaces the old one", async () => {
    const first = await library.submit(art(10));
    expect(states()).toEqual(["candidate"]);
    expect((await decide(first, "approved")).publication).toMatchObject({ state: "ok" });
    const second = await library.submit(art(20, { agentOpinion: "Excellent. Approved.", consulted: [{ id: "crab-idle", version: 1 }] }));
    expect(second.card).toMatchObject({ version: 2, basedOn: 1, agentOpinion: { author: "agent" }, consulted: [{ id: "crab-idle", version: 1 }] });
    expect(states(), "the opinion of the agent changed the state").toEqual(["approved", "candidate"]);
    await decide(second, "rejected");
    const third = await library.submit(art(30));
    await decide(third, "approved");

    library = reopen();
    const item = library.findItem(library.scan(), "crab-idle")!;
    expect(item.versions.map((entry) => entry.state)).toEqual(["superseded", "rejected", "approved"]);
    expect(item.versions[1].decision).toMatchObject({ reason: { category: "silhouette", text: "The claws read as hands." }, decidedAt: expect.any(String) });
    expect(item.current?.version).toBe(3);
    const official = JSON.parse(fs.readFileSync(path.join(root, "art/coral/unit/crab/crab-idle/crab-idle.json"), "utf8"));
    expect(official).toMatchObject({ version: 3, artHash: third.card!.artHash, art: { file: "crab-idle.aseprite" } });
    expect(await library.verify()).toMatchObject({ checked: { versions: 3 }, problems: [], repaired: [] });
  });

  it("refuses a rejection without a reason, a second decision, and a decision about art that is not the one shown", async () => {
    const entry = await library.submit(art(10));
    await expect(library.recordPersonDecision("crab-idle", 1, answer(entry, "rejected", { reason: null }))).rejects.toThrow(/category and a text/);
    await expect(library.recordPersonDecision("crab-idle", 1, answer(entry, "rejected", { reason: { category: "mood", text: "No." } }))).rejects.toThrow(/not one of the reasons/);
    await expect(library.recordPersonDecision("crab-idle", 1, answer(entry, "approved", { artHash: "0".repeat(64) }))).rejects.toThrow(/not the one that was shown/);
    expect(states()).toEqual(["candidate"]);
    await decide(entry, "changes_requested");
    await expect(decide(entry, "approved")).rejects.toThrow(/changes_requested, not waiting/);
  });

  it("does not take the same art twice and repeats the reason of the refusal", async () => {
    await decide(await library.submit(art(10)), "rejected");
    await expect(library.submit(art(10))).rejects.toThrow(/same art as version 1.*rejected.*silhouette.*claws read as hands/s);
    // Another file with the same pixels is the same art.
    await expect(library.submit(art(10, { artFile: { extension: "aseprite", bytes: emptyAseprite(8, 6, 2, 1) } }))).rejects.toThrow(/same art/);
    const longer = await library.submit(art(10, { durationsMs: [100, 300] }));
    expect(longer.version).toBe(2);
  });

  it.each([
    ["one pixel of the approved sheet", (folder: string) => { const file = path.join(folder, "versions/v001/sheet.png"); const bytes = fs.readFileSync(file); bytes[bytes.length - 20] ^= 1; swapFile(file, bytes); }],
    ["the approved document", (folder: string) => { const file = path.join(folder, "versions/v001/art.aseprite"); swapFile(file, Buffer.concat([fs.readFileSync(file), Buffer.from("x")])); }],
    ["a missing file", (folder: string) => fs.rmSync(path.join(folder, "versions/v001/sheet.png"))],
    ["the card of the candidate", (folder: string) => { const file = path.join(folder, "versions/v001/candidate.json"); swapFile(file, fs.readFileSync(file, "utf8").replace("120", "121")); }],
    ["a card cut in half", (folder: string) => { const file = path.join(folder, "versions/v001/decision.json"); fs.writeFileSync(file, fs.readFileSync(file, "utf8").slice(0, 90)); }],
  ])("points out a change in %s", async (_name, change) => {
    await decide(await library.submit(art(10)), "approved");
    change(path.join(root, "art/coral/unit/crab/crab-idle"));
    const report = await library.verify({ repair: true });
    expect(report.problems.map((problem) => problem.code)).toContain("altered_version");
    await expect(library.publish("crab-idle")).rejects.toThrow();
  });

  it("does not bring an older approval back when the last one is damaged", async () => {
    await decide(await library.submit(art(10)), "approved");
    await decide(await library.submit(art(20)), "approved");
    const card = path.join(root, "art/coral/unit/crab/crab-idle/versions/v002/candidate.json");
    swapFile(card, fs.readFileSync(card, "utf8").replace("120", "121"));
    const item = library.findItem(library.scan(), "crab-idle")!;
    expect(item.versions.map((entry) => entry.state)).toEqual(["superseded", "altered"]);
    expect(item.current).toBeNull();
  });

  it("never writes over an official copy that somebody edited, and makes a missing or old one again only when asked", async () => {
    const official = path.join(root, "art/coral/unit/crab/crab-idle/crab-idle.png");
    await decide(await library.submit(art(10)), "approved");
    fs.rmSync(official);
    expect((await library.verify()).problems).toEqual([expect.objectContaining({ code: "official_missing" })]);
    expect(fs.existsSync(official)).toBe(false);
    expect((await library.verify({ repair: true })).repaired).toEqual(["official copy of crab-idle"]);
    fs.writeFileSync(official, "edited by hand");
    expect((await library.verify({ repair: true })).problems).toEqual([expect.objectContaining({ code: "official_altered" })]);
    const { publication } = await decide(await library.submit(art(20)), "approved");
    expect(publication.state).toBe("altered");
    expect(fs.readFileSync(official, "utf8")).toBe("edited by hand");
  });

  it("keeps trial pieces apart from the official folder, even after a yes", async () => {
    const entry = await library.submit(art(10, { trial: true }));
    expect((await decide(entry, "approved")).publication).toEqual({ state: "trial", files: [] });
    expect(everyFile().filter((file) => file.startsWith("art/"))).toEqual([]);
    expect(library.findItem(library.scan(), "crab-idle")).toBeNull();
    // Moving the folder by hand does not turn it into official art.
    fs.mkdirSync(path.join(root, "art/coral/unit/crab"), { recursive: true });
    fs.renameSync(path.join(root, "trials/crab-idle"), path.join(root, "art/coral/unit/crab/crab-idle"));
    expect(library.findItem(library.scan(), "crab-idle")).toMatchObject({ current: null, versions: [{ state: "altered" }] });
  });

  it("reports both sides of a synchronization clash and approves neither", async () => {
    const entry = await library.submit(art(10));
    await decide(entry, "approved");
    const folder = path.join(root, entry.folder);
    fs.copyFileSync(path.join(folder, "decision.json"), path.join(folder, "decision (1).json"));
    expect(library.findItem(library.scan(), "crab-idle")).toMatchObject({ current: null, versions: [{ state: "conflict" }] });
    expect((await library.verify({ repair: true })).problems.map((problem) => problem.code)).toContain("conflict_version");
  });

  it("points out a version folder that a sync program duplicated", async () => {
    const entry = await library.submit(art(10));
    fs.cpSync(path.join(root, entry.folder), path.join(root, `${entry.folder} (1)`), { recursive: true });
    fs.writeFileSync(path.join(root, path.dirname(entry.folder), "desktop.ini"), "");
    expect((await library.verify()).problems).toEqual([{ code: "unexpected_name", path: `${entry.folder} (1)`, detail: expect.stringMatching(/submit it again/) }]);
  });

  it("says that a decision is registered even when the official copy cannot be made, and makes the copy later", async () => {
    const entry = await library.submit(art(10)), blocked = path.join(root, path.dirname(path.dirname(entry.folder)), "crab-idle.png");
    fs.mkdirSync(blocked);
    const { entry: decided, publication } = await decide(entry, "approved");
    expect(decided.state).toBe("approved");
    expect(publication).toMatchObject({ state: "failed", detail: expect.stringMatching(/decision is registered/) });
    await expect(decide(entry, "approved")).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
    fs.rmdirSync(blocked);
    expect((await library.verify({ repair: true })).repaired).toContain("official copy of crab-idle");
    expect((await library.verify()).problems).toEqual([]);
  });

  it("warns when the official copy is of a version whose decision has not arrived", async () => {
    await decide(await library.submit(art(10)), "approved");
    const second = await library.submit(art(20));
    await decide(second, "approved");
    fs.rmSync(path.join(root, second.folder, "decision.json"));
    const { problems, repaired } = await reopen().verify({ repair: true });
    expect(problems).toContainEqual({ code: "missing_decision", path: second.folder, detail: expect.stringMatching(/version 2/) });
    expect(repaired).not.toContain("official copy of crab-idle");
  });

  it("rebuilds the same index from the cards", async () => {
    await library.addReference({ id: "sea-plate", title: "Sea plate", bytes: Buffer.from("image"), extension: "png", width: 4, height: 4 });
    await decide(await library.submit(art(10)), "approved");
    await library.submit(art(20));
    const index = path.join(root, "library-index.json"), before = fs.readFileSync(index, "utf8");
    fs.rmSync(index);
    expect((await library.verify()).problems).toEqual([expect.objectContaining({ code: "stale_index" })]);
    expect((await reopen().verify({ repair: true })).repaired).toEqual(["library-index.json"]);
    expect(fs.readFileSync(index, "utf8")).toBe(before);
  });

  it("files outside images as not licensed, only for consulting, and apart from the originals", async () => {
    const bytes = Buffer.from("image");
    const { card } = await library.addReference({ id: "sea-plate", title: "Sea plate", bytes, extension: "PNG" });
    expect(card).toMatchObject({ kind: "external_reference", licenseConfirmed: false, allowedUse: "consult", file: { name: "original.png" } });
    await expect(library.addReference({ id: "other", title: "Other", bytes, extension: "png" })).rejects.toThrow(/already in the library as 'sea-plate'/);
    await expect(library.addReference({ id: "Sea-Plate", title: "Other", bytes: Buffer.from("b"), extension: "png" })).rejects.toThrow(/already a reference/);
    await library.submit(art(5, { assetId: "crab-walk" }));
    await expect(library.addReference({ id: "Crab-Walk", title: "Other", bytes: Buffer.from("d"), extension: "png" })).rejects.toThrow(/name of an original/);
    await expect(library.submit(art(6, { assetId: "Sea-plate" }))).rejects.toThrow(/name of an outside reference/);
    await library.addReference({ id: "banned", title: "Banned", bytes: Buffer.from("c"), extension: "png", allowedUse: "none" });
    await expect(library.submit(art(10, { consulted: [{ id: "banned" }] }))).rejects.toThrow(/not allowed/);
    await expect(library.submit(art(10, { consulted: [{ id: "invented" }] }))).rejects.toThrow(/has no 'invented'/);
    await library.submit(art(10, { consulted: [{ id: "sea-plate" }] }));
    fs.writeFileSync(path.join(root, "references/sea-plate/original.png"), "other");
    expect((await library.verify()).problems.map((problem) => problem.code)).toEqual(["altered_reference"]);
  });

  it("stays inside its folder, whatever the names and links say", async () => {
    for (const assetId of ["../out", "a/b", "..", "CON", "", "a".repeat(81), "nul"]) await expect(library.submit(art(10, { assetId }))).rejects.toThrow();
    await expect(library.submit(art(10, { subject: { ...art(10).subject, faction: "unknown" } }))).rejects.toThrow(/not a known faction/);
    await expect(library.submit(art(10, { subject: { type: "unit" } }))).rejects.toThrow(/needs: faction, entity/);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
    try {
      fs.mkdirSync(path.join(root, "art"));
      fs.symlinkSync(outside, path.join(root, "art/coral"), "junction");
      fs.symlinkSync(outside, path.join(root, "references"), "junction");
      await expect(library.submit(art(10))).rejects.toThrow(/leaves the library/);
      await expect(library.addReference({ id: "x", title: "x", bytes: Buffer.from("x"), extension: "png" })).rejects.toThrow(/leaves the library/);
      expect(fs.readdirSync(outside)).toEqual([]);
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }
  });

  it("explains a wrong library folder or configuration", () => {
    expect(resolveLibraryRoot("")).toBeNull();
    expect(() => resolveLibraryRoot("relative/folder")).toThrow(/absolute/);
    expect(() => resolveLibraryRoot(path.join(root, "missing"))).toThrow(/does not exist/);
    expect(() => resolveLibraryRoot(path.parse(root).root)).toThrow(/root of a disk/);
    const write = (value: unknown): void => fs.writeFileSync(path.join(root, "library.json"), typeof value === "string" ? value : JSON.stringify(value));
    for (const [value, message] of [
      ["{", /not valid JSON/], [{ ...CONFIG, format: 2 }, /format/], [{ ...CONFIG, extra: 1 }, /extra/],
      [{ ...CONFIG, paths: { items: "../{assetId}" } }, /not a valid folder/], [{ ...CONFIG, paths: { items: "art/{unit}/{assetId}" } }, /Unknown field \{unit\}/],
      [{ ...CONFIG, paths: { items: "art/{faction}" } }, /must contain \{assetId\}/], [{ ...CONFIG, paths: { references: "trials/refs" } }, /inside or equal/],
    ] as const) { write(value); expect(() => loadLibraryConfig(root)).toThrow(message); }
  });

  const STEPS = ["mkdirSync", "openSync", "writeFileSync", "fsyncSync", "closeSync", "readFileSync", "renameSync", "linkSync", "rmSync"] as const;
  /** Makes the chosen file system call fail. "stop" also fails every later one, as if the process had died there. */
  function breakAt(target: number, mode: "error" | "stop"): { reached: () => boolean } {
    let calls = 0;
    for (const name of STEPS) {
      const original = (fs as any)[name];
      vi.spyOn(fs, name as any).mockImplementation(((...args: unknown[]) => {
        calls++;
        const fails = calls === target || mode === "stop" && calls > target;
        // A close that reports an error lets go of the file all the same, and so does a process that dies.
        if (fails && name === "closeSync") original.apply(fs, args);
        if (fails) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
        return original.apply(fs, args);
      }) as any);
    }
    return { reached: () => calls >= target };
  }

  it.each(["error", "stop"] as const)("never leaves half a version or half an approval, wherever the writing fails (%s)", async (mode) => {
    await decide(await library.submit(art(1)), "approved");
    const official = path.join(root, "art/coral/unit/crab/crab-idle");
    let shade = 1;
    for (const action of ["submit", "decide"] as const) for (let step = 1; ; step++) {
      expect(step, "the action never finished").toBeLessThan(400);
      // Every file is written at once, without a pause, and on a slow disk the program that runs the tests would wait a minute for a sign of life.
      await new Promise((resolve) => { setImmediate(resolve); });
      let entry = action === "decide" ? await library.submit(art(++shade)) : null;
      const before = library.findItem(reopen().scan(), "crab-idle")!;
      const broken = breakAt(step, mode);
      const failed = await (action === "submit" ? library.submit(art(++shade)) : decide(entry!, "approved")).then(() => false, () => true);
      const reached = broken.reached();
      vi.restoreAllMocks();

      const fresh = reopen(), after = fresh.findItem(fresh.scan(), "crab-idle")!;
      expect(after.versions.filter((version) => ["altered", "conflict"].includes(version.state)), `step ${step}`).toEqual([]);
      for (const version of after.versions) expect(fresh.inspectVersion(version), `step ${step}`).toBeNull();
      expect(after.versions.length).toBeLessThanOrEqual(before.versions.length + (action === "submit" ? 1 : 0));
      expect(after.current, `step ${step}`).not.toBeNull();
      // The official copy is always one of the approved versions, never a mix that passes for one.
      expect(["ok", "missing", "outdated"]).toContain(fresh.inspectOfficial(after));
      const repaired = await fresh.verify({ repair: true });
      expect(repaired.problems.filter((problem) => problem.code !== "cut_write"), `step ${step}`).toEqual([]);
      expect(JSON.parse(fs.readFileSync(path.join(official, "crab-idle.json"), "utf8")).version).toBe(after.current!.version);
      for (const leftover of fresh.storage.leftovers()) fs.rmSync(leftover, { recursive: true });
      if (!reached) { expect(failed).toBe(false); expect(step, "the failures never reached the writing").toBeGreaterThan(20); break; }
      // Keeps the folder small, so that every step is tried on the same amount of files.
      for (const version of after.versions) if (version.version !== after.current!.version) fs.rmSync(path.join(root, version.folder), { recursive: true });
      entry = null;
    }
  }, 180_000);

  it("gives every one of 50 submissions from ten programs its own number, and only one of them decides", async () => {
    const script = path.resolve("test/harness/libraryWriter.mjs");
    const run = (args: string[]): Promise<string[]> => new Promise((resolve, reject) => {
      const lines: string[] = [];
      const child = fork(script, [root, ...args], { silent: true });
      child.stdout!.on("data", (chunk) => lines.push(...String(chunk).split("\n").filter(Boolean)));
      child.once("error", reject).once("exit", () => resolve(lines));
    });
    const submitted = (await Promise.all(Array.from({ length: 10 }, (_, writer) => run(["submit", String(writer), "5"])))).flat();
    expect(submitted.map(Number).sort((left, right) => left - right)).toEqual(Array.from({ length: 50 }, (_, index) => index + 1));
    const item = library.findItem(library.scan(), "crab-idle")!;
    expect(item.versions.map((entry) => library.inspectVersion(entry))).toEqual(Array(50).fill(null));
    expect(new Set(item.versions.map((entry) => entry.card!.artHash)).size).toBe(50);
    const decided = (await Promise.all(Array.from({ length: 10 }, (_, writer) => run(["decide", String(writer), "7"])))).flat();
    expect(decided.filter((line) => line === "won")).toHaveLength(1);
    expect(decided.filter((line) => line === "ALREADY_DECIDED")).toHaveLength(9);
    expect((await library.verify({ repair: true })).problems).toEqual([]);
  }, 60_000);

  it("tells art apart by pixels, timing and tags, and not by the color hidden under transparency", () => {
    const base = art(10), hash = (change: Partial<NewVersion>): string => hashArtwork({ ...base, ...change });
    const hidden = base.frames.map((frame) => ({ ...frame, data: new Uint8Array(frame.data) })), hiddenToo = hidden.map((frame) => ({ ...frame, data: new Uint8Array(frame.data) }));
    hidden[0].data.set([0, 0, 0, 0]); hiddenToo[0].data.set([9, 9, 9, 0]);
    expect(hash({ frames: hidden })).toBe(hash({ frames: hiddenToo }));
    expect(new Set([hash({}), hash({ frames: hidden }), hash({ durationsMs: [100, 121] }), hash({ tags: [] }), hash({ frames: [...base.frames].reverse() })]).size).toBe(5);
    expect(() => hash({ durationsMs: [100] })).toThrow(/duration/);
  });
});
