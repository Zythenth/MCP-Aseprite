import { createHash } from "node:crypto";
import { encodeRgbaToPngBuffer, type ImageBuffer } from "../image/png.js";
import type { FrameTag } from "./cards.js";
import { LibraryError } from "./libraryConfig.js";

export interface Artwork {
  frames: ReadonlyArray<ImageBuffer>;
  durationsMs: readonly number[];
  tags: readonly FrameTag[];
}

/**
 * Identity of what a person sees: the pixels of every frame, their durations and the tags.
 * Saving a file again changes its bytes and not this value. The color under a fully transparent pixel does not count.
 */
export function hashArtwork({ frames, durationsMs, tags }: Artwork): string {
  const [first] = frames;
  if (!first || frames.some((frame) => frame.width !== first.width || frame.height !== first.height)) {
    throw new LibraryError("BAD_ART", "The art needs at least one frame, and all of them with the same size.");
  }
  if (durationsMs.length !== frames.length) throw new LibraryError("BAD_ART", "Every frame needs a duration.");
  const hash = createHash("sha256");
  const names = tags.map(({ name, from, to, direction, repeats }) => ({ name, from, to, direction, repeats }));
  hash.update(JSON.stringify({ width: first.width, height: first.height, durationsMs, tags: names }));
  for (const frame of frames) {
    const pixels = Buffer.from(frame.data);
    for (let index = 0; index < pixels.length; index += 4) if (pixels[index + 3] === 0) pixels.fill(0, index, index + 3);
    hash.update(pixels);
  }
  return hash.digest("hex");
}

export interface FrameSheet { png: Buffer; columns: number; rows: number }

/** All frames in one image, side by side and without gaps. */
export function buildFrameSheet(frames: ReadonlyArray<ImageBuffer>): FrameSheet {
  const { width, height } = frames[0];
  const columns = Math.ceil(Math.sqrt(frames.length));
  const rows = Math.ceil(frames.length / columns);
  const data = new Uint8Array(columns * width * rows * height * 4);
  frames.forEach((frame, index) => {
    const left = (index % columns) * width;
    const top = Math.floor(index / columns) * height;
    for (let y = 0; y < height; y++) {
      data.set(frame.data.subarray(y * width * 4, (y + 1) * width * 4), ((top + y) * columns * width + left) * 4);
    }
  });
  return { png: encodeRgbaToPngBuffer(data, columns * width, rows * height), columns, rows };
}

export function cutFrameSheet(sheet: ImageBuffer, count: number, columns: number, width: number, height: number): ImageBuffer[] {
  if (sheet.width !== columns * width || sheet.height !== Math.ceil(count / columns) * height) {
    throw new LibraryError("BAD_ART", "The sheet does not have the size that its card describes.");
  }
  return Array.from({ length: count }, (_, index) => {
    const data = new Uint8Array(width * height * 4);
    const left = (index % columns) * width;
    const top = Math.floor(index / columns) * height;
    for (let y = 0; y < height; y++) {
      const start = ((top + y) * sheet.width + left) * 4;
      data.set(sheet.data.subarray(start, start + width * 4), y * width * 4);
    }
    return { width, height, data };
  });
}
