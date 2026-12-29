import { deltaE2000 } from "./color.js";
import type { SpriteMap } from "./spriteMap.js";

/** Smaller than this, the texture inside a tile says too little of what is usual in it. */
export const SMALLEST_TILE = 8;
/** Pixels of a line that are looked at together, so that a small thing cut by the edge still shows. */
const STRETCH = 4;

/** How different two lines are: pixel by pixel, in the stretch where they differ the most, and in their mean color. */
interface Step { mean: number; worst: number; tone: number }
const MEASURES = ["mean", "worst", "tone"] as const;

export interface TileJoin {
  /** Null when the lines that meet have almost no art, as in a tile that is a diamond: nothing was compared. */
  joins: boolean | null;
  /** The measure that is the farthest from what was expected. */
  of: keyof Step;
  step: number;
  expected: number;
}

/**
 * Says whether two tiles join where they meet. The first one is on the left, or above when `vertical`, and all have the
 * same size. The same number twice is the tile repeated beside itself, and it is compared with the steps between its own
 * lines. Two different ones join when the step is as small as the ones inside them, or when the edge of one is like the
 * edge that the other has there when it is repeated.
 */
export function tileJoiner(tiles: readonly SpriteMap[]): (first: number, second: number, vertical: boolean) => TileJoin {
  const known = new Map<number, Map<number, number>>(), looked = new Map<string, Inside>();
  const difference = (from: SpriteMap, at: number, to: SpriteMap, other: number): number => {
    const a = from.color(at), b = to.color(other);
    if (!a || !b) return a === b ? 0 : 100;
    if (a.id === b.id) return 0;
    let row = known.get(a.id);
    if (!row) known.set(a.id, row = new Map());
    let found = row.get(b.id);
    if (found === undefined) row.set(b.id, found = deltaE2000(a.lab, b.lab));
    return found;
  };
  const compare = (from: SpriteMap, line: number, to: SpriteMap, next: number, vertical: boolean): Step => {
    const length = lengthOf(from, vertical), each = Array.from({ length }, (_, position) => difference(from, placeOf(from, vertical, line, position), to, placeOf(to, vertical, next, position)));
    let sum = 0, stretch = 0, worst = 0;
    each.forEach((value, position) => {
      sum += value;
      stretch += value - (position >= STRETCH ? each[position - STRETCH] : 0);
      if (position >= STRETCH - 1) worst = Math.max(worst, stretch);
    });
    const mean = (map: SpriteMap, at: number, part: "l" | "a" | "b"): number => {
      let total = 0;
      for (let position = 0; position < length; position++) total += map.color(placeOf(map, vertical, at, position))?.lab[part] ?? 0;
      return total / length;
    };
    const tone = Math.hypot(...(["l", "a", "b"] as const).map((part) => mean(from, line, part) - mean(to, next, part)));
    return { mean: sum / length, worst: worst / STRETCH, tone };
  };
  const inside = (tile: number, vertical: boolean): Inside => {
    const key = `${tile} ${vertical}`, map = tiles[tile];
    let found = looked.get(key);
    if (!found) {
      const steps = Array.from({ length: lastOf(map, vertical) }, (_, line) => compare(map, line, map, line + 1, vertical));
      looked.set(key, found = { alone: repeated(steps.map(({ mean }) => mean), compare(map, lastOf(map, vertical), map, 0, vertical).mean), usual: { mean: usual(steps, "mean"), worst: usual(steps, "worst"), tone: usual(steps, "tone") } });
    }
    return found;
  };
  return (first, second, vertical) => {
    const [from, to] = [tiles[first], tiles[second]], last = lastOf(from, vertical), one = inside(first, vertical), other = inside(second, vertical);
    if (!hasArt(from, last, to, 0, vertical)) return { joins: null, of: "mean", step: 0, expected: 0 };
    if (first === second) return one.alone;
    const limit = (of: keyof Step): number => Math.max(...[one, other].map(({ usual }) => usual[of].middle + 3 * usual[of].spread)) * 1.15 + 1;
    const judge = (found: Step): TileJoin => MEASURES.map((of) => ({ joins: found[of] <= limit(of), of, step: found[of], expected: limit(of) })).sort((left, right) => right.step / right.expected - left.step / left.expected)[0];
    const direct = judge(compare(from, last, to, 0, vertical));
    if (direct.joins) return direct;
    // What each of them has there when it is repeated: its own opposite edge. One that does not join itself expects nothing.
    const like = [...(one.alone.joins ? [judge(compare(from, 0, to, 0, vertical))] : []), ...(other.alone.joins ? [judge(compare(from, last, to, last, vertical))] : [])];
    return like.find(({ joins }) => joins) ?? direct;
  };
}

const lengthOf = ({ width, height }: SpriteMap, vertical: boolean): number => vertical ? width : height;
const lastOf = ({ width, height }: SpriteMap, vertical: boolean): number => (vertical ? height : width) - 1;
const placeOf = ({ width }: SpriteMap, vertical: boolean, line: number, position: number): number => vertical ? line * width + position : position * width + line;

/** Whether at least half of the place where two lines meet has art, on one side or the other. */
function hasArt(from: SpriteMap, line: number, to: SpriteMap, next: number, vertical: boolean): boolean {
  const length = lengthOf(from, vertical);
  let some = 0;
  for (let position = 0; position < length; position++) if (from.solid(placeOf(from, vertical, line, position)) || to.solid(placeOf(to, vertical, next, position))) some++;
  return some * 2 >= length;
}

interface Usual { middle: number; spread: number }
interface Inside { alone: TileJoin; usual: Record<keyof Step, Usual> }

/** The middle one and how far from it the others usually are. The side of a stone does not change them. */
function usual(steps: readonly Step[], of: keyof Step): Usual {
  const values = steps.map((step) => step[of]), half = (list: readonly number[]): number => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)], middle = half(values);
  return { middle, spread: half(values.map((value) => Math.abs(value - middle))) };
}

function repeated(means: readonly number[], step: number): TileJoin {
  const largest = Math.max(...means), near = 0.05 * largest + 0.2;
  // Bricks and planks have a few kinds of step between lines, with nothing in between, also when they have some texture.
  // A seam that is none of them breaks the pattern. Grass and sand have a single kind, of every size, and there it says nothing.
  const kinds: Array<{ from: number; to: number }> = [];
  for (const mean of [...means].sort((a, b) => a - b)) {
    const kind = kinds.at(-1);
    if (kind && mean - kind.to <= near) kind.to = mean;
    else kinds.push({ from: mean, to: mean });
  }
  // The more a kind varies inside the tile, the more the seam may vary too.
  const unlike = means.length >= 8 && kinds.length > 1 && kinds.length <= 4 && kinds.every(({ from, to }) => { const room = near + (to - from) / 8; return step < from - room || step > to + room; });
  return { joins: step <= largest * 1.15 + 1 && !unlike, of: "mean", step, expected: largest };
}
