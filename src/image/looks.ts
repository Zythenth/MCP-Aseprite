import type { ImageBuffer } from "./png.js";
import { rgbaToHex } from "./pixelArt.js";

type Rgb = [number, number, number];

/** Quiet colors to put behind a drawing. The first one is used unless the drawing has something close to it. */
const BACKGROUNDS: Rgb[] = [[128, 128, 128], [176, 176, 176], [88, 88, 88], [136, 152, 168], [168, 152, 136]];
/** Below this, a pixel is easily lost in the background. */
const CLOSE = 40;
/** What is not there any more, in the picture of a difference. */
const ERASED: Rgb = [255, 0, 255];

const pixelsOf = ({ data, width, height }: ImageBuffer): number => Math.min(width * height, data.length >> 2);

function closest(color: Rgb, colors: Iterable<Rgb>): number {
  let least = Infinity;
  for (const other of colors) least = Math.min(least, Math.hypot(color[0] - other[0], color[1] - other[1], color[2] - other[2]));
  return least;
}

/** One color for behind all the pictures of a drawing: one that none of its own can be taken for. */
export function neutralBackground(image: ImageBuffer): Rgb {
  const colors = new Map<number, Rgb>(), { data } = image;
  for (let at = 0; at < pixelsOf(image) * 4 && colors.size < 4096; at += 4) {
    if (data[at + 3] > 0) colors.set((data[at] << 16) | (data[at + 1] << 8) | data[at + 2], [data[at], data[at + 1], data[at + 2]]);
  }
  let best = BACKGROUNDS[0], distance = -1;
  for (const background of BACKGROUNDS) {
    const found = closest(background, colors.values());
    if (found >= CLOSE) return background;
    if (found > distance) [best, distance] = [background, found];
  }
  return best;
}

export const colorName = ([r, g, b]: Rgb): string => rgbaToHex({ r, g, b, a: 255 }).slice(0, 7);

/** Transparent pixels alone are shown by some models as black, and by others as white. */
export function onBackground(image: ImageBuffer, [r, g, b]: Rgb): ImageBuffer {
  const data = new Uint8Array(image.data);
  for (let at = 0; at < pixelsOf(image) * 4; at += 4) {
    const alpha = data[at + 3];
    if (alpha === 255) continue;
    data[at] = Math.round((data[at] * alpha + r * (255 - alpha)) / 255);
    data[at + 1] = Math.round((data[at + 1] * alpha + g * (255 - alpha)) / 255);
    data[at + 2] = Math.round((data[at + 2] * alpha + b * (255 - alpha)) / 255);
    data[at + 3] = 255;
  }
  return { ...image, data };
}

/** Only the shape: what is mostly opaque in black, and the rest in white. */
export function silhouetteOf(image: ImageBuffer): ImageBuffer {
  const data = new Uint8Array(image.width * image.height * 4).fill(255);
  for (let at = 0; at < pixelsOf(image) * 4; at += 4) {
    if (image.data[at + 3] >= 128) data.fill(0, at, at + 3);
  }
  return { width: image.width, height: image.height, data };
}

export interface Difference {
  image: ImageBuffer;
  pixels: number;
  bounds: { x: number; y: number; width: number; height: number };
}

/** What changed as it is now, over the rest almost gone. Null when nothing changed, or when the size did. */
export function differenceOf(before: ImageBuffer, now: ImageBuffer, background: Rgb): Difference | null {
  if (before.width !== now.width || before.height !== now.height) return null;
  const shown = onBackground(now, background), { data } = shown;
  let left = now.width, top = now.height, right = -1, bottom = -1, pixels = 0;
  for (let at = 0; at < pixelsOf(now) * 4; at += 4) {
    const was = before.data[at + 3], is = now.data[at + 3];
    const same = was === is && (is === 0 || (before.data[at] === now.data[at] && before.data[at + 1] === now.data[at + 1] && before.data[at + 2] === now.data[at + 2]));
    if (same) {
      for (let channel = 0; channel < 3; channel++) data[at + channel] = Math.round((data[at + channel] + 4 * background[channel]) / 5);
      continue;
    }
    if (is === 0) data.set(ERASED, at);
    const x = (at >> 2) % now.width, y = Math.floor((at >> 2) / now.width);
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    pixels++;
  }
  return pixels === 0 ? null : { image: shown, pixels, bounds: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } };
}

export const ERASED_COLOR = colorName(ERASED);
