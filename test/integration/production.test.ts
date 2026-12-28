import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ArtLibrary } from "../../src/library/library.js";
import { ABANDONED_AFTER_MS, ArtProduction } from "../../src/library/production.js";
import { listWaiting } from "../../src/library/decisions.js";
import { emptyAseprite, flatFrame } from "../harness/libraryArt.js";

const ENTITIES = ["crab", "shrimp", "snail", "urchin", "whelk"];
const pieces = (count: number) => Array.from({ length: count }, (_, index) => ({ assetId: `piece-${String(index).padStart(3, "0")}`, subject: { faction: ["coral", "moss", "kelp"][index % 3], type: "unit", entity: ENTITIES[index % 5] } }));

let root: string, folder: string, clock: number;
beforeEach(() => {
  clock = Date.parse("2030-01-01T00:00:00Z");
  folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "production-")));
  root = path.join(folder, "library");
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{faction}/{entity}/{assetId}" } }));
});
afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }); });

const now = (): Date => new Date(clock);
const open = (): { library: ArtLibrary; production: ArtProduction } => { const library = new ArtLibrary(root, undefined, now); return { library, production: new ArtProduction(library, now) }; };
const submit = (library: ArtLibrary, { assetId, subject }: { assetId: string; subject: object }, shade: number) => library.submit({ assetId, subject, frames: [flatFrame(8, 8, [shade, 40, 60, 255])], durationsMs: [100], tags: [], artFile: { extension: "aseprite", bytes: emptyAseprite(8, 8, 1) } });
const decide = async (library: ArtLibrary, assetId: string, decision: "approved" | "rejected" | "changes_requested", text = ""): Promise<void> => {
  const entry = library.findItem(library.scan(), assetId)!.versions.at(-1)!;
  await library.recordPersonDecision(assetId, entry.version, { decision, reason: decision === "approved" ? null : { category: "palette", text }, shown: { tags: [], frames: 1, scale: 4 }, artHash: entry.card!.artHash, candidateHash: entry.candidateHash! });
};

describe("a long list of pieces", () => {
  it("neither repeats nor skips one of 200 pieces, with two agents killed at random moments", async () => {
    const list = path.join(folder, "list.json"), log = path.join(folder, "log.jsonl"), worker = path.resolve("test/harness/productionWorker.mjs");
    fs.writeFileSync(list, JSON.stringify(pieces(200)));
    fs.writeFileSync(log, "");
    let seed = 20301, cuts = 0;
    const random = (limit: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * limit); };
    const run = async (name: string): Promise<void> => {
      for (;;) {
        const child = spawn(process.execPath, ["--expose-gc", worker, root, name, list, log], { stdio: ["ignore", "ignore", "pipe"] });
        let said = "";
        child.stderr.on("data", (chunk) => { said += chunk; });
        // Sometimes right after it starts, sometimes in the middle of a piece, and at last none.
        const timer = cuts < 30 ? setTimeout(() => { if (child.exitCode === null) { cuts++; child.kill("SIGKILL"); } }, 60 + random(700)) : undefined;
        const code = await new Promise<number | null>((resolve) => child.once("close", resolve));
        clearTimeout(timer);
        if (code === 0) return;
        if (code !== null) throw new Error(said);
      }
    };
    await Promise.all([run("left"), run("right")]);
    expect(cuts, "the agents were cut").toBeGreaterThan(5);

    const { library, production } = open(), entries = production.list();
    expect(entries).toHaveLength(200);
    expect(entries.filter(({ state }) => state !== "submitted")).toEqual([]);
    expect(library.scan().items.map(({ versions }) => versions.length), "one version of each").toEqual(Array(200).fill(1));
    const lines = fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)), taken = lines.filter(({ assetId }) => assetId);
    const owner = new Map<string, string>();
    for (const { assetId, worker: name } of taken) { expect(owner.get(assetId) ?? name, `${assetId} was drawn by two agents`).toBe(name); owner.set(assetId, name); }
    // Each cut can only make the piece in hand come back.
    expect(taken.length - 200).toBeLessThanOrEqual(cuts);
    const { problems } = await library.verify();
    expect(problems.filter(({ code }) => code !== "cut_write" && code !== "stale_index")).toEqual([]);
  }, 300_000);

  it("keeps the same memory from the first pieces to the last", async () => {
    const list = path.join(folder, "list.json"), log = path.join(folder, "log.jsonl");
    fs.writeFileSync(list, JSON.stringify(pieces(200)));
    const child = spawn(process.execPath, ["--expose-gc", path.resolve("test/harness/productionWorker.mjs"), root, "one", list, log], { stdio: "ignore" });
    expect(await new Promise((resolve) => child.once("close", resolve))).toBe(0);
    const heaps = fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)).flatMap(({ heap }) => heap ? [heap / 2 ** 20] : []);
    console.info(`heap after 40, 80, 120, 160 and 200 pieces: ${heaps.map((value) => value.toFixed(1)).join(", ")} MB`);
    expect(heaps.at(-1)! - heaps[0]).toBeLessThan(8);
  }, 300_000);

  it("goes from expected to approved, one entity after the other, and a refused piece comes back with the reason", async () => {
    const { library, production } = open();
    expect(await production.expect(pieces(10))).toEqual({ added: 10, already: 0 });
    expect(await production.expect(pieces(12))).toEqual({ added: 2, already: 10 });
    const first = production.take("ana")!;
    expect(first).toMatchObject({ resumed: false, entry: { state: "in_progress", version: 1, worker: "ana", subject: { faction: "coral", entity: "crab" } } });
    expect(open().production.take("ana"), "after a restart").toMatchObject({ resumed: true, entry: { assetId: first.entry.assetId } });
    const other = production.take("bia")!;
    expect(other.entry.assetId).not.toBe(first.entry.assetId);
    await submit(library, first.entry, 1);
    await submit(library, other.entry, 2);
    // People see the pieces in the order in which they are made.
    expect(listWaiting(library).map((what) => what.kind === "version" && what.item.assetId)).toEqual([first.entry.assetId, other.entry.assetId]);
    await decide(library, first.entry.assetId, "approved");
    await decide(library, other.entry.assetId, "rejected", "too dark");
    const states = (): Record<string, string> => Object.fromEntries(production.list().map(({ assetId, state }) => [assetId, state]));
    expect(states()).toMatchObject({ [first.entry.assetId]: "approved", [other.entry.assetId]: "returned" });
    expect(production.take("bia", { assetId: other.entry.assetId })!.entry).toMatchObject({ version: 2, because: "v1 is rejected: too dark" });
    expect(() => production.take("ana", { assetId: other.entry.assetId })).toThrow(/in progress, by 'bia'/);
    expect(() => production.take("ana", { assetId: first.entry.assetId })).toThrow(/is approved/);
  });

  it("puts a piece aside, and gives to another agent the one that was abandoned", async () => {
    const { production } = open();
    await production.expect(pieces(2));
    const { entry } = production.take("ana")!;
    production.setAside("ana", entry.assetId, "waits for the palette");
    const second = production.take("ana")!;
    expect(second.entry.assetId).not.toBe(entry.assetId);
    expect(production.take("bia")).toBeNull();
    expect(() => production.setAside("bia", second.entry.assetId, "x")).toThrow(/by 'ana'/);
    clock += ABANDONED_AFTER_MS + 1;
    expect(production.take("bia")).toMatchObject({ resumed: false, entry: { assetId: second.entry.assetId, worker: "bia" } });
    expect(production.list().find(({ assetId }) => assetId === entry.assetId)).toMatchObject({ state: "set_aside", because: "waits for the palette" });
    expect(production.take("caio", { assetId: entry.assetId })!.entry.worker).toBe("caio");
  });

  it("writes the whole list or none of it, and points to what does not belong there", async () => {
    const { library, production } = open(), good = pieces(2);
    for (const [bad, reason] of [[{ ...good[0], subject: { faction: "coral" } }, /needs: entity/], [{ ...good[0], assetId: "PIECE-001" }, /twice/], [{ ...good[0], subject: { ...good[0].subject, type: "robot" } }, /known type/]] as const) {
      await expect(production.expect([good[1], bad])).rejects.toThrow(reason);
    }
    expect(production.list()).toEqual([]);
    await production.expect(good);
    await expect(production.expect([{ ...good[0], subject: { ...good[0].subject, entity: "other" } }])).rejects.toThrow(/something else/);
    production.take("ana");
    fs.copyFileSync(path.join(root, "production/piece-000/v001-001.json"), path.join(root, "production/piece-000/v001-001 (1).json"));
    fs.writeFileSync(path.join(root, "production/piece-001/expected.json"), "{");
    expect((await library.verify()).problems.map(({ code, path: where }) => `${code} ${where}`)).toEqual(expect.arrayContaining(["unexpected_name production/piece-000/v001-001 (1).json", "bad_card production/piece-001"]));
  });
});
