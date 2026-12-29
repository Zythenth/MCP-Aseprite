import { describe, expect, it } from "vitest";
import { resolveAnimationPlayback, type AnimationInspection } from "../../src/mcp/animationSelection.js";
import { describeSelection } from "../../src/mcp/tools/animation.js";

const sprite = (frames: number): AnimationInspection => {
  const numbers = Array.from({ length: frames }, (_, index) => index + 1);
  const layer = (name: string, celFrames: number[]) => ({
    layerId: name, name, path: name, isVisible: true, opacity: 255, isGroup: false, isImage: true, isTilemap: false, celCount: celFrames.length, celFrames,
    cels: celFrames.map((frameNumber) => ({ frameNumber, x: 1, y: 2, position: { x: 1, y: 2 }, bounds: { x: 1, y: 2, width: 3, height: 4 } })),
  });
  return {
    width: 32, height: 32, colorMode: "rgb", frames: numbers.map((frameNumber) => ({ frameNumber, durationMs: frameNumber % 10 === 0 ? 200 : 80, celCount: 2 })),
    tags: [{ name: "walk", from: 5, to: 8, direction: "pingpong", repeats: 0 }],
    layers: [{ ...layer("group", []), isGroup: true, isImage: false, children: [layer("body", numbers), layer("arm", numbers.filter((number) => number % 2 === 0))] }],
  };
};
const told = (frames: number, input = {}): any => { const inspection = sprite(frames); return describeSelection(inspection, resolveAnimationPlayback(inspection, input)); };

describe("what is told of the timeline", () => {
  it("has each cel of the frames that were asked for, and nothing of the others", () => {
    const { frames, layers, tags, playback, inShort } = told(200, { tagName: "walk" }), [body, arm] = layers[0].children;
    expect(frames.map(({ frameNumber }: any) => frameNumber)).toEqual([5, 6, 7, 8]);
    expect(playback.frameNumbers).toEqual([5, 6, 7, 8, 7, 6]);
    expect([body.celFrames, arm.celFrames, arm.celCount]).toEqual([[5, 6, 7, 8], [6, 8], 2]);
    expect(arm.cels).toEqual([6, 8].map((frameNumber) => ({ frameNumber, x: 1, y: 2, bounds: { x: 1, y: 2, width: 3, height: 4 } })));
    expect(tags).toHaveLength(1);
    expect(inShort).toBeUndefined();
  });

  it("does not tell the same frames once for each time that a tag repeats", () => {
    const inspection = sprite(64);
    inspection.tags = [{ name: "fire", from: 1, to: 64, direction: "forward", repeats: 200 }];
    const { frames, playback } = describeSelection(inspection, resolveAnimationPlayback(inspection, { tagName: "fire" })) as any;
    expect(frames).toHaveLength(64);
    expect(playback).toMatchObject({ repeats: 200, framesPlayed: 12_800 });
    expect(JSON.stringify(playback).length).toBeLessThan(400);
    inspection.tags[0].repeats = 2;
    expect((describeSelection(inspection, resolveAnimationPlayback(inspection, { tagName: "fire" })) as any).playback.frameNumbers).toHaveLength(128);
  });

  it("is whole up to 64 frames, and short after that", () => {
    const full = told(64), short = told(65);
    expect(full.layers[0].children[0].cels).toHaveLength(64);
    expect(short.inShort).toContain("65 frames");
    expect(short.durationsMs).toEqual({ 80: "1-9,11-19,21-29,31-39,41-49,51-59,61-65", 200: "10,20,30,40,50,60" });
    expect(short.layers[0].children[0]).toMatchObject({ name: "body", celCount: 65, celFrames: "1-65" });
    expect(JSON.stringify(short)).not.toMatch(/"cels"|"frameNumbers"|"frames"/);
    expect(JSON.stringify(told(1000)).length).toBeLessThan(6_000);
  });
});
