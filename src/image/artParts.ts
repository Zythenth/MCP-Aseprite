import { findOutline, type ColorEntry, type OutlineStyle, type PixelRegion, SpriteMap } from "./spriteMap.js";

/** Pixels of one material that touch: a sleeve, a shell, a plank. The outline belongs to none. */
export interface ArtPart {
  pixels: number[];
  region: PixelRegion;
  /** Mean lightness, weighted by area. */
  lightness: number;
  /** Most used color, and its share of the part. */
  main: ColorEntry;
  mainShare: number;
  /** Tones that cover at least 5% of it. */
  tones: number;
  /** Where the light side is, from the way the lightness changes. Null when nothing says it. */
  light: { x: number; y: number; strength: number } | null;
}

export interface ArtParts {
  map: SpriteMap;
  outline: OutlineStyle | null;
  /** Painted areas closed by the outline. Without outline, whole shapes. */
  cells: number[][];
  parts: ArtPart[];
}

/** How far the hue of a shade may be from the next one, in the a and b of Lab. Shades of one material shift their hue. */
const RAMP_STEP = 20;
const RAMP_TURN = Math.PI / 6;

/** Tells whether two colors may be shades of one material. */
export function sameRamp(one: ColorEntry, other: ColorEntry): boolean {
  if (Math.hypot(one.lab.a - other.lab.a, one.lab.b - other.lab.b) > RAMP_STEP) return false;
  if (one.chroma < 10 || other.chroma < 10) return true;
  const turn = Math.abs(Math.atan2(one.lab.b, one.lab.a) - Math.atan2(other.lab.b, other.lab.a));
  return Math.min(turn, 2 * Math.PI - turn) <= RAMP_TURN;
}

export function correlationOf(xs: readonly number[], ys: readonly number[]): number {
  const count = xs.length, meanX = xs.reduce((sum, value) => sum + value, 0) / count, meanY = ys.reduce((sum, value) => sum + value, 0) / count;
  let shared = 0, spreadX = 0, spreadY = 0;
  for (let index = 0; index < count; index++) {
    const x = xs[index] - meanX, y = ys[index] - meanY;
    shared += x * y; spreadX += x * x; spreadY += y * y;
  }
  return spreadX === 0 || spreadY === 0 ? 0 : shared / Math.sqrt(spreadX * spreadY);
}

function flood(map: SpriteMap, accept: (index: number) => boolean, joins: (from: number, to: number) => boolean): number[][] {
  const pending = Uint8Array.from(map.ids, (id, index) => id !== 0 && accept(index) ? 1 : 0), groups: number[][] = [];
  for (let start = 0; start < pending.length; start++) {
    if (!pending[start]) continue;
    pending[start] = 0;
    const pixels = [start];
    for (let cursor = 0; cursor < pixels.length; cursor++) for (const near of map.edges(pixels[cursor])) {
      if (pending[near] && joins(pixels[cursor], near)) { pending[near] = 0; pixels.push(near); }
    }
    groups.push(pixels);
  }
  return groups.sort((a, b) => b.length - a.length);
}

function describe(map: SpriteMap, pixels: number[]): ArtPart {
  const counts = new Map<number, number>();
  for (const index of pixels) counts.set(map.ids[index], (counts.get(map.ids[index]) ?? 0) + 1);
  const [main, count] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const light = pixels.map((index) => map.lightness(index));
  const used = [...counts].filter(([, value]) => value >= pixels.length * 0.05);
  const levels = used.map(([id]) => map.colors.get(id)!.lab.l);
  let direction: ArtPart["light"] = null;
  if (used.length >= 2 && Math.max(...levels) - Math.min(...levels) >= 6) {
    const x = correlationOf(pixels.map((index) => map.x(index)), light), y = correlationOf(pixels.map((index) => map.y(index)), light);
    direction = { x, y, strength: Math.hypot(x, y) };
  }
  return {
    pixels, region: map.regionOf(pixels), lightness: light.reduce((sum, value) => sum + value, 0) / pixels.length,
    main: map.colors.get(main)!, mainShare: count / pixels.length, tones: used.length, light: direction,
  };
}

/** Where two parts have a line each, a good part of the outline is two pixels thick, and it is an outline all the same. */
const DOUBLED = 0.55;

/** Splits a drawing into what the outline closes, and that into materials. */
export function findParts(map: SpriteMap): ArtParts {
  const outline = findOutline(map, map.rim(), DOUBLED), painted = (index: number): boolean => map.ids[index] !== outline?.ink;
  const ramps = new Map<string, boolean>();
  const ramp = (from: number, to: number): boolean => {
    const a = map.ids[from], b = map.ids[to];
    if (a === b) return true;
    const key = a < b ? `${a} ${b}` : `${b} ${a}`;
    let same = ramps.get(key);
    if (same === undefined) ramps.set(key, same = sameRamp(map.colors.get(a)!, map.colors.get(b)!));
    return same;
  };
  return {
    map, outline, cells: flood(map, painted, () => true),
    parts: flood(map, painted, ramp).filter((pixels) => pixels.length >= 3).map((pixels) => describe(map, pixels)),
  };
}

export interface LightSource { pixels: number[]; region: PixelRegion; x: number; y: number; radius: number; color: { l: number; a: number; b: number }; declared: boolean }

/** A bright core inside of a vivid ring is a flame or a lamp. Bright yellow alone may be a flower or gold. */
export function findLights({ map }: ArtParts, declared: ReadonlyArray<{ x: number; y: number }> = []): LightSource[] {
  const source = (pixels: number[], isDeclared: boolean): LightSource => {
    const mean = (of: (index: number) => number): number => pixels.reduce((sum, index) => sum + of(index), 0) / pixels.length;
    return {
      pixels, region: map.regionOf(pixels), x: mean((index) => map.x(index)), y: mean((index) => map.y(index)), radius: Math.sqrt(pixels.length / Math.PI),
      color: { l: mean((index) => map.color(index)!.lab.l), a: mean((index) => map.color(index)!.lab.a), b: mean((index) => map.color(index)!.lab.b) }, declared: isDeclared,
    };
  };
  const glowing = flood(map, (index) => {
    const { lab, chroma } = map.color(index)!;
    // Embers and neon are darker, and nobody would guess them.
    return lab.l >= 88 || lab.l >= 65 && chroma >= 30 || declared.length > 0 && lab.l >= 50 && chroma >= 45;
  }, () => true);
  if (declared.length > 0) {
    return declared.flatMap(({ x, y }) => {
      const at = y * map.width + x;
      if (x < 0 || y < 0 || x >= map.width || y >= map.height || !map.solid(at)) return [];
      const known = glowing.find((pixels) => pixels.includes(at));
      return [source(known ?? flood(map, (index) => map.ids[index] === map.ids[at], () => true).find((pixels) => pixels.includes(at))!, true)];
    });
  }
  return glowing.filter((pixels) => {
    if (pixels.length < 9 || pixels.length > map.area * 0.3) return false;
    const core = new Set(pixels.filter((index) => map.lightness(index) >= 88)), ring = new Set(pixels.filter((index) => !core.has(index) && map.color(index)!.chroma >= 30));
    if (core.size < Math.max(2, pixels.length * 0.12) || ring.size < core.size) return false;
    const border = [...core].flatMap((index) => map.edges(index)).filter((near) => !core.has(near));
    return border.length > 0 && border.filter((near) => ring.has(near)).length / border.length >= 0.75;
  }).map((pixels) => source(pixels, false));
}
