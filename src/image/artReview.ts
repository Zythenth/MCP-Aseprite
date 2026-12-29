import { findLights, findParts, type ArtPart, type ArtParts, type LightSource } from "./artParts.js";
import { joinRegions } from "./evidence.js";
import type { ImageBuffer } from "./png.js";
import { SpriteMap, type PixelRegion } from "./spriteMap.js";

export const REVIEW_ASPECTS = ["contact", "light", "volume", "anatomy", "proportion", "coherence"] as const;
export type ReviewAspect = (typeof REVIEW_ASPECTS)[number];
export type ReviewRule = "joined_by_line_only" | "parts_apart" | "light_without_effect" | "opposite_light" | "flat_part";

/** Something measured that is worth a look. It accuses nothing: the drawing may want it so. */
export interface ReviewNote { rule: ReviewRule; aspect: ReviewAspect; region: PixelRegion; message: string; details: Record<string, unknown> }

const borderOf = (map: SpriteMap, pixels: readonly number[]): number[] => {
  const members = new Set(pixels);
  return pixels.filter((index) => { const near = map.edges(index); return near.length < 4 || near.some((other) => !members.has(other)); });
};

const NEARLY = 3;
const MAX_CELLS = 48;
/** The places close to a pixel, the closest first, with how many pixels are between. */
const AROUND_NEARLY = Array.from({ length: (2 * NEARLY + 3) ** 2 }, (_, index) => ({ dx: index % (2 * NEARLY + 3) - NEARLY - 1, dy: Math.floor(index / (2 * NEARLY + 3)) - NEARLY - 1 }))
  .filter(({ dx, dy }) => dx !== 0 || dy !== 0).map(({ dx, dy }) => ({ dx, dy, between: Math.max(Math.abs(dx), Math.abs(dy)) - 1 })).sort((a, b) => a.between - b.between);

/** Two shapes with a sliver of nothing between them. Sparks, bricks and letters come in numbers, and are apart on purpose. */
function checkGaps({ map }: ArtParts, add: (note: ReviewNote) => void): void {
  const shapes = map.shapes().filter(({ pixels }) => pixels.length >= 4);
  if (shapes.length < 2 || shapes.length > 4) return;
  const owner = new Int8Array(map.ids.length).fill(-1);
  shapes.forEach(({ pixels }, shape) => pixels.forEach((index) => { owner[index] = shape; }));
  const pairs = new Map<string, { one: number; other: number; from: number; to: number; between: number }>();
  // Only what is close is looked for, so a drawing with a long border takes no longer than its size.
  shapes.forEach(({ pixels }, one) => {
    for (const from of borderOf(map, pixels)) for (const { dx, dy, between } of AROUND_NEARLY) {
      const x = map.x(from) + dx, y = map.y(from) + dy;
      if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
      const to = y * map.width + x, other = owner[to];
      if (other <= one) continue;
      const key = `${one} ${other}`, best = pairs.get(key);
      if (!best || between < best.between) pairs.set(key, { one, other, from, to, between });
    }
  });
  for (const { one, other, from, to, between } of pairs.values()) {
    if (between < 1) continue;
    add({
      rule: "parts_apart", aspect: "contact", region: map.regionOf([from, to]), message: "Two parts almost touch, with nothing drawn between them.",
      details: { transparentPixelsBetween: between, sizes: [shapes[one].pixels.length, shapes[other].pixels.length] },
    });
  }
}

/** A part whose every way to another one crosses two lines: each has its own outline, and nothing holds or covers the other. */
function checkLines({ map, outline, cells }: ArtParts, add: (note: ReviewNote) => void): void {
  if (!outline) return;
  const large = cells.filter((pixels) => pixels.length >= 4).slice(0, MAX_CELLS), owner = new Map<number, number>();
  large.forEach((pixels, cell) => pixels.forEach((index) => owner.set(index, cell)));
  const owned = (index: number): boolean => map.solid(index) && map.ids[index] !== outline.ink;
  const seen = new Set<string>();
  large.forEach((pixels, cell) => {
    if (cell === 0) return;
    const ways: Array<{ pixels: number[]; to: number; between: number }> = [];
    for (const start of borderOf(map, pixels)) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const path: number[] = [];
      let x = map.x(start) + dx, y = map.y(start) + dy;
      while (x >= 0 && y >= 0 && x < map.width && y < map.height && !owned(y * map.width + x) && path.length <= NEARLY) { path.push(y * map.width + x); x += dx; y += dy; }
      const end = y * map.width + x;
      if (path.length === 0 || x < 0 || y < 0 || x >= map.width || y >= map.height || !owner.has(end) || owner.get(end) === cell) continue;
      // A thin line with nothing on its sides is itself drawn: a string or a stem.
      const isLink = path.every((index) => map.solid(index)) && path.some((index) => [dx === 0 ? 1 : map.width, dx === 0 ? -1 : -map.width].every((side) => map.ids[index + side] === 0));
      if (isLink) return;
      ways.push({ pixels: [start, ...path, end], to: owner.get(end)!, between: path.length });
    }
    if (ways.length === 0) return;
    const best = ways.reduce((least, way) => way.between < least.between ? way : least);
    // One pixel facing another is a corner. Side by side, they are two lines where one would do. The border may step once.
    const beside = ways.filter(({ to, between }) => to === best.to && between <= best.between + 1);
    if (best.between < 2 || best.between > NEARLY || beside.length < 2) return;
    const pair = [cell, best.to].sort().join(" ");
    if (seen.has(pair)) return;
    seen.add(pair);
    add({
      rule: "joined_by_line_only", aspect: "contact", region: map.regionOf(beside.flatMap((way) => way.pixels)), message: "Two parts meet only through outline, each with its own line. Nothing holds, covers or touches the other.",
      details: { pixelsBetween: best.between, sizes: [pixels.length, large[best.to].length] },
    });
  });
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;

/** From each pixel to the closest one of a thing, which may be as long as a river. Each pixel learns from its neighbors which one that is. */
function distancesTo(map: SpriteMap, target: readonly number[]): Float64Array {
  const closestTo = new Int32Array(map.ids.length).fill(-1), found = new Float64Array(map.ids.length).fill(Infinity);
  const learn = (index: number, from: number): boolean => {
    const length = Math.hypot(map.x(index) - map.x(from), map.y(index) - map.y(from));
    if (length >= found[index]) return false;
    found[index] = length; closestTo[index] = from;
    return true;
  };
  let wave = target.filter((index) => learn(index, index));
  while (wave.length > 0) {
    const next = new Set<number>();
    for (const index of wave) for (const near of map.around(index)) if (learn(near, closestTo[index])) next.add(near);
    wave = [...next];
  }
  return found;
}

/**
 * What a light does to the things near it. `colored` is the share of what is near that has a color of its own, closer to
 * the light than the colors used away from it: what no light reaches is painted alike near and far. `brighter` compares
 * the near side of each thing with its far side, and is the share, by area, of those lighter there.
 */
export function effectOf({ map, outline, cells }: ArtParts, light: LightSource): { near: number[]; colored: number; brighter: number } | null {
  const source = new Set(light.pixels), reach = Math.max(10, light.radius * 4.5);
  const known = distancesTo(map, light.pixels), distance = (index: number): number => known[index];
  const surfaces = cells.map((cell) => cell.filter((index) => !source.has(index)).sort((a, b) => distance(a) - distance(b)));
  const all = surfaces.flat().sort((a, b) => distance(a) - distance(b)), away = new Set(all.slice(Math.ceil(all.length * 0.6)).map((index) => map.ids[index]));
  const near: number[] = [];
  let area = 0, lighter = 0;
  surfaces.forEach((surface, cell) => {
    if (surface.length < 12 || distance(surface[0]) > reach * 0.75) return;
    const third = Math.max(6, Math.floor(surface.length / 3)), close = surface.slice(0, third).filter((index) => distance(index) <= reach);
    if (close.length < 6) return;
    // What holds the light is its frame, not something that it falls on.
    if (outline && surface.length < cells[cell].length) return;
    near.push(...close);
    const lightness = (pixels: readonly number[]): number => mean(pixels.map((index) => map.lightness(index)));
    area += surface.length;
    if (lightness(close) - lightness(surface.slice(-third)) >= 6) lighter += surface.length;
  });
  if (near.length === 0) return null;
  const others = [...away].filter((id) => id !== outline?.ink).map((id) => map.colors.get(id)!.lab);
  // A thing that takes the color of a light is painted with something between its own color and that of the light.
  const own = near.filter((index) => {
    if (away.has(map.ids[index])) return false;
    const { lab } = map.color(index)!;
    return others.some((other) => {
      const wayA = light.color.a - other.a, wayB = light.color.b - other.b, way = Math.hypot(wayA, wayB);
      if (way < 10) return lab.l - other.l >= 6 && Math.hypot(lab.a - other.a, lab.b - other.b) <= 8;
      const along = ((lab.a - other.a) * wayA + (lab.b - other.b) * wayB) / way, aside = Math.abs((lab.a - other.a) * wayB - (lab.b - other.b) * wayA) / way;
      return along >= Math.max(4, way * 0.15) && along <= way && aside <= along * 0.4 && lab.l >= other.l - 4;
    });
  });
  return { near, colored: own.length / near.length, brighter: area === 0 ? 0 : lighter / area };
}

function checkLight(parts: ArtParts, lights: readonly LightSource[], add: (note: ReviewNote) => void): void {
  for (const light of lights.filter((one) => one.declared)) {
    const effect = effectOf(parts, light);
    const vivid = Math.hypot(light.color.a, light.color.b) >= 15;
    // The main light may fall from the same side, so being brighter only counts for a light with no color.
    if (!effect || effect.colored >= 0.1 || !vivid && effect.brighter >= 0.5) continue;
    add({
      rule: "light_without_effect", aspect: "light", region: parts.map.regionOf(effect.near), message: "Something gives light here, and what is near it is painted like what is far from it.",
      details: { light: light.region, nearWithColorOfItsOwn: Number(effect.colored.toFixed(2)), brighterOnTheNearSide: Number(effect.brighter.toFixed(2)) },
    });
  }
}

/** Parts large enough for their shade to say something. */
const shaped = (parts: ArtParts): ArtPart[] => parts.parts.filter(({ pixels }) => pixels.length >= Math.max(24, parts.map.area * 0.05));

function checkVolume(parts: ArtParts, lights: readonly LightSource[], add: (note: ReviewNote) => void): void {
  const { map } = parts, large = shaped(parts), glowing = new Set(lights.flatMap(({ pixels }) => pixels));
  const turned = large.filter(({ light, pixels }) => light !== null && light.strength >= 0.5 && !glowing.has(pixels[0]));
  // A part that faces a light in the picture is lit by it, whatever the others show.
  const own = (part: ArtPart): boolean => lights.some((light) => {
    const x = light.x - (part.region.x + part.region.width / 2), y = light.y - (part.region.y + part.region.height / 2);
    return (x * part.light!.x + y * part.light!.y) / (Math.hypot(x, y) * part.light!.strength || 1) > 0.5;
  });
  const free = turned.filter((part) => !own(part));
  let worst: { one: ArtPart; other: ArtPart; agreement: number } | null = null;
  for (let one = 0; one < free.length; one++) for (let other = one + 1; other < free.length; other++) {
    const a = free[one].light!, b = free[other].light!, agreement = (a.x * b.x + a.y * b.y) / (a.strength * b.strength);
    if (agreement < -0.35 && (!worst || agreement < worst.agreement)) worst = { one: free[one], other: free[other], agreement };
  }
  if (worst) add({
    rule: "opposite_light", aspect: "volume", region: joinRegions([worst.one.region, worst.other.region]), message: "Two parts are lit from opposite sides.",
    details: { parts: [worst.one, worst.other].map(({ region, light }) => ({ region, lightComesFrom: sideOf(light!) })) },
  });
  if (!large.some(({ tones, light }) => tones >= 2 && light !== null)) return;
  for (const part of large) if (part.mainShare >= 0.92 && part.pixels.length >= map.area / 3) add({
    rule: "flat_part", aspect: "volume", region: part.region, message: "A large part has a single tone, and others in the drawing are shaded.",
    details: { shareOfDrawing: Number((part.pixels.length / map.area).toFixed(2)) },
  });
}

export function sideOf({ x, y, strength }: { x: number; y: number; strength: number }): string {
  const vertical = y / strength < -0.38 ? "top" : y / strength > 0.38 ? "bottom" : "", horizontal = x / strength < -0.38 ? "left" : x / strength > 0.38 ? "right" : "";
  return [vertical, horizontal].filter(Boolean).join(" ");
}

export interface ArtReview { parts: ArtParts; lights: LightSource[]; notes: ReviewNote[] }

/**
 * Measures what can be measured of contact, light and volume. The rest is for whoever looks. Which things give light
 * is said by who painted them: what is only bright may be gold or a flower, so without that it is a guess and accuses nothing.
 */
export function reviewArt(image: ImageBuffer, { lights: declared = [] }: { lights?: ReadonlyArray<{ x: number; y: number }> } = {}): ArtReview {
  const map = new SpriteMap(image), notes: ReviewNote[] = [];
  if (map.area === 0) return { parts: { map, outline: null, cells: [], parts: [] }, lights: [], notes };
  const parts = findParts(map), lights = findLights(parts, declared), add = (note: ReviewNote): void => { notes.push(note); };
  checkGaps(parts, add);
  checkLines(parts, add);
  checkLight(parts, lights, add);
  checkVolume(parts, lights, add);
  return { parts, lights, notes };
}
