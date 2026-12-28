import { expect, it } from "vitest";
import { anchorPositions, isAnchor, type SliceWithKeys } from "../../src/export/anchors.js";
import { atlasProblems, buildAtlas, splitDirection, writeAtlas } from "../../src/export/atlas.js";
import { layOutSheet } from "../../src/export/sheetLayout.js";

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
