import { deltaE2000, parseHexColor, rgbaToHex } from "./color.js";
import type { ImageBuffer } from "./png.js";
import { findOutline, looksEmissive, SpriteMap, type ColorEntry, type OutlineStyle, type PixelGroup, type PixelRegion } from "./spriteMap.js";
import { SMALLEST_TILE, tileJoiner, type TileJoin } from "./tileJoins.js";

export const PIXEL_ART_RULES = [
  "orphan_pixel",
  "stray_pixel",
  "broken_outline",
  "banding",
  "pillow_shading",
  "symmetry_drift",
  "tile_seam",
  "off_palette_color",
  "near_twin_colors",
  "partial_alpha_edge",
] as const;
export type PixelArtRule = (typeof PIXEL_ART_RULES)[number];

export interface PixelArtFinding {
  rule: PixelArtRule;
  /** "warning" points at a likely fault; "info" is something to look at, often intentional. */
  severity: "info" | "warning";
  confidence: "low" | "medium" | "high";
  message: string;
  /** First pixel of the region, in reading order. */
  x?: number;
  y?: number;
  /** Area covered by the finding. Missing when it is about the whole image. */
  region?: PixelRegion;
  /** How many pixels the finding covers. */
  pixelCount?: number;
  details?: Record<string, unknown>;
}

export interface LintOptions {
  /** Colors the art is allowed to use, as hex values. */
  palette?: readonly string[];
  /** Checks whether opposite edges join. By default, only for images with no transparent pixel. */
  asTile?: boolean;
  /** Other tiles of the same size that may stay beside this one. */
  beside?: readonly TileBeside[];
}
export interface TileBeside { frameNumber: number; image: ImageBuffer }

export interface LintReport {
  findings: PixelArtFinding[];
  summary: Record<string, number>;
  truncated: boolean;
  droppedFindings: number;
  /** Rules that had nothing to work with, and why. They are not approvals. */
  notEvaluated: Array<{ rule: PixelArtRule; reason: string }>;
}

const REGION_REACH = 3;
const hexOf = (color: ColorEntry): string => rgbaToHex(color);

interface Context {
  map: SpriteMap;
  rim: Set<number>;
  outline: OutlineStyle | null;
  shapes: PixelGroup[];
  add: (finding: PixelArtFinding) => void;
  skip: (rule: PixelArtRule, reason: string) => void;
}

function located(map: SpriteMap, pixels: readonly number[]): Pick<PixelArtFinding, "x" | "y" | "region" | "pixelCount"> {
  return { x: map.x(pixels[0]), y: map.y(pixels[0]), region: map.regionOf(pixels), pixelCount: pixels.length };
}

/** Crumbs of one to three pixels away from every figure. Sparks and embers are light, not crumbs. */
function checkStrayPixels({ map, shapes, add }: Context): Set<number> {
  const crumbs = shapes.slice(1).filter((shape) => shape.pixels.length <= 3 && shape.pixels.length * 20 <= shapes[0].pixels.length);
  const pixels = new Set(crumbs.flatMap((shape) => shape.pixels));
  const glowing = crumbs.filter((shape) => shape.pixels.every((index) => looksEmissive(map.color(index)!)));
  const effect = glowing.length >= 3;
  for (const shape of crumbs) {
    const light = glowing.includes(shape);
    if (light && effect) continue;
    add({
      rule: "stray_pixel", severity: light ? "info" : "warning", confidence: light ? "low" : "medium", ...located(map, shape.pixels),
      message: light
        ? "A bright speck floats away from the figure; keep it only if it is a spark or a glint."
        : "Loose pixels float away from the figure.",
      details: { colors: [...new Set(shape.pixels.map((index) => hexOf(map.color(index)!)))] },
    });
  }
  return pixels;
}

/** Single pixels inside the figure. Eyes, rivets, dithering, smoothing and highlights are drawn that way on purpose. */
function checkOrphanPixels(context: Context, crumbs: ReadonlySet<number>, asTile: boolean): void {
  const { map, outline, add } = context;
  const { width, height } = map;
  // A tile continues on the opposite side, so its border pixels have neighbors there.
  const acrossSeam = (index: number): boolean => {
    const x = map.x(index), y = map.y(index);
    if (!asTile || x > 0 && y > 0 && x < width - 1 && y < height - 1) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if ((dx !== 0 || dy !== 0) && map.ids[(y + dy + height) % height * width + (x + dx + width) % width] === map.ids[index]) return true;
    }
    return false;
  };
  const orphans: number[] = [];
  for (let index = 0; index < map.ids.length; index++) {
    if (map.solid(index) && !crumbs.has(index) && !map.around(index).some((near) => map.ids[near] === map.ids[index]) && !acrossSeam(index)) orphans.push(index);
  }
  const alone = new Map<number, number>();
  for (const index of orphans) alone.set(map.ids[index], (alone.get(map.ids[index]) ?? 0) + 1);

  const intentional = (index: number): boolean => {
    const color = map.color(index)!;
    if (color.id === outline?.ink) return true;
    const near = map.around(index).filter((other) => map.solid(other));
    if (near.length === 0) return false;
    const light = near.reduce((sum, other) => sum + map.lightness(other), 0) / near.length;
    if (color.lab.l >= light + 10 || looksEmissive(color)) return true;
    // Sparse dithering repeats the same color every other pixel.
    const x = map.x(index), y = map.y(index);
    let repeats = 0;
    for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, 2], [2, -2], [-2, -2]]) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < map.width && ny < map.height && map.ids[ny * map.width + nx] === color.id) repeats++;
    }
    return repeats >= 2;
  };

  const doubtful = orphans.filter((index) => !intentional(index));
  // A color that never forms even a pair was not used to draw anything: it is dirt, unless it is a lone detail.
  const homeless = doubtful.filter((index) => alone.get(map.ids[index]) === map.color(index)!.count);
  const dirt = homeless.length >= 3 ? new Set(homeless) : new Set<number>();
  for (const cluster of map.group(dirt, REGION_REACH)) add({
    rule: "orphan_pixel", severity: "warning", confidence: "medium", ...located(map, cluster.pixels),
    message: "Isolated pixels use colors that appear nowhere else in the drawing.",
    details: { colors: [...new Set(cluster.pixels.map((index) => hexOf(map.color(index)!)))] },
  });
  for (const cluster of map.group(doubtful.filter((index) => !dirt.has(index)), REGION_REACH)) add({
    rule: "orphan_pixel", severity: "info", confidence: "low", ...located(map, cluster.pixels),
    message: "Isolated pixels with no neighbor of the same color; check that each one is a deliberate detail.",
  });
}

/** Places where the fill reaches the border of a figure that has an outline. */
function checkOutline({ map, rim, outline, add, skip }: Context): void {
  if (!outline) {
    skip("broken_outline", "The figure has no dominant dark outline.");
    return;
  }
  const leaks = [...rim].filter((index) => {
    const color = map.color(index)!;
    if (color.id === outline.ink) return false;
    if (color.count <= 6 && looksEmissive(color)) return false;
    const inside = map.edges(index).filter((near) => map.solid(near) && !rim.has(near) && map.ids[near] !== outline.ink);
    // A darker shade than the area behind it still works as an outline.
    return inside.some((near) => color.lab.l >= map.lightness(near) - 6);
  });
  for (const run of map.group(leaks)) {
    const closed = new Set(run.pixels.flatMap((index) => map.around(index)).filter((near) => map.ids[near] === outline.ink && rim.has(near)));
    if (closed.size < 2) continue;
    // An unlined limb that comes out through the line keeps going on the other side of it.
    const members = new Set(run.pixels);
    const goesOn = run.pixels.some((index) => map.around(index).some((near) => rim.has(near) && !members.has(near) && map.ids[near] !== outline.ink));
    // A long stretch without outline is a choice; a short one inside a closed line is a gap.
    const gap = run.pixels.length <= 4 && !goesOn;
    add({
      rule: "broken_outline", severity: gap ? "warning" : "info", confidence: gap ? "medium" : "low", ...located(map, run.pixels),
      message: gap ? "The outline is interrupted and the fill reaches the border." : "A long stretch of the border has no outline; check that it is a deliberate choice.",
      details: { outlineColor: hexOf(map.colors.get(outline.ink)!) },
    });
  }
}

interface Band { color: number; start: number; length: number }

/** Runs of one color along a row, or along a column when transposed. */
function bandsOf(map: SpriteMap, line: number, transposed: boolean): Band[] {
  const length = transposed ? map.height : map.width;
  const at = (position: number): number => transposed ? map.ids[position * map.width + line] : map.ids[line * map.width + position];
  const result: Band[] = [];
  for (let position = 0; position < length; position++) {
    const color = at(position);
    const last = result.at(-1);
    if (last && last.color === color && last.start + last.length === position) last.length++;
    else if (color !== 0) result.push({ color, start: position, length: 1 });
  }
  return result;
}

const MAX_BAND_WIDTH = 3;

/** Thin parallel tones whose steps fall on the same line, which makes the pixel grid show. */
function checkBanding({ map, outline, add }: Context): void {
  for (const transposed of [false, true]) {
    const lines = transposed ? map.width : map.height;
    let open: Array<{ signature: string; start: number; size: number; from: number; to: number; steps: number; pixels: number[] }> = [];
    const close = (chain: (typeof open)[number]): void => {
      if (chain.steps < 2 || chain.to - chain.from + 1 < 6) return;
      add({
        rule: "banding", severity: "warning", confidence: "medium", ...located(map, chain.pixels.sort((a, b) => a - b)),
        message: "Thin parallel tones step at the same places; vary their width or break the steps.",
        details: { alignedSteps: chain.steps },
      });
    };
    for (let line = 0; line < lines; line++) {
      const bands = bandsOf(map, line, transposed);
      const next: typeof open = [];
      for (let first = 0; first < bands.length; first++) {
        // Longest sequence of touching thin bands that keeps getting lighter, or keeps getting darker.
        let direction = 0, last = first;
        while (last < bands.length && bands[last].length <= MAX_BAND_WIDTH && bands[last].color !== outline?.ink) {
          if (last > first) {
            if (bands[last].start !== bands[last - 1].start + bands[last - 1].length) break;
            const change = Math.sign(map.colors.get(bands[last].color)!.lab.l - map.colors.get(bands[last - 1].color)!.lab.l);
            if (change === 0 || direction !== 0 && change !== direction) break;
            direction = change;
          }
          last++;
        }
        const chainBands = bands.slice(first, last);
        const wideEnough = chainBands.length >= 4 || chainBands.length === 3 && chainBands.every((band) => band.length >= 2);
        if (!wideEnough) continue;
        const signature = chainBands.map((band) => `${band.color}:${band.length}`).join("|");
        const start = chainBands[0].start, size = chainBands.reduce((sum, band) => sum + band.length, 0);
        const pixels = Array.from({ length: size }, (_, offset) => transposed ? (start + offset) * map.width + line : line * map.width + start + offset);
        const previous = open.find((chain) => chain.signature === signature && Math.abs(chain.start - start) <= size);
        next.push(previous
          ? { ...previous, start, to: line, steps: previous.steps + (previous.start === start ? 0 : 1), pixels: [...previous.pixels, ...pixels] }
          : { signature, start, size, from: line, to: line, steps: 0, pixels });
        first = last - 1;
      }
      for (const chain of open) if (!next.some((other) => other.signature === chain.signature && other.from === chain.from)) close(chain);
      open = next;
    }
    open.forEach(close);
  }
}

function correlation(left: readonly number[], right: readonly number[]): number {
  const count = left.length;
  const meanLeft = left.reduce((sum, value) => sum + value, 0) / count;
  const meanRight = right.reduce((sum, value) => sum + value, 0) / count;
  let shared = 0, spreadLeft = 0, spreadRight = 0;
  for (let index = 0; index < count; index++) {
    const a = left[index] - meanLeft, b = right[index] - meanRight;
    shared += a * b; spreadLeft += a * a; spreadRight += b * b;
  }
  return spreadLeft === 0 || spreadRight === 0 ? 0 : shared / Math.sqrt(spreadLeft * spreadRight);
}

/** Light that grows from the border to the middle on every side, with no direction. */
function checkPillowShading({ map, rim, outline, shapes, add, skip }: Context): void {
  let evaluated = false;
  for (const shape of shapes) {
    if (shape.pixels.length < 60) break;
    const inside = shape.pixels.filter((index) => outline ? map.ids[index] !== outline.ink : true);
    const members = new Set(inside);
    // Distance to the border of the painted area, spreading inward one pixel at a time.
    const depth = new Map<number, number>();
    const queue = inside.filter((index) => { const near = map.edges(index); return near.length < 4 || near.some((other) => !members.has(other)); });
    for (const index of queue) depth.set(index, 0);
    for (let cursor = 0; cursor < queue.length; cursor++) for (const near of map.edges(queue[cursor])) {
      if (members.has(near) && !depth.has(near)) { depth.set(near, depth.get(queue[cursor])! + 1); queue.push(near); }
    }
    const level = queue.length ? depth.get(queue.at(-1)!)! + 1 : 0;
    const tones = new Set(inside.map((index) => map.ids[index]));
    if (level < 4 || tones.size < 3) continue;
    evaluated = true;
    const light = inside.map((index) => map.lightness(index));
    const radial = correlation(inside.map((index) => depth.get(index)!), light);
    const directional = Math.hypot(
      correlation(inside.map((index) => map.x(index)), light),
      correlation(inside.map((index) => map.y(index)), light)
    );
    if (radial < 0.7 || directional > 0.35) continue;
    // A glow is bright up to its border. A material in shadow is not.
    const edge = inside.filter((index) => depth.get(index) === 0);
    const edgeLight = edge.reduce((sum, index) => sum + map.lightness(index), 0) / edge.length;
    const vivid = edge.filter((index) => looksEmissive(map.color(index)!) || map.color(index)!.chroma >= 35).length / edge.length >= 0.5;
    const glow = vivid && edgeLight >= 45 && light.reduce((most, value) => Math.max(most, value), 0) >= 88;
    add({
      rule: "pillow_shading", severity: glow ? "info" : "warning", confidence: glow ? "low" : "medium", ...located(map, shape.pixels),
      message: glow
        ? "The light grows evenly toward the middle, as in a glow."
        : "The light grows from the border to the middle on every side; choose a direction for the light.",
      details: { radialCorrelation: Number(radial.toFixed(2)), directionalCorrelation: Number(directional.toFixed(2)), rimPixels: rim.size },
    });
  }
  if (!evaluated) skip("pillow_shading", "No shape is large enough or has at least three tones.");
}

/** Only speaks when the figure is almost symmetric, measured around its own middle. */
function checkSymmetry({ map, shapes, add, skip }: Context): void {
  const body = shapes[0];
  const { x, y, width, height } = body.region;
  if (width < 6 || height < 6) {
    skip("symmetry_drift", "The figure is too small to compare its halves.");
    return;
  }
  const members = new Set(body.pixels);
  const differences: number[] = [];
  for (let row = y; row < y + height; row++) for (let column = 0; column < Math.floor(width / 2); column++) {
    const left = row * map.width + x + column, right = row * map.width + x + width - 1 - column;
    if (members.has(left) !== members.has(right)) differences.push(members.has(left) ? left : right);
  }
  const ratio = differences.length / body.pixels.length;
  if (differences.length === 0 || ratio > 0.04) return;
  add({
    rule: "symmetry_drift", severity: "info", confidence: "low", ...located(map, differences.sort((a, b) => a - b)),
    message: "The silhouette is almost symmetric; check whether these pixels should match on both sides.",
    details: { mismatchRatio: Number(ratio.toFixed(3)) },
  });
}

/** Whether the tile joins itself, and the other ones that may stay beside it, on every side. */
function checkTileSeam({ map, add, skip }: Context, asTile: boolean | undefined, beside: readonly TileBeside[]): void {
  const covered = map.area === map.ids.length;
  if (asTile === false || asTile === undefined && !covered) {
    skip("tile_seam", asTile === false ? "Turned off by the caller." : "The image has transparency, so it is not treated as a tile.");
    return;
  }
  if (map.width < SMALLEST_TILE || map.height < SMALLEST_TILE) {
    skip("tile_seam", "The image is too small to compare the seam with the inside.");
    return;
  }
  const join = tileJoiner([map, ...beside.map(({ image }) => new SpriteMap(image))]);
  const notSeen: string[] = [];
  const report = (side: Side, { step, expected, of }: TileJoin, message: string, about: Record<string, unknown> = {}): void => add({
    rule: "tile_seam", severity: "warning", confidence: "medium", message,
    region: side === "right" || side === "left" ? { x: side === "left" ? 0 : map.width - 1, y: 0, width: 1, height: map.height } : { x: 0, y: side === "top" ? 0 : map.height - 1, width: map.width, height: 1 },
    details: { ...about, ...(about.beside === undefined ? {} : { measure: SEAM_MEASURES[of] }), seamDifference: Number(step.toFixed(2)), [about.beside === undefined ? "largestInsideDifference" : "largestExpected"]: Number(expected.toFixed(2)) },
  });
  for (const vertical of [false, true]) {
    const found = join(0, 0, vertical);
    if (found.joins === null) notSeen.push(vertical ? "bottom with top" : "right with left");
    else if (!found.joins) report(vertical ? "bottom" : "right", found, vertical ? "The bottom and top edges do not join when the tile repeats." : "The right and left edges do not join when the tile repeats.");
  }
  beside.forEach(({ frameNumber }, index) => {
    for (const [side, opposite, vertical, before] of SIDES) {
      const found = before ? join(index + 1, 0, vertical) : join(0, index + 1, vertical);
      if (found.joins === null) notSeen.push(`${side} with frame ${frameNumber}`);
      else if (!found.joins) report(side, found, `The ${side} edge does not join the ${opposite} edge of frame ${frameNumber}.`, { beside: frameNumber });
    }
  });
  if (notSeen.length) skip("tile_seam", `These edges are mostly empty, so nothing says how they join: ${notSeen.join(", ")}.`);
}
const SEAM_MEASURES = { mean: "pixel by pixel", worst: "something is cut at the edge", tone: "the mean color is another one" };
type Side = "right" | "left" | "bottom" | "top";
/** The side of this tile, the one of the other, and whether the other one comes before. */
const SIDES: ReadonlyArray<readonly [Side, Side, boolean, boolean]> = [["right", "left", false, false], ["left", "right", false, true], ["bottom", "top", true, false], ["top", "bottom", true, true]];

const TWIN_DISTANCE = 2.3;
const MAX_TWIN_COLORS = 256;

function checkPalette({ map, rim, add, skip }: Context, palette: readonly string[] | undefined): void {
  const colors = [...map.colors.values()].sort((a, b) => b.count - a.count || a.id - b.id);
  const pixelsOf = (ids: ReadonlySet<number>): number[] => {
    const result: number[] = [];
    for (let index = 0; index < map.ids.length; index++) if (ids.has(map.ids[index])) result.push(index);
    return result;
  };
  if (palette) {
    const allowed = new Set(palette.map((hex) => rgbaToHex({ ...parseHexColor(hex), a: 255 })));
    const foreign = colors.filter((color) => !allowed.has(rgbaToHex({ ...color, a: 255 })));
    for (const cluster of map.group(pixelsOf(new Set(foreign.map((color) => color.id))), REGION_REACH)) add({
      rule: "off_palette_color", severity: "warning", confidence: "high", ...located(map, cluster.pixels),
      message: "These pixels use colors outside the given palette.",
      details: { colors: [...new Set(cluster.pixels.map((index) => hexOf(map.color(index)!)))].slice(0, 16) },
    });
  } else skip("off_palette_color", "No palette was given.");

  const opaque = colors.filter((color) => color.a === 255);
  if (opaque.length > MAX_TWIN_COLORS) skip("near_twin_colors", `The image has more than ${MAX_TWIN_COLORS} colors.`);
  else {
    const twins = new Set<number>();
    const pairs: Array<{ kept: string; twin: string; deltaE: number }> = [];
    opaque.forEach((color, position) => {
      const near = opaque.slice(0, position).find((other) => deltaE2000(other.lab, color.lab) <= TWIN_DISTANCE);
      if (!near) return;
      twins.add(color.id);
      pairs.push({ kept: hexOf(near), twin: hexOf(color), deltaE: Number(deltaE2000(near.lab, color.lab).toFixed(2)) });
    });
    if (twins.size > 0) add({
      rule: "near_twin_colors", severity: "warning", confidence: "medium", ...located(map, pixelsOf(twins)),
      message: "Some colors are too close to tell apart; merge each one with its neighbor in the palette.",
      details: { pairs: pairs.slice(0, 16), totalPairs: pairs.length },
    });
  }

  const soft = [...rim].filter((index) => { const alpha = map.color(index)!.a; return alpha < 255; }).sort((a, b) => a - b);
  const levels = new Set(soft.map((index) => map.color(index)!.a));
  // One or two fixed opacities are glass or a shadow. A spread of them comes from a soft brush or a smoothing filter.
  if (levels.size >= 3) add({
    rule: "partial_alpha_edge", severity: "warning", confidence: "high", ...located(map, soft),
    message: "The border fades through several opacities, as left by a soft brush or by smoothing.",
    details: { opacityLevels: levels.size },
  });
}

/** Deterministic checks for one image. They point at places to look at; they do not judge the art. */
export function lintPixelArt(image: ImageBuffer, maxFindings = 200, options: LintOptions = {}): LintReport {
  const all: PixelArtFinding[] = [];
  const notEvaluated: LintReport["notEvaluated"] = [];
  const map = new SpriteMap(image);
  if (map.area === 0) {
    for (const rule of PIXEL_ART_RULES) notEvaluated.push({ rule, reason: "The image is empty." });
    return { findings: [], summary: {}, truncated: false, droppedFindings: 0, notEvaluated };
  }
  const rim = map.rim();
  const context: Context = {
    map,
    rim: new Set(rim),
    outline: findOutline(map, rim),
    shapes: map.shapes(),
    add: (finding) => all.push(finding),
    skip: (rule, reason) => notEvaluated.push({ rule, reason }),
  };
  const crumbs = checkStrayPixels(context);
  checkOrphanPixels(context, crumbs, options.asTile ?? map.area === map.ids.length);
  checkOutline(context);
  checkBanding(context);
  checkPillowShading(context);
  checkSymmetry(context);
  checkTileSeam(context, options.asTile, options.beside ?? []);
  checkPalette(context, options.palette);

  // Warnings come first, so a limit never hides a fault behind a note.
  const ordered = [...all.filter((finding) => finding.severity === "warning"), ...all.filter((finding) => finding.severity === "info")];
  const findings = ordered.slice(0, maxFindings);
  const summary: Record<string, number> = {};
  for (const finding of findings) summary[finding.rule] = (summary[finding.rule] ?? 0) + 1;
  return { findings, summary, truncated: ordered.length > findings.length, droppedFindings: ordered.length - findings.length, notEvaluated };
}
