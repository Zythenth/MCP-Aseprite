import { expect, it } from "vitest";
import { anchorPositions, isAnchor, type SliceWithKeys } from "../../src/export/anchors.js";
import { atlasProblems, buildAtlas, splitDirection, writeAtlas } from "../../src/export/atlas.js";
import { regionPlaces } from "../../src/export/regions.js";
import { layOutSheet } from "../../src/export/sheetLayout.js";
import { trimSheet } from "../../src/export/trim.js";

const key = (frameNumber: number, x: number, y: number, width = 1, pivot: { x: number; y: number } | null = null) => ({ frameNumber, bounds: { x, y, width, height: width }, pivot });
const slice = (keys: SliceWithKeys["keys"], data = ""): SliceWithKeys => ({ name: "foot", data, keys });

it("follows an anchor frame by frame, set by hand or written by an agent", () => {
  expect(anchorPositions(slice([key(1, 4, 8, 3, { x: 1, y: 2 }), key(3, 5, 8, 3, { x: 1, y: 2 }), key(4, 0, 0, 0)]), 5)).toEqual([{ x: 5, y: 10 }, { x: 5, y: 10 }, { x: 6, y: 10 }, null, null]);
  expect(anchorPositions(slice([key(1, 4, 8)], " 2:12,20  4:-1,20 "), 5)).toEqual([null, { x: 12, y: 20 }, { x: 12, y: 20 }, { x: -1, y: 20 }, { x: -1, y: 20 }]);
  expect(() => anchorPositions(slice([key(1, 4, 8), key(2, 4, 8)], "1:12,20"), 5)).toThrow(/Clear one of them/);
  expect(() => anchorPositions(slice([key(1, 4, 8)], "6:12,20"), 5)).toThrow(/frame 6/);
  for (const text of ["2:1,1, 3:5,5", "1: 2,3", "1:2,3;4:5,6"]) {
    expect(isAnchor(slice([key(1, 4, 8)], text)), text).toBe(true);
    expect(() => anchorPositions(slice([key(1, 4, 8)], text), 5), text).toThrow(/cannot be read/);
  }
  expect([isAnchor(slice([key(1, 4, 8)])), isAnchor(slice([key(1, 4, 8)], "tile 1:2")), isAnchor(slice([key(1, 4, 8, 1, { x: 0, y: 0 })])), isAnchor(slice([key(1, 4, 8)], "1:2,3"))]).toEqual([false, false, true, true]);
});

it("takes the direction from the end of the name of a tag, and only from there", () => {
  expect(["walk_NE", "crab-attack-s", "walk", "N", "run_east", "idle_sW"].map(splitDirection)).toEqual([
    { action: "walk", direction: "NE" }, { action: "crab-attack", direction: "S" }, { action: "walk", direction: null }, { action: "N", direction: null }, { action: "run_east", direction: null }, { action: "idle", direction: "SW" },
  ]);
});

const image = { width: 8, height: 4, data: new Uint8Array(8 * 4 * 4).fill(255) };
const good = () => buildAtlas({
  id: "crab", delivery: { delivery: "draft" }, file: "crab.png", image, scale: 2, durationsMs: [100, 80],
  layout: layOutSheet({ width: 2, height: 2, frames: [1, 2], tags: [] }, { scale: 2, spacing: 0, columns: 2 }),
  anchors: [{ name: "foot", positions: [{ x: 1, y: 2 }, null] }], events: [{ frameNumber: 2, name: "footstep" }],
  animations: [{ name: "walk_E", loop: true, frameNumbers: [1, 2, 1] }],
});

it("describes each frame in pixels of the image, and comes back whole from the text", () => {
  const atlas = JSON.parse(writeAtlas(good()));
  expect(atlas).toEqual(good());
  expect(atlas.frames).toEqual([
    { x: 0, y: 0, width: 4, height: 4, durationMs: 100, anchors: { foot: { x: 2, y: 4 } }, events: [] },
    { x: 4, y: 0, width: 4, height: 4, durationMs: 80, anchors: { foot: null }, events: [{ name: "footstep" }] },
  ]);
  expect(atlas.animations).toEqual([{ name: "walk_E", action: "walk", direction: "E", loop: true, frames: [0, 1, 0] }]);
  expect(atlasProblems(atlas, image)).toEqual([]);
});

it("points to each thing that is missing or wrong", () => {
  const broken = (change: (atlas: any) => void, picture = image): string[] => { const atlas = structuredClone(good()); change(atlas); return atlasProblems(atlas, picture); };
  expect(broken((atlas) => { delete atlas.frames[1].durationMs; delete atlas.image; delete atlas.animations[0].direction; })).toEqual(["image is missing.", "frames[1].durationMs is missing.", "animations[0].direction is missing."]);
  expect(broken((atlas) => { delete atlas.frames[0].anchors.foot; })).toEqual(["frames[0].anchors.foot is missing."]);
  expect(broken((atlas) => { atlas.frames[1].x = 5; })).toEqual(["frames[1] goes out of the image."]);
  expect(broken((atlas) => { atlas.frames[1].x = 0; })).toEqual(["frames[1] is in the place of frames[0]."]);
  expect(broken((atlas) => { atlas.animations[0].frames = [2]; })).toEqual(["animations 'walk_E' plays the frame 2, and there are 2."]);
  expect(broken((atlas) => { atlas.delivery = "final"; })).toEqual([expect.stringMatching(/humanApproval is missing/)]);
  expect(broken((atlas) => { atlas.image.file = "/home/me/crab.png"; })).toEqual([expect.stringMatching(/image\.file: must be the name/)]);
  expect(broken((atlas) => { atlas.formatVersion = 1; })[0]).toMatch(/^formatVersion/);
  expect(broken(() => undefined, { ...image, data: new Uint8Array(image.data.length).fill(254) })).toEqual(["The image is not the one that the atlas was made for."]);
  expect(atlasProblems("text")).toEqual([expect.stringMatching(/^the file/)]);
});

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
it("says what is wrong with a file of the version that has cut frames and pieces with a name", () => {
  const places = [{ box: box(0, 0, 2, 1), margins: { left: 1, top: 0, right: 1, bottom: 1 } }, null];
  const cut = (): any => JSON.parse(writeAtlas(buildAtlas({
    id: "door", delivery: { delivery: "draft" }, file: "door.png", image, scale: 1, durationsMs: [100, 80], layout: layOutSheet({ width: 6, height: 4, frames: [1, 2], tags: [] }, { scale: 1, spacing: 0, columns: 2 }),
    anchors: [], events: [], animations: [{ name: "open", loop: false, frameNumbers: [1, 2] }], regions: [{ name: "panel", places }],
    trimmed: [{ place: box(0, 0, 3, 4), from: box(0, 0, 3, 4) }, { place: box(4, 0, 2, 2), from: box(4, 2, 2, 2) }],
  })));
  expect(atlasProblems(cut(), image)).toEqual([]);
  expect(cut()).toMatchObject({ formatVersion: 3, canvas: { width: 6, height: 4 }, frames: [{ offset: { x: 0, y: 0 } }, { x: 4, offset: { x: 4, y: 2 } }], regions: [{ name: "panel", frames: [0] }] });
  const wrong = (change: (atlas: any) => void): string[] => { const atlas = cut(); change(atlas); return atlasProblems(atlas, image); };
  expect(wrong((atlas) => { atlas.formatVersion = 2; })).toEqual(["canvas: is only in formatVersion 3", "regions: is only in formatVersion 3", "frames[0].offset: is only in formatVersion 3"]);
  expect(wrong((atlas) => { delete atlas.canvas; delete atlas.frames[1].offset; })).toEqual(["canvas is missing.", "frames[1].offset is missing."]);
  expect(wrong((atlas) => { atlas.frames[1].offset.x = 5; })).toEqual(["frames[1] goes out of the canvas."]);
  expect(wrong((atlas) => { atlas.regions[0].width = 4; })).toEqual(["regions[0] 'panel' is not whole in what the image has of the frame 0."]);
  expect(wrong((atlas) => { atlas.regions[0].margins.left = 2; atlas.regions[0].frames = [0, 7]; })).toEqual(["regions[0] 'panel' has margins larger than itself.", "regions[0] 'panel' is in the frame 7, and there are 2."]);
  expect(wrong((atlas) => { atlas.regions.push(atlas.regions[0]); })).toEqual(["regions[1] 'panel' is more than once in the frame 0."]);
});

it("reads the place and the nine slices of a piece in each frame", () => {
  const place = (frameNumber: number, bounds: ReturnType<typeof box>, center: ReturnType<typeof box> | null = null) => ({ frameNumber, bounds, pivot: null, center });
  const read = (...keys: SliceWithKeys["keys"]) => regionPlaces({ name: "panel", keys }, 4, { width: 20, height: 10 }).places;
  expect(read(place(3, box(1, 1, 5, 5), box(1, 2, 3, 1)), place(2, box(0, 0, 4, 4)), place(4, box(0, 0, 0, 0)))).toEqual([null, { box: box(0, 0, 4, 4), margins: null }, { box: box(1, 1, 5, 5), margins: { left: 1, top: 2, right: 1, bottom: 2 } }, null]);
  expect(() => read(place(1, box(16, 0, 5, 5)))).toThrow("The slice 'panel' goes out of the canvas in frame 1");
  expect(() => read(place(1, box(0, 0, 5, 5), box(3, 0, 3, 5)))).toThrow("The middle of the slice 'panel' goes out of it in frame 1");
});

it("packs what is left of the frames in a sheet that is not a strip, always the same", () => {
  const frames = Array.from({ length: 60 }, (_, index) => box((index % 10) * 64, Math.floor(index / 10) * 64, 64, 64)), sheet = { width: 640, height: 384, data: new Uint8Array(640 * 384 * 4) };
  // A figure of 27 x 51 that moves and changes a little.
  let art = 0;
  frames.forEach((frame, index) => { const width = 24 + index % 7, height = 48 + index % 5; art += width * height; for (let y = 0; y < height; y++) sheet.data.fill(255, ((frame.y + 6 + y) * 640 + frame.x + 10 + index % 9) * 4, ((frame.y + 6 + y) * 640 + frame.x + 10 + index % 9 + width) * 4); });
  const { image: cut, frames: parts } = trimSheet(sheet, frames, frames.map(() => []), 0);
  expect(cut.width * cut.height).toBeLessThan(art * 1.12);
  expect(Math.max(cut.width, cut.height)).toBeLessThanOrEqual(2 * Math.min(cut.width, cut.height));
  expect(parts[7]).toMatchObject({ from: { x: 17, y: 6, width: 24, height: 50 }, place: { width: 24, height: 50 } });
  expect(trimSheet(sheet, frames, frames.map(() => []), 0)).toEqual({ image: cut, frames: parts });
  // Nothing in it, and a place that stays anyway.
  expect(trimSheet({ width: 8, height: 4, data: new Uint8Array(128) }, [box(0, 0, 4, 4), box(4, 0, 4, 4)], [[], [box(1, 1, 2, 3)]], 0).frames.map(({ from }) => from)).toEqual([box(0, 0, 1, 1), box(1, 1, 2, 3)]);
});
