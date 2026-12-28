import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";

/** What the simulated editor leaves on the disk: whole files with the right size, not the artwork. */
export interface MockFile {
  width: number;
  height: number;
  frames: number;
  /** Pixels of a PNG, when the caller has them. */
  pixels?: Uint32Array;
}

function aseprite({ width, height, frames }: MockFile): Buffer {
  const bytes = Buffer.alloc(128 + frames * 16);
  bytes.writeUInt32LE(bytes.length, 0);
  [0xa5e0, frames, width, height, 32].forEach((value, index) => bytes.writeUInt16LE(value, 4 + index * 2));
  for (let frame = 0; frame < frames; frame++) {
    bytes.writeUInt32LE(16, 128 + frame * 16);
    bytes.writeUInt16LE(0xf1fa, 132 + frame * 16);
    bytes.writeUInt16LE(100, 136 + frame * 16);
  }
  return bytes;
}

function png({ width, height, pixels }: MockFile): Buffer {
  const image = new PNG({ width, height });
  if (pixels) image.data = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  return PNG.sync.write(image);
}

function gif({ width, height, frames }: MockFile): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt16LE(width, 0);
  size.writeUInt16LE(height, 2);
  const image = Buffer.concat([Buffer.from("21f904000a000000", "hex"), Buffer.from("2c00000000", "hex"), size, Buffer.from("000202440100", "hex")]);
  return Buffer.concat([Buffer.from("GIF89a"), size, Buffer.from("800000000000ffffff", "hex"), ...Array.from({ length: frames }, () => image), Buffer.from(";")]);
}

/** Paths of folders that do not exist are only remembered by the engine: many tests use made-up ones. */
export function writeMockFile(file: string, content: MockFile): void {
  if (!path.isAbsolute(file) || !fs.existsSync(path.dirname(file))) return;
  const extension = path.extname(file).toLowerCase();
  fs.writeFileSync(file, extension === ".png" ? png(content) : extension === ".gif" ? gif(content) : aseprite(content));
}
