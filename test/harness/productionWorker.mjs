// An agent that takes pieces, draws and submits them until nothing is free. Somebody may kill it at any moment.
import fs from "node:fs";
import { ArtLibrary } from "../../dist/library/library.js";
import { ArtProduction } from "../../dist/library/production.js";

const [root, worker, list, log] = process.argv.slice(2);
const library = new ArtLibrary(root), production = new ArtProduction(library);
const document = Buffer.alloc(144);
document.writeUInt32LE(144, 0); document.writeUInt16LE(0xa5e0, 4);
[1, 8, 8, 32].forEach((value, index) => document.writeUInt16LE(value, 6 + index * 2));
document.writeUInt32LE(16, 128); document.writeUInt16LE(0xf1fa, 132);

await production.expect(JSON.parse(fs.readFileSync(list, "utf8")));
let made = 0;
for (let taken; (taken = production.take(worker));) {
  const { assetId, subject } = taken.entry, number = Number(assetId.split("-")[1]);
  fs.appendFileSync(log, `${JSON.stringify({ worker, assetId, resumed: taken.resumed })}\n`);
  const data = Uint8Array.from({ length: 256 }, (_, index) => index % 4 === 3 ? 255 : index % 4 === 0 ? number & 255 : index % 4 === 1 ? number >> 8 : 90);
  await library.submit({ assetId, subject, frames: [{ width: 8, height: 8, data }], durationsMs: [100], tags: [], artFile: { extension: "aseprite", bytes: document } });
  if (++made % 40 === 0 && globalThis.gc) { globalThis.gc(); fs.appendFileSync(log, `${JSON.stringify({ worker, made, heap: process.memoryUsage().heapUsed })}\n`); }
}
