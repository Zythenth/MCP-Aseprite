import fs from "node:fs";

/** Gives a slice of a saved sprite a position in several frames, as the slice tool does when a person drags it in each one. */
export function placeSlice(file: string, name: string, keys: Array<{ frame: number; x: number; y: number; width: number; height: number; pivot?: [number, number]; center?: [number, number, number, number] }>): void {
  const bytes = fs.readFileSync(file), title = Buffer.from(name, "utf8");
  const head = Buffer.alloc(14);
  head.writeUInt32LE(keys.length, 0);
  head.writeUInt32LE((keys[0].center ? 1 : 0) | (keys[0].pivot ? 2 : 0), 4);
  head.writeUInt16LE(title.length, 12);
  const places = keys.map(({ frame, x, y, width, height, pivot = [], center = [] }) => {
    const key = Buffer.alloc(20 + center.length * 4 + pivot.length * 4);
    key.writeUInt32LE(frame - 1, 0);
    [x, y].forEach((value, index) => key.writeInt32LE(value, 4 + index * 4));
    [width, height].forEach((value, index) => key.writeUInt32LE(value, 12 + index * 4));
    [...center, ...pivot].forEach((value, index) => key.writeInt32LE(value, 20 + index * 4));
    return key;
  });
  const body = Buffer.concat([head, title, ...places]), chunk = Buffer.alloc(6);
  chunk.writeUInt32LE(body.length + 6, 0);
  chunk.writeUInt16LE(0x2022, 4);
  // The slices are in the first frame, whose header comes right after the one of the file.
  const start = 128, end = start + bytes.readUInt32LE(start);
  for (let at = start + 16; at < end; at += bytes.readUInt32LE(at)) {
    if (bytes.readUInt16LE(at + 4) !== 0x2022 || bytes.toString("utf8", at + 20, at + 20 + bytes.readUInt16LE(at + 18)) !== name) continue;
    const old = bytes.readUInt32LE(at), whole = Buffer.concat([bytes.subarray(0, at), chunk, body, bytes.subarray(at + old)]);
    whole.writeUInt32LE(whole.length, 0);
    whole.writeUInt32LE(end - start + chunk.length + body.length - old, start);
    fs.writeFileSync(file, whole);
    return;
  }
  throw new Error(`There is no slice '${name}'.`);
}
