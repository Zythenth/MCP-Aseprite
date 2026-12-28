import { describe, expect, it } from "vitest";
import { composeEvidence } from "../../src/image/evidence.js";
import { lintPixelArt } from "../../src/image/pixelLint.js";
import { buildLintEvidence } from "../../src/mcp/findingEvidence.js";
import { COURIER_LEGEND, courier, sentry } from "../visual/figures/tuning.js";

describe("evidence crops", () => {
  it("copies every pixel of the area without covering any", () => {
    const image = sentry(0);
    const evidence = composeEvidence([image], { x: 10, y: 5, width: 6, height: 6 });
    // A small finding is shown with enough of the figure around it.
    expect(evidence.crop).toEqual({ x: 1, y: 0, width: 24, height: 20 });
    for (let y = 0; y < 20; y++) for (let x = 0; x < 24; x++) {
      const source = (y * 32 + 1 + x) * 4;
      if (image.data[source + 3] === 0) continue;
      const target = ((6 + y * evidence.scale) * evidence.width + 6 + x * evidence.scale) * 4;
      expect([...evidence.data.subarray(target, target + 3)]).toEqual([...image.data.subarray(source, source + 3)]);
    }
  });

  it("stays small for any size of finding", () => {
    for (const side of [1, 12, 64, 200]) {
      const image = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) };
      const evidence = composeEvidence([image, image, image], { x: 0, y: 0, width: side, height: side });
      expect(Math.ceil(evidence.width / 28) * Math.ceil(evidence.height / 28)).toBeLessThanOrEqual(270);
    }
  });

  it("joins close findings in one crop and names their rules", () => {
    const art = courier().set(2, 4, COURIER_LEGEND.p).set(5, 14, COURIER_LEGEND.c).set(5, 15, COURIER_LEGEND.c);
    const { images, notes } = buildLintEvidence(art, lintPixelArt(art).findings);
    expect(images).toHaveLength(notes.length);
    expect(notes.flatMap((note) => note.findings).sort()).toEqual(["broken_outline", "stray_pixel"]);
  });

  it("has no image when the art raises no warning", () => {
    expect(buildLintEvidence(sentry(2), lintPixelArt(sentry(2)).findings).images).toEqual([]);
  });
});
