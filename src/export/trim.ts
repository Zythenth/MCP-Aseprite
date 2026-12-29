import type { ImageBuffer } from "../image/png.js";
import { SHEET_LIMITS } from "../bridge/contracts/commands.js";
import type { Box } from "./regions.js";

/** Without a gap, art that touches the edge of its region would show in its neighbor when a game zooms in. */
const SMALLEST_GAP = 1;

/** Where the part of a frame that has art went in the sheet, and where it was in the canvas. */
export interface TrimmedFrame { place: Box; from: Box }

/**
 * Cuts the empty margins of every frame of a sheet and puts what is left closer. `keep` has, for each frame, the places
 * that stay even when they are empty. All in pixels of the image.
 */
export function trimSheet(sheet: ImageBuffer, frames: readonly Box[], keep: ReadonlyArray<readonly Box[]>, spacing: number): { image: ImageBuffer; frames: TrimmedFrame[] } {
  const gap = Math.max(spacing, SMALLEST_GAP), parts = frames.map((frame, index) => join([artOf(sheet, frame), ...keep[index]]) ?? { x: 0, y: 0, width: 1, height: 1 });
  const { width, height, at } = pack(parts, gap), data = new Uint8Array(width * height * 4);
  const trimmed = parts.map((from, index) => {
    const place = { ...at[index], width: from.width, height: from.height }, left = frames[index].x + from.x, top = frames[index].y + from.y;
    for (let y = 0; y < from.height; y++) {
      const start = ((top + y) * sheet.width + left) * 4;
      data.set(sheet.data.subarray(start, start + from.width * 4), ((place.y + y) * width + place.x) * 4);
    }
    return { place, from };
  });
  return { image: { width, height, data }, frames: trimmed };
}

/** The smallest box with every visible pixel of a frame, counted from the corner of the frame. */
function artOf({ width, data }: ImageBuffer, frame: Box): Box | null {
  let left = frame.width, top = frame.height, right = -1, bottom = -1;
  for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
    if (data[((frame.y + y) * width + frame.x + x) * 4 + 3] === 0) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

function join(boxes: ReadonlyArray<Box | null>): Box | null {
  const some = boxes.filter((box) => box !== null);
  if (!some.length) return null;
  const x = Math.min(...some.map((box) => box.x)), y = Math.min(...some.map((box) => box.y));
  return { x, y, width: Math.max(...some.map((box) => box.x + box.width)) - x, height: Math.max(...some.map((box) => box.y + box.height)) - y };
}

/** In rows, the tallest ones first, in the width that leaves the smallest sheet. The same parts always give the same sheet. */
function pack(parts: readonly Box[], gap: number): { width: number; height: number; at: Array<{ x: number; y: number }> } {
  const order = parts.map((_, index) => index).sort((left, right) => parts[right].height - parts[left].height || left - right);
  const widest = Math.max(...parts.map(({ width }) => width)), all = parts.reduce((sum, { width }) => sum + width + gap, -gap);
  const inRows = (limit: number) => {
    const at: Array<{ x: number; y: number }> = [];
    let x = 0, y = 0, row = 0, width = 0;
    for (const index of order) {
      const part = parts[index];
      if (x > 0 && x + part.width > limit) { x = 0; y += row + gap; row = 0; }
      at[index] = { x, y };
      x += part.width + gap;
      row = Math.max(row, part.height);
      width = Math.max(width, x - gap);
    }
    return { width, height: y + row, at };
  };
  const step = Math.max(1, Math.floor(widest / 4)), tried = [];
  for (let limit = widest; limit < all + step && limit <= SHEET_LIMITS.side && tried.length < 400; limit += step) tried.push(inRows(Math.min(limit, all)));
  const fits = tried.filter(({ height }) => height <= SHEET_LIMITS.side), longest = ({ width, height }: { width: number; height: number }): number => Math.max(width, height);
  if (!fits.length) throw new Error("The parts with art do not fit in one sheet. Export the sprite in parts, or with a smaller scale.");
  // A long strip may have less in it, and there are graphics cards that do not open it.
  const compact = fits.filter((one) => longest(one) <= 2 * Math.min(one.width, one.height));
  return (compact.length ? compact : fits).reduce((best, one) => one.width * one.height < best.width * best.height || (one.width * one.height === best.width * best.height && longest(one) < longest(best)) ? one : best);
}
