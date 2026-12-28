import fs from "node:fs";
import type { ImageBuffer } from "../../src/image/png.js";

export function flatFrame(width: number, height: number, color: readonly [number, number, number, number]): ImageBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) data.set(color, offset);
  return { width, height, data };
}

/** The smallest document that the file check accepts: a header and frames without cels. */
export function emptyAseprite(width: number, height: number, frames: number, variant = 0): Buffer {
  const bytes = Buffer.alloc(128 + frames * 16);
  bytes.writeUInt32LE(bytes.length, 0);
  bytes.writeUInt16LE(0xa5e0, 4);
  [frames, width, height, 32].forEach((value, index) => bytes.writeUInt16LE(value, 6 + index * 2));
  bytes[60] = variant;
  for (let frame = 0; frame < frames; frame++) {
    bytes.writeUInt32LE(16, 128 + frame * 16);
    bytes.writeUInt16LE(0xf1fa, 132 + frame * 16);
  }
  return bytes;
}

/** Puts other content in the place of a frozen file, as a program that syncs folders does. Writing into it is refused, because it is read-only. */
export function swapFile(file: string, content: string | Uint8Array): void {
  fs.rmSync(file);
  fs.writeFileSync(file, content);
}
