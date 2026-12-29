import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Subject } from "../../src/library/cards.js";
import { composeComparison } from "../../src/library/contactSheet.js";
import { listWaiting, reviewCorrection } from "../../src/library/decisions.js";
import { ArtLessons, type NewLesson } from "../../src/library/lessons.js";
import { ArtLibrary, type NewFeedback } from "../../src/library/library.js";
import { loadLibraryConfig } from "../../src/library/libraryConfig.js";
import { belongsToLibrary } from "../../src/library/ownership.js";
import { LibraryQuery, type Topic } from "../../src/library/query.js";
import { emptyAseprite, flatFrame, swapFile } from "../harness/libraryArt.js";

describe("what was learned from art that a person criticized", () => {
  let root: string;
  let library: ArtLibrary;
  let lessons: ArtLessons;
  let clock = Date.UTC(2026, 0, 1);
  const now = () => new Date(clock += 1000);
  const open = (more: object = {}): void => {
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" }, ...more }));
    library = new ArtLibrary(root, loadLibraryConfig(root), now);
    lessons = new ArtLessons(library, now);
  };

  beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "art-lessons-"))); open(); });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const say = (id: string, more: Partial<NewFeedback> = {}) => library.addFeedback({ id, target: "art", points: [{ aspect: "anatomy", text: "Show how it moves." }], quote: "The claw does not convince me.", saidAt: "2025-12-31T10:00:00Z", ...more });
  const learn = (id: string, more: Partial<NewLesson> = {}) => lessons.add({
    id, from: ["claw"], aspects: ["anatomy"], traits: ["joint", "grip"], subject: { type: "unit", entity: "crab" }, diagnosis: "The blades leave the arm without a joint.",
    principle: "What acts has to show how it acts.", lookFor: "Where does the force come from, where does it bend, and what closes against what?",
    picture: { image: flatFrame(32, 32, [90, 90, 200, 255]), region: { x: 2, y: 20, width: 8, height: 10 } }, ...more,
  });
  const correct = (shade = 30, more: object = {}) => lessons.addCorrection({ lesson: "claw-joint", change: "A wrist and two pins.", picture: { image: flatFrame(32, 32, [shade, 160, 60, 255]) }, ...more });
  const theySaid = (id: string, verdict: "approved" | "refused" | "better", more: Partial<NewFeedback> = {}) => say(id, { target: "lesson", lesson: { id: "claw-joint", correction: 1 }, verdict, quote: `${verdict}.`, saidIn: "chat, message 12", saidAt: now().toISOString(), ...more });
  const state = () => library.scan().lessons[0].corrections.map((one) => one.state);
  const consult = (topic: Topic): any => new LibraryQuery(library).browse(topic, { sheet: false }).body;

  it("keeps the words of the person, the reading of the agent and the pictures apart", async () => {
    await say("claw", { saidIn: "chat, message 7" });
    await learn("claw-joint");
    await correct();
    const { pictures, body } = new LibraryQuery(library).detail(["claw-joint"]);
    expect(pictures).toHaveLength(1);
    expect((body.entries as any[])[0]).toMatchObject({
      kind: "lesson", state: "open", said: [{ in: "chat, message 7", quoted: "The claw does not convince me." }],
      writtenByAgent: { diagnosis: expect.stringContaining("without a joint"), principle: expect.any(String) },
      corrections: [{ number: 1, state: "not approved: it waits for the person", changeByAgent: "A wrist and two pins." }],
    });
    expect(library.scan().items, "a lesson is no piece").toEqual([]);
    expect((await library.verify()).problems).toEqual([]);
    await expect(learn("other-words", { excerpt: "The claw is approved" })).rejects.toThrow(/not in the words/);
    await expect(learn("invented", { from: ["nobody"] })).rejects.toThrow(/comes from what a person said/);
    await expect(learn("claw-joint")).rejects.toMatchObject({ code: "NAME_TAKEN" });
    await expect(learn("outside", { picture: { image: flatFrame(8, 8, [0, 0, 0, 255]), region: { x: 4, y: 4, width: 8, height: 2 } } })).rejects.toThrow(/outside the picture/);
    await expect(learn("enlarged", { picture: { image: flatFrame(1024, 1024, [0, 0, 0, 255]) } })).rejects.toThrow(/real size/);
    expect(belongsToLibrary(path.join(root, "lessons", "claw-joint", "corrections", "c001", "after.png"))).toBe(true);
  });

  it("finds the lesson in another kind of drawing by what they share, and leaves the others alone", async () => {
    await say("claw");
    await say("night", { quote: "Much better. Now the legs.\nIt is lost on dark\nbackgrounds.", saidAt: "2025-12-31T11:00:00Z" });
    await learn("claw-joint");
    await learn("dark-edge", { from: ["night"], excerpt: "It is lost on dark backgrounds.", aspects: ["silhouette"], traits: ["dark-background", "outline"], anyDrawing: true, over: "#101418" });
    const ids = (topic: Topic): unknown[] => (consult(topic).lessons ?? []).map((one: any) => `${one.id}: ${one.why}`);
    expect(ids({ entity: "crab", type: "unit" })).toEqual(["dark-edge: same entity; same type", "claw-joint: same entity; same type"]);
    expect(ids({ type: "structure", entity: "crane", traits: ["joint"] }), "a crane also has joints").toEqual(["claw-joint: shares joint", "dark-edge: can happen in any drawing"]);
    expect(consult({ entity: "crab" }).lessons[0].quoted).toBe("It is lost on dark backgrounds.");
    const tree = consult({ type: "other", entity: "tree" });
    expect(tree.lessons.map((one: any) => one.id), "a tree has nothing of a claw").toEqual(["dark-edge"]);
    expect(tree.otherLessons).toBe("1, about: grip, joint. If your drawing has some of these, ask again with them in traits.");
    expect(tree.feedback.map((one: any) => one.id), "what a lesson quotes from end to end is not said twice, and what it quotes a part of is still told").toEqual(["night", "claw"]);
    expect(consult({ entity: "crab", traits: ["joint"] }).feedback.map((one: any) => one.id)).toEqual(["night"]);
  });

  it("does not bring a lesson to another kind of drawing for one word among many", async () => {
    await say("claw");
    await learn("claw-joint", { traits: ["joint", "grip", "limb", "moving-part", "small-part"] });
    await learn("lost-shape", { traits: ["small-part"], anyDrawing: true });
    const found = (topic: Topic) => (consult(topic).lessons ?? []).map(({ id }: any) => id);
    const icon = consult({ type: "other", entity: "icon", traits: ["small-part", "outline"] });
    expect(icon.lessons.map(({ id }: any) => id), "a small part of an icon is no hand").toEqual(["lost-shape"]);
    expect([icon.mayNotFit, icon.otherLessons], "and it is still told that it is there, by its name").toEqual([["claw-joint: small-part"], undefined]);
    expect(icon.aboutMayNotFit).toMatch(/read it with mode detail/);
    const turret = consult({ type: "structure", entity: "turret", traits: ["joint"] });
    expect([turret.lessons.map(({ id }: any) => id), turret.mayNotFit, turret.otherLessons], "the joint of a turret").toEqual([["lost-shape"], ["claw-joint: joint"], undefined]);
    expect(found({ group: "red", traits: ["joint"] }), "a group has every kind of drawing").toContain("claw-joint");
    await learn("no-subject", { subject: {}, traits: ["grip", "held-object", "attachment", "strap"] });
    expect(consult({ type: "weapon", entity: "rifle", traits: ["grip"] }).mayNotFit, "it does not say its kind, so it is only named").toEqual(["no-subject: grip", "claw-joint: grip"]);
    const asked = consult({ type: "weapon", entity: "rifle", traits: ["grip"] });
    expect(asked.otherLessons ?? "", "nobody is told to ask again for what was asked").not.toMatch(/grip/);
    expect(found({ type: "structure", entity: "crane", traits: ["grip", "moving-part"] })).toContain("claw-joint");
    expect(found({ type: "unit", entity: "shrimp", traits: ["small-part"] }), "of the same type").toContain("claw-joint");
    expect(found({ traits: ["small-part"] }), "asked by the word alone").toContain("claw-joint");
  });

  it("brings four at the most, and says how to reach the rest", async () => {
    await say("claw");
    for (let number = 1; number <= 7; number++) await learn(`one-${number}`, { traits: [`trait-${number}`] });
    const { pictures, body } = new LibraryQuery(library).browse({ entity: "crab" });
    expect(body.lessons).toHaveLength(4);
    expect(pictures).toHaveLength(3);
    expect(body.otherLessons).toBe("3, about: trait-5, trait-6, trait-7. If your drawing has some of these, ask again with them in traits.");
    expect(JSON.stringify(body).length).toBeLessThan(3500);
  });

  it("does not take a report of approval for a press, unless the owner of the library lets it count, and tells them apart even then", async () => {
    await say("claw");
    await learn("claw-joint");
    await correct();
    await theySaid("yes", "approved");
    expect(state()).toEqual(["said_approved"]);
    expect(consult({ entity: "crab" }).lessons[0].correction).toMatch(/^not a good example yet: .* asks for their press$/);
    expect(listWaiting(library)).toMatchObject([{ kind: "correction", entry: { number: 1 } }]);
    open({ chatApprovals: true });
    expect(state()).toEqual(["approved_in_chat"]);
    expect(consult({ entity: "crab" }).lessons[0].correction).toMatch(/^good example: an agent reports .* \(chat, message 12\)\. It was not pressed$/);
    expect(listWaiting(library), "it does not go on asking").toEqual([]);
    const [waiting] = listWaiting(library, { lessonId: "claw-joint" });
    expect(waiting, "but it can still be pressed").toMatchObject({ kind: "correction" });
    const entry = library.scan().lessons[0].corrections[0], review = reviewCorrection(library, library.scan().lessons[0], entry);
    expect(review.notes.map(({ text }) => text).join(" "), "what was reported is told as the word of the agent").toMatch(/Segundo a IA, você disse.*A IA anotou que você aprovou/);
    expect(review.facts.join(" ")).not.toMatch(/aprovou/);
    await lessons.recordPersonAnswer("claw-joint", 1, { answer: "approved", correctionHash: entry.hash });
    expect(state()).toEqual(["approved"]);
    expect(consult({ entity: "crab" }).lessons[0].correction).toMatch(/^good example: the person pressed Approve/);
  });

  it("asks an approval for where it was said, after the correction could be seen, and in so many words", async () => {
    open({ chatApprovals: true });
    await say("claw");
    await learn("claw-joint");
    const before = now().toISOString();
    await correct();
    await expect(theySaid("nowhere", "approved", { saidIn: undefined })).rejects.toThrow(/place where they said it/);
    for (const verdict of ["approved", "refused", "better"] as const) await expect(theySaid("old", verdict, { saidAt: before }), `${verdict}: it cannot be about it, and it is not filed in silence`).rejects.toMatchObject({ code: "SAID_BEFORE" });
    await theySaid("nicer", "better");
    expect(state(), "praise is not an approval").toEqual(["better"]);
    await expect(say("art", { verdict: "approved" })).rejects.toThrow(/Say which version they saw/);
    await expect(theySaid("other", "approved", { lesson: { id: "claw-joint", correction: 2 } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Shown in the chat before it was filed: the time and the place of that are written down.
    const shown = { at: now().toISOString(), in: "chat, message 20" }, saidAt = now().toISOString();
    await correct(200, { shown });
    await theySaid("then", "approved", { saidAt, lesson: { id: "claw-joint", correction: 2 } });
    expect(state()).toEqual(["better", "approved_in_chat"]);
    expect((new LibraryQuery(library).detail(["claw-joint"]).body.entries as any[])[0].corrections[1].shown).toEqual(shown);
  });

  it("lets a later refusal count over anything, and nothing reported count over a refusal that was pressed", async () => {
    open({ chatApprovals: true });
    await say("claw");
    await learn("claw-joint");
    const first = await correct();
    await lessons.recordPersonAnswer("claw-joint", 1, { answer: "approved", correctionHash: first.hash });
    await theySaid("no", "refused");
    expect(state()).toEqual(["refused"]);
    const second = await correct(200);
    await lessons.recordPersonAnswer("claw-joint", 2, { answer: "refused", correctionHash: second.hash });
    await theySaid("yes", "approved", { lesson: { id: "claw-joint", correction: 2 } });
    expect(state()).toEqual(["refused", "refused"]);
  });

  it("stops bringing a lesson that the person took back or that a better one replaced", async () => {
    await say("claw");
    await learn("claw-joint");
    await learn("claw-again", { replaces: "claw-joint" });
    expect(library.scan().lessons.map(({ id, state: its }) => [id, its])).toEqual([["claw-again", "open"], ["claw-joint", "replaced"]]);
    await say("never-mind", { target: "lesson", lesson: { id: "claw-again" }, verdict: "withdrawn", quote: "Forget that one.", saidIn: "chat, message 30", saidAt: now().toISOString() });
    expect(consult({ entity: "crab" })).toMatchObject({ lessons: undefined });
    await expect(correct()).rejects.toMatchObject({ code: "NOT_IN_USE" });
  });

  it("does not let praise undo a refusal, or bring back the press that came before it", async () => {
    await say("claw");
    await learn("claw-joint");
    const { hash } = await correct();
    await lessons.recordPersonAnswer("claw-joint", 1, { answer: "approved", correctionHash: hash });
    await theySaid("no", "refused");
    await theySaid("nice", "better");
    expect(state()).toEqual(["refused"]);
    expect(consult({ entity: "crab" }).lessons[0]).toMatchObject({ correction: "refused: do not follow it", theySaidOfIt: "refused." });
    await theySaid("yes", "approved");
    expect(state(), "a report does not count here, and neither does the old press").toEqual(["said_approved"]);
    expect(listWaiting(library), "so it can be pressed again").toMatchObject([{ kind: "correction", entry: { number: 1 } }]);
    await lessons.recordPersonAnswer("claw-joint", 1, { answer: "approved", correctionHash: hash });
    expect(state()).toEqual(["approved"]);
    await theySaid("nicer", "better");
    expect(state(), "praise takes nothing away from a press either").toEqual(["approved"]);
    await expect(lessons.recordPersonAnswer("claw-joint", 1, { answer: "refused", correctionHash: hash })).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
    expect((new LibraryQuery(library).detail(["claw-joint"]).body.entries as any[])[0].corrections[0].said.map((one: any) => one.verdictByAgent)).toEqual(["refused", "better", "approved", "better"]);
    expect((await library.verify()).problems).toEqual([]);
  });

  it("keeps what they asked to change apart from a refusal, and says when a correction is where the next problem showed", async () => {
    open({ chatApprovals: true });
    await say("claw");
    await learn("claw-joint");
    const { hash } = await correct();
    await lessons.recordPersonAnswer("claw-joint", 1, { answer: "approved", correctionHash: hash });
    await say("more", { target: "lesson", lesson: { id: "claw-joint", correction: 1 }, verdict: "changes", quote: "Now it is the arm.", saidAt: now().toISOString() });
    await theySaid("nice", "better");
    expect(state()).toEqual(["changes"]);
    expect(listWaiting(library, { lessonId: "claw-joint" }), "it waits for another try, and not for a press").toEqual([]);
    await say("arm", { quote: "Now it is the arm." });
    await learn("arm-in-the-whole", { from: ["arm"], traits: ["proportion"], anyDrawing: true, picture: { image: flatFrame(32, 32, [30, 160, 60, 255]), region: { x: 0, y: 8, width: 14, height: 24 } } });
    const rows = consult({ entity: "crab" }).lessons;
    expect(rows.find(({ id }: any) => id === "claw-joint")).toMatchObject({ correction: expect.stringMatching(/^not approved: an agent reports that the person asked for more changes/), theySaidOfIt: "Now it is the arm.", correctionCriticizedIn: ["arm-in-the-whole"] });
    expect(rows.find(({ id }: any) => id === "arm-in-the-whole")).toMatchObject({ correction: "none yet" });
    expect((new LibraryQuery(library).detail(["claw-joint"]).body.entries as any[])[0].corrections[0]).toMatchObject({ criticizedIn: ["arm-in-the-whole"] });
    // Of the same drawing, only the last one has its picture. What each one says stays.
    const { pictures, body } = new LibraryQuery(library).browse({ entity: "crab" }), told = body.lessons as any[];
    expect(pictures).toHaveLength(1);
    expect(told.map(({ id, picture, principleOfAgent, lookFor }) => [id, picture, Boolean(principleOfAgent), Boolean(lookFor)])).toEqual([["arm-in-the-whole", 1, true, true], ["claw-joint", undefined, true, true]]);
    await learn("legs", { from: ["arm"], traits: ["leg"], picture: { image: flatFrame(32, 32, [60, 60, 60, 255]), region: { x: 20, y: 20, width: 8, height: 10 } } });
    await lessons.addCorrection({ lesson: "legs", change: "Longer.", picture: { image: flatFrame(32, 32, [30, 160, 60, 255]) } });
    expect((new LibraryQuery(library).browse({ entity: "crab" }).body.lessons as any[]).find(({ id }) => id === "legs"), "another part of that drawing is another story").toMatchObject({ picture: expect.any(Number) });
    await learn("claw-again", { replaces: "claw-joint" });
    await expect(lessons.addCorrection({ lesson: "claw-again", change: "The same.", picture: { image: flatFrame(32, 32, [30, 160, 60, 255]) } }), "what they asked to change does not wait again under another name").rejects.toMatchObject({ code: "SAME_ART" });
    // Going back to the first drawing closes a circle, and hides neither of them.
    await lessons.addCorrection({ lesson: "arm-in-the-whole", change: "As it was.", picture: { image: flatFrame(32, 32, [90, 90, 200, 255]) } });
    expect(new LibraryQuery(library).browse({ entity: "crab" }).pictures).toHaveLength(2);
  });

  it("puts what they said in the order of time, with the refusal last at the same instant and nothing from the future", async () => {
    open({ chatApprovals: true });
    await say("claw");
    await learn("claw-joint");
    await correct();
    const at = now().getTime(), iso = (more: number) => new Date(at + more).toISOString();
    await expect(theySaid("ahead", "approved", { saidAt: iso(23 * 3_600_000) })).rejects.toThrow(/in the future/);
    await theySaid("no", "refused", { saidAt: iso(500) });
    await theySaid("yes", "approved", { saidAt: iso(0).replace(".000Z", "Z") });
    expect(state(), "half a second is later, however it is written").toEqual(["refused"]);
    await theySaid("same", "approved", { saidAt: iso(500) });
    expect(state(), "at the same instant, the refusal counts").toEqual(["refused"]);
    await theySaid("fast", "approved", { saidAt: new Date(now().getTime() + 4 * 60_000).toISOString() });
    await theySaid("slow", "refused");
    expect(state(), "a clock ahead does not give the last word").toEqual(["refused"]);
    await theySaid("after", "approved", { quote: "It is much better." });
    expect(consult({ entity: "crab" }).lessons[0], "their words are beside the verdict, so that praise filed as approval can be seen").toMatchObject({ correction: expect.stringMatching(/^good example: an agent reports/), theySaidOfIt: "It is much better." });
  });

  it("only lets a lesson of the same words take the place of another, and not to try a refused picture again", async () => {
    await say("claw", { quote: "The claw does not convince me. The colors are dull." });
    await say("color", { quote: "The colors are dull." });
    await learn("claw-joint", { excerpt: "The claw does not convince me." });
    await correct();
    await theySaid("no", "refused");
    for (const other of [{ from: ["color"] }, { excerpt: "The colors are dull." }, { from: ["color", "claw"] }]) await expect(learn("tint", { ...other, replaces: "claw-joint" })).rejects.toMatchObject({ code: "OTHER_CRITICISM" });
    await learn("claw-again", { replaces: "claw-joint" });
    const again = (shade: number) => lessons.addCorrection({ lesson: "claw-again", change: "The same.", picture: { image: flatFrame(32, 32, [shade, 160, 60, 255]) } });
    await expect(again(30)).rejects.toThrow(/already did not take this picture as a correction of 'claw-joint'/);
    await learn("claw-third", { replaces: "claw-again" });
    await expect(lessons.addCorrection({ lesson: "claw-third", change: "The same.", picture: { image: flatFrame(32, 32, [30, 160, 60, 255]) } }), "however far back it was").rejects.toMatchObject({ code: "SAME_ART" });
    expect(await lessons.addCorrection({ lesson: "claw-third", change: "Another one.", picture: { image: flatFrame(32, 32, [31, 160, 60, 255]) } })).toMatchObject({ state: "waiting" });
  });

  it("asks where and when a criticism was taken back, after the lesson was there", async () => {
    await say("claw");
    const before = now().toISOString();
    await learn("claw-joint");
    const takeBack = (more: Partial<NewFeedback>) => say("never-mind", { target: "lesson", lesson: { id: "claw-joint" }, verdict: "withdrawn", quote: "ok", ...more });
    await expect(takeBack({ saidAt: now().toISOString() })).rejects.toThrow(/place where they said it/);
    await expect(takeBack({ saidAt: before, saidIn: "chat, message 3" })).rejects.toMatchObject({ code: "SAID_BEFORE" });
    expect(library.scan().lessons[0].state).toBe("open");
    await takeBack({ saidAt: now().toISOString(), saidIn: "chat, message 30" });
    await expect(learn("back", { replaces: "claw-joint" })).rejects.toMatchObject({ code: "NOT_IN_USE" });
    expect(consult({ entity: "crab" }), "nor do their words come back as if they still held").toMatchObject({ lessons: undefined, feedback: undefined });
  });

  it("says which part of their words was taken back, and keeps the rest", async () => {
    await say("claw", { quote: "The claw does not convince me. The colors are dull." });
    await learn("claw-joint", { excerpt: "The claw does not convince me." });
    await learn("whole", { traits: ["other"] });
    const takeBack = (id: string, lesson: string) => say(id, { target: "lesson", lesson: { id: lesson }, verdict: "withdrawn", quote: "Forget it.", saidIn: "chat, message 30", saidAt: now().toISOString() });
    await takeBack("one", "whole");
    const words = () => consult({ entity: "crab" }).feedback;
    expect(words(), "another lesson still comes from it").toMatchObject([{ id: "claw", theyTookBack: [expect.stringMatching(/^on 2026-01-01, what the lesson 'whole' says$/)] }]);
    await takeBack("two", "claw-joint");
    expect(words(), "all of it was taken back once").toBeUndefined();
    await say("again", { quote: "The claw does not convince me. The colors are dull." });
    await learn("claw-again", { from: ["again"], excerpt: "The claw does not convince me." });
    await takeBack("three", "claw-again");
    expect(words()).toMatchObject([{ id: "again", quoted: expect.stringContaining("colors"), theyTookBack: [expect.stringMatching(/'claw-again' says: "The claw does not convince me\."$/)] }]);
  });

  it("does not use or show what was changed after it was filed", async () => {
    open({ chatApprovals: true });
    await say("claw");
    await learn("claw-joint");
    await correct();
    await theySaid("yes", "approved");
    const folder = path.join(root, "lessons", "claw-joint", "corrections", "c001"), card = JSON.parse(fs.readFileSync(path.join(folder, "correction.json"), "utf8"));
    swapFile(path.join(folder, "after.png"), fs.readFileSync(path.join(root, "lessons", "claw-joint", "before.png")));
    const { body } = new LibraryQuery(library).browse({ entity: "crab" });
    expect(body.warnings).toEqual(["The correction of 'claw-joint' was left out: after.png was changed."]);
    expect((body.lessons as any[])[0], "an approval goes with the picture that was approved").toMatchObject({ correction: "changed after it was filed: not to be used" });
    swapFile(path.join(folder, "correction.json"), JSON.stringify({ ...card, change: "Something else." }));
    expect(state()).toEqual(["altered"]);
    expect((await library.verify()).problems.map(({ code }) => code)).toEqual(expect.arrayContaining(["altered_correction", "altered_lesson"]));
  });

  it("never touches the state of a piece", async () => {
    open({ chatApprovals: true });
    const subject: Subject = { type: "unit", entity: "crab" };
    await library.submit({ assetId: "crab-base", subject, frames: [flatFrame(16, 16, [90, 90, 200, 255])], durationsMs: [100], tags: [], artFile: { extension: "aseprite", bytes: emptyAseprite(16, 16, 1) } });
    await say("claw", { item: { assetId: "crab-base", version: 1 } });
    await learn("claw-joint");
    await correct();
    await theySaid("yes", "approved");
    expect(library.scan().items[0]).toMatchObject({ current: null, versions: [{ state: "candidate", decision: null }] });
    expect(consult({ entity: "crab" }).originals).toEqual([]);
  });

  it("frames the problem outside its pixels, over the color where it shows", () => {
    const image = flatFrame(32, 32, [0, 0, 0, 0]);
    image.data.set([200, 40, 40, 255], (10 * 32 + 10) * 4);
    const { image: sheet, panels } = composeComparison({ image, region: { x: 9, y: 9, width: 4, height: 4 } }, { image }, [16, 20, 24, 255]);
    expect(panels).toEqual(["the whole drawing that was criticized, with the problem framed", "the problem from close", "the correction"]);
    const colors = new Map<string, number>();
    for (let at = 0; at < sheet.data.length; at += 4) { const color = [...sheet.data.subarray(at, at + 4)].join(); colors.set(color, (colors.get(color) ?? 0) + 1); }
    expect([...colors.keys()].sort()).toEqual(["16,20,24,255", "200,40,40,255", "255,0,200,255"]);
    // 5x in the whole, 16x from close, and 5x in the correction, which has no region of its own.
    expect(colors.get("200,40,40,255")).toBe(25 + 256 + 25);
  });
});
