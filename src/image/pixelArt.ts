import { deltaE2000, parseHexColor, rgbaToHex, rgbToLab, type RgbaColor } from "./color.js";
import type { ImageBuffer } from "./png.js";

export { deltaE2000, parseHexColor, rgbaToHex, rgbToLab, type LabColor, type RgbaColor } from "./color.js";
export { lintPixelArt, PIXEL_ART_RULES, type LintOptions, type LintReport, type PixelArtFinding, type PixelArtRule } from "./pixelLint.js";

const MAX_TRACKED_PALETTE_COLORS = 4096;
const MAX_REPORTED_PALETTE_COLORS = 512;
const MAX_NEAR_DUPLICATE_CANDIDATES = 256;

function rgbToHsl(color: RgbaColor): { h: number; s: number; l: number } {
  const red = color.r / 255;
  const green = color.g / 255;
  const blue = color.b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: lightness };
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue = max === red ? (green - blue) / delta + (green < blue ? 6 : 0)
    : max === green ? (blue - red) / delta + 2
      : (red - green) / delta + 4;
  hue *= 60;
  return { h: hue, s: saturation, l: lightness };
}

function hslToRgb(hue: number, saturation: number, lightness: number, alpha = 255): RgbaColor {
  const h = ((hue % 360) + 360) % 360 / 360;
  const s = Math.max(0, Math.min(1, saturation));
  const l = Math.max(0, Math.min(1, lightness));
  if (s === 0) return { r: l * 255, g: l * 255, b: l * 255, a: alpha };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (offset: number): number => {
    let t = h + offset;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: channel(1 / 3) * 255, g: channel(0) * 255, b: channel(-1 / 3) * 255, a: alpha };
}

export interface PaletteRamp {
  /** From the darkest to the lightest. */
  colors: string[];
  /** Where the base color is, or the closest one when the palette does not have it. */
  baseIndex: number;
}

/**
 * Shades around a base color, which is always one of them, as it was given. It is at the step that its own
 * lightness asks for, and the others go from it to the darkest and to the lightest. With a palette, all of
 * them are colors of it, and there may be fewer than asked for.
 */
export function generatePaletteRamp(
  baseColor: string,
  steps: number,
  shadowLightness: number,
  highlightLightness: number,
  hueShift: number,
  palette?: string[]
): PaletteRamp {
  const base = parseHexColor(baseColor);
  const hsl = rgbToHsl(base);
  const darkest = Math.min(shadowLightness, hsl.l), lightest = Math.max(highlightLightness, hsl.l);
  const place = lightest > darkest ? (hsl.l - darkest) / (lightest - darkest) : 0.5;
  const baseIndex = Math.round(place * (steps - 1));
  const colors = Array.from({ length: steps }, (_, index) => {
    if (index === baseIndex) return rgbaToHex(base);
    const [end, distance] = index < baseIndex ? [darkest, (baseIndex - index) / baseIndex] : [lightest, (index - baseIndex) / (steps - 1 - baseIndex)];
    return rgbaToHex(hslToRgb(hsl.h + hueShift * distance * Math.sign(index - baseIndex), hsl.s, hsl.l + (end - hsl.l) * distance, base.a));
  });
  if (!palette) return { colors, baseIndex };

  const known = new Map(palette.map((color) => [rgbaToHex(parseHexColor(color)), rgbToLab(parseHexColor(color))]));
  const closest = (color: string): string => {
    const wanted = rgbToLab(parseHexColor(color));
    return [...known].reduce((best, entry) => (deltaE2000(wanted, entry[1]) < deltaE2000(wanted, best[1]) ? entry : best))[0];
  };
  const kept = closest(colors[baseIndex]);
  const chosen = [...new Set([kept, ...colors.map(closest)])].sort((left, right) => known.get(left)!.l - known.get(right)!.l);
  return { colors: chosen, baseIndex: chosen.indexOf(kept) };
}

export function analyzeImagePalette(image: ImageBuffer, nearDuplicateThreshold = 3): Record<string, unknown> {
  const counts = new Map<string, number>();
  let transparentPixels = 0;
  for (let offset = 0; offset < image.data.length; offset += 4) {
    const color = rgbaToHex({
      r: image.data[offset], g: image.data[offset + 1], b: image.data[offset + 2], a: image.data[offset + 3],
    });
    if (image.data[offset + 3] === 0) transparentPixels++;
    else {
      if (!counts.has(color) && counts.size >= MAX_TRACKED_PALETTE_COLORS) {
        throw new Error(
          `Palette analysis supports at most ${MAX_TRACKED_PALETTE_COLORS} distinct opaque colors; `
          + "quantize the sprite or inspect a smaller layer/frame."
        );
      }
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
  }
  const allColors = [...counts.entries()].sort((left, right) => right[1] - left[1]).map(([hex, count]) => {
    const parsed = parseHexColor(hex);
    const hsl = rgbToHsl(parsed);
    return { hex, count, share: count / (image.width * image.height - transparentPixels || 1), hue: hsl.h, saturation: hsl.s, lightness: hsl.l };
  });
  const colors = allColors.slice(0, MAX_REPORTED_PALETTE_COLORS);
  const duplicateCandidates = allColors.slice(0, MAX_NEAR_DUPLICATE_CANDIDATES);
  const nearDuplicates: Array<{ colorA: string; colorB: string; deltaE: number }> = [];
  for (let left = 0; left < duplicateCandidates.length; left++) {
    for (let right = left + 1; right < duplicateCandidates.length; right++) {
      const deltaE = deltaE2000(
        rgbToLab(parseHexColor(duplicateCandidates[left].hex)),
        rgbToLab(parseHexColor(duplicateCandidates[right].hex))
      );
      if (deltaE <= nearDuplicateThreshold) {
        nearDuplicates.push({
          colorA: duplicateCandidates[left].hex,
          colorB: duplicateCandidates[right].hex,
          deltaE,
        });
      }
    }
  }
  const chromaticHues = allColors.filter((color) => color.saturation >= 0.15).slice(0, 8).map((color) => color.hue);
  let harmony = "achromatic";
  if (chromaticHues.length === 1) harmony = "monochromatic";
  else if (chromaticHues.length > 1) {
    const circularDistances: number[] = [];
    for (let i = 0; i < chromaticHues.length; i++) {
      for (let j = i + 1; j < chromaticHues.length; j++) {
        const raw = Math.abs(chromaticHues[i] - chromaticHues[j]);
        circularDistances.push(Math.min(raw, 360 - raw));
      }
    }
    if (circularDistances.every((distance) => distance <= 35)) harmony = "analogous";
    else if (circularDistances.some((distance) => Math.abs(distance - 180) <= 25)) harmony = "complementary";
    else if (circularDistances.filter((distance) => Math.abs(distance - 120) <= 25).length >= 2) harmony = "triadic";
    else harmony = "mixed";
  }
  return {
    colorCount: allColors.length,
    opaquePixels: image.width * image.height - transparentPixels,
    transparentPixels,
    colors,
    colorsTruncated: allColors.length > colors.length,
    reportedColorLimit: MAX_REPORTED_PALETTE_COLORS,
    nearDuplicates: nearDuplicates.sort((left, right) => left.deltaE - right.deltaE),
    nearDuplicateCandidateLimit: MAX_NEAR_DUPLICATE_CANDIDATES,
    inferredHarmony: harmony,
    notes: "Harmony and near-duplicate classifications are deterministic heuristics, not artistic verdicts.",
  };
}

/** More colors than this are of a photo or of a compressed file, and an animation workflow records no more. */
const MOST_REFERENCE_COLORS = 256;
const REPORTED_GROUPS = 32;
const REPORTED_NEAR_DUPLICATES = 32;

/**
 * The palette of a picture from outside, short enough to be read. A photo or a compressed file has thousands of colors
 * that no eye tells apart, so those are counted together, and the picture is not refused for them.
 */
export function analyzeReferencePalette(image: ImageBuffer, nearDuplicateThreshold = 3): Record<string, unknown> {
  const colors = new Set<number>(), { data } = image;
  for (let at = 0; at < data.length && colors.size <= MOST_REFERENCE_COLORS; at += 4) if (data[at + 3] > 0) colors.add(((data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3]) >>> 0);
  const isMixed = colors.size > MOST_REFERENCE_COLORS;
  // Sixteen levels of each channel are never more colors than what can be counted, once transparency is only yes or no.
  const grouped = isMixed ? new Uint8Array(data.length) : data;
  if (isMixed) for (let at = 0; at < data.length; at += 4) if (data[at + 3] > 0) {
    for (let channel = 0; channel < 3; channel++) grouped[at + channel] = (data[at + channel] >> 4) * 17;
    grouped[at + 3] = 255;
  }
  const palette: any = analyzeImagePalette({ ...image, data: grouped }, nearDuplicateThreshold), { nearDuplicates } = palette;
  return {
    ...palette, nearDuplicates: nearDuplicates.slice(0, REPORTED_NEAR_DUPLICATES),
    ...(nearDuplicates.length > REPORTED_NEAR_DUPLICATES ? { moreNearDuplicates: nearDuplicates.length - REPORTED_NEAR_DUPLICATES } : {}),
    ...(isMixed ? {
      colors: palette.colors.slice(0, REPORTED_GROUPS), colorsTruncated: palette.colorCount > REPORTED_GROUPS, reportedColorLimit: REPORTED_GROUPS,
      grouped: `The file has more than ${MOST_REFERENCE_COLORS} colors, as compressed pictures do, so similar ones were counted together and only the most used are here. They are approximate, and no palette to copy.`,
    } : {}),
  };
}

const BAYER_MATRICES: Record<2 | 4 | 8, number[][]> = {
  2: [[0, 2], [3, 1]],
  4: [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]],
  8: [
    [0, 32, 8, 40, 2, 34, 10, 42], [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44, 4, 36, 14, 46, 6, 38], [60, 28, 52, 20, 62, 30, 54, 22],
    [3, 35, 11, 43, 1, 33, 9, 41], [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47, 7, 39, 13, 45, 5, 37], [63, 31, 55, 23, 61, 29, 53, 21],
  ],
};

export function generateDitherPixels(
  region: { x: number; y: number; width: number; height: number },
  colorA: string,
  colorB: string,
  amount: number,
  matrixSize: 2 | 4 | 8,
  /** Whether a pixel takes the dither. All do when it is not given. */
  takes: (x: number, y: number) => boolean = () => true
): Array<{ x: number; y: number; color: string }> {
  const matrix = BAYER_MATRICES[matrixSize];
  const threshold = Math.max(0, Math.min(1, amount)) * matrixSize * matrixSize;
  const pixels: Array<{ x: number; y: number; color: string }> = [];
  for (let y = region.y; y < region.y + region.height; y++) for (let x = region.x; x < region.x + region.width; x++) {
    if (takes(x, y)) pixels.push({ x, y, color: matrix[y % matrixSize][x % matrixSize] < threshold ? colorB : colorA });
  }
  return pixels;
}
