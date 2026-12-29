// A game that knows nothing about the server: it reads only the atlas and the image beside it, and takes the art apart.
// Usage: node rebuild.mjs <atlas.json> <output folder>
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";

const [, , file, output] = process.argv;
const atlas = JSON.parse(fs.readFileSync(file, "utf8")), sheet = PNG.sync.read(fs.readFileSync(path.join(path.dirname(file), atlas.image.file)));
fs.mkdirSync(output);
const empty = ({ width, height }) => { const image = new PNG({ width, height }); image.data.fill(0); return image; };
atlas.frames.forEach(({ x, y, width, height, offset = { x: 0, y: 0 } }, index) => {
  const frame = empty(atlas.canvas ?? { width, height });
  PNG.bitblt(sheet, frame, x, y, width, height, offset.x, offset.y);
  fs.writeFileSync(path.join(output, `${index}.png`), PNG.sync.write(frame));
});
for (const { name, frames, x, y, width, height } of atlas.regions ?? []) for (const index of frames) {
  const { x: left, y: top, offset } = atlas.frames[index], piece = empty({ width, height });
  PNG.bitblt(sheet, piece, left + x - offset.x, top + y - offset.y, width, height, 0, 0);
  fs.writeFileSync(path.join(output, `${name}-${index}.png`), PNG.sync.write(piece));
}
const story = atlas.animations.map(({ action, direction, loop, frames }) => ({
  action, direction, loop, steps: frames.map((index) => { const { durationMs, anchors, events } = atlas.frames[index]; return { index, durationMs, anchors, events: events.map(({ name }) => name) }; }),
}));
process.stdout.write(JSON.stringify(story));
