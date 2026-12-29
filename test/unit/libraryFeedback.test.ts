import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Subject } from "../../src/library/cards.js";
import { ArtLibrary, type NewFeedback } from "../../src/library/library.js";
import { loadLibraryConfig } from "../../src/library/libraryConfig.js";
import { belongsToLibrary } from "../../src/library/ownership.js";
import { LibraryQuery } from "../../src/library/query.js";
import { emptyAseprite, flatFrame } from "../harness/libraryArt.js";

describe("what a person said, in the library", () => {
  let root: string;
  let library: ArtLibrary;
  let clock = Date.UTC(2026, 0, 1);
  const coral: Subject = { faction: "coral", type: "unit" };

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "art-feedback-")));
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" } }));
    library = new ArtLibrary(root, loadLibraryConfig(root), () => new Date(clock += 1000));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const said = (id: string, more: Partial<NewFeedback> = {}) => library.addFeedback({
    id, target: "art", points: [{ aspect: "contact", text: "Show how a hand holds a thing." }], quote: "The hand does not hold it.", saidAt: "2025-12-31T10:00:00Z", subject: coral, ...more,
  });
  const consult = (topic: Subject & { assetId?: string }): any => new LibraryQuery(library).browse(topic, { sheet: false }).body;
  const submit = () => library.submit({ assetId: "crab-base", subject: { ...coral, entity: "crab" }, frames: [flatFrame(16, 16, [90, 90, 200, 255])], durationsMs: [100], tags: [], artFile: { extension: "aseprite", bytes: emptyAseprite(16, 16, 1) } });

  it("keeps the approval of a method apart from the opinion about the art", async () => {
    await said("steps", { target: "method", keepMethod: true, points: [{ aspect: "process", text: "Small steps, looking at each one." }], quote: "I approve this way of painting.", subject: {} });
    await said("lantern", { saidAt: "2025-12-31T11:00:00Z" });
    expect(consult(coral).feedback).toEqual([
      { id: "lantern", about: "the finished art, which this does not approve", at: "2025-12-31", quoted: "The hand does not hold it.", summaryOfAgent: ["contact: Show how a hand holds a thing."] },
      { id: "steps", about: "the way of painting. The agent reports that they want to go on with it. It says nothing of the art", at: "2025-12-31", quoted: "I approve this way of painting.", summaryOfAgent: ["process: Small steps, looking at each one."] },
    ]);
    expect(consult({ faction: "moss" }).feedback.map(({ id }: any) => id), "only what applies to the subject").toEqual(["steps"]);
  });

  it("keeps the style of references that they like, as a direction and not as an approval", async () => {
    await library.addReference({ id: "plate", title: "Plate", bytes: Buffer.from("a"), extension: "png", tags: ["mood"] });
    await said("mood", { target: "style", referenceTags: ["mood"], points: [{ aspect: "light", text: "Warm light in dark places." }], quote: "This is the style I like.", subject: {} });
    const { feedback, originals, rules } = consult(coral);
    expect(feedback).toEqual([{ id: "mood", about: expect.stringContaining("approves no picture"), at: "2025-12-31", referenceTags: ["mood"], quoted: "This is the style I like.", summaryOfAgent: ["light: Warm light in dark places."] }]);
    expect([originals, rules], "neither approved art nor a rule").toEqual([[], undefined]);
    expect(library.scan().references[0].card).toMatchObject({ licenseConfirmed: false, allowedUse: "consult" });
    await expect(said("other", { referenceTags: ["mood"] })).rejects.toThrow(/Only a style is about references/);
    await expect(said("both", { target: "style", keepMethod: true })).rejects.toThrow(/Only for target 'method'/);
  });

  it("tells first the look that they want for a family, however much was said after it", async () => {
    await said("family", { target: "style", points: [{ aspect: "palette", text: "The colors of the approved units." }], quote: "Keep the palette of the units.", subject: { type: "other", group: "status" }, saidAt: "2025-12-30T10:00:00Z" });
    for (let i = 0; i < 7; i++) await said(`later-${i}`, { subject: {}, saidAt: `2025-12-31T1${i}:00:00Z` });
    const ids = (topic: Subject): string[] => consult(topic).feedback.map(({ id }: any) => id);
    expect(ids({ type: "other", entity: "burn", group: "status" })).toEqual(["family", "later-6", "later-5", "later-4", "later-3", "later-2"]);
    expect(ids(coral), "and says nothing to the others").not.toContain("family");
  });

  it("never approves art, nor changes the state of a version", async () => {
    await expect(said("praise", { keepMethod: true })).rejects.toThrow(/goes in 'verdict'/);
    await submit();
    await said("about-crab", { item: { assetId: "crab-base", version: 1 } });
    const { items, feedback } = library.scan();
    expect(items[0]).toMatchObject({ current: null, versions: [{ state: "candidate", decision: null }] });
    expect(feedback[0].card).toMatchObject({ reportedBy: "agent", item: { assetId: "crab-base", version: 1 } });
    expect(consult({ assetId: "crab-base" } as any).originals).toEqual([]);
    await expect(said("lost", { item: { assetId: "crab-base", version: 7 } })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("does not rewrite what was said, and tells when somebody damaged it", async () => {
    await said("lantern");
    await expect(said("Lantern", { quote: "Something else." })).rejects.toMatchObject({ code: "NAME_TAKEN" });
    await expect(said("tomorrow", { saidAt: "2036-01-01T00:00:00Z" })).rejects.toThrow(/future/);
    expect(belongsToLibrary(path.join(root, "feedback", "lantern", "feedback.json"))).toBe(true);
    expect(JSON.parse(library.indexText(library.scan())).feedback).toEqual([{ id: "lantern", target: "art", subject: coral, aspects: ["contact"] }]);
    fs.writeFileSync(path.join(root, "feedback", "lantern", "feedback.json"), "{");
    expect(new ArtLibrary(root).scan()).toMatchObject({ feedback: [], problems: [{ code: "bad_card" }] });
  });
});
