import { expect, it } from "vitest";
import { lintPixelArt } from "../../src/image/pixelLint.js";
import type { ImageBuffer } from "../../src/image/png.js";
import { SpriteMap } from "../../src/image/spriteMap.js";
import { tileJoiner } from "../../src/image/tileJoins.js";

type Paint = (x: number, y: number) => string;
let seed = 0;
const random = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const GRASS = ["#38803A", "#3E8A40", "#347636"];

/** Tiles of one size, on a plane that wraps around as a repeated tile does. */
function kit(size: number) {
  const wrap = (value: number): number => ((value % size) + size) % size;
  const apart = (a: number, b: number): number => Math.min(wrap(a - b), wrap(b - a));
  const noise = (colors: string[]): Paint => { const all = Array.from({ length: size * size }, () => colors[Math.floor(random() * colors.length)]); return (x, y) => all[y * size + x]; };
  const spots = (under: Paint, count: number, radius: number, color: string, margin: number): Paint => {
    const at = Array.from({ length: count }, () => [margin + random() * (size - 2 * margin), margin + random() * (size - 2 * margin)]);
    return (x, y) => at.some(([a, b]) => Math.hypot(apart(x, a), apart(y, b)) < radius) ? color : under(x, y);
  };
  const across = (under: Paint, radius: number, color: string): Paint => (x, y) => Math.hypot(apart(x, 1), y - 12) < radius || Math.hypot(x - 20, apart(y, 1)) < radius ? color : under(x, y);
  const bricks = (down = 0, right = 0): Paint => (x, y) => wrap(y + down) % 8 === 7 || wrap(x + right + (Math.floor(wrap(y + down) / 8) % 2) * 8) % 16 === 15 ? "#5A3A30" : "#A05A48";
  const image = (paint: Paint): ImageBuffer => {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const color = paint(x, y); data.set([1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16)).concat(255), (y * size + x) * 4); }
    return { width: size, height: size, data };
  };
  return { noise, spots, across, bricks, image, flat: (() => GRASS[0]) as Paint };
}
type Kit = ReturnType<typeof kit>;
const slab = (under: Paint, size: number): Paint => (x, y) => x === size - 1 || y === size - 1 ? "#1A2A1C" : under(x, y);

const JOIN: Record<string, (kit: Kit, size: number) => [Paint, Paint]> = {
  "the same grass drawn twice": ({ noise }) => [noise(GRASS), noise(GRASS)],
  "stones inside one of them": ({ noise, spots }) => [noise(GRASS), spots(noise(GRASS), 3, 4, "#8A8A90", 10)],
  "a pond inside one of them": ({ flat, spots }, size) => [flat, spots(flat, 1, size * 0.22, "#2A5A8A", size * 0.4)],
  "slabs with a dark line on two sides": ({ noise }, size) => [slab(noise(GRASS), size), slab(noise(GRASS), size)],
  "a wall with a broken brick": ({ bricks, spots }) => [bricks(), spots(bricks(), 2, 5, "#7A4438", 14)],
};
const BREAK: Record<string, (kit: Kit, size: number) => [Paint, Paint]> = {
  "grass a little lighter": ({ noise }) => [noise(GRASS), noise(["#438F45", "#49994B", "#3F8541"])],
  "a stone that only one of them has on the edge": ({ noise, across }) => [noise(GRASS), across(noise(GRASS), 5, "#8A8A90")],
  "bricks out of line": ({ bricks }) => [bricks(), bricks(4)],
  "a slab with a dark line on two sides, and earth": ({ noise }, size) => [slab(noise(GRASS), size), noise(["#8A6A48", "#84643F", "#907050"])],
  "a dark border around one of them": ({ noise }, size) => { const under = noise(GRASS); return [noise(GRASS), (x, y) => Math.min(x, y, size - 1 - x, size - 1 - y) < 4 ? "#24582A" : under(x, y)]; },
};

it.each([32, 64])("tells the variations that join from the ones that do not, in tiles of %i", (size) => {
  const tiles = kit(size), blamed: string[] = [];
  for (const [cases, joins] of [[JOIN, true], [BREAK, false]] as const) for (const [name, draw] of Object.entries(cases)) for (let round = 0; round < 12; round++) {
    seed = 1000 * round + 17;
    const join = tileJoiner(draw(tiles, size).map((paint) => new SpriteMap(tiles.image(paint))));
    const pairs = [[0, 1], [1, 0]].flatMap(([first, second]) => [join(first, second, false), join(first, second, true)]);
    expect(pairs.every((pair) => pair.joins), `${name}, round ${round}`).toBe(joins);
    if ([0, 1].some((one) => !join(one, one, false).joins || !join(one, one, true).joins)) blamed.push(`${name}, round ${round}`);
  }
  // Every one of them joins itself. The texture alone may still look like a cut, once in a hundred.
  expect(blamed.length, blamed.join("; ")).toBeLessThanOrEqual(2);
});

it("finds bricks that were cut, clean or with texture, and does not blame the ones that repeat", () => {
  const { noise, image } = kit(32), colors = (worn: number): string[] => [...Array<string>(4).fill("#A05A48"), ...Array<string>(worn).fill("#A86050")];
  const wall = (width: number, height: number, worn: number): Paint => { const face = noise(colors(worn)); return (x, y) => y % height === height - 1 || (x + (Math.floor(y / height) % 2) * (width >> 1)) % width === width - 1 ? "#5A3A30" : face(x, y); };
  for (const worn of [0, 1]) for (const [width, height, joins] of [[16, 8, true], [8, 8, true], [12, 6, false], [8, 6, false]] as const) for (let round = 0; round < 12; round++) {
    seed = 1000 * round + 17;
    const seams = lintPixelArt(image(wall(width, height, worn)), 200, { asTile: true }).findings.filter(({ rule }) => rule === "tile_seam");
    expect(seams.length === 0, `${width}x${height}, texture ${worn}, round ${round}`).toBe(joins);
  }
});

it("does not take a tile that fails alone as a reason to accept its neighbor", () => {
  const { image, flat } = kit(32), fade: Paint = (x) => `#${Math.round(230 - x * 6).toString(16).padStart(2, "0").repeat(3)}`;
  const join = tileJoiner([flat, fade].map((paint) => new SpriteMap(image(paint))));
  expect([join(1, 1, false).joins, join(1, 0, false).joins]).toEqual([false, false]);
});

it("says that it did not look at edges with almost no art, as the ones of a diamond", () => {
  const { image } = kit(32), diamond = (color: string): ImageBuffer => { const tile = image(() => color); for (let at = 0; at < 1024; at++) if (Math.abs(at % 32 - 15.5) + Math.abs(Math.floor(at / 32) - 15.5) > 16) tile.data.fill(0, at * 4, at * 4 + 4); return tile; };
  const report = lintPixelArt(diamond("#38803A"), 200, { asTile: true, beside: [{ frameNumber: 2, image: diamond("#2A5A8A") }] });
  expect(report.findings.filter(({ rule }) => rule === "tile_seam")).toEqual([]);
  expect(report.notEvaluated).toContainEqual({ rule: "tile_seam", reason: "These edges are mostly empty, so nothing says how they join: right with left, bottom with top, right with frame 2, left with frame 2, bottom with frame 2, top with frame 2." });
});

it("says the side, the frame and what is different", () => {
  const { noise, across, image, flat } = kit(32);
  seed = 5;
  const seams = (paint: Paint, other: Paint) => lintPixelArt(image(paint), 200, { asTile: true, beside: [{ frameNumber: 7, image: image(other) }] }).findings.filter(({ rule }) => rule === "tile_seam");
  expect(seams(noise(GRASS), noise(GRASS))).toEqual([]);
  const sides: Paint = (x, y) => (x < 6 || x > 25) && y > 5 && y < 26 ? "#1A1C2C" : flat(x, y);
  expect(seams(flat, sides).map(({ message, region, details }) => [message, region, details?.beside, details?.measure])).toEqual([
    ["The right edge does not join the left edge of frame 7.", { x: 31, y: 0, width: 1, height: 32 }, 7, expect.any(String)],
    ["The left edge does not join the right edge of frame 7.", { x: 0, y: 0, width: 1, height: 32 }, 7, expect.any(String)],
  ]);
  expect(seams(noise(GRASS), across(noise(GRASS), 5, "#8A8A90")).map(({ details }) => details?.measure)).toContain("something is cut at the edge");
});
