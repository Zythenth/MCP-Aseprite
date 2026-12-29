import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodePngBufferSync } from "../../src/image/png.js";
import { TestHarness } from "../harness/index.js";
import { whenAsked } from "../harness/person.js";
import { readLabel } from "../harness/readLabel.js";

/** Somebody else looks at finished art: first the pictures, and only then what is known about it. */
describe("the look of somebody who did not make it", () => {
  let harness: TestHarness;
  let root: string;
  const previous = process.env.ASEPRITE_LIBRARY_ROOT;
  const configure = (more: object = {}): void => fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" }, ...more }));

  beforeEach(async () => {
    harness = new TestHarness();
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "outside-look-")));
    configure();
    process.env.ASEPRITE_LIBRARY_ROOT = root;
    await harness.setup();
    process.env.ASEPRITE_ALLOWED_PATHS = [harness.directory, root].join(path.delimiter);
    await harness.callTool("new_sprite", { width: 32, height: 32 });
    await box(6, 4, 10, 24, "#8a6b3c");
    await box(16, 6, 12, 4, "#c0c8d8");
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
  const weak = { point: "weak-1", verdict: "limit", at: [20, 7], seen: "The arm of the crane is lost in front of the sky.", tried: "Darker steel was tried, and it was lost on the dark ground instead." };
  async function reviewItself(more: object[] = [weak], fix: Record<string, object> = {}): Promise<any> {
    const { reviewId, points } = (await call("review_artwork")).body;
    return call("review_artwork", { reviewId, answers: [...points.map(({ id }: any) => ({ point: id, verdict: "right", seen: `At ${id} the picture shows flat boxes that touch each other.`, ...fix[id] })), ...more], ...(more.length ? {} : { nothingElseWeak: true }) });
  }
  const parts = [[16, 6, 12, 4]], asked = ["A crane that can be told from afar.", "The bar has to be steel."];
  const met = [1, 2].map((item) => ({ item, met: "yes", seen: `For item ${item}, the post and the pale bar are both seen.` }));
  const whatWasAsked = (folder: string, more: object = {}) => call("record_art_review", { folder, step: "asked", asked: met, ...more });
  const prepare = async (): Promise<string> => { const { body } = await call("prepare_art_review", { parts, asked }); expect(body, JSON.stringify(body)).toMatchObject({ success: true }); return body.folder; };
  const numbers = (folder: string): string[] => fs.readdirSync(path.join(folder, "pictures")).filter((name) => name.endsWith(".png")).map((name) => readLabel(fs.readFileSync(path.join(folder, "pictures", name)).toString("base64"))!);
  const aspects = Object.fromEntries(["anatomy", "proportion", "posture", "overlap", "readability", "coherence"].map((aspect) => [aspect, `For ${aspect}, the tall post and the short arm are both seen.`]));
  const finding = { aspect: "readability", severity: "high", picture: "1-real-size.png", region: [16, 5, 12, 6], seen: "On the light ground the steel bar has nearly the same color.", problem: "The part that lifts is not there for who plays." };
  const firstLook = (folder: string, more: object = {}) => call("record_art_review", { folder, step: "first_look", reviewer: { role: "other_agent", knew: ["nothing"] }, opened: numbers(folder), parts: [{ part: "post", region: [6, 4, 10, 24], told: true }], reading: "A brown post with a pale bar at the top, like a sign or a gallows.", aspects, findings: [finding], ...more });

  it("gives pictures and questions, and keeps every word of the artist apart until the first look is written", async () => {
    expect((await call("prepare_art_review", { parts, asked })).text, "whoever made it looks first").toMatch(/call review_artwork and answer it for frame 1/);
    expect((await reviewItself()).body.toFix).toEqual([]);
    const folder = await prepare(), seen = path.join(folder, "pictures"), files = fs.readdirSync(seen).sort();
    expect(files).toEqual(["1-real-size.png", "2-enlarged.png", "3-grounds.png", "4-shape.png", "5-part-1.png", "review.json"]);
    const packet = fs.readFileSync(path.join(seen, "review.json"), "utf8");
    for (const hidden of ["lost in front", "Darker steel", "limit", "crane", "afar"]) expect(packet).not.toContain(hidden);
    expect(JSON.parse(packet).questions.how_much_it_harms, "the weight comes from what it does, and not from its size").toMatch(/not by how large the place is[^]*unless being thin is the idea/);
    expect(fs.readFileSync(path.join(folder, "artist.json"), "utf8"), "not even by accident, in the folder beside it").not.toMatch(/lost in front|afar/);
    const real = decodePngBufferSync(fs.readFileSync(path.join(seen, "1-real-size.png")));
    expect(real.width, "three grounds and the shape, each with the pixels it has").toBe(4 * 32 + 5 * 8);

    expect((await call("record_art_review", { folder, step: "compare" })).text).toMatch(/first look comes before/);
    expect((await whatWasAsked(folder)).text).toMatch(/first look comes before/);
    expect((await firstLook(folder, { opened: ["12345"] })).text, "the numbers are only in the pictures").toMatch(/Open every picture/);
    expect((await firstLook(folder, { aspects: { readability: aspects.readability } })).text).toMatch(/Missing: anatomy, proportion, posture, overlap, coherence/);
    expect((await firstLook(folder, { findings: [{ ...finding, region: [30, 0, 9, 9] }] })).text).toMatch(/outside the drawing/);
    expect((await firstLook(folder, { findings: [{ ...finding, picture: "mine.png" }] })).text).toMatch(/no picture 'mine.png'/);
    expect((await firstLook(folder, { findings: [{ ...finding, seen: weak.seen }] })).text, "it is not a second look").toMatch(/very words of the artist/);
    expect((await firstLook(folder, { parts: [{ part: "bar", region: [16, 6, 12, 4], told: false }] })).text, "what cannot be told at real size is not left for the enlarged one").toMatch(/'bar' cannot be told at real size/);
    const { body } = await firstLook(folder, { parts: [{ part: "bar", region: [16, 6, 12, 4], told: false, finding: "finding-1" }] });
    expect(body, "what was asked for comes next, and what the artist thinks not yet").toMatchObject({ findings: ["finding-1: readability, 16,5,12,6"], asked: asked.map((words, index) => ({ item: index + 1, words })) });
    expect(JSON.stringify(body)).not.toContain("lost in front");
    expect((await call("record_art_review", { folder, step: "compare" })).text).toMatch(/then what was asked for/);
    expect((await whatWasAsked(folder, { asked: met.slice(1) })).text).toMatch(/Missing: 1/);
    expect((await whatWasAsked(folder, { asked: [{ ...met[0], met: "partly" }, met[1]] })).text, "what is not met has its evidence").toMatch(/Item 1 is not met: say in 'finding'[^]*finding-2/);
    const next = await whatWasAsked(folder, { asked: [{ ...met[0], met: "partly", finding: "finding-2" }, met[1]], findings: [{ ...finding, aspect: "posture", region: [6, 4, 10, 8], seen: "Nothing hangs from the bar, so it could be a sign." }] });
    expect(next.body).toMatchObject({ findings: ["finding-1: readability, 16,5,12,6", "finding-2: posture, 6,4,10,8"], artist: [{ defect: "artist-1", at: [20, 7], seen: weak.seen }] });
    expect((await firstLook(folder)).text, "it does not change after that").toMatch(/already there/);
  });

  it("counts when they saw what the artist saw, and lets it go on only after each finding is answered", async () => {
    await reviewItself();
    const folder = await prepare();
    await firstLook(folder);
    await whatWasAsked(folder);
    const same = { defect: "artist-1", result: "same", finding: "finding-1", seen: "It is the same bar that is lost on a light ground." };
    const { body } = await call("record_art_review", { folder, step: "compare", artist: [{ ...same, notTried: "An outline only on the side of the sky." }] });
    expect(body).toMatchObject({ satisfactory: true, missed: [], missing: ["the answer of the artist to each finding"] });
    expect((await call("request_human_approval")).body, "a finding without an answer is open").toMatchObject({ code: "STILL_TO_FIX" });
    expect((await call("record_art_review", { folder, step: "answer", answers: [{ finding: "finding-1", verdict: "limit", why: "The bar has to be pale to be steel." }] })).text).toMatch(/known by trying/);
    const answered = await call("record_art_review", { folder, step: "answer", answers: [{ finding: "finding-1", verdict: "limit", why: "The bar has to be pale to be steel.", tried: "Two darker tones, and both were lost at night." }] });
    expect(answered.body).toMatchObject({ toFix: [], limits: 1, missing: [], next: expect.stringContaining("Only they approve") });
    configure({ outsideReview: "required" });
    expect((await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" })).body.success).toBe(true);
    const [, window] = await Promise.all([call("library_request_decision", { assetId: "crane" }), whenAsked(harness.bridge.engine)]);
    expect(window.facts.join("\n")).toMatch(/quem revisou foi outra IA, só pelas imagens[^]*a IA deixou como está[^]*: leitura[^]*segundo a IA: Two darker tones[^]*o revisor tinha dito que faltava tentar: An outline only/);
  });

  it("does not count when the artist saw what they did not, and asks about it from then on", async () => {
    await reviewItself();
    const folder = await prepare();
    await firstLook(folder, { findings: [{ ...finding, region: [6, 20, 6, 6] }] });
    await whatWasAsked(folder);
    const said = { defect: "artist-1", seen: "The bar has the color of the sky behind it." };
    expect((await call("record_art_review", { folder, step: "compare", artist: [{ ...said, result: "same", finding: "finding-1" }] })).text, "another place is another thing").toMatch(/is another place/);
    expect((await call("record_art_review", { folder, step: "compare", artist: [{ ...said, result: "missed" }] })).text).toMatch(/say in 'why'/);
    expect((await call("record_art_review", { folder, step: "compare", artist: [{ ...said, result: "missed", why: "Only the middle ground was looked at with care." }] })).text).toMatch(/say in 'severity'/);
    const { body } = await call("record_art_review", { folder, step: "compare", artist: [{ ...said, result: "missed", severity: "medium", why: "Only the middle ground was looked at with care.", askNextTime: "On the lightest ground, which part has nearly the color of what is behind it?" }] });
    expect(body).toMatchObject({ satisfactory: false, missed: [{ defect: "artist-1" }], askedFromNowOn: 1, missing: expect.arrayContaining([expect.stringMatching(/^another look/)]) });
    const again = await prepare();
    expect(JSON.parse(fs.readFileSync(path.join(again, "pictures", "review.json"), "utf8")).alsoLookFor).toEqual(["On the lightest ground, which part has nearly the color of what is behind it?"]);
    await call("record_art_review", { folder, step: "answer", answers: [{ finding: "finding-1", verdict: "disagree", why: "The foot of the post is meant to be as plain as the rest." }] });
    configure({ outsideReview: "required" });
    await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" });
    expect((await call("library_request_decision", { assetId: "crane" })).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringMatching(/the last look from outside missed something[^]*this project asks for it/) });
  });

  it("does not count when the artist answers it, or when it is changed on the way", async () => {
    await reviewItself();
    const mine = await prepare();
    await firstLook(mine, { reviewer: { role: "artist", knew: ["artist_reasons"] } });
    await whatWasAsked(mine);
    const { body } = await call("record_art_review", { folder: mine, step: "compare", artist: [{ defect: "artist-1", result: "same", finding: "finding-1", seen: "It is the same bar that is lost on a light ground." }] });
    expect(body).toMatchObject({ satisfactory: false, missing: expect.arrayContaining([expect.stringMatching(/did not make it/)]) });
    const other = await prepare(), sealed = path.join(other, "artist.json");
    fs.writeFileSync(sealed, fs.readFileSync(sealed, "utf8").replace(/"sealed": ?"(..)/, "\"sealed\": \"AA"));
    expect((await firstLook(other)).text).toMatch(/not the one that was sealed/);
  });

  it("goes on being refined while somebody sees what can be better, with an honest way out and an end", async () => {
    const wrong = { point: "weak-1", verdict: "fix", at: [20, 7], seen: "The bar is too thin for what it lifts." };
    expect((await reviewItself([])).body.success).toBe(true);
    const { reviewId, points } = (await call("review_artwork")).body, right = points.map(({ id }: any) => ({ point: id, verdict: "right", seen: `At ${id} the picture shows flat boxes that touch each other.` }));
    expect((await call("review_artwork", { reviewId, answers: right })).text, "it is said, and not left out").toMatch(/Is anything else weak/);
    expect((await call("review_artwork", { reviewId, answers: [...right, { ...wrong, verdict: "limit" }] })).text).toMatch(/known by trying/);
    await call("review_artwork", { reviewId, answers: [...right, wrong] });
    expect((await call("request_human_approval")).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("too thin") });
    expect((await call("prepare_art_review", { parts, asked })).text, "nor is somebody else asked to find what is known").toMatch(/still to fix/);
    const [, shown] = await Promise.all([call("request_human_approval", { asIs: "The user asked to see the crane now." }), whenAsked(harness.bridge.engine, "changes_requested", "Thicker")]);
    expect(JSON.stringify(shown)).toContain("Mostrado com algo por corrigir. O motivo, segundo a IA: The user asked to see the crane now.");
    await box(16, 10, 12, 1, "#c0c8d8");
    expect((await call("request_human_approval")).body, "corrected, and not looked at again").toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("Look at it again") });
    // They answered in the first round, so the five count from there.
    for (let round = 2; round <= 6; round++) { await box(16, 9 + round, 12, 1, "#c0c8d8"); await reviewItself([{ ...wrong, seen: `The bar is still too thin, in round ${round}.` }]); }
    const [, last] = await Promise.all([call("request_human_approval"), whenAsked(harness.bridge.engine, "changes_requested", "Enough")]);
    expect(JSON.stringify(last), "it does not go on for ever, and says what is open").toContain("still too thin, in round 6");
  });

  const same = { defect: "artist-1", result: "same", finding: "finding-1", seen: "It is the same bar that is lost on a light ground." };
  const ask = async (args: object = {}): Promise<any> => {
    const [answered, window] = await Promise.all([call("request_human_approval", { ...args }), whenAsked(harness.bridge.engine, "changes_requested", "No")]);
    return { ...answered, read: [...window.notes.map(({ text }: any) => text), ...window.facts].join("\n") };
  };

  it("needs another look from outside after a correction, and tells what the last one left when it is shown anyway", async () => {
    await reviewItself();
    const folder = await prepare();
    await firstLook(folder);
    await whatWasAsked(folder);
    await call("record_art_review", { folder, step: "compare", artist: [same] });
    await call("record_art_review", { folder, step: "answer", answers: [{ finding: "finding-1", verdict: "fix", why: "It can be made darker and thicker there." }] });
    await box(0, 31, 1, 1, "#000000");
    await reviewItself([]);
    expect((await call("request_human_approval")).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("The last look from outside left 1 thing(s) open") });
    await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" });
    expect((await call("library_request_decision", { assetId: "crane" })).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("was at another drawing") });
    const { read } = await ask({ asIs: "The user asked to see it as it is." });
    expect(read).toMatch(/^Mostrado sem outra revisão de fora, embora a última tenha deixado algo em aberto\. O motivo, segundo a IA: The user asked/);
    expect(read).toMatch(/Ninguém além de quem desenhou olhou esta arte como ela está[^]*viu um desenho anterior a este e deixou em aberto: leitura\. “On the light ground/);
  });

  it("finds out a step that was changed after the next one was written", async () => {
    await reviewItself();
    const folder = await prepare();
    await firstLook(folder);
    await whatWasAsked(folder);
    await call("record_art_review", { folder, step: "compare", artist: [same] });
    const file = path.join(folder, "first-look.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("other_agent", "person"));
    expect((await call("record_art_review", { folder, step: "answer", answers: [{ finding: "finding-1", verdict: "disagree", why: "The bar is good as it is, and nothing is lost." }] })).text).toMatch(/first-look\.json was changed after the next step/);
    expect((await call("request_human_approval")).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("is gone or was changed") });
    await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" });
    expect((await call("library_request_decision", { assetId: "crane" })).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("is gone or was changed") });
    expect((await ask({ asIs: "The user asked to see it as it is." })).read, "it counts as no look, and that is told").toContain("Uma revisão de fora desta arte se perdeu ou foi alterada depois de escrita, e não conta.");
  });

  it("does not let who looks close a defect that only the artist sees", async () => {
    await reviewItself();
    const disagree = { defect: "artist-1", result: "disagree", seen: "The bar is seen well enough on every ground." };
    const looked = async (matters: string[]): Promise<any> => {
      const folder = await prepare();
      await firstLook(folder, { findings: [] });
      await whatWasAsked(folder);
      expect((await call("record_art_review", { folder, step: "compare", artist: [disagree] })).body).toMatchObject({ satisfactory: false, noDefectForThem: [{ defect: "artist-1" }], missing: [expect.stringContaining("does not take for one")] });
      expect((await call("request_human_approval")).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("wait for the answer of the artist") });
      return (await call("record_art_review", { folder, step: "answer", answers: [], matters })).body;
    };
    expect(await looked(["artist-1"])).toMatchObject({ satisfactory: false });
    expect((await call("request_human_approval")).body, "it matters, and nobody else saw it").toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("have somebody else look") });
    expect(await looked([])).toMatchObject({ satisfactory: true });
    expect((await ask()).read, "accepted, and the person reads both").toMatch(/Quem desenhou via um defeito: “The arm of the crane[^]*Para o revisor não é: “The bar is seen well/);
  });

  it("takes for the same defect only something in its place", async () => {
    await reviewItself();
    const folder = await prepare();
    await firstLook(folder, { findings: [{ ...finding, region: [0, 0, 32, 32], seen: "Something in the whole drawing is not quite right." }] });
    await whatWasAsked(folder);
    expect((await call("record_art_review", { folder, step: "compare", artist: [same] })).text).toMatch(/which is most of the drawing/);
    const { reviewId, points } = (await call("review_artwork")).body;
    const answers = points.map(({ id }: any, index: number) => ({ point: id, verdict: index ? "right" : "limit", seen: `At ${id} the picture shows flat boxes that touch each other.`, ...(index ? {} : { tried: "Another tone was tried there, and it was worse." }) }));
    expect((await call("review_artwork", { reviewId, answers, nothingElseWeak: true })).text, "a limit has a place too").toMatch(/give in 'at'/);
  });

  it("does not go without the lessons of the library, nor by the name of the file", async () => {
    await call("library_record_feedback", { id: "claw", target: "art", points: [{ aspect: "anatomy", text: "Show how it moves." }], quote: "The claw does not convince me.", saidAt: "2026-01-02T10:00:00Z", type: "unit", entity: "crab" });
    await call("library_record_lesson", { id: "claw-joint", from: ["claw"], aspects: ["anatomy"], traits: ["joint"], diagnosis: "It has no joint.", principle: "What acts shows how.", lookFor: "Where does it bend?", picture: { region: [16, 6, 12, 4] } });
    await reviewItself();
    expect((await call("prepare_art_review", { parts, asked })).text).toMatch(/has 1 problem\(s\)[^]*Call library_query/);
    await call("library_query", { type: "other", entity: "bush" });
    expect(path.basename(await prepare()), "looking is enough").toBe("look-1");
  });

  it("says in each window only what held that version, and counts the rounds from the last answer", async () => {
    await reviewItself([]);
    await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" });
    const decide = async (args: object, decision: "changes_requested" | undefined = undefined): Promise<any> => (await Promise.all([call("library_request_decision", { assetId: "crane", ...args }), whenAsked(harness.bridge.engine, decision, "No", decision && "other")]))[1];
    expect((await decide({ asIs: "The user asked to see it." })).notes.map(({ text }: any) => text).join(), "nothing held it").not.toContain("Mostrado");
    configure({ outsideReview: "required" });
    expect((await decide({ asIs: "The user asked to see it." })).notes[0].text).toBe("Mostrado sem a revisão de fora que este projeto pede. O motivo, segundo a IA: The user asked to see it.");
    configure();
    const submit = async (round: number): Promise<void> => {
      await box(16, 9 + round, 12, 1, "#c0c8d8");
      await reviewItself([{ point: "weak-1", verdict: "fix", at: [20, 7], seen: `The bar is still too thin, in round ${round}.` }]);
      await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" });
    };
    const held = async (): Promise<void> => expect((await call("library_request_decision", { assetId: "crane" })).body).toMatchObject({ code: "STILL_TO_FIX" });
    for (const round of [1, 2, 3, 4]) { await submit(round); await held(); }
    await submit(5);
    expect((await decide({}, "changes_requested")).facts.join("\n"), "after five, as it is").toContain("ainda falta corrigir");
    await submit(6);
    await held();
  });

  describe("where the person already pointed", () => {
    const words = "The bar sticks out, and nothing holds it.";
    const said = (id: string, more: object) => call("library_record_feedback", { id, points: [{ aspect: "contact", text: "Show what holds it." }], type: "structure", entity: "crane", ...more });
    beforeEach(async () => {
      await said("bar", { target: "art", quote: words, saidAt: "2026-01-02T10:00:00Z" });
      expect((await call("library_record_lesson", { id: "loose-bar", from: ["bar"], aspects: ["contact"], traits: ["attachment"], type: "structure", entity: "crane", diagnosis: "It only touches the post.", principle: "What is held shows by what.", lookFor: "What holds the part that sticks out?", picture: { region: [16, 5, 12, 6] } })).isError).toBe(false);
      await box(16, 7, 12, 2, "#5a6482");
    });

    it("does not let the artist call it small, and shows that place to who looks without saying why", async () => {
      expect((await call("review_artwork")).body, "also when nobody asked the library").toMatchObject({ theyPointedHere: [{ lesson: "loose-bar", at: "16,5 12x6", said: words }] });
      await call("library_query", { type: "other", entity: "bush" });
      await reviewItself();
      expect((await call("request_human_approval")).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining(`already criticized this place of the drawing ("${words}")`) });
      const { body } = await call("prepare_art_review", { parts: [[6, 4, 10, 8]], asked });
      expect(body.shownWithoutSaying).toMatch(/at 16,5,12,6, so that is shown from close/);
      const packet = fs.readFileSync(path.join(body.folder, "pictures", "review.json"), "utf8");
      expect(fs.readdirSync(path.join(body.folder, "pictures"))).toContain("6-part-2.png");
      for (const hidden of ["criticized", "sticks out", "loose-bar", "pointed"]) expect(packet).not.toContain(hidden);
      const { read } = await ask({ asIs: "A thicker bar was tried, and it hides the post." });
      expect(read).toMatch(/^Mostrado com algo que a IA deixou como está num lugar que você já criticou\. O motivo, segundo a IA: A thicker bar/);
      expect(read).toContain(`Você já criticou este lugar (“${words}”), e a IA deixou como está (fraqueza que ela mesma viu): “The arm of the crane is lost`);
    });

    it("does not let both of them settle it either, in the window of the sprite or in that of the library", async () => {
      await call("library_query", { type: "other", entity: "bush" });
      await reviewItself([]);
      const folder = await prepare();
      await firstLook(folder);
      await whatWasAsked(folder);
      await call("record_art_review", { folder, step: "compare" });
      await call("record_art_review", { folder, step: "answer", answers: [{ finding: "finding-1", verdict: "disagree", why: "The bar is good as it is, and nothing is lost." }] });
      expect((await call("request_human_approval")).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("On the light ground") });
      await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" });
      expect((await call("library_request_decision", { assetId: "crane" })).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("had already criticized this place") });
      const [, window] = await Promise.all([call("library_request_decision", { assetId: "crane", asIs: "Another tone was tried, and it was worse." }), whenAsked(harness.bridge.engine, undefined, "")]);
      expect(window.facts.join("\n")).toContain(`Você já criticou este lugar (“${words}”)`);
    });

    it("is still there when another corner changes, and is not what covers the whole drawing", async () => {
      await call("library_query", { type: "other", entity: "bush" });
      await reviewItself([]);
      const folder = await prepare(), whole = { ...finding, region: [0, 0, 32, 32], seen: "The brown and the steel do not go together at all." };
      await firstLook(folder, { findings: [finding, whole] });
      await whatWasAsked(folder);
      await call("record_art_review", { folder, step: "compare" });
      await call("record_art_review", { folder, step: "answer", answers: [1, 2].map((number) => ({ finding: `finding-${number}`, verdict: "limit", why: `Of the two, number ${number} did not get better.`, tried: "Another tone was tried there, and it was worse." })) });
      await box(6, 27, 1, 1, "#000000");
      await reviewItself([]);
      const { body } = await call("request_human_approval");
      expect(body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringMatching(/and 1 thing\(s\) there stay as they are: "On the light ground/) });
      expect((await ask({ asIs: "Another tone was tried, and it was worse." })).read).toMatch(/Você já criticou este lugar[^]*“On the light ground/);
      await box(16, 5, 12, 6, "#223344");
      await reviewItself([]);
      expect((await ask()).read, "painted again, and looked at").not.toContain("Você já criticou");
    });

    it("does not go away when the agent reads the same criticism again", async () => {
      await call("library_query", { type: "other", entity: "bush" });
      const again = (id: string, replaces: string, picture: object) => call("library_record_lesson", { id, replaces, from: ["bar"], aspects: ["contact"], traits: ["attachment"], type: "structure", entity: "crane", diagnosis: "It only touches the post, seen better.", principle: "What is held shows by what.", lookFor: "What holds the part that sticks out?", picture });
      expect((await again("bar-2", "loose-bar", {})).body.next, "without a place, it says so").toMatch(/You did not mark where the problem is/);
      expect((await again("bar-3", "bar-2", { region: [6, 20, 6, 6] })).body.next).not.toMatch(/did not mark/);
      expect((await call("review_artwork")).body.theyPointedHere).toEqual([{ lesson: "bar-3", at: "6,20 6x6", said: words }, { lesson: "bar-3", at: "16,5 12x6", said: words }]);
      await reviewItself();
      expect((await call("request_human_approval")).body).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("already criticized this place") });
    });

    it("is not solved by another drawing that they approved and that has the same there", async () => {
      configure({ chatApprovals: true });
      await said("hook", { target: "art", quote: "There should be a hook here.", saidAt: "2026-01-02T10:00:00Z" });
      await call("library_record_lesson", { id: "no-hook", from: ["hook"], aspects: ["contact"], traits: ["attachment"], type: "structure", entity: "crane", diagnosis: "Nothing hangs from the bar.", principle: "What lifts has something to lift with.", lookFor: "What does it lift with?", picture: { region: [20, 12, 8, 8] } });
      const pointed = async (): Promise<string[]> => ((await call("review_artwork")).body.theyPointedHere ?? []).map(({ lesson }: any) => lesson);
      expect(await pointed()).toContain("no-hook");
      await call("save_sprite_as", { filePath: path.join(harness.directory, "crane.aseprite") });
      await call("new_sprite", { width: 32, height: 32 });
      await box(2, 2, 6, 6, "#ff0000");
      await call("library_submit", { assetId: "button", type: "structure", entity: "button" });
      expect((await said("button-yes", { target: "art", item: { assetId: "button", version: 1 }, verdict: "approved", quote: "I approve the button.", saidAt: new Date().toISOString(), saidIn: "message 8" })).body).toMatchObject({ inForce: 1 });
      await call("new_sprite", { width: 32, height: 32 });
      await box(6, 4, 10, 24, "#8a6b3c");
      await box(16, 7, 12, 2, "#5a6482");
      expect(await pointed(), "empty there in both").toContain("no-hook");
    });

    it("tells what is open before it is shown in a chat, and again when they approve it", async () => {
      configure({ chatApprovals: true, outsideReview: "required" });
      await reviewItself([weak, { point: "weak-2", verdict: "fix", at: [8, 20], seen: "The foot is too thin for what it carries." }]);
      const { body } = await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" });
      expect(body.notReadyForThem).toMatch(/still to fix: "The foot is too thin[^]*look of somebody who did not make it/);
      expect(body.next).toMatch(/not ready for the person yet[^]*tell them each of those things[^]*'verdict'/);
      expect(body.next).not.toMatch(/window/);
      const answer = (await said("yes", { target: "art", item: { assetId: "crane", version: 1 }, verdict: "approved", quote: "I approve the crane.", saidAt: new Date().toISOString(), saidIn: "message 8" })).body;
      expect(answer, "their word counts, and they know").toMatchObject({ inForce: 1, leftOpen: [expect.stringContaining("The foot is too thin"), expect.stringContaining("already criticized this place"), expect.stringContaining("did not make it")], aboutLeftOpen: expect.stringContaining("Tell them now") });
      expect((await call("library_query", { mode: "detail", ids: ["crane"] })).body.entries[0].openWhenApproved).toHaveLength(3);
      expect((await call("library_query", { mode: "history", assetId: "crane" })).body.versions[0].openWhenApproved).toHaveLength(3);
      await call("library_submit", { assetId: "crane-2", type: "structure", entity: "crane" });
      expect((await said("yes-2", { target: "art", item: { assetId: "crane-2", version: 1 }, verdict: "approved", quote: "I approve the crane.", saidAt: new Date().toISOString(), saidIn: "message 8" })).body.sameMessage).toMatch(/already approved crane\./);
    });

    it("ends when they approve the whole piece with that place as it is, and is back once the place changes", async () => {
      configure({ chatApprovals: true });
      const pointed = async (): Promise<unknown> => (await call("review_artwork")).body.theyPointedHere;
      await call("library_submit", { assetId: "crane", type: "structure", entity: "crane" });
      expect(await pointed(), "submitted is not approved").toHaveLength(1);
      const verdict = (id: string, one: string, more: object = {}) => said(id, { target: "art", item: { assetId: "crane", version: 1 }, verdict: one, quote: `${one}: the crane.`, saidAt: new Date().toISOString(), saidIn: "message 8", ...more });
      expect((await verdict("nice", "better")).body).toMatchObject({ state: "candidate" });
      expect(await pointed(), "nor is praise").toHaveLength(1);
      expect((await verdict("yes", "approved")).body).toMatchObject({ item: "crane v1", state: "approved_in_chat", inForce: 1, officialCopy: "ok", approval: expect.stringContaining("It was not pressed") });
      expect(await pointed()).toBeUndefined();
      await box(6, 27, 1, 1, "#000000");
      expect(await pointed(), "another corner of the next version").toBeUndefined();
      await box(16, 7, 12, 1, "#223344");
      expect(await pointed()).toHaveLength(1);
    });

    it("ends when they approve how it was solved, or take the criticism back", async () => {
      configure({ chatApprovals: true });
      const held = async (): Promise<string> => { await reviewItself(); return (await call("request_human_approval", { asIs: undefined })).text; };
      await call("library_query", { type: "other", entity: "bush" });
      expect(await held()).toMatch(/already criticized this place/);
      await call("library_record_correction", { lesson: "loose-bar", change: "The bar is darker, and it is part of the post.", picture: {} });
      expect(await held(), "waiting is not approved").toMatch(/already criticized this place/);
      const { isError, text } = await said("good", { target: "lesson", lesson: { id: "loose-bar", correction: 1 }, verdict: "approved", quote: "I approve this bar.", saidAt: new Date(Date.now() + 1000).toISOString(), saidIn: "message 7" });
      expect(isError, text).toBe(false);
      await reviewItself();
      expect((await ask()).read).not.toContain("Você já criticou");
    });
  });
});
