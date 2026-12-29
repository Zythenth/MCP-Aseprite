import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasRealEditor, RealEditor } from "./harness/editor.js";

describe.skipIf(!hasRealEditor)("events and anchors, when frames come and go", () => {
  let editor: RealEditor;
  beforeEach(async () => { editor = await RealEditor.start(); });
  afterEach(async () => { await editor?.stop(); });

  const tags = async (): Promise<any> => Object.fromEntries((await editor.ok("inspect_animation", {})).tags.map(({ name, from, to, events }: any) => [name, { from, to, events: events?.map((event: any) => `${event.frameNumber} ${event.name}`) }]));
  const anchor = (name = "muzzle"): Promise<string> => editor.lua(`for _, slice in ipairs(app.sprite.slices) do if slice.name == "${name}" then return slice.data end end`);
  /** Two tags of three frames, a shot on the second frame of the last one, and an anchor that moves with it. */
  async function start(): Promise<void> {
    await editor.ok("new_sprite", { width: 16, height: 16 });
    await editor.ok("set_pixels", { pixels: [{ x: 3, y: 3, color: "#FF0000" }] });
    for (let frame = 1; frame < 6; frame++) await editor.ok("duplicate_frame", { frameNumber: frame });
    await editor.ok("create_tag", { name: "idle", fromFrame: 1, toFrame: 3 });
    await editor.ok("create_tag", { name: "fire", fromFrame: 4, toFrame: 6, repeats: 1 });
    await editor.ok("update_tag", { name: "fire", events: [{ frameNumber: 5, name: "shot", payload: "left, \"big\"" }, { frameNumber: 6, name: "end" }] });
    await editor.ok("create_slice", { name: "muzzle", bounds: { x: 0, y: 0, width: 1, height: 1 }, data: "1:1,1 5:9,2 6:4,4" });
  }

  it("keeps the events in the file, and exports them without being told again", async () => {
    await start();
    expect(await editor.ok("update_tag", { name: "fire", events: [{ frameNumber: 6, name: "end" }, { frameNumber: 5, name: "shot", payload: "left, \"big\"" }] })).toMatchObject({ changed: false });
    await editor.lua(`app.sprite.tags[2].data = "a note of the user" return "ok"`);
    await editor.ok("save_sprite_as", { filePath: "gun.aseprite" });
    await editor.lua(`app.sprite:close() return "ok"`);
    await editor.ok("open_sprite", { filePath: "gun.aseprite" });
    expect((await tags()).fire).toEqual({ from: 4, to: 6, events: ["5 shot", "6 end"] });
    expect(await editor.lua(`return app.sprite.tags[2].data`)).toBe("a note of the user");

    const { events } = await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "gun", events: [{ frameNumber: 1, name: "breath" }, { frameNumber: 6, name: "end" }] });
    expect(events.map(({ frameNumber, name }: any) => `${frameNumber} ${name}`)).toEqual(["1 breath", "5 shot", "6 end"]);
    const atlas = JSON.parse(fs.readFileSync(path.join(editor.workspace, "gun.engine.json"), "utf8"));
    expect(atlas.frames.map((frame: any) => frame.events)).toEqual([[{ name: "breath" }], [], [], [], [{ name: "shot", payload: "left, \"big\"" }], [{ name: "end" }]]);

    const outside = await editor.call("update_tag", { name: "idle", events: [{ frameNumber: 4, name: "step" }] });
    expect([outside.isError, outside.text]).toEqual([true, expect.stringContaining("The event 'step' is on frame 4, and the tag has the frames 1 to 3.")]);
    expect(await editor.ok("update_tag", { name: "fire", events: [] })).toMatchObject({ changed: true });
    expect((await tags()).fire.events).toBeUndefined();
  });

  it("moves both with the art, in one step of undo", async () => {
    await start();
    // Before the tag, inside of it, and a copy of a frame from somewhere else.
    await editor.ok("create_frame", { afterFrame: 1 });
    expect([(await tags()).fire, await anchor()]).toEqual([{ from: 5, to: 7, events: ["6 shot", "7 end"] }, "1:1,1 6:9,2 7:4,4"]);
    await editor.ok("duplicate_frame", { frameNumber: 5 });
    expect([(await tags()).fire, await anchor()]).toEqual([{ from: 5, to: 8, events: ["7 shot", "8 end"] }, "1:1,1 7:9,2 8:4,4"]);
    await editor.ok("undo");
    expect([(await tags()).fire, await anchor()]).toEqual([{ from: 5, to: 7, events: ["6 shot", "7 end"] }, "1:1,1 6:9,2 7:4,4"]);
    await editor.ok("move_frame", { fromFrame: 7, toFrame: 5 });
    expect([(await tags()).fire, await anchor()]).toEqual([{ from: 5, to: 7, events: ["5 end", "7 shot"] }, "1:1,1 5:4,4 6:1,1 7:9,2"]);

    const { warnings } = await editor.ok("delete_frame", { frameNumber: 7, confirm: true, intention: "Take out the last frame" });
    expect(warnings).toEqual([expect.stringContaining("The event 'shot' was taken out of the tag 'fire'")]);
    expect([(await tags()).fire, await anchor()]).toEqual([{ from: 5, to: 6, events: ["5 end"] }, "1:1,1 5:4,4 6:1,1"]);
    expect((await editor.ok("update_tag", { name: "fire", fromFrame: 6 })).warnings).toEqual([expect.stringContaining("The event 'end'")]);
  });

  it("gives a mirrored direction its events, and its anchors on the other side", async () => {
    await start();
    await editor.ok("create_slice", { name: "words", bounds: { x: 1, y: 1, width: 1, height: 1 }, data: "at 5:9,2 it shines" });
    await editor.ok("mirror_directional_animation", { sourceTagName: "fire", targetTagName: "fire_W", confirm: true });
    expect(await tags()).toMatchObject({ fire: { events: ["5 shot", "6 end"] }, fire_W: { from: 7, to: 9, events: ["8 shot", "9 end"] } });
    expect(await anchor()).toBe("1:1,1 5:9,2 6:4,4 7:14,1 8:6,2 9:11,4");
    expect(await anchor("words")).toBe("at 5:9,2 it shines");
    // The events that the plan of an action has stay too.
    await editor.ok("create_directional_animation_timeline", { action: "attack", attackKind: "ranged", directions: 4, frames: 4, fps: 10, stridePx: 0, style: "plain", tagPrefix: "gun", sourceFrame: 1 });
    expect(Object.entries(await tags()).filter(([name]) => name.startsWith("gun")).map(([, { from, events }]: any) => events[0] === `${from + 2} shot`)).toEqual([true, true, true, true]);
  });

  it("mirrors an anchor that has only a pivot, and says which one a person has to move", async () => {
    await start();
    await editor.ok("create_slice", { name: "foot", bounds: { x: 3, y: 9, width: 1, height: 1 }, pivot: { x: 0, y: 0 } });
    await editor.ok("create_slice", { name: "late", bounds: { x: 0, y: 0, width: 1, height: 1 }, data: "5:9,2" });
    await editor.ok("create_slice", { name: "noted", bounds: { x: 2, y: 2, width: 1, height: 1 }, pivot: { x: 0, y: 0 }, data: "the lamp" });
    const { warnings } = await editor.ok("mirror_directional_animation", { sourceTagName: "fire", targetTagName: "fire_W", confirm: true });
    expect(warnings).toEqual([expect.stringMatching(/same side as in the source, in frames 7 to 9, .*: noted\./)]);
    expect([await anchor("foot"), await anchor("late"), await anchor("noted")]).toEqual(["1:3,9 7:12,9", "5:9,2 7:none 8:6,2", "the lamp"]);
    await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "sides" });
    const { frames } = JSON.parse(fs.readFileSync(path.join(editor.workspace, "sides.engine.json"), "utf8"));
    expect(frames.map(({ anchors: { foot, late } }: any) => [foot.x, late?.x ?? null])).toEqual([[3, null], [3, null], [3, null], [3, null], [3, 9], [3, 9], [12, null], [12, 6], [12, 6]]);
    await editor.ok("undo");
    expect(await anchor("foot")).toBe("");
  });

  it("deletes the only frame of a tag, and says what went with it", async () => {
    await start();
    await editor.ok("create_tag", { name: "pose", fromFrame: 2, toFrame: 2 });
    await editor.ok("update_tag", { name: "pose", events: [{ frameNumber: 2, name: "now" }] });
    expect((await editor.ok("delete_frame", { frameNumber: 2, confirm: true, intention: "Not needed" })).warnings).toEqual(["The tag 'pose' went away with its only frame, and 1 event with it."]);
    expect(await tags()).toEqual({ idle: { from: 1, to: 2, events: undefined }, fire: { from: 3, to: 5, events: ["4 shot", "5 end"] } });
    await editor.ok("undo");
    expect((await tags()).pose.events).toEqual(["2 now"]);
  });

  it("works on a file whose events are not what they should be, and keeps the ones that a shorter tag hides", async () => {
    await start();
    for (const broken of ['"text"', "7", '{ "a", 3 }', '{ { name = "q" } }', '{ { frame = 1.5, name = "q" } }', '{ { frame = -3, name = "q" } }', "{ { frame = 1 } }", '{ { frame = 1, name = 5 }, { frame = 2, name = "good", payload = 3 } }']) {
      await editor.lua(`for _, tag in ipairs(app.sprite.tags) do if tag.name == "fire" then tag.properties("aseprite-mcp").events = ${broken} end end return "ok"`);
      expect((await tags()).fire.events, broken).toEqual(broken.includes("good") ? ["5 good"] : undefined);
      await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "broken", overwrite: true });
      await editor.ok("duplicate_frame", { frameNumber: 1 });
      await editor.ok("undo");
    }
    await editor.ok("update_tag", { name: "fire", events: [{ frameNumber: 4, name: "first" }, { frameNumber: 6, name: "last" }] });
    await editor.lua(`for _, tag in ipairs(app.sprite.tags) do if tag.name == "fire" then tag.toFrame = 5 end end return "ok"`);
    expect((await tags()).fire.events).toEqual(["4 first"]);
    await editor.ok("create_frame", { afterFrame: 1 });
    await editor.lua(`for _, tag in ipairs(app.sprite.tags) do if tag.name == "fire" then tag.toFrame = 7 end end return "ok"`);
    expect((await tags()).fire.events).toEqual(["5 first", "7 last"]);
  });

  it("takes the events that a shorter tag hides to where their frame goes", async () => {
    const shorter = async (events: any[]): Promise<void> => {
      await editor.ok("new_sprite", { width: 8, height: 8 });
      for (let frame = 1; frame < 4; frame++) await editor.ok("duplicate_frame", { frameNumber: frame });
      await editor.ok("create_tag", { name: "fire", fromFrame: 1, toFrame: 4 });
      await editor.ok("update_tag", { name: "fire", events });
      await editor.lua(`app.sprite.tags[1].toFrame = app.sprite.frames[3] return "ok"`);
    };
    const all = [{ frameNumber: 1, name: "start" }, { frameNumber: 4, name: "shot" }], last = all.slice(1);
    for (const events of [all, last]) {
      const start = events === all ? ["1 start"] : [], shown = (list: string[]): string[] | undefined => list.length ? list : undefined;
      await shorter(events);
      await editor.ok("duplicate_frame", { frameNumber: 2 });
      expect((await tags()).fire, "the shot went to frame 5").toEqual({ from: 1, to: 4, events: shown(start) });
      expect(await editor.ok("update_tag", { name: "fire", toFrame: 5 })).not.toHaveProperty("warnings");
      expect((await tags()).fire).toEqual({ from: 1, to: 5, events: [...start, "5 shot"] });

      await shorter(events);
      await editor.ok("delete_frame", { frameNumber: 2, confirm: true, intention: "Take out the second frame" });
      await editor.ok("update_tag", { name: "fire", toFrame: 3 });
      expect((await tags()).fire).toEqual({ from: 1, to: 3, events: [...start, "3 shot"] });

      await shorter(events);
      expect((await editor.ok("delete_frame", { frameNumber: 4, confirm: true, intention: "Take out the last frame" })).warnings).toEqual([expect.stringContaining("The event 'shot' was taken out of the tag 'fire'")]);
      await shorter(events);
      expect(await editor.ok("update_tag", { name: "fire", events: [] })).toMatchObject({ changed: true });
      await editor.ok("update_tag", { name: "fire", toFrame: 4 });
      expect((await tags()).fire).toEqual({ from: 1, to: 4, events: undefined });
    }
  });

  it("leaves without a place an anchor whose only frame with one is deleted", async () => {
    await editor.ok("new_sprite", { width: 16, height: 16 });
    for (let frame = 1; frame < 4; frame++) await editor.ok("duplicate_frame", { frameNumber: frame });
    await editor.ok("create_slice", { name: "muzzle", bounds: { x: 0, y: 0, width: 16, height: 16 }, pivot: { x: 9, y: 9 }, data: "1:none 3:5,5 4:none" });
    await editor.ok("delete_frame", { frameNumber: 3, confirm: true, intention: "Take out the third frame" });
    expect(await anchor()).toBe("1:none");
    await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "gun" });
    expect(JSON.parse(fs.readFileSync(path.join(editor.workspace, "gun.engine.json"), "utf8")).frames.map(({ anchors }: any) => anchors.muzzle)).toEqual([null, null, null]);
  });

  it("exports two events of one name in one frame, and tells which ones stayed out with their frame", async () => {
    await start();
    const both = ["left", "right"].map((payload) => ({ frameNumber: 5, name: "spawn", payload }));
    await editor.ok("delete_tag", { name: "idle", confirm: true });
    await editor.ok("update_tag", { name: "fire", events: both });
    const { events, warnings } = await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "two", onlyTagged: true, events: [{ frameNumber: 1, name: "lost" }] });
    expect([events, warnings]).toEqual([both, ["The event 'lost' did not go, because frame 1 is in no tag."]]);
    expect(JSON.parse(fs.readFileSync(path.join(editor.workspace, "two.engine.json"), "utf8")).frames[1].events).toEqual(both.map(({ name, payload }) => ({ name, payload })));
  });
});
