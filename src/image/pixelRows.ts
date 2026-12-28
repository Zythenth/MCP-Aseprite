import { MAX_PIXELS_BATCH } from "../config.js";

type Point = [number, number];

const span = (from: number, to: number): string => (from === to ? `${from}` : `${from}-${to}`);

/** Pixels as text: "3:4-9,12 5-7:4" is 4 to 9 and 12 in row 3, and 4 in rows 5 to 7. The pixels come sorted by row and column. */
function write(pixels: readonly Point[]): string {
  const rows: Array<{ from: number; to: number; columns: string }> = [];
  for (let start = 0; start < pixels.length;) {
    const y = pixels[start][1], columns: string[] = [];
    let end = start;
    while (end < pixels.length && pixels[end][1] === y) {
      const from = pixels[end][0];
      let to = from;
      for (end++; end < pixels.length && pixels[end][1] === y && pixels[end][0] === to + 1; end++) to++;
      columns.push(span(from, to));
    }
    const last = rows.at(-1), text = columns.join(",");
    if (last?.to === y - 1 && last.columns === text) last.to = y;
    else rows.push({ from: y, to: y, columns: text });
    start = end;
  }
  return rows.map(({ from, to, columns }) => `${span(from, to)}:${columns}`).join(" ");
}

const ROW = /^(-?\d{1,6}(?:-\d{1,6})?):(-?\d{1,6}(?:-\d{1,6})?(?:,-?\d{1,6}(?:-\d{1,6})?)*)$/;
const SPAN = /^(-?\d+)(?:-(\d+))?$/;

/**
 * Reads what `write` writes. It says which part it did not understand, and stops before `limit`
 * pixels are passed, counting the ones that the same call already has.
 */
export function pixelsOfRows(text: string, already = 0, limit = MAX_PIXELS_BATCH): Point[] {
  const pixels: Point[] = [];
  const read = (part: string, within: string): [number, number] => {
    const [, first, second] = SPAN.exec(part)!;
    const from = Number(first), to = second === undefined ? from : Number(second);
    if (to < from) throw new Error(`"${within}" goes backwards: write the smaller number first.`);
    return [from, to];
  };
  for (const row of text.trim().split(/[\s;]+/)) {
    const parts = ROW.exec(row);
    if (!parts) throw new Error(`"${row.slice(0, 60)}" is not a row of pixels. Write row:columns, for example 3:4-9,12 for the columns 4 to 9 and 12 of row 3.`);
    const [top, bottom] = read(parts[1], row);
    const columns = parts[2].split(",").map((part) => read(part, row));
    const wide = columns.reduce((sum, [from, to]) => sum + to - from + 1, 0);
    if (already + pixels.length + wide * (bottom - top + 1) > limit) throw new Error(`These rows are more than ${limit} pixels in one call. Nothing was painted.`);
    for (let y = top; y <= bottom; y++) for (const [from, to] of columns) for (let x = from; x <= to; x++) pixels.push([x, y]);
  }
  return pixels;
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const NOTHING = ".";

export interface PixelText {
  /** Each color, and where it is. */
  rows?: Record<string, string>;
  /** When that is shorter: a letter for each pixel, after the number of the row. */
  legend?: Record<string, string>;
  grid?: string[];
  firstColumn?: number;
}

/** What the bridge answers to get_pixel_grid in the compact format: colors as #RRGGBBAA, and the index of one for each pixel. */
export interface IndexedGrid {
  width: number;
  height: number;
  palette: string[];
  grid: number[][];
  origin?: { x: number; y: number };
}

/** Every pixel, in as little text as they take. The transparent ones are left out. */
export function pixelText({ width, height, palette, grid, origin }: IndexedGrid): PixelText {
  const left = origin?.x ?? 0, top = origin?.y ?? 0;
  const colors = palette.map((color) => ({ color: color.endsWith("FF") ? color.slice(0, -2) : color, pixels: [] as Point[] }));
  grid.forEach((line, y) => line.forEach((index, x) => colors[index].pixels.push([x + left, y + top])));
  const byUse = colors.filter(({ pixels }, index) => pixels.length > 0 && !palette[index].endsWith("00")).sort((a, b) => b.pixels.length - a.pixels.length);
  const rows = Object.fromEntries(byUse.map(({ color, pixels }) => [color, write(pixels)]));
  if (byUse.length > LETTERS.length) return { rows };

  const lines = Array.from({ length: height }, () => Array<string>(width).fill(NOTHING));
  byUse.forEach(({ pixels }, index) => pixels.forEach(([x, y]) => { lines[y - top][x - left] = LETTERS[index]; }));
  const drawn = {
    legend: Object.fromEntries(byUse.map(({ color }, index) => [LETTERS[index], color])),
    firstColumn: left,
    grid: lines.map((line, index) => `${index + top}:${line.join("")}`),
  };
  return JSON.stringify(drawn).length < JSON.stringify({ rows }).length ? drawn : { rows };
}
