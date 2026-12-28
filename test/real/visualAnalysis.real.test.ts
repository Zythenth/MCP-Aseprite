import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodePngBufferSync, encodeRgbaToPngBuffer, type ImageBuffer } from "../../src/image/png.js";
import { COURIER_LEGEND, courier, sentry, SENTRY_STRIDE, sentryWalk } from "../visual/figures/tuning.js";
import { chipped, usedColors } from "../visual/support/mishaps.js";
import { hasRealEditor, RealEditor } from "./harness/editor.js";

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
    const enlarge = (image: ImageBuffer): ImageBuffer => {
      const data = new Uint8Array(256 * 256 * 4);
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const from = ((y >> 3) * image.width + (x >> 3)) * 4; data.set(image.data.subarray(from, from + 4), (y * 256 + x) * 4); }
      return { width: 256, height: 256, data };
    };
    await load("large", Array.from({ length: 24 }, (_, frame) => enlarge(sentry(frame))));
    let running = true;
    const analysis = editor.call("analyze_animation_temporal", { tagName: "cycle" }).finally(() => { running = false; });
    let answers = 0;
    while (running) { await editor.call("aseprite_status"); answers++; }
    expect(accusations((await analysis).json)).toEqual([]);
    // Counted, not timed, because a busy computer delays every answer. A blocked server gives none until the end.
    expect(answers).toBeGreaterThanOrEqual(20);
  });
});
