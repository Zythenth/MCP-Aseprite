import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodePngBufferSync, encodeRgbaToPngBuffer, type ImageBuffer } from "../../src/image/png.js";
import { COURIER_LEGEND, courier, sentry, SENTRY_STRIDE, sentryWalk } from "../visual/figures/tuning.js";
import { chipped, usedColors } from "../visual/support/mishaps.js";
import { buildReviewTuning } from "../visual/review/tuning.js";
import { hasRealEditor, RealEditor, REPO, sleep } from "./harness/editor.js";

describe.skipIf(!hasRealEditor)("visual analysis of art drawn in the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start(); });
  afterAll(async () => { await editor?.stop(); });

  /** Puts the images in a new document, one per frame, with a tag that repeats. */
  async function load(name: string, images: readonly ImageBuffer[]): Promise<void> {
    const files = images.map((image, index) => {
      const file = path.join(editor.workspace, `${name}-${index}.png`);
      fs.writeFileSync(file, encodeRgbaToPngBuffer(image.data, image.width, image.height));
      return file;
    });
    await editor.lua(`
      local sprite = Sprite(${images[0].width}, ${images[0].height})
      for index, file in ipairs({${files.map((file) => JSON.stringify(file)).join(",")}}) do
        if index > 1 then sprite:newEmptyFrame(index) end
        sprite:newCel(sprite.layers[1], index, Image{ fromFile = file }, Point(0, 0))
      end
      local tag = sprite:newTag(1, #sprite.frames)
      tag.name = "cycle"
      app.sprite = sprite
      return "done"`);
  }
  const enlarge = (image: ImageBuffer): ImageBuffer => {
    const data = new Uint8Array(256 * 256 * 4);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const from = ((y >> 3) * image.width + (x >> 3)) * 4; data.set(image.data.subarray(from, from + 4), (y * 256 + x) * 4); }
    return { width: 256, height: 256, data };
  };
  const accusations = (json: any): any[] => json.findings.filter((finding: any) => finding.severity === "warning");
  const png = (block: any): PNG => PNG.sync.read(Buffer.from(block.data, "base64"));

  it("points at the frames without the rifle, shows them between their neighbors, and accuses nothing in the correct walk", async () => {
    await load("walk", sentryWalk());
    const sound = await editor.call("analyze_animation_temporal", { tagName: "cycle", locomotion: { kind: "in_place", pxPerFrame: SENTRY_STRIDE, facing: "right" } });
    expect(accusations(sound.json)).toEqual([]);
    expect(sound.images).toEqual([]);
    expect(sound.json.summary.passedRules).toContain("foot_sliding");

    await load("no-rifle", sentryWalk((frame) => frame === 4 || frame === 5 ? { omit: ["rifle"] } : {}));
    const faulty = await editor.call("analyze_animation_temporal", { tagName: "cycle" });
    expect(accusations(faulty.json)).toEqual([expect.objectContaining({ ruleId: "missing_part", affectedFrames: [5, 6] })]);
    expect(faulty.json.summary.notEvaluatedRules).toContainEqual(expect.objectContaining({ rule: "foot_sliding" }));
    expect(faulty.json.evidence).toEqual([expect.objectContaining({ panels: ["frame 4", "frame 5", "frame 6", "frame 7"] })]);
    expect(faulty.images).toHaveLength(1);
    expect(png(faulty.images[0]).width).toBeGreaterThan(png(faulty.images[0]).height);
    expect((await editor.call("analyze_animation_temporal", { tagName: "cycle", includeEvidence: false })).images).toEqual([]);
  });

  it("notices feet that move at another speed than the unit", async () => {
    await load("walk-speed", sentryWalk());
    const { json } = await editor.call("analyze_animation_temporal", { tagName: "cycle", locomotion: { kind: "in_place", pxPerFrame: SENTRY_STRIDE + 2, facing: "right" } });
    expect(accusations(json).map((finding: any) => finding.ruleId)).toEqual(["foot_sliding"]);
  });

  it("shows the gap in the outline, judges the given palette, and lets a reviewed finding be waived", async () => {
    const clean = courier();
    await load("courier", [clean]);
    expect(accusations((await editor.call("lint_pixel_art", { palette: usedColors(clean) })).json)).toEqual([]);

    await load("chipped", [chipped(clean, [[5, 14]], COURIER_LEGEND.c)]);
    const chippedReport = await editor.call("lint_pixel_art");
    const [gap] = accusations(chippedReport.json);
    expect(gap).toMatchObject({ rule: "broken_outline", region: { x: 5, y: 14 } });
    expect(chippedReport.json.notEvaluated).toContainEqual(expect.objectContaining({ rule: "off_palette_color" }));
    // The crop has the very pixels of the document, enlarged.
    const [note] = chippedReport.json.evidence;
    const crop = png(chippedReport.images[0]);
    const canvas = decodePngBufferSync(Buffer.from((await editor.call("get_canvas")).images[0].data, "base64"));
    const factor = canvas.width / clean.width;
    const at = (image: { width: number; data: Uint8Array }, x: number, y: number): number[] => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)];
    expect(Number.isInteger(factor)).toBe(true);
    const middle = Math.floor(note.scale / 2), half = Math.floor(factor / 2);
    const found = [0, 1, 2, 3, 4, 5, 6, 7, 8].some((margin) =>
      at(crop, margin + (5 - note.crop.x) * note.scale + middle, margin + (14 - note.crop.y) * note.scale + middle).join() === at(canvas, 5 * factor + half, 14 * factor + half).join());
    expect(found).toBe(true);

    await editor.ok("add_lint_waiver", { rule: "broken_outline", reason: "Reviewed on purpose" });
    const waived = await editor.call("lint_pixel_art");
    expect(accusations(waived.json).filter((finding) => finding.rule === "broken_outline")).toEqual([]);
    const outside = await editor.call("lint_pixel_art", { palette: usedColors(clean).slice(1) });
    expect(accusations(outside.json).map((finding) => finding.rule)).toContain("off_palette_color");
  });

  it("keeps answering the client while a large animation is analyzed", async () => {
    await load("large", Array.from({ length: 24 }, (_, frame) => enlarge(sentry(frame))));
    let running = true;
    const analysis = editor.call("analyze_animation_temporal", { tagName: "cycle" }).finally(() => { running = false; });
    let answers = 0;
    while (running) { await editor.call("aseprite_status"); answers++; }
    expect(accusations((await analysis).json)).toEqual([]);
    // Counted, not timed, because a busy computer delays every answer. A blocked server gives none until the end.
    expect(answers).toBeGreaterThanOrEqual(20);
  });

  it("records the analysis on the sprite it read, when the person goes to another tab before it ends", async () => {
    // Many colors make the analysis last for seconds after the frames are read.
    const colorful = (frame: number): ImageBuffer => {
      const data = new Uint8Array(256 * 256 * 4);
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) data.set([x, y, frame * 8, 255], (y * 256 + x) * 4);
      return { width: 256, height: 256, data };
    };
    await load("large-tab", Array.from({ length: 6 }, (_, frame) => colorful(frame)));
    // This server leaves a mark for each description of the animation that it receives. An analysis asks for one before the frames and one after them.
    const marks = path.join(editor.home, "descriptions-read");
    fs.writeFileSync(marks, "");
    const client = await editor.connectClient({ NODE_OPTIONS: `--import=${pathToFileURL(path.join(REPO, "test/real/harness/markDescriptions.mjs"))}`, TEST_MARKS_FILE: marks });
    await editor.waitConnected(client);
    const { documentId } = await editor.ok("aseprite_status", {}, client);
    await editor.ok("create_animation_workflow", { name: "walk", authorId: "tester", targetSelection: { tagName: "cycle" } }, client);

    let running = true;
    const before = fs.statSync(marks).size;
    const analysis = editor.call("analyze_animation_temporal", { tagName: "cycle", includeEvidence: false }, client).finally(() => { running = false; });
    // A change of tab while the frames are read refuses the call. What matters here comes after that.
    while (running && fs.statSync(marks).size < before + 2) await sleep(5);
    await editor.lua(`local other = Sprite(4, 4) app.sprite = other return "done"`);
    expect(running, "the tab changed before the analysis ended").toBe(true);

    const { json, text, isError } = await analysis;
    expect(isError, text).toBe(false);
    expect(json).toMatchObject({ documentId, workflow: { hasActiveWorkflow: true, matchesActiveWorkflow: true, workflowName: "walk" } });
    expect((await editor.ok("get_animation_workflow", {}, client)).active, "the other sprite has no work").toBe(false);
  }, 120_000);

  it("reviews finished art aspect by aspect, and holds what was meant against what is drawn", async () => {
    const drawings = buildReviewTuning().cases, drawing = (name: string) => drawings.find(({ id }) => id.endsWith(name))!;
    await load("fire", [drawing("campfire-that-lights-nothing").image]);
    const before = await editor.history();
    const aboutLight = async () => (await editor.ok("review_artwork", { lights: [[21, 20]] })).points.find(({ id }: any) => id === "light-1");
    expect((await aboutLight()).doubt).toContain("painted like what is far from it");
    expect(await editor.history(), "looking changes nothing").toEqual(before);
    await load("fire-lit", [drawing("campfire-and-hare").image]);
    expect(await aboutLight()).not.toHaveProperty("doubt");
  });
});

describe.skipIf(!hasRealEditor)("review of art painted in steps", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_STEPS: "300,4096,1600" } }); });
  afterAll(async () => { await editor?.stop(); });

  it("holds what was meant against what is drawn", async () => {
    // A pail is painted under a fist, in one step, and nothing holds it.
    const { image } = buildReviewTuning().cases.find(({ id }) => id.endsWith("pail-without-handle"))!, file = path.join(editor.workspace, "squire.png");
    const without = { ...image, data: new Uint8Array(image.data) }, pail: Record<string, number[][]> = {};
    for (let y = 21; y < image.height; y++) for (let x = 19; x < image.width; x++) {
      const at = (y * image.width + x) * 4;
      if (without.data[at + 3] === 0) continue;
      (pail[`#${Buffer.from(without.data.subarray(at, at + 3)).toString("hex")}`] ??= []).push([x, y]);
      without.data.fill(0, at, at + 4);
    }
    fs.writeFileSync(file, encodeRgbaToPngBuffer(without.data, image.width, image.height));
    await editor.lua(`local sprite = Sprite(${image.width}, ${image.height}) sprite:newCel(sprite.layers[1], 1, Image{ fromFile = ${JSON.stringify(file)} }, Point(0, 0)) app.sprite = sprite return "done"`);
    const { authorization } = await editor.ok("observe_painting");
    await editor.ok("paint_intervention", { authorization, intention: "A pail that hangs from the hand", strokes: Object.entries(pail).map(([color, pixels]) => ({ color, pixels })) });

    const before = await editor.history(), { points, reviewId, documentId } = await editor.ok("review_artwork");
    expect(points[0]).toMatchObject({ id: "contact-1", doubt: expect.stringContaining("only through outline"), youMeant: "A pail that hangs from the hand" });
    const answers = points.map(({ id }: any, index: number) => ({ point: id, verdict: index ? "right" : "fix", seen: `Point ${id}: a dark line of two pixels between fist and pail.`, ...(index ? {} : { at: [23, 20] }) }));
    expect(await editor.ok("review_artwork", { reviewId, answers, nothingElseWeak: true })).toMatchObject({ documentId, toFix: [{ point: "contact-1", at: [23, 20] }] });
    expect(await editor.history(), "looking changes nothing").toEqual(before);
  });
});
