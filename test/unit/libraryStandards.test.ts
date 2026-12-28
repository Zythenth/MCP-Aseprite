import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Subject } from "../../src/library/cards.js";
import { ArtLibrary, type VersionEntry } from "../../src/library/library.js";
import { loadLibraryConfig } from "../../src/library/libraryConfig.js";
import { LibraryQuery } from "../../src/library/query.js";
import { emptyAseprite, flatFrame } from "../harness/libraryArt.js";

describe("rules and preferences of the library", () => {
  let root: string;
  let library: ArtLibrary;
  let clock = Date.UTC(2026, 0, 1), shade = 0;
  const coral: Subject = { faction: "coral", type: "unit" };

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "art-rules-")));
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" } }));
    library = new ArtLibrary(root, loadLibraryConfig(root), () => new Date(clock += 1000));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  async function draw(entity: string, { subject = coral, side = 32, colors = 6, approve = true } = {}): Promise<VersionEntry> {
    const entry = await library.submit({
      assetId: `${entity}-base`, subject: { ...subject, entity }, frames: [flatFrame(side, side, [shade += 3, 90, 200, 255])], durationsMs: [100], tags: [],
      artFile: { extension: "aseprite", bytes: emptyAseprite(side, side, 1) }, measured: { figureHeight: "20-22", colors },
    });
    if (approve) await library.recordPersonDecision(entry.card!.assetId, entry.version, { decision: "approved", shown: { tags: [], frames: 1, scale: 8 }, artHash: entry.card!.artHash, candidateHash: entry.candidateHash! });
    return entry;
  }
  const propose = (id: string, more: Partial<Parameters<ArtLibrary["proposeStandard"]>[0]> = {}) =>
    library.proposeStandard({ id, rule: `Rule of ${id}.`, subject: coral, source: { kind: "document", text: "Art guide, section 2" }, ...more });
  const consult = (topic: Subject): any => new LibraryQuery(library).browse(topic, { sheet: false }).body;
  const state = (id: string): string | undefined => library.scan().standards.find((entry) => entry.id === id)?.state;

  it("puts a rule in force only after a person confirms the one that was shown", async () => {
    const proposal = await propose("few-colors", { rule: "At most eight colors.", limit: { measure: "colors", max: 8 } });
    expect(consult(coral)).toMatchObject({ proposedRules: expect.stringMatching(/^1 wait/) });
    expect(consult(coral).rules).toBeUndefined();
    expect((await draw("crab", { colors: 12, approve: false })).card!.measured).not.toHaveProperty("standards");

    await expect(library.recordPersonStandard("few-colors", { answer: "confirmed", proposalHash: "0".repeat(64) })).rejects.toMatchObject({ code: "NOT_WHAT_WAS_SHOWN" });
    await library.recordPersonStandard("few-colors", { answer: "confirmed", proposalHash: proposal.proposalHash });
    await expect(library.recordPersonStandard("few-colors", { answer: "refused", proposalHash: proposal.proposalHash })).rejects.toMatchObject({ code: "ALREADY_DECIDED" });

    library = new ArtLibrary(root);
    expect(consult(coral).rules).toEqual([{ id: "few-colors", from: "document", limit: "colors up to 8", quoted: "At most eight colors." }]);
    expect(consult({ faction: "moss" }).rules).toBeUndefined();
  });

  it("tells the person which confirmed limits a new version leaves, and refuses nothing for it", async () => {
    for (const [id, limit] of [["few-colors", { measure: "colors", max: 8 }], ["canvas", { measure: "canvasWidth", min: 32, max: 32 }], ["width", { measure: "figureWidth", max: 30 }]] as const) {
      await library.recordPersonStandard(id, { answer: "confirmed", proposalHash: (await propose(id, { limit })).proposalHash });
    }
    const entry = await draw("crab", { colors: 12, approve: false });
    expect(entry.state).toBe("candidate");
    expect(entry.card!.measured.standards).toEqual({ followed: ["canvas"], outside: ["few-colors: 12, and the rule is colors up to 8"], notMeasured: ["width"] });
    expect((await draw("fern", { subject: { faction: "moss", type: "unit" }, colors: 12, approve: false })).card!.measured).not.toHaveProperty("standards");
  });

  it("shows habits of approved art as habits, and never turns them into rules", async () => {
    for (const entity of ["crab", "shrimp"]) await draw(entity);
    expect(consult(coral).habitsNotRules).toBeUndefined();
    await draw("lobster", { colors: 8 });
    await draw("whelk", { colors: 30, approve: false });
    const habits = consult(coral).habitsNotRules;
    expect(habits).toEqual(["canvasWidth 32, 3 pieces", "canvasHeight 32, 3 pieces", "figureHeight 20 to 22, 3 pieces", "colors 6 to 8, 3 pieces"]);
    expect(consult(coral).rules).toBeUndefined();
    expect(library.scan().standards).toEqual([]);
    // Values without a pattern are no habit.
    await draw("urchin", { colors: 40 });
    expect(consult(coral).habitsNotRules.join()).not.toMatch(/colors/);
  });

  it("does not offer a habit again after a person refused it", async () => {
    for (const entity of ["crab", "shrimp", "lobster"]) await draw(entity);
    const { proposalHash } = await propose("canvas-32", { source: { kind: "approved_art", text: "3 approved pieces" }, limit: { measure: "canvasWidth", min: 32, max: 32 } });
    await library.recordPersonStandard("canvas-32", { answer: "refused", proposalHash, comment: "Bosses are larger." });
    expect(consult(coral).habitsNotRules.join()).not.toMatch(/canvasWidth/);
    expect(consult(coral).rules).toBeUndefined();
    await expect(propose("canvas-again", { rule: "Rule of canvas-32.", limit: { measure: "canvasWidth", min: 32, max: 32 } })).rejects.toMatchObject({ code: "ALREADY_THERE", message: expect.stringMatching(/refused/) });
  });

  it("replaces a rule by a newer one and keeps the old one on record", async () => {
    await expect(propose("second", { replaces: "first" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await library.recordPersonStandard("first", { answer: "confirmed", proposalHash: (await propose("first")).proposalHash });
    const second = await propose("second", { replaces: "first" });
    expect(consult(coral).rules.map((rule: any) => rule.id)).toEqual(["first"]);
    await library.recordPersonStandard("second", { answer: "confirmed", proposalHash: second.proposalHash });
    expect(consult(coral).rules.map((rule: any) => rule.id)).toEqual(["second"]);
    expect(state("first")).toBe("superseded");
  });

  it("does not bring a replaced rule back when the new one is damaged", async () => {
    await library.recordPersonStandard("first", { answer: "confirmed", proposalHash: (await propose("first")).proposalHash });
    const second = await propose("second", { replaces: "first" });
    await library.recordPersonStandard("second", { answer: "confirmed", proposalHash: second.proposalHash });
    const file = path.join(root, second.folder, "standard.json"), text = fs.readFileSync(file, "utf8");
    for (const damaged of [text.replace("Rule of second", "Other rule"), text.replace(/,\s*"replaces": "first"/, ""), "{"]) {
      expect(damaged).not.toBe(text);
      fs.writeFileSync(file, damaged);
      expect(state("first")).toBe("superseded");
      expect(consult(coral).rules).toBeUndefined();
    }
  });

  it("drops a confirmed rule that somebody edited, and points it out", async () => {
    const { proposalHash, folder } = await propose("few-colors", { limit: { measure: "colors", max: 8 } });
    await library.recordPersonStandard("few-colors", { answer: "confirmed", proposalHash });
    const file = path.join(root, folder, "standard.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"max": 8', '"max": 80'));
    expect(state("few-colors")).toBe("altered");
    expect(consult(coral).rules).toBeUndefined();
    expect((await library.verify()).problems).toContainEqual({ code: "altered_standard", path: folder, detail: "The rule was changed after a person answered it." });
  });

  it("refuses an impossible limit, a word outside the vocabulary and a name that is taken", async () => {
    await expect(propose("bad", { limit: { measure: "colors", min: 9, max: 8 } })).rejects.toMatchObject({ code: "BAD_CARD" });
    await expect(propose("bad", { limit: { measure: "colors" } })).rejects.toMatchObject({ code: "BAD_CARD" });
    await expect(propose("bad", { subject: { type: "vehicle" } })).rejects.toMatchObject({ code: "UNKNOWN_WORD" });
    await propose("taken");
    await expect(propose("Taken", { rule: "Another." })).rejects.toMatchObject({ code: "NAME_TAKEN" });
  });
});
