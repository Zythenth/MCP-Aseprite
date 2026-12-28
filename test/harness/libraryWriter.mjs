// One of several programs that write to the same library at the same time.
import { ArtLibrary } from "../../dist/library/library.js";

const [root, action, writer, amount] = process.argv.slice(2);
const library = new ArtLibrary(root);
const frame = (shade) => ({ width: 4, height: 4, data: Uint8Array.from({ length: 64 }, (_, index) => index % 4 === 3 ? 255 : index % 4 === 0 ? shade : 90) });
const document = Buffer.alloc(144);
document.writeUInt32LE(144, 0); document.writeUInt16LE(0xa5e0, 4);
[1, 4, 4, 32].forEach((value, index) => document.writeUInt16LE(value, 6 + index * 2));
document.writeUInt32LE(16, 128); document.writeUInt16LE(0xf1fa, 132);

if (action === "submit") {
  for (let index = 0; index < Number(amount); index++) {
    const { version } = await library.submit({
      assetId: "crab-idle", subject: { faction: "coral", type: "unit", entity: "crab" }, frames: [frame(Number(writer) * 10 + index)], durationsMs: [100], tags: [],
      artFile: { extension: "aseprite", bytes: document },
    });
    console.log(version);
  }
} else {
  const entry = library.findItem(library.scan(), "crab-idle").versions[Number(amount) - 1];
  try {
    await library.recordPersonDecision("crab-idle", entry.version, {
      decision: "approved", shown: { tags: [], frames: 1, scale: 8 }, artHash: entry.card.artHash, candidateHash: entry.candidateHash,
    });
    console.log("won");
  } catch (error) { console.log(error.code); }
}
