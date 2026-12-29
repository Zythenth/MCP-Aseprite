import { onBackground, silhouetteOf } from "./looks.js";
import type { ImageBuffer } from "./png.js";
import type { PixelRegion } from "./spriteMap.js";

export type Rgb = [number, number, number];
/** A light, a middle and a dark ground. A drawing that is read on one of them can be lost on another. */
export const REVIEW_GROUNDS: readonly Rgb[] = [[222, 218, 206], [128, 128, 128], [24, 22, 32]];
const WHOLE_SIDE = 1024, HALF_SIDE = 512, PART_SIDE = 640, MOST_ENLARGED = 16;
const GAP = 8, AROUND: Rgb = [128, 128, 136], MARGIN = 5;

export interface ReviewView { name: string; shows: string; image: ImageBuffer }

const scaleFor = (width: number, height: number, side: number): number => Math.max(1, Math.min(MOST_ENLARGED, Math.floor(side / Math.max(width, height))));

export function enlarge({ width, height, data }: ImageBuffer, by: number): ImageBuffer {
  const result = new Uint8Array(width * by * height * by * 4);
  for (let y = 0; y < height * by; y++) for (let x = 0; x < width * by; x++) {
    const from = (Math.floor(y / by) * width + Math.floor(x / by)) * 4;
    result.set(data.subarray(from, from + 4), (y * width * by + x) * 4);
  }
  return { width: width * by, height: height * by, data: result };
}

export function crop({ width, height, data }: ImageBuffer, region: PixelRegion): ImageBuffer {
  const x = Math.max(0, region.x), y = Math.max(0, region.y), across = Math.min(width, region.x + region.width) - x, down = Math.min(height, region.y + region.height) - y;
  const result = new Uint8Array(across * down * 4);
  for (let row = 0; row < down; row++) result.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + across) * 4), row * across * 4);
  return { width: across, height: down, data: result };
}

/** One beside the other, on a quiet gray. */
export function inARow(images: readonly ImageBuffer[]): ImageBuffer {
  const width = images.reduce((total, one) => total + one.width + GAP, GAP), height = Math.max(...images.map((one) => one.height)) + 2 * GAP, data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) data.set([...AROUND, 255], at);
  let left = GAP;
  for (const one of images) {
    for (let y = 0; y < one.height; y++) data.set(one.data.subarray(y * one.width * 4, (y + 1) * one.width * 4), ((GAP + y) * width + left) * 4);
    left += one.width + GAP;
  }
  return { width, height, data };
}

const grayOf = (image: ImageBuffer): ImageBuffer => {
  const data = new Uint8Array(image.data);
  for (let at = 0; at < data.length; at += 4) data.fill(Math.round(data[at] * 0.299 + data[at + 1] * 0.587 + data[at + 2] * 0.114), at, at + 3);
  return { ...image, data };
};

/** The drawing at its real size, over each ground and as a shape. Nothing is enlarged, so this is what the player sees. */
export const atRealSize = (images: readonly ImageBuffer[], grounds: readonly Rgb[] = REVIEW_GROUNDS): ImageBuffer =>
  inARow(images.flatMap((image) => [...grounds.map((ground) => onBackground(image, ground)), silhouetteOf(image)]));

/**
 * Everything that somebody needs to judge a drawing without a word from who made it: real size, enlarged and as a shape,
 * over several grounds, and from close the parts that were worked on. What is measured or meant is not here.
 */
export function reviewPictures(frames: ReadonlyArray<{ frameNumber: number; image: ImageBuffer }>, { parts, grounds = REVIEW_GROUNDS }: { parts: readonly PixelRegion[]; grounds?: readonly Rgb[] }): ReviewView[] {
  const views: ReviewView[] = [{ name: "1-real-size", shows: `real size, not enlarged: ${frames.length > 1 ? "each frame " : ""}over ${grounds.length} grounds and as a shape`, image: atRealSize(frames.map(({ image }) => image), grounds) }];
  const add = (name: string, shows: string, image: ImageBuffer): void => { views.push({ name: `${views.length + 1}-${name}`, shows, image }); };
  const middle = grounds[Math.floor(grounds.length / 2)];
  for (const { frameNumber, image } of frames) {
    const of = frames.length > 1 ? ` of frame ${frameNumber}` : "", suffix = frames.length > 1 ? `-frame-${frameNumber}` : "", { width, height } = image;
    const whole = scaleFor(width, height, WHOLE_SIDE), half = scaleFor(width, height, HALF_SIDE);
    add(`enlarged${suffix}`, `the whole${of}, ${whole} times larger`, enlarge(onBackground(image, middle), whole));
    add(`grounds${suffix}`, `the whole${of} over the other grounds, ${half} times larger`, inARow(grounds.filter((ground) => ground !== middle).map((ground) => enlarge(onBackground(image, ground), half))));
    add(`shape${suffix}`, `only the shape${of}, and beside it without color, ${half} times larger`, inARow([enlarge(silhouetteOf(image), half), enlarge(grayOf(onBackground(image, middle)), half)]));
    parts.forEach((part, index) => {
      const around = { x: part.x - MARGIN, y: part.y - MARGIN, width: part.width + 2 * MARGIN, height: part.height + 2 * MARGIN }, seen = crop(onBackground(image, middle), around), by = scaleFor(seen.width, seen.height, PART_SIDE);
      add(`part-${index + 1}${suffix}`, `from close${of}: x ${Math.max(0, around.x)} to ${Math.min(width, around.x + around.width) - 1}, y ${Math.max(0, around.y)} to ${Math.min(height, around.y + around.height) - 1}, ${by} times larger, in color and as a shape`,
        inARow([enlarge(seen, by), enlarge(crop(silhouetteOf(image), around), by)]));
    });
  }
  return views;
}
