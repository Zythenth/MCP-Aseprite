import { z } from "zod";
import { HEX_COLOR } from "../../bridge/contracts/validate.js";
import { pixelsOfRows } from "../../image/pixelRows.js";

const MAX_TEXT = 400_000;
const SYNTAX = "row:columns, with spaces between rows. \"3:4-9,12 5-7:4\" is columns 4 to 9 and 12 of row 3, and column 4 of rows 5 to 7";

/** The places of one color, or of what is erased. */
export const rowsText = () => z.string().min(3).max(MAX_TEXT).describe(`Shorter way to list pixels: ${SYNTAX}`);

/** The places of each color, as get_pixel_grid and inspect_sprite give them. */
export const rowsByColor = () => z.record(z.string(), z.string().max(MAX_TEXT)).describe(`Shorter way to list pixels, as inspect_sprite answers: {"#2F8F83": "3:4-9,12 5-7:4"}: columns 4 to 9 and 12 of row 3, and column 4 of rows 5 to 7. #00000000 erases`);

type Pixel = { x: number; y: number };

function onlyOne(pixels: unknown, rows: unknown): void {
  if ((pixels === undefined) === (rows === undefined)) throw new Error("Give the pixels in one way: in 'pixels' or in 'rows'.");
}

/** `already` is how many pixels the same call has before these. */
export function coloredPixels<T extends Pixel & { color: string }>({ pixels, rows }: { pixels?: T[]; rows?: Record<string, string> }, already = 0): Array<Pixel & { color: string }> {
  onlyOne(pixels, rows);
  if (pixels) return pixels;
  const wrong = Object.keys(rows!).find((color) => !HEX_COLOR.test(color));
  if (wrong !== undefined) throw new Error(`'${wrong.slice(0, 40)}' is not a color. In rows, each name is a hex color such as #2F8F83.`);
  const all: Array<Pixel & { color: string }> = [];
  for (const [color, text] of Object.entries(rows!)) for (const [x, y] of pixelsOfRows(text, already + all.length)) all.push({ x, y, color });
  if (all.length === 0) throw new Error("rows has no pixels.");
  return all;
}

export function plainPixels({ pixels, rows }: { pixels?: Pixel[]; rows?: string }, already = 0): Pixel[] {
  onlyOne(pixels, rows);
  return pixels ?? pixelsOfRows(rows!, already).map(([x, y]) => ({ x, y }));
}
