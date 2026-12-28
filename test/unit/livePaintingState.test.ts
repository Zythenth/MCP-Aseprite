import { describe, expect, it } from "vitest";
import { LivePaintingState } from "../../src/mcp/livePaintingState.js";

function image(red = 0): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(4 * 4 * 4);
  data[0] = red;
  data[3] = 255;
  return { width: 4, height: 4, data };
}

describe("LivePaintingState", () => {
  it("follows the plan, lets a stage have many changes and be repeated, and undoes the last one", () => {
    const live = new LivePaintingState();
    live.start({
      title: "Live hero",
      spriteIdentifier: "C:/sprites/live.aseprite",
      revision: 1,
      speed: "normal",
      commentaryMode: true,
      stageOrder: ["sketch", "blocks"],
      initialSnapshot: { frameNumber: 1, revision: 1, image: image() },
    });

    expect(() => live.beforeSpriteMutation("set_pixels")).toThrow(/Begin the next/i);
    expect(() => live.beginStage({ name: "blocks", description: "wrong order", comment: "explaining" })).toThrow(/Expected/i);
    expect(() => live.beginStage({ name: "sketch", description: "rough pose" })).toThrow(/comment is required/i);

    live.beginStage({ name: "sketch", description: "rough pose", comment: "Blocking the gesture." });
    live.beforeSpriteMutation("set_pixels");
    live.recordSpriteMutation("set_pixels");
    for (let stroke = 0; stroke < 50; stroke++) expect(() => live.beforeSpriteMutation("set_pixels")).not.toThrow();
    const completed = live.completeStage({ frameNumber: 1, revision: 2, image: image(255) });
    expect(completed.name).toBe("sketch");
    expect(live.getSummary()?.snapshotCount).toBe(2);
    expect(live.getReplayImages()).toHaveLength(2);

    const again = { description: "fixing the arm", comment: "It was too long." };
    for (let time = 0; time < 40; time++) {
      live.beginStage({ name: "sketch", ...again });
      live.recordSpriteMutation("set_pixels");
      live.completeStage({ frameNumber: 1, revision: 3 + time, image: image(time) });
    }
    expect(live.getSummary()).toMatchObject({ nextStage: "blocks", snapshotCount: 16 });
    expect(live.listSnapshots()[0], "the first picture is never dropped").toMatchObject({ kind: "initial" });
    expect(live.listSnapshots().at(-1)).toMatchObject({ revision: 42 });
    expect(() => live.complete()).toThrow(/every planned/);
    for (let time = 0; time < 41; time++) live.confirmUndoLastStage();
    expect(live.getSummary()?.nextStage).toBe("sketch");
    expect(live.listSnapshots()).toHaveLength(1);
  });

  it("goes by the undo history, and not by what the commands answered", () => {
    const live = new LivePaintingState();
    live.start({ title: "Live icon", spriteIdentifier: "live.aseprite", revision: 1, speed: "fast", commentaryMode: false, stageOrder: ["sketch", "blocks"], initialSnapshot: { frameNumber: 1, revision: 1, image: image() } });
    const snapshot = { frameNumber: 1, revision: 2, image: image(9) };
    live.beginStage({ name: "sketch", description: "one", mark: "0@me" });
    live.recordSpriteMutation("set_pixels");
    live.recordHistory([]);
    expect(() => live.completeStage(snapshot), "the tool changed nothing").toThrow(/Nothing changed/);
    expect(() => live.beforeSpriteMutation("set_pixels"), "so it may paint").not.toThrow();
    live.recordHistory([{ command: "set_pixels" }, { command: "set_pixels" }]);
    expect(live.completeStage(snapshot), "the tool failed after painting").toMatchObject({ mutationTool: "set_pixels" });
    expect(live.getSummary()!.completedStages[0], "of no use to the client").not.toHaveProperty("mark");

    live.beginStage({ name: "blocks", description: "two", mark: "2@me" });
    expect(live.getLastUndoableStage()).toMatchObject({ name: "blocks", mark: "2@me" });
    live.confirmUndoLastStage();
    expect(live.getLastUndoableStage()).toMatchObject({ name: "sketch", mark: "0@me" });
  });

  it("blocks mutations while paused, and unlocks them after cancellation", () => {
    const live = new LivePaintingState();
    live.start({
      title: "Live icon",
      spriteIdentifier: "C:/sprites/live.aseprite",
      revision: 1,
      speed: "fast",
      commentaryMode: false,
      stageOrder: ["sketch"],
      initialSnapshot: { frameNumber: 1, revision: 1, image: image() },
    });
    live.pause();
    expect(() => live.beforeSpriteMutation("set_pixels")).toThrow(/paused/i);
    live.continue();
    expect([live.pixelInterval(16), live.pixelInterval(0)]).toEqual([4, 0]);
    live.setSpeed("slow");
    expect(live.pixelInterval(16)).toBe(48);
    live.cancel();
    expect(live.pixelInterval(16)).toBe(16);
    expect(() => live.beforeSpriteMutation("set_pixels")).not.toThrow();
  });
});
