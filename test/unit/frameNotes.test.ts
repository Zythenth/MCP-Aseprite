import { beforeEach, describe, expect, it } from "vitest";
import { eventsOf } from "../../src/mcp/animationSelection.js";
import { MockAsepriteEngine } from "../../src/mock/mockEngine.js";

/** The same as test/real/frameNotes.real.test.ts, so that the tests without the editor work on what it does. */
describe("events and anchors, when frames come and go, without the editor", () => {
  let engine: MockAsepriteEngine;
  const run = (command: string, params: object): any => engine.executeCommand(command, params);
  const now = (): any => { const tag = run("list_tags", {}).tags.find(({ name }: any) => name === "fire"); return [tag.from, tag.to, tag.events?.map((event: any) => `${event.frameNumber} ${event.name}`), run("list_slices", {}).slices[0].data]; };
  beforeEach(() => {
    engine = new MockAsepriteEngine();
    run("new_sprite", { width: 16, height: 16 });
    for (let frame = 1; frame < 6; frame++) run("duplicate_frame", { frameNumber: frame });
    run("create_tag", { name: "fire", fromFrame: 4, toFrame: 6, repeats: 1, events: [{ frameNumber: 6, name: "end" }, { frameNumber: 5, name: "shot", payload: "left" }] });
    run("create_slice", { name: "muzzle", bounds: { x: 0, y: 0, width: 1, height: 1 }, data: "1:1,1 5:9,2 6:4,4" });
  });

  it("moves both with the art", () => {
    run("create_frame", { afterFrame: 1 });
    expect(now()).toEqual([5, 7, ["6 shot", "7 end"], "1:1,1 6:9,2 7:4,4"]);
    run("duplicate_frame", { frameNumber: 5 });
    expect(now()).toEqual([5, 8, ["7 shot", "8 end"], "1:1,1 7:9,2 8:4,4"]);
    run("undo", {});
    run("move_frame", { fromFrame: 7, toFrame: 5 });
    expect(now()).toEqual([5, 7, ["5 end", "7 shot"], "1:1,1 5:4,4 6:1,1 7:9,2"]);
    expect(run("delete_frame", { frameNumber: 7, confirm: true, intention: "Take it out" }).warnings).toEqual([expect.stringContaining("The event 'shot' was taken out")]);
    expect(now()).toEqual([5, 6, ["5 end"], "1:1,1 5:4,4 6:1,1"]);
    expect(run("update_tag", { name: "fire", fromFrame: 6 }).warnings).toHaveLength(1);
  });

  it("changes the events of a tag only when they are others, and refuses one that is outside", () => {
    expect(run("update_tag", { name: "fire", events: [{ frameNumber: 5, name: "shot", payload: "left" }, { frameNumber: 6, name: "end" }] }).changed).toBe(false);
    expect(() => run("update_tag", { name: "fire", events: [{ frameNumber: 3, name: "shot" }] })).toThrow("the tag has the frames 4 to 6");
    run("create_frame", { copyFrom: 5, mirror: true, keepTags: true });
    expect(now()).toEqual([4, 6, ["5 shot", "6 end"], "1:1,1 5:9,2 6:4,4 7:6,2"]);
    expect(run("update_tag", { name: "fire", events: [] }).changed).toBe(true);
    expect(now()[2]).toBeUndefined();
  });

  it("joins the events of the tags with the ones of the call, each one once", () => {
    const tags = [{ events: [{ frameNumber: 5, name: "shot", payload: "left" }] }, { events: [{ frameNumber: 5, name: "shot", payload: "left" }] }, {}];
    expect(eventsOf(tags, [{ frameNumber: 5, name: "shot", payload: "right" }, { frameNumber: 1, name: "step" }])).toEqual([{ frameNumber: 1, name: "step" }, { frameNumber: 5, name: "shot", payload: "right" }]);
    // Two of the same place are two, unless one replaces the other.
    const both = ["left", "right"].map((payload) => ({ frameNumber: 1, name: "spawn", payload }));
    expect([eventsOf([{ events: both }]), eventsOf([], both), eventsOf([{ events: [both[0]] }, { events: [both[1]] }])]).toEqual([both, both, both]);
  });
});
