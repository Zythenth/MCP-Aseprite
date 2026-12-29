import type { ImageBuffer } from "../image/png.js";
import { shrink } from "../image/scaling.js";
import type { PixelRegion } from "../image/spriteMap.js";
import { drawText, FONT_5X7, measureText } from "../image/rulers.js";

const COLUMNS = 4;
const THUMB = 96;
const LABEL = 16;
const BACKDROP = [136, 136, 144, 255] as const;
export const SHEET_CAPACITY = 12;

/** Only the drawn part, or the whole image when nothing is drawn. */
function trimmed(image: ImageBuffer): ImageBuffer {
  let left = image.width, right = -1, top = image.height, bottom = -1;
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) if (image.data[(y * image.width + x) * 4 + 3] > 0) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < 0) return image;
  const width = right - left + 1, height = bottom - top + 1, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) data.set(image.data.subarray(((top + y) * image.width + left) * 4, ((top + y) * image.width + left + width) * 4), y * width * 4);
  return { width, height, data };
}

/** Puts an image in the middle of a box, in whole multiples when it grows. Gives back where it went. */
function place(target: ImageBuffer, source: ImageBuffer, left: number, top: number, side: number): PixelRegion {
  const image = shrink(source, side);
  const scale = Math.max(1, Math.floor(side / Math.max(image.width, image.height)));
  const x0 = left + Math.floor((side - image.width * scale) / 2), y0 = top + Math.floor((side - image.height * scale) / 2);
  for (let y = 0; y < image.height * scale; y++) for (let x = 0; x < image.width * scale; x++) {
    const from = (Math.floor(y / scale) * image.width + Math.floor(x / scale)) * 4, to = ((y0 + y) * target.width + x0 + x) * 4;
    const alpha = image.data[from + 3] / 255;
    for (let channel = 0; channel < 3; channel++) target.data[to + channel] = Math.round(image.data[from + channel] * alpha + target.data[to + channel] * (1 - alpha));
  }
  return { x: x0, y: y0, width: image.width * scale, height: image.height * scale };
}

function backdrop(width: number, height: number, color: readonly number[] = BACKDROP): ImageBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) data.set(color, offset);
  return { width, height, data };
}

/** Up to twelve small images in a grid, each under the number that the list gives it. */
export function composeContactSheet(entries: ReadonlyArray<{ number: number; image: ImageBuffer }>): ImageBuffer {
  const shown = entries.slice(0, SHEET_CAPACITY);
  const columns = Math.min(COLUMNS, Math.max(1, shown.length)), rows = Math.max(1, Math.ceil(shown.length / columns));
  const sheet = backdrop(columns * THUMB, rows * (THUMB + LABEL));
  shown.forEach(({ number, image }, index) => {
    const left = index % columns * THUMB, top = Math.floor(index / columns) * (THUMB + LABEL);
    for (let y = top; y < top + LABEL; y++) for (let x = left; x < left + THUMB; x++) sheet.data.set([32, 32, 40, 255], (y * sheet.width + x) * 4);
    const { width } = measureText(String(number), FONT_5X7);
    drawText(sheet.data, sheet.width, sheet.height, left + Math.floor((THUMB - width) / 2), top + 5, String(number), FONT_5X7, 255, 255, 255);
    place(sheet, trimmed(image), left, top + LABEL + 2, THUMB - 4);
  });
  return sheet;
}

/** One entry enlarged. Several frames go in a grid at the same scale. */
export function composeDetail(frames: readonly ImageBuffer[], side = 256): ImageBuffer {
  const count = Math.min(frames.length, 16), columns = Math.ceil(Math.sqrt(count)), rows = Math.ceil(count / columns);
  const cell = Math.floor(side / columns);
  const sheet = backdrop(columns * cell, rows * cell);
  frames.slice(0, count).forEach((frame, index) => place(sheet, frame, index % columns * cell + 1, Math.floor(index / columns) * cell + 1, cell - 2));
  return sheet;
}

const PANEL = 176;
const GAP = 4;
const AROUND = 3;
/** Between panels, and around what is wrong. No art is likely to have it. */
const MARK = [255, 0, 200, 255] as const;

export interface ComparedPicture { image: ImageBuffer; region?: PixelRegion }

/** The part with the problem, and enough around it to see where it is. */
function part({ image, region }: ComparedPicture): ImageBuffer {
  if (!region) return image;
  const left = Math.max(0, region.x - AROUND), top = Math.max(0, region.y - AROUND);
  const width = Math.min(image.width, region.x + region.width + AROUND) - left, height = Math.min(image.height, region.y + region.height + AROUND) - top;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) data.set(image.data.subarray(((top + y) * image.width + left) * 4, ((top + y) * image.width + left + width) * 4), y * width * 4);
  return { width, height, data };
}

/**
 * What a person criticized and, when there is one, a correction, side by side over the same color. With a region, the
 * first panel is the whole drawing with that place framed, and the others show it from close.
 */
export function composeComparison(before: ComparedPicture, after: ComparedPicture | null, over: readonly number[] = BACKDROP): { image: ImageBuffer; panels: string[] } {
  const parts = [
    ...(before.region ? [{ image: before.image, says: "the whole drawing that was criticized, with the problem framed" }] : []),
    { image: part(before), says: before.region ? "the problem from close" : "the drawing that was criticized" },
    ...(after ? [{ image: part(after), says: "the correction" }] : []),
  ];
  const sheet = backdrop(parts.length * PANEL + (parts.length - 1) * GAP, PANEL, over);
  parts.forEach(({ image }, index) => {
    const left = index * (PANEL + GAP), at = place(sheet, image, left + 4, 4, PANEL - 8);
    if (index > 0) for (let y = 0; y < PANEL; y++) for (let x = left - GAP + 1; x < left - 1; x++) sheet.data.set(MARK, (y * sheet.width + x) * 4);
    if (index > 0 || !before.region) return;
    const { region } = before, scale = at.width / image.width, from = (start: number, value: number): number => Math.floor(start + value * scale);
    const box = [from(at.x, region.x) - 1, from(at.y, region.y) - 1, from(at.x, region.x + region.width), from(at.y, region.y + region.height)];
    for (let y = box[1]; y <= box[3]; y++) for (let x = box[0]; x <= box[2]; x++) {
      if ((x === box[0] || x === box[2] || y === box[1] || y === box[3]) && x >= left && x < left + PANEL && y >= 0 && y < PANEL) sheet.data.set(MARK, (y * sheet.width + x) * 4);
    }
  });
  return { image: sheet, panels: parts.map(({ says }) => says) };
}
