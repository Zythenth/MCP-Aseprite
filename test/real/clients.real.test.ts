/** Several conversations on the same sprite: none of them spoils the work of another. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { celPixels, hasRealEditor, RealEditor, SLACK } from "./harness/editor.js";

const RED = "#FF0000FF";
const BLUE = "#0000FFFF";

describe.skipIf(!hasRealEditor)("two conversations on one sprite", () => {
  let editor: RealEditor;
  let other: Client;
  beforeAll(async () => {
    editor = await RealEditor.start();
    editor.readsFirst = false;
    other = await editor.connectClient();
  });
  afterAll(async () => { await editor?.stop(); });
  beforeEach(async () => {
    await editor.lua("while #app.sprites > 0 do app.sprites[1]:close() end");
    await editor.ok("new_sprite", { width: 16, height: 16 });
  });
  const look = async (): Promise<void> => { for (const client of [editor.client, other]) await editor.ok("aseprite_status", {}, client); };

  it("a tween and the changes of somebody else never mix", async () => {
    await editor.ok("set_pixel", { x: 0, y: 8, color: RED, frameNumber: 1 });
    await editor.ok("create_frame");
    await editor.ok("set_pixel", { x: 10, y: 8, color: RED, frameNumber: 2 });
    await editor.ok("create_tag", { name: "walk", fromFrame: 1, toFrame: 2 });
    const { undo } = await editor.history();
    await look();
    const [tween, ...others] = await Promise.all([
      editor.call("create_pixel_art_tween", { fromFrame: 1, toFrame: 2, inBetweenFrames: 4 }),
      ...[1, 2, 3].map(() => editor.call("duplicate_frame", { frameNumber: 1 }, other)),
    ]);
    const done = [tween, ...others].filter(({ isError }) => !isError);
    for (const { isError, json } of [tween, ...others]) if (isError) expect(json.code).toBe("REVISION_CHANGED");
    expect((await editor.history()).undo - undo, "one step of undo for each tool").toBe(done.length);
    const sprite = await editor.sprite();
    const places = sprite.durations.map((_: number, index: number) => Object.keys(celPixels(sprite, "Layer 1", index + 1)));
    expect(places.filter((place: string[]) => place.length !== 1), "each frame has the one pixel that moves").toEqual([]);
    const columns = places.map(([place]: string[]) => Number(place.split(",")[0]));
    expect(columns, "in order").toEqual([...columns].sort((left, right) => left - right));
    expect(new Set(columns).size, "the whole tween, or nothing of it").toBe(tween.isError ? 2 : 6);
    expect(columns).toHaveLength(2 + (tween.isError ? 0 : 4) + others.filter(({ isError }) => !isError).length);
  });

  it("200 changes of two conversations at random end as if done in sequence", async () => {
    await look();
    let seed = 7;
    const random = (limit: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * limit); };
    const applied: Array<{ revision: number; x: number; y: number; color: string }> = [];
    const paint = async (client: Client, jobs: Array<{ x: number; y: number; color: string }>): Promise<number> => {
      let refusals = 0;
      for (const job of jobs) {
        for (;;) {
          const { json, isError } = await editor.call("set_pixel", job, client);
          if (!isError) {
            if (json.pixelsModified > 0) applied.push({ ...job, revision: json.revision });
            break;
          }
          expect(json.code).toBe("REVISION_CHANGED");
          refusals++;
          await editor.ok("aseprite_status", {}, client);
        }
      }
      return refusals;
    };
    const jobs = Array.from({ length: 200 }, () => ({ x: random(6), y: random(6), color: `#${["FF0000", "00FF00", "0000FF"][random(3)]}FF` }));
    const refusals = await Promise.all([paint(editor.client, jobs.filter((_, index) => index % 2 === 0)), paint(other, jobs.filter((_, index) => index % 2 === 1))]);
    expect(refusals[0] + refusals[1], "they did meet").toBeGreaterThan(0);
    applied.sort((left, right) => left.revision - right.revision);
    expect(new Set(applied.map(({ revision }) => revision)).size, "no revision has two changes").toBe(applied.length);
    const expected: Record<string, string> = {};
    for (const { x, y, color } of applied) expected[`${x},${y}`] = color;
    expect(celPixels(await editor.sprite(), "Layer 1")).toEqual(expected);
  }, 60_000);

  it("while one paints a stage the other waits, also when the first one ends without a word", async () => {
    const painter = await editor.connectClient();
    await editor.waitConnected(painter);
    await editor.ok("start_live_painting", { title: "hero", stages: ["sketch", "blocks"] }, painter);
    await editor.ok("begin_live_painting_stage", { stage: "sketch", description: "one" }, painter);
    await editor.ok("aseprite_status", {}, other);
    const refused = await editor.call("set_pixel", { x: 1, y: 1, color: BLUE }, other);
    expect(refused.json).toMatchObject({ code: "DOCUMENT_RESERVED", error: expect.stringContaining("painting stage 'sketch'"), details: { secondsLeft: expect.any(Number) } });
    expect((await editor.call("undo", {}, other)).json.code).toBe("DOCUMENT_RESERVED");
    await editor.ok("get_canvas", {}, other);
    await editor.ok("set_pixel", { x: 2, y: 2, color: RED }, painter);
    await editor.ok("complete_live_painting_stage", {}, painter);
    await editor.ok("aseprite_status", {}, other);
    await editor.ok("set_pixel", { x: 1, y: 1, color: BLUE }, other);

    await editor.ok("aseprite_status", {}, painter);
    await editor.ok("begin_live_painting_stage", { stage: "blocks", description: "two" }, painter);
    expect((await editor.call("set_pixel", { x: 3, y: 1, color: BLUE }, other)).json.code).toBe("DOCUMENT_RESERVED");
    // The conversation is the same after the daemon falls, and the other one still is another.
    const fell = new Promise((resolve) => editor.daemon.once("exit", resolve));
    editor.daemon.kill("SIGKILL");
    await fell;
    await editor.startDaemon();
    for (const client of [painter, other]) await editor.waitConnected(client);
    await editor.ok("aseprite_status", {}, other);
    expect((await editor.call("set_pixel", { x: 3, y: 1, color: BLUE }, other)).json.code).toBe("DOCUMENT_RESERVED");
    await editor.ok("set_pixel", { x: 4, y: 4, color: RED }, painter);
    await editor.ok("aseprite_status", {}, other);
    await painter.close();
    await expect.poll(async () => (await editor.call("set_pixel", { x: 3, y: 1, color: BLUE }, other)).isError, { timeout: 5_000 }).toBe(false);
    expect(celPixels(await editor.sprite(), "Layer 1")).toEqual({ "2,2": RED, "1,1": BLUE, "3,1": BLUE, "4,4": RED });
  });

  it("a directional animation is one step of undo, leaves the other tags alone and nothing behind when it fails", async () => {
    await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
    await editor.ok("create_tag", { name: "idle", fromFrame: 1, toFrame: 1 });
    const before = await editor.history();
    const plan = { action: "walk", directions: 4, frames: 4, fps: 10, stridePx: 3, style: "compact", tagPrefix: "walk", sourceFrame: 1 };
    const { createdTags } = await editor.ok("create_directional_animation_timeline", plan);
    expect((await editor.history()).undo).toBe(before.undo + 1);
    const { tags } = await editor.ok("list_tags");
    expect(tags.find((tag: any) => tag.name === "idle")).toMatchObject({ from: 1, to: 1 });
    expect(createdTags.map(({ fromFrame, toFrame }: any) => [fromFrame, toFrame])).toEqual([[2, 5], [6, 9], [10, 13], [14, 17]]);
    for (const { name, fromFrame, toFrame } of createdTags) expect(tags.find((tag: any) => tag.name === name)).toMatchObject({ from: fromFrame, to: toFrame });
    const sprite = await editor.sprite();
    for (let frame = 1; frame <= 17; frame++) expect(celPixels(sprite, "Layer 1", frame)).toEqual({ "1,1": RED });

    const mirrored = await editor.ok("mirror_directional_animation", { sourceTagName: createdTags[0].name, targetTagName: "mirror", confirm: true });
    expect(mirrored).toMatchObject({ targetFrames: [6, 7, 8, 9], sourceTagAfter: { fromFrame: 2, toFrame: 5 } });
    expect(celPixels(await editor.sprite(), "Layer 1", 6)).toEqual({ "14,1": RED });
    await editor.ok("undo");
    await editor.ok("undo");
    expect((await editor.ok("list_frames")).frames).toHaveLength(1);
    expect((await editor.ok("list_tags")).tags).toHaveLength(1);

    await editor.lua("app.sprite.layers[1].isEditable = false");
    await editor.ok("aseprite_status");
    const failed = await editor.call("create_smear_frame", { fromFrame: 1, toFrame: 1 });
    expect(failed.isError).toBe(true);
    expect((await editor.call("mirror_directional_animation", { sourceTagName: "idle", targetTagName: "locked", confirm: true })).json.code).toBe("LAYER_LOCKED");
    expect((await editor.ok("list_frames")).frames, "the frames of the failed one are gone").toHaveLength(1);
    expect((await editor.history()).undo).toBe(before.undo);
  });

  it.each([true, false])("generated frames keep all that the cels have, and the user stays on the same drawing (timeline open: %s)", async (open) => {
    await editor.lua(`local s = app.sprite s.layers[1].name = "Head" s:newEmptyFrame() s:newEmptyFrame() local body = s:newLayer() body.name = "Body"
      local red = Image(4, 4) red:clear(Color{ r = 255, g = 0, b = 0 }) s:newCel(body, 1, red, Point(0, 4)) s:newCel(body, 2, red, Point(9, 4))
      local cel = s:newCel(s.layers[1], 1, Image(red, Rectangle(0, 0, 2, 2)), Point(3, 1))
      cel.properties.anchor = 7 cel.properties("someone/else").hit = 9 cel.data = "note" cel.opacity = 100 cel.zIndex = 1
      s.layers[1].isEditable = false
      app.command.NewLayer{ tilemap = true, gridBounds = Rectangle(0, 0, 8, 8) } app.layer.name = "Map" app.frame = 1 app.useTool{ tool = "pencil", color = Color{ r = 0, g = 255, b = 0 }, points = { Point(1, 1) } }
      s:newTag(1, 2).name = "walk"
      app.layer = body app.frame = 2 app.command.Timeline{ ${open ? "open" : "close"} = true } return ""`);
    const place = (): Promise<string> => editor.lua("return app.layer.name .. app.frame.frameNumber .. tostring(app.preferences.general.visible_timeline)");
    const cels = (layer: string): Promise<string> => editor.lua(`local out = {} for _, l in ipairs(app.sprite.layers) do if l.name == "${layer}" then for f = 1, #app.sprite.frames do local c = l:cel(f)
      out[f] = c and table.concat({ tostring(c.properties.anchor), tostring(c.properties("someone/else").hit), c.data, c.opacity, c.zIndex, c.position.x, c.position.y, c.image.width }, " ") or "-" end end end return table.concat(out, ",")`);
    await editor.ok("aseprite_status");
    const steps = (await editor.history()).undo;
    await editor.ok("create_pixel_art_tween", { fromFrame: 1, toFrame: 2, inBetweenFrames: 2, layerName: "Body" });
    expect(await place()).toBe(`Body4${open}`);
    expect(await cels("Head")).toBe("7 9 note 100 1 3 1 2,7 9 note 100 1 3 1 2,7 9 note 100 1 3 1 2,-,-");
    expect(await cels("Map")).toMatch(/^(nil nil  255 0 0 0 \d),\1,\1,-,-$/);
    expect((await editor.history()).undo).toBe(steps + 1);
    expect(await editor.lua("return app.sprite.layers[1].isEditable"), "a locked layer stays locked").toBe("false");

    expect((await editor.call("mirror_directional_animation", { sourceTagName: "walk", targetTagName: "left", confirm: true })).json.code).toBe("LAYER_LOCKED");
    await editor.lua("app.sprite.layers[1].isEditable = true return ''");
    await editor.ok("aseprite_status");
    await editor.ok("mirror_directional_animation", { sourceTagName: "walk", targetTagName: "left", confirm: true });
    expect(await place()).toBe(`Body4${open}`);
    expect((await cels("Head")).split(",").slice(4, 9)).toEqual([...Array(3).fill("7 9 note 100 1 11 1 2"), "-", "-"]);
    expect(await editor.lua(`local left, right = Image(app.sprite.spec), Image(app.sprite.spec) left:drawSprite(app.sprite, 1) right:drawSprite(app.sprite, 5) right:flip(FlipType.HORIZONTAL)
      return left:isEqual(right)`), "tiles included").toBe("true");
  });

  it("mirrors 8 opaque frames of 256x256", async () => {
    await editor.lua(`while #app.sprites > 0 do app.sprites[1]:close() end local s = Sprite(256, 256) for f = 1, 8 do if f > 1 then s:newEmptyFrame(f) end
      local image = Image(256, 256) for pixel in image:pixels() do pixel(app.pixelColor.rgba((pixel.x * 3 + f) % 256, pixel.y, (pixel.x + pixel.y) % 256, 255)) end s:newCel(s.layers[1], f, image) end s:newTag(1, 8).name = "right" return ""`);
    await editor.ok("aseprite_status");
    const { ms, isError, text } = await editor.call("mirror_directional_animation", { sourceTagName: "right", targetTagName: "left", confirm: true });
    expect(isError, text).toBe(false);
    expect(ms).toBeLessThan(5_000 * SLACK);
    expect(await editor.lua("local copy = app.sprite.layers[1]:cel(9).image:clone() copy:flip(FlipType.HORIZONTAL) return copy:isEqual(app.sprite.layers[1]:cel(1).image)")).toBe("true");
  });

  it("starting another process gives up the stage that was open", async () => {
    await editor.ok("start_live_painting", { title: "one", stages: ["sketch"] });
    await editor.ok("begin_live_painting_stage", { stage: "sketch", description: "one" });
    await editor.ok("start_live_painting", { title: "two", stages: ["sketch"] });
    await look();
    await editor.ok("set_pixel", { x: 1, y: 1, color: BLUE }, other);
    await editor.ok("cancel_live_painting", { confirm: true });
  });
});
