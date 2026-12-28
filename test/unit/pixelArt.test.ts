import { describe, expect, it } from "vitest";
import type { ImageBuffer } from "../../src/image/png.js";
import {
  analyzeImagePalette,
  deltaE2000,
  generateDitherPixels,
  generatePaletteRamp,
  lintPixelArt,
  PIXEL_ART_RULES,
  parseHexColor,
  rgbaToHex,
  rgbToLab,
} from "../../src/image/pixelArt.js";

function image(width: number, height: number, pixels: number[][]): ImageBuffer {
  return { width, height, data: Uint8Array.from(pixels.flat()) };
}

describe("pixel-art color analysis", () => {
  it("parses supported hex forms and preserves alpha", () => {
    expect(parseHexColor("#F08")).toEqual({ r: 255, g: 0, b: 136, a: 255 });
    expect(parseHexColor("1234")).toEqual({ r: 17, g: 34, b: 51, a: 68 });
    expect(rgbaToHex({ r: 17, g: 34, b: 51, a: 68 })).toBe("#11223344");
    expect(() => parseHexColor("not-a-color")).toThrow(/Invalid hex color/);
  });

  it("matches the published CIEDE2000 reference pair", () => {
    const distance = deltaE2000(
      { l: 50, a: 2.6772, b: -79.7751 },
      { l: 50, a: 0, b: -82.7485 }
    );
    expect(distance).toBeCloseTo(2.0425, 4);
  });

  it("gives zero perceptual distance for an identical sRGB color", () => {
    const lab = rgbToLab(parseHexColor("#4A90E2"));
    expect(deltaE2000(lab, lab)).toBe(0);
  });

  it("reports used-color frequencies and perceptual near duplicates", () => {
    const result = analyzeImagePalette(image(3, 1, [
      [100, 100, 100, 255], [101, 101, 101, 255], [0, 0, 0, 0],
    ]), 3) as any;
    expect(result.colorCount).toBe(2);
    expect(result.transparentPixels).toBe(1);
    expect(result.nearDuplicates).toHaveLength(1);
  });

  it("bounds high-cardinality palette analysis before pairwise comparison becomes unsafe", () => {
    const pixels = Array.from({ length: 4097 }, (_, value) => [
      value & 0xff,
      value >> 8 & 0xff,
      value >> 16 & 0xff,
      255,
    ]);
    expect(() => analyzeImagePalette(image(4097, 1, pixels))).toThrow(/at most 4096 distinct opaque colors/);
  });

  it("generates deterministic ramps with the requested length", () => {
    const { colors, baseIndex } = generatePaletteRamp("#8080C0FF", 5, 0.1, 0.9, 15);
    expect(colors).toHaveLength(5);
    expect(new Set(colors).size).toBe(5);
    expect(colors.every((color) => /^#[0-9A-F]{8}$/.test(color))).toBe(true);
    expect(colors[baseIndex]).toBe("#8080C0FF");
  });

  it("the base color is always in the ramp, which goes from dark to light", () => {
    for (const base of ["#2B3138FF", "#000000FF", "#FFFFFFFF", "#C41E3AFF", "#050505FF", "#FFE08080", "#7F7F7FFF"]) {
      for (let steps = 2; steps <= 16; steps++) {
        const { colors, baseIndex } = generatePaletteRamp(base, steps, 0.18, 0.82, 12);
        expect(colors).toHaveLength(steps);
        expect(colors[baseIndex]).toBe(base);
        const lightness = colors.map((color) => { const { r, g, b } = parseHexColor(color); return Math.max(r, g, b) + Math.min(r, g, b); });
        expect(lightness.every((value, index) => index === 0 || value >= lightness[index - 1] - 1), `${base} in ${steps}: ${colors}`).toBe(true);
      }
    }
  });

  it("with a palette, the ramp has only colors of it", () => {
    const palette = ["#101820FF", "#2B3138FF", "#56616EFF", "#8E9BA8FF", "#D9E2EAFF", "#C41E3AFF"];
    const { colors, baseIndex } = generatePaletteRamp("#2B3138", 5, 0.05, 0.9, 0, palette);
    expect(colors[baseIndex]).toBe("#2B3138FF");
    expect(colors.every((color) => palette.includes(color))).toBe(true);
    expect(colors).not.toContain("#C41E3AFF");
    expect(new Set(colors).size).toBe(colors.length);
    const other = generatePaletteRamp("#30353C", 5, 0.05, 0.9, 0, palette);
    expect(other.colors[other.baseIndex], "the closest one").toBe("#2B3138FF");
  });
});

describe("pixel-art lint and dithering", () => {
  const black = [0, 0, 0, 255], red = [200, 40, 40, 255], none = [0, 0, 0, 0];
  /** Red square with a black outline, 12x12. */
  function outlinedSquare(): number[][] {
    return Array.from({ length: 144 }, (_, index) => {
      const x = index % 12, y = Math.floor(index / 12);
      if (x < 2 || x > 9 || y < 2 || y > 9) return [...none];
      return x === 2 || x === 9 || y === 2 || y === 9 ? [...black] : [...red];
    });
  }

  it("finds a gap in the outline, painted over or transparent, and nothing in the whole drawing", () => {
    expect(lintPixelArt(image(12, 12, outlinedSquare())).findings).toEqual([]);
    for (const gap of [red, none]) {
      const pixels = outlinedSquare();
      pixels[5 * 12 + 2] = [...gap];
      const [finding, ...others] = lintPixelArt(image(12, 12, pixels)).findings.filter((entry) => entry.severity === "warning");
      expect(others).toEqual([]);
      expect(finding).toMatchObject({ rule: "broken_outline", y: 5 });
    }
  });

  it("says which rules had nothing to evaluate", () => {
    const report = lintPixelArt(image(12, 12, outlinedSquare()));
    expect(report.notEvaluated.map(({ rule }) => rule).sort()).toEqual(["off_palette_color", "pillow_shading", "tile_seam"]);
    expect(lintPixelArt(image(2, 2, [none, none, none, none])).notEvaluated).toHaveLength(PIXEL_ART_RULES.length);
  });

  it("reports loose pixels away from the figure but not a shower of sparks", () => {
    const crumbs = outlinedSquare();
    crumbs[0] = [90, 30, 30, 255];
    expect(lintPixelArt(image(12, 12, crumbs)).findings).toEqual([
      expect.objectContaining({ rule: "stray_pixel", severity: "warning", x: 0, y: 0 }),
    ]);
    const sparks = outlinedSquare();
    for (const index of [0, 5, 11]) sparks[index] = [255, 240, 160, 255];
    expect(lintPixelArt(image(12, 12, sparks)).findings).toEqual([]);
  });

  it("puts warnings first and reports truncation only when findings were actually dropped", () => {
    const pixels = outlinedSquare();
    pixels[5 * 12 + 2] = [...red];
    pixels[0] = [90, 30, 30, 255];
    const report = lintPixelArt(image(12, 12, pixels), 1);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].severity).toBe("warning");
    expect(report.truncated).toBe(true);
    expect(report.droppedFindings).toBeGreaterThan(0);

    const exact = lintPixelArt(image(1, 1, [[255, 0, 0, 255]]), 10);
    expect(exact.truncated).toBe(false);
    expect(exact.droppedFindings).toBe(0);
  });

  it("creates exact bounded Bayer pixels with predictable color proportions", () => {
    const pixels = generateDitherPixels(
      { x: 10, y: 20, width: 4, height: 4 },
      "#000000FF",
      "#FFFFFFFF",
      0.5,
      4
    );
    expect(pixels).toHaveLength(16);
    expect(pixels.filter((pixel) => pixel.color === "#FFFFFFFF")).toHaveLength(8);
    expect(pixels[0]).toEqual({ x: 10, y: 20, color: "#FFFFFFFF" });
    expect(pixels.at(-1)).toEqual({ x: 13, y: 23, color: "#FFFFFFFF" });
  });
});
