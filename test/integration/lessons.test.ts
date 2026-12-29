import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TestHarness } from "../harness/index.js";
import { whenAsked } from "../harness/person.js";

/** From the refused drawing of one kind to the next drawing of another kind, through the tools that an agent has. */
describe("lessons, from one drawing to the next", () => {
  let harness: TestHarness;
  let root: string;
  const previous = process.env.ASEPRITE_LIBRARY_ROOT;
  const configure = (more: object = {}): void => fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" }, ...more }));

  beforeEach(async () => {
    harness = new TestHarness();
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lessons-tools-")));
    configure();
    process.env.ASEPRITE_LIBRARY_ROOT = root;
    await harness.setup();
    process.env.ASEPRITE_ALLOWED_PATHS = [harness.directory, root].join(path.delimiter);
  });
  afterEach(async () => {
    await harness.teardown();
    if (previous === undefined) delete process.env.ASEPRITE_LIBRARY_ROOT; else process.env.ASEPRITE_LIBRARY_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function call(name: string, args: Record<string, unknown> = {}): Promise<{ body: any; text: string; pictures: any[]; isError: boolean }> {
    const result: any = await harness.callTool(name, args), text = result.content.at(-1).text;
    let body: any = null;
    try { body = JSON.parse(text); } catch { /* A plain message. */ }
    return { body, text, pictures: result.content.filter((item: any) => item.type === "image"), isError: Boolean(result.isError) };
  }
  const box = (x: number, y: number, width: number, height: number, color: string) => harness.callTool("draw_rectangle", { x, y, width, height, color, filled: true });

  /** A crab whose claw was refused, and the lesson of it. */
  async function refusedClaw(): Promise<void> {
    await harness.callTool("new_sprite", { width: 32, height: 32 });
    await box(10, 8, 14, 14, "#4c74b4");
    await box(2, 16, 8, 3, "#c0c8d8");
    expect((await call("library_record_feedback", { id: "claw", target: "art", points: [{ aspect: "anatomy", text: "Show how it moves." }], quote: "The claw does not convince me.", saidAt: "2026-01-02T10:00:00Z", saidIn: "chat, message 7", type: "unit", entity: "crab" })).body.success).toBe(true);
    const { body } = await call("library_record_lesson", {
      id: "claw-joint", from: ["claw"], aspects: ["anatomy", "contact"], traits: ["joint", "grip"], type: "unit", entity: "crab", diagnosis: "The blade leaves the body without a joint.",
      principle: "What acts has to show how it acts.", lookFor: "Where does the force come from, and where does it bend?", picture: { region: [2, 16, 8, 3] },
    });
    expect(body).toMatchObject({ success: true, id: "claw-joint", next: expect.stringContaining("Nothing here is approved") });
  }
  const answersTo = (points: any[], more: Record<string, object> = {}) => points.map(({ id }) => ({ point: id, verdict: "right", seen: `At ${id} the picture shows flat boxes that touch each other.`, ...more[id] }));

  it("comes back before, during and after another drawing that has the same in it, and does not block it", async () => {
    await refusedClaw();
    const found = await call("library_query", { type: "structure", entity: "crane", traits: ["joint"] });
    expect(found.body.lessons).toMatchObject([{ id: "claw-joint", why: "shares joint", quoted: "The claw does not convince me.", correction: "none yet", picture: 1 }]);
    expect(found.pictures).toHaveLength(1);

    await harness.callTool("new_sprite", { width: 32, height: 32 });
    await box(4, 4, 6, 26, "#8a6b3c");
    await box(10, 4, 18, 4, "#8a6b3c");
    const review = await call("review_artwork"), point = review.body.points.at(-1);
    expect(point).toMatchObject({ id: "lesson-1", lesson: "claw-joint", pointedOut: "The claw does not convince me.", lookFor: expect.stringContaining("bend") });
    expect(review.body.pictures[point.pictures[0] - 1].shows).toMatch(/^an earlier drawing/);
    expect(review.pictures).toHaveLength(review.body.pictures.length);
    expect(review.body.questions.lesson).toContain("The shape may be another one");
    const { reviewId, points } = review.body;
    expect((await call("review_artwork", { nothingElseWeak: true, reviewId, answers: answersTo(points.slice(0, -1)) })).text, "it is not left out in silence").toMatch(/Missing: lesson-1/);
    const taken = await call("review_artwork", { nothingElseWeak: true, reviewId, answers: answersTo(points, { "lesson-1": { verdict: "fix", at: [10, 6] } }) });
    expect(taken.body.toFix).toMatchObject([{ point: "lesson-1", at: [10, 6] }]);

    expect((await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" })).body, "it asks, and the drawing goes on").toMatchObject({ success: true, stillToFix: 1 });
    const [, window] = await Promise.all([call("library_request_decision", { assetId: "crane", asIs: "The user asked to see it now." }), whenAsked(harness.bridge.engine)]);
    expect(window.facts.join(" ")).toContain("ainda falta corrigir: problema já apontado em outra arte");
  });

  it("starts over when the search is about another drawing, and adds when it is about another trait of the same one", async () => {
    await refusedClaw();
    const asked = async (): Promise<string[]> => (await call("review_artwork")).body.points.flatMap(({ lesson }: any) => lesson ?? []);
    await call("library_query", { traits: ["joint"] });
    expect((await call("library_query", { type: "other", entity: "bush" })).body.lessons).toBeUndefined();
    await harness.callTool("new_sprite", { width: 24, height: 24 });
    await box(6, 6, 12, 12, "#3c8a4b");
    expect(await asked(), "a bush is not asked about the claw").toEqual([]);
    await call("library_query", { entity: "crane", traits: ["joint"] });
    await call("library_query", { type: "structure", entity: "crane" });
    await call("library_query", { type: "structure", entity: "crane", assetId: "crane-base" });
    await call("library_query", { traits: ["glass"] });
    await harness.callTool("new_sprite", { width: 32, height: 32 });
    await box(4, 4, 6, 26, "#8a6b3c");
    expect(await asked()).toEqual(["claw-joint"]);
    await call("library_query", { type: "structure", traits: ["joint"] });
    await call("library_query", { type: "structure", entity: "tower" });
    await harness.callTool("new_sprite", { width: 24, height: 24 });
    await box(6, 6, 12, 12, "#3c8a4b");
    expect(await asked(), "a type alone does not say which drawing it is").toEqual([]);
  });

  it("tells the person which of the earlier problems the agent went back on", async () => {
    await refusedClaw();
    await call("library_record_lesson", { id: "claw-grip", from: ["claw"], aspects: ["anatomy"], traits: ["grip"], diagnosis: "It closes on nothing.", principle: "What holds has two sides.", lookFor: "What closes against what?", picture: { region: [2, 16, 8, 3] } });
    await call("library_query", { type: "structure", entity: "crane", traits: ["joint", "grip"] });
    await harness.callTool("new_sprite", { width: 32, height: 32 });
    await box(4, 4, 6, 26, "#8a6b3c");
    await box(10, 4, 18, 4, "#8a6b3c");
    const review = async (wrong: string): Promise<void> => {
      const { reviewId, points } = (await call("review_artwork")).body, { id } = points.find(({ lesson }: any) => lesson === wrong);
      expect((await call("review_artwork", { nothingElseWeak: true, reviewId, answers: answersTo(points, { [id]: { verdict: "fix", at: [10, 6], seen: `The problem of ${wrong} is in the arm of the crane.` } }) })).body.toFix).toHaveLength(1);
    };
    await review("claw-joint");
    await review("claw-grip");
    await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" });
    const [, window] = await Promise.all([call("library_request_decision", { assetId: "crane", asIs: "The user asked to see it now." }), whenAsked(harness.bridge.engine)]), read = window.facts.join("\n");
    expect(read).toMatch(/ainda falta corrigir: problema já apontado em outra arte “claw-grip”/);
    expect(read).toMatch(/depois que está certo, sem mudar o desenho: problema já apontado em outra arte “claw-joint”/);
  });

  it("says nothing about a drawing that has nothing in common, and reminds who did not look", async () => {
    await refusedClaw();
    await harness.callTool("new_sprite", { width: 24, height: 24 });
    await box(6, 6, 12, 12, "#3c8a4b");
    const unasked = (await call("review_artwork")).body;
    expect(unasked.lessons).toMatch(/has 1 problem\(s\) .* nobody looked/);
    expect(unasked.points.map(({ id }: any) => id)).not.toContain("lesson-1");
    const { body, pictures } = await call("library_query", { type: "other", entity: "bush" });
    expect([body.lessons, pictures]).toEqual([undefined, []]);
    expect(body.otherLessons).toMatch(/^1, about: grip, joint\./);
    const review = (await call("review_artwork")).body;
    expect(review.lessons, "it was looked up, and there is nothing to say").toBeUndefined();
    expect(review.points.map(({ id }: any) => id)).not.toContain("lesson-1");
  });

  it("takes a correction to the window, where only a press approves it, and only as an example", async () => {
    await refusedClaw();
    expect((await call("library_record_correction", { lesson: "claw-joint", change: "Nothing yet.", picture: {} })).body).toMatchObject({ success: false, code: "SAME_ART" });
    await box(8, 15, 3, 5, "#7a5230");
    const filed = await call("library_record_correction", { lesson: "claw-joint", change: "A wrist between the blade and the body.", picture: { region: [2, 15, 9, 5] } });
    expect(filed.body).toMatchObject({ correction: 1, now: "not approved: it waits for the person", panels: { length: 3 } });
    expect(filed.pictures).toHaveLength(1);
    const before = new Date().toISOString();
    const reported = await call("library_record_feedback", { id: "claw-yes", target: "lesson", lesson: { id: "claw-joint", correction: 1 }, verdict: "approved", saidIn: "chat, message 9", points: [{ aspect: "anatomy", text: "The wrist." }], quote: "I approve the claw.", saidAt: new Date(Date.now() + 1000).toISOString() });
    expect(reported.body).toMatchObject({ now: expect.stringMatching(/^not a good example yet/), next: expect.stringContaining("Tell the person what you filed") });
    const [decided, window] = await Promise.all([call("library_request_decision"), whenAsked(harness.bridge.engine, "approved")]);
    expect(decided.body).toMatchObject({ decided: [{ item: "claw-joint, correction 1", decision: "approved" }], waiting: 0 });
    expect(window.facts[1]).toContain("A peça de onde ele veio não fica aprovada");
    expect(window.art.animations.map(({ name }: any) => name)).toEqual(["correção", "o que foi criticado"]);
    expect((await call("library_query", { entity: "crab" })).body).toMatchObject({ originals: [], lessons: [{ correction: expect.stringMatching(/^good example: the person pressed/) }] });
    const late = await call("library_record_feedback", { id: "claw-no", target: "lesson", lesson: { id: "claw-joint", correction: 1 }, verdict: "refused", points: [{ aspect: "anatomy", text: "The wrist." }], quote: "Not yet.", saidAt: before });
    expect(late.body, "what does not change the state says so").toMatchObject({ now: expect.stringMatching(/^good example/), changedNothing: expect.stringContaining("the approval stands") });
  });
});
