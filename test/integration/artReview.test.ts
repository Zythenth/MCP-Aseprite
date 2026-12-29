import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TestHarness } from "../harness/index.js";
import { whenAsked } from "../harness/person.js";

const saw = (point: string): string => `At ${point} the parts are drawn as separate squares of one color.`;

describe("review of finished art", () => {
  let harness: TestHarness;
  let root: string;
  const previous = process.env.ASEPRITE_LIBRARY_ROOT;

  beforeEach(async () => {
    harness = new TestHarness();
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "art-review-")));
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" } }));
    process.env.ASEPRITE_LIBRARY_ROOT = root;
    await harness.setup();
    process.env.ASEPRITE_ALLOWED_PATHS = [harness.directory, root].join(path.delimiter);
    await harness.callTool("new_sprite", { width: 24, height: 24 });
    // Two boxes, each with its own outline, one right below the other.
    for (const [y, color] of [[2, "#4c74b4"], [12, "#a93845"]] as const) {
      await harness.callTool("draw_rectangle", { x: 4, y, width: 14, height: 10, color: "#20182a", filled: true });
      await harness.callTool("draw_rectangle", { x: 5, y: y + 1, width: 12, height: 8, color, filled: true });
    }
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
  const asIs = { asIs: "The user asked to see it now." };
  const answersTo = (points: any[], more: Record<string, object> = {}) => points.map(({ id }) => ({ point: id, verdict: "right", seen: saw(id), ...more[id] }));

  it("asks about each aspect with its own picture, and takes an answer to every point", async () => {
    const { body, pictures } = await call("review_artwork");
    expect(Object.keys(body.questions)).toEqual(["contact", "light", "volume", "anatomy", "proportion", "coherence"]);
    expect(body.points[0]).toMatchObject({ id: "contact-1", doubt: expect.stringContaining("only through outline") });
    expect(pictures).toHaveLength(body.pictures.length);
    expect(body.points.every((point: any) => point.pictures.every((number: number) => body.pictures[number - 1].n === number))).toBe(true);

    const { reviewId, points } = body, answers = answersTo(points);
    for (const [wrong, why] of [
      [answers.slice(1), /Missing: contact-1/],
      [[...answers, { ...answers[0], point: "contact-9" }], /Not in this review: contact-9/],
      [answers.map((one, index) => index ? one : { ...one, seen: "Looks fine." }), /say what the picture shows/],
      [answers.map((one) => ({ ...one, seen: saw("every point") })), /same text/],
      [answersTo(points, { "contact-1": { verdict: "fix" } }), /'at'/],
      [answersTo(points, { "contact-1": { verdict: "fix", at: [99, 0] } }), /outside the drawing/],
    ] as const) {
      const refused = await call("review_artwork", { nothingElseWeak: true, reviewId, answers: wrong });
      expect(refused.isError, String(why)).toBe(true);
      expect(refused.text).toMatch(why);
    }
    const taken = await call("review_artwork", { nothingElseWeak: true, reviewId, answers: answersTo(points, { "contact-1": { verdict: "fix", at: [8, 11] } }) });
    expect(taken.body).toMatchObject({ success: true, toFix: [{ point: "contact-1", at: [8, 11] }], next: expect.stringContaining("approves nothing") });
  });

  it("is about the pixels that were looked at, and no longer after they change", async () => {
    const { body: { reviewId, points } } = await call("review_artwork");
    await harness.callTool("draw_rectangle", { x: 8, y: 10, width: 4, height: 4, color: "#e3cfa3", filled: true });
    expect((await call("review_artwork", { nothingElseWeak: true, reviewId, answers: answersTo(points) })).text).toMatch(/changed after this review/);
    expect((await call("review_artwork", { reviewId: "nothing", answers: answersTo(points) })).text).toMatch(/not known/);
  });

  it("asks about the whole after a part was corrected, with what was to be fixed", async () => {
    const first = (await call("review_artwork")).body, whole = (body: any) => body.points.find(({ id }: any) => id === "proportion-1");
    expect(whole(first)).not.toHaveProperty("correctedSinceTheLastReview");
    expect(whole(first).pictures.map((number: number) => first.pictures[number - 1].shows), "never only a part of it").toEqual([expect.stringMatching(/^real size/), "the whole drawing", expect.stringContaining("only the shape")]);
    expect(first.questions.proportion).toMatch(/A part can be right alone and wrong here/);
    await call("review_artwork", { nothingElseWeak: true, reviewId: first.reviewId, answers: answersTo(first.points, { "contact-1": { verdict: "fix", at: [8, 11] } }) });
    expect(whole((await call("review_artwork")).body), "nothing was corrected yet").not.toHaveProperty("correctedSinceTheLastReview");
    const corrected = await call("draw_rectangle", { x: 8, y: 10, width: 4, height: 4, color: "#e3cfa3", filled: true });
    expect(corrected.isError).toBe(false);
    expect(whole((await call("review_artwork")).body).correctedSinceTheLastReview).toEqual([`8,11: ${saw("contact-1")}`]);
  });

  it("refuses a light where nothing is drawn, and asks about the one that is given", async () => {
    expect((await call("review_artwork", { lights: [[0, 0]] })).text).toMatch(/nothing drawn at 0,0/);
    const { body } = await call("review_artwork", { lights: [[8, 16]] });
    expect(body.points.find(({ id }: any) => id === "light-1")).toMatchObject({ measured: { shareOfNearSurfaceInItsColor: expect.any(Number) } });
    expect(body.questions.light).toContain("face this light");
  });

  it("tells the person who decides what the agent would still fix, or that it did not look", async () => {
    const piece = { assetId: "box-base", type: "unit", entity: "box" };
    expect((await call("library_submit", piece)).body).toMatchObject({ success: true, notReviewed: expect.stringContaining("1 of 1") });
    const [, first] = await Promise.all([call("library_request_decision"), whenAsked(harness.bridge.engine, "changes_requested", "Close the gap", "other")]);
    expect(first.facts.join("\n")).toContain("A IA não revisou esta arte por aspecto");

    await harness.callTool("draw_rectangle", { x: 6, y: 4, width: 3, height: 2, color: "#7fa9dc", filled: true });
    const { body: { reviewId, points } } = await call("review_artwork");
    await call("review_artwork", { nothingElseWeak: true, reviewId, answers: answersTo(points, { "contact-1": { verdict: "fix", at: [8, 11] } }) });
    expect((await call("library_submit", piece)).body).toMatchObject({ success: true, version: 2, stillToFix: 1 });
    const [, second] = await Promise.all([call("library_request_decision", asIs), whenAsked(harness.bridge.engine, "approved")]);
    expect(second.facts.join("\n")).toContain("revisou por aspecto 1 de 1 quadro e diz que ainda falta corrigir: encontro das partes");
    expect(second.facts.join("\n"), "it doubted the same place").not.toContain("O programa não apontou nada");
    expect((await call("library_query", { mode: "detail", ids: ["box-base"] })).body.entries[0].agentStillToFix).toEqual([expect.stringContaining("contact")]);
  });

  it("keeps telling the person what was said to be fixed, and what the program measured, when the agent changes its mind", async () => {
    const piece = { assetId: "box-base", type: "unit", entity: "box" };
    const { body: first } = await call("review_artwork");
    await call("review_artwork", { nothingElseWeak: true, reviewId: first.reviewId, answers: answersTo(first.points, { "contact-1": { verdict: "fix", at: [8, 11] } }) });
    // Opening another one takes nothing back by itself.
    const { body: second } = await call("review_artwork");
    expect((await call("library_submit", { ...piece, trial: true })).body).toMatchObject({ stillToFix: 1 });
    const taken = await call("review_artwork", { nothingElseWeak: true, reviewId: second.reviewId, answers: answersTo(second.points) });
    expect(taken.body).toMatchObject({ toFix: [], doubtsSetAside: ["contact-1"] });
    // Nor does answering the same one again.
    await call("review_artwork", { nothingElseWeak: true, reviewId: second.reviewId, answers: answersTo(second.points) });

    await call("library_submit", piece);
    const [, asked] = await Promise.all([call("library_request_decision", { assetId: "box-base", ...asIs }), whenAsked(harness.bridge.engine, "changes_requested", "Close the gap", "other")]);
    const read = asked.facts.join("\n");
    expect(read).not.toContain("não achou mais o que corrigir");
    expect(read).toContain("A IA disse que faltava corrigir e depois que está certo, sem mudar o desenho: encontro das partes");
    expect(read).toContain("O programa ficou em dúvida, e a IA respondeu que está certo ou é de propósito: encontro das partes");
    expect(read).not.toContain("O programa não apontou nada");
    expect((await call("library_query", { mode: "detail", ids: ["box-base"] })).body.entries[0]).toMatchObject({ agentTookBack: [expect.stringContaining("contact")], doubtsAgentSetAside: [expect.stringContaining("contact")] });
    const [, shown] = await Promise.all([call("request_human_approval", asIs), whenAsked(harness.bridge.engine, "changes_requested", "Close it")]);
    expect(JSON.stringify(shown)).toContain("O programa aponta: encontro das partes (quadro 1) em dúvida, e a IA disse para corrigir e depois que está certo, sem mudar o desenho");
  });

  it("keeps a doubt about a light when the same drawing is reviewed again without naming the light", async () => {
    const lit = await call("review_artwork", { lights: [[8, 16]] });
    expect(lit.body.points.filter(({ doubt }: any) => doubt).map(({ id }: any) => id)).toEqual(["contact-1", "light-1"]);
    await call("review_artwork", { nothingElseWeak: true, reviewId: lit.body.reviewId, answers: answersTo(lit.body.points) });
    const asked = async (): Promise<string> => {
      const [, shown] = await Promise.all([call("request_human_approval", {}), whenAsked(harness.bridge.engine, "changes_requested", "Light it")]);
      return shown.facts.join("\n");
    };
    expect(await asked()).toContain("luz (quadro 1) em dúvida, e a IA disse que está certo");
    for (let again = 0; again < 2; again++) {
      const { body } = await call("review_artwork");
      expect(body.points.find(({ id }: any) => id === "light-1")).not.toHaveProperty("doubt");
      await call("review_artwork", { nothingElseWeak: true, reviewId: body.reviewId, answers: answersTo(body.points) });
      expect(await asked()).toContain("luz (quadro 1) em dúvida, e a IA disse que está certo");
    }
    await call("library_submit", { assetId: "box-base", type: "unit", entity: "box" });
    const [, decision] = await Promise.all([call("library_request_decision"), whenAsked(harness.bridge.engine, "changes_requested", "Light it", "other")]);
    expect(decision.facts.join("\n")).toContain("está certo ou é de propósito: encontro das partes, luz");
  });

  it("puts what the agent would still fix among the open points of an approval", async () => {
    const { body: { reviewId, points } } = await call("review_artwork");
    await call("review_artwork", { nothingElseWeak: true, reviewId, answers: answersTo(points, { "contact-1": { verdict: "fix", at: [8, 11] } }) });
    const [, shown] = await Promise.all([call("request_human_approval", asIs), whenAsked(harness.bridge.engine, "changes_requested", "Close it")]);
    expect(JSON.stringify(shown)).toContain("encontro das partes, quadro 1: At contact-1");
  });
});
