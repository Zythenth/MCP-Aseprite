import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasRealEditor, RealEditor, SLACK } from "./harness/editor.js";
import { placeSlice } from "./harness/sliceKeys.js";

interface Region { x: number; y: number; width: number; height: number }

describe.skipIf(!hasRealEditor)("files for game engines, read back from the disk", () => {
  let editor: RealEditor;
  beforeEach(async () => { editor = await RealEditor.start(); });
  afterEach(async () => { await editor?.stop(); });

  const file = (name: string): string => path.join(editor.workspace, name);
  const read = (name: string): PNG => PNG.sync.read(fs.readFileSync(file(name)));
  /** What Godot reads: the regions and, for each animation, its frames. */
  const resource = (name: string) => {
    const text = fs.readFileSync(file(name), "utf8");
    const regions = new Map([...text.matchAll(/id="(AtlasTexture_\d+)"\]\natlas = ExtResource\("1_texture"\)\nregion = Rect2\((\d+), (\d+), (\d+), (\d+)\)/g)]
      .map(([, id, x, y, width, height]): [string, Region] => [id, { x: Number(x), y: Number(y), width: Number(width), height: Number(height) }]));
    const animations = [...text.matchAll(/"frames": \[(.*?)\],\n"loop": (true|false),\n"name": &"(.*?)"/gs)]
      .map(([, frames, loop, animation]) => ({ name: animation, loop: loop === "true", frames: [...frames.matchAll(/SubResource\("(AtlasTexture_\d+)"\)/g)].map(([, id]) => regions.get(id)!) }));
    return { text, regions, animations };
  };
  /** Every pixel of a region is the one of the frame, enlarged. */
  function differences(sheet: PNG, region: Region, frame: PNG, scale: number): number {
    expect([region.width, region.height]).toEqual([frame.width * scale, frame.height * scale]);
    let count = 0;
    for (let y = 0; y < region.height; y++) for (let x = 0; x < region.width; x++) {
      const at = ((region.y + y) * sheet.width + region.x + x) * 4, from = (Math.floor(y / scale) * frame.width + Math.floor(x / scale)) * 4;
      if (sheet.data.readUInt32BE(at) !== frame.data.readUInt32BE(from)) count++;
    }
    return count;
  }
  /** Each frame says its own number in the first pixels, on a background that covers it whole. */
  const paintNumbers = (): Promise<string> => editor.lua(`
    local sprite = app.sprite
    for number, frame in ipairs(sprite.frames) do
      local image = Image(sprite.spec)
      image:clear(app.pixelColor.rgba(20 + number % 200, 90, 160))
      for bit = 0, 9 do if (number >> bit) & 1 == 1 then image:drawPixel(bit % sprite.width, bit // sprite.width, app.pixelColor.rgba(255, 255, 255)) end end
      local cel = sprite.layers[1]:cel(number)
      if cel then cel.image, cel.position = image, Point(0, 0) else sprite:newCel(sprite.layers[1], number, image) end
    end
    return "ok"`);

  it("takes eight directions of 52 frames, with an anchor that moves in every one of them", async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 });
    await editor.ok("set_pixels", { pixels: [{ x: 16, y: 16, color: "#FF0000" }] });
    const plan = { action: "attack", attackKind: "ranged", directions: 8, frames: 52, fps: 20, stridePx: 0, style: "plain", tagPrefix: "fire" };
    expect(await editor.ok("create_directional_animation_timeline", { ...plan, sourceFrame: 1 }, undefined, 60_000)).toMatchObject({ copiedPoseSlots: 416 });
    const at = (frame: number): string => `${100 + frame % 17},${100 + frame % 19}`, data = Array.from({ length: 417 }, (_, index) => `${index + 1}:${at(index + 1)}`).join(" ");
    expect(data.length).toBeGreaterThan(4_096);
    await editor.ok("create_slice", { name: "muzzle", bounds: { x: 1, y: 1, width: 1, height: 1 }, data });

    await editor.ok("export_engine_assets", { outputDirectory: editor.workspace, baseName: "long" });
    const atlas = JSON.parse(fs.readFileSync(file("long.engine.json"), "utf8"));
    expect(atlas.animations.map(({ direction, frames }: any) => [direction, frames.length])).toEqual(["N", "NE", "E", "SE", "S", "SW", "W", "NW"].map((direction) => [direction, 52]));
    expect(atlas.frames.map(({ anchors }: any) => `${anchors.muzzle.x},${anchors.muzzle.y}`)).toEqual(Array.from({ length: 417 }, (_, index) => at(index + 1)));

    // An agent reads these answers, so a long sheet cannot fill its memory.
    const whole = await editor.call("inspect_animation"), one = await editor.call("inspect_animation", { tagName: "fire_e" }), checked = await editor.call("analyze_directional_animation", plan);
    expect([whole.isError, one.isError, checked.isError]).toEqual([false, false, false]);
    expect(JSON.stringify(whole.json).length).toBeLessThan(6_000);
    expect(whole.json).toMatchObject({ frameCount: 417, durationsMs: { 50: "2-417" }, layers: [{ celFrames: "1-417" }] });
    expect(one.json.frames.map(({ frameNumber }: any) => frameNumber)).toEqual(one.json.playback.frameNumbers);
    expect(one.json.layers[0].cels).toHaveLength(52);
    expect(JSON.stringify(checked.json).length).toBeLessThan(40_000);
    expect(checked.json.perDirection).toHaveLength(8);
  }, 120_000);

  it("finds the anchors of a thousand frames right away", async () => {
    await editor.lua(`
      local sprite = Sprite(96, 96)
      for number = 2, 1000 do sprite:newEmptyFrame(number) end
      local slice = sprite:newSlice(Rectangle(4, 5, 1, 1)) slice.name = "foot" slice.pivot = Point(0, 0)
      app.sprite = sprite
      return "ok"`, 60_000);
    await editor.ok("aseprite_status");
    const { json, ms } = await editor.call("export_engine_assets", { outputDirectory: editor.workspace, baseName: "huge", columns: 100 });
    expect(json).toMatchObject({ success: true, frames: 1000, anchors: ["foot"] });
    expect(ms).toBeLessThan(20_000 * SLACK);
    expect(JSON.parse(fs.readFileSync(file("huge.engine.json"), "utf8")).frames[999].anchors).toEqual({ foot: { x: 4, y: 5 } });
  }, 120_000);

  it("cuts each frame where it is, at any scale and spacing, and does not tell where the files were", async () => {
    await editor.lua(`
      local sprite = Sprite(7, 5)
      for number = 2, 10 do sprite:newEmptyFrame(number) end
      sprite:newTag(1, 4).name = "walk"
      local once = sprite:newTag(5, 10) once.name = "die" once.repeats = 1
      app.sprite = sprite
      return "ok"`);
    await paintNumbers();
    await editor.ok("aseprite_status");
    const frames: PNG[] = [];
    for (let frameNumber = 1; frameNumber <= 10; frameNumber++) {
      await editor.ok("export_png", { outputPath: `frame-${frameNumber}.png`, frameNumber });
      frames.push(read(`frame-${frameNumber}.png`));
    }
    for (const scale of [1, 2, 3]) for (const spacing of [0, 1, 5]) {
      const baseName = `s${scale}-${spacing}`;
      await editor.ok("export_engine_assets", { outputDirectory: ".", baseName, scale, spacing });
      const sheet = read(`${baseName}_spritesheet.png`), { regions, animations, text } = resource(`${baseName}.tres`), json = fs.readFileSync(file(`${baseName}.engine.json`), "utf8");
      expect(regions.size).toBe(10);
      expect([...regions.values()].map((region, index) => differences(sheet, region, frames[index], scale)), `scale ${scale}, spacing ${spacing}`).toEqual(Array(10).fill(0));
      expect(animations.map(({ name, loop, frames: { length } }) => [name, loop, length])).toEqual([["walk", true, 4], ["die", false, 6]]);
      expect(text + json).not.toContain(editor.workspace);
      expect(JSON.parse(json).image.file).toBe(`${baseName}_spritesheet.png`);
    }
  });

  it("takes 8 directions with every number of frames, one direction in each row", async () => {
    for (const frames of [8, 16, 18, 24, 30]) {
      await editor.lua(`app.sprite = Sprite(16, 16) return "ok"`);
      await editor.ok("aseprite_status");
      const { createdTags } = await editor.ok("create_directional_animation_timeline", { action: "walk", directions: 8, frames, fps: 12, stridePx: 4, style: "crisp", sourceFrame: 1, tagPrefix: "crab" });
      // The pose that was copied is not part of the action.
      await editor.lua(`app.sprite:deleteFrame(1) return "ok"`);
      await paintNumbers();
      await editor.ok("aseprite_status");
      await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: `crab-${frames}` });
      const sheet = read(`crab-${frames}_spritesheet.png`), { animations } = resource(`crab-${frames}.tres`);
      expect([sheet.width, sheet.height]).toEqual([16 * frames, 16 * 8]);
      expect(animations.map(({ name }) => name)).toEqual(createdTags.map(({ name }: any) => name));
      const numbers = animations.map(({ frames: regions }) => regions.map(({ x, y }) => {
        let number = 0;
        for (let bit = 0; bit < 10; bit++) if (sheet.data[(y * sheet.width + x + bit) * 4] === 255) number |= 1 << bit;
        return number;
      }));
      expect(numbers.flat()).toEqual(Array.from({ length: 8 * frames }, (_, index) => index + 1));
    }
  });

  it("cuts the empty margins, and another program puts every frame and every piece back where it was", async () => {
    await editor.lua(`
      local sprite, color = Sprite(24, 20), app.pixelColor.rgba
      for number = 2, 6 do sprite:newEmptyFrame(number) end
      -- A different size in each frame, one of them on the corner, and the fourth with nothing.
      for number, box in pairs{ { 4, 6, 9, 5 }, { 0, 0, 3, 3 }, { 20, 2, 4, 18 }, false, { 7, 7, 1, 1 }, { 1, 1, 22, 9 } } do
        if box then
          local image = Image(box[3], box[4])
          for pixel in image:pixels() do pixel(color(number * 40, pixel.x * 10, pixel.y * 10, pixel.x == 0 and 128 or 255)) end
          sprite:newCel(sprite.layers[1], number, image, Point(box[1], box[2]))
        end
      end
      sprite:newTag(1, 3).name = "walk_E"
      sprite:newTag(4, 6).name = "walk_W"
      for _, name in ipairs{ "panel", "foot", "plain" } do
        local slice = sprite:newSlice(Rectangle(8, 8, 8, 6)) slice.name = name
        if name == "panel" then slice.center = Rectangle(2, 1, 4, 3) end
        if name == "foot" then slice.pivot = Point(0, 0) end
      end
      app.sprite = sprite
      sprite:saveAs(${JSON.stringify(file("art.aseprite"))}) sprite:close() return "ok"`);
    placeSlice(file("art.aseprite"), "panel", [{ frame: 1, x: 3, y: 5, width: 11, height: 8, center: [2, 1, 6, 4] }, { frame: 3, x: 12, y: 4, width: 9, height: 7, center: [3, 3, 3, 1] }]);
    await editor.ok("open_sprite", { filePath: "art.aseprite" });
    const pivotOnly = await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "whole", regions: [] });
    expect([pivotOnly.columns, JSON.parse(fs.readFileSync(file("whole.engine.json"), "utf8")).formatVersion], "as before, when nothing new is used").toEqual([3, 2]);

    for (const [scale, spacing, regions] of [[1, 0, undefined], [2, 3, ["panel", "plain"]]] as const) {
      const baseName = `cut${scale}`, answer = await editor.ok("export_engine_assets", { outputDirectory: ".", baseName, scale, spacing, trim: true, ...(regions ? { regions } : {}) });
      expect(answer).toMatchObject({ frames: 6, regions: regions ? expect.arrayContaining([...regions]) : ["panel"], anchors: ["foot"] });
      const sheet = read(`${baseName}_spritesheet.png`), atlas = JSON.parse(fs.readFileSync(file(`${baseName}.engine.json`), "utf8"));
      expect([answer.columns, answer.trimmed, atlas.formatVersion, atlas.canvas]).toEqual([undefined, { before: expect.any(Number), after: sheet.width * sheet.height }, 3, { width: 24 * scale, height: 20 * scale }]);
      expect(answer.trimmed.after).toBeLessThan(answer.trimmed.before * (regions ? 0.8 : 0.7));
      expect(atlas.regions.filter(({ name }: any) => name === "panel")).toEqual([
        { name: "panel", frames: [0, 1], x: 3 * scale, y: 5 * scale, width: 11 * scale, height: 8 * scale, margins: { left: 2 * scale, top: scale, right: 3 * scale, bottom: 3 * scale } },
        { name: "panel", frames: [2, 3, 4, 5], x: 12 * scale, y: 4 * scale, width: 9 * scale, height: 7 * scale, margins: { left: 3 * scale, top: 3 * scale, right: 3 * scale, bottom: 3 * scale } },
      ]);
      expect(atlas.frames[2].anchors.foot, "the anchor is still counted from the corner of the canvas").toEqual({ x: 8 * scale, y: 8 * scale });
      // Two pieces never touch.
      const near = (a: Region, b: Region, gap: number): boolean => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
      expect(atlas.frames.flatMap((one: Region, index: number) => atlas.frames.slice(index + 1).filter((other: Region) => near(one, other, Math.max(1, spacing))))).toEqual([]);

      execFileSync(process.execPath, [fileURLToPath(new URL("harness/rebuild.mjs", import.meta.url)), file(`${baseName}.engine.json`), file(`rebuilt${scale}`)]);
      for (let index = 0; index < 6; index++) {
        await editor.ok("export_png", { outputPath: `frame${scale}-${index}.png`, frameNumber: index + 1, scale });
        const whole = read(`frame${scale}-${index}.png`), [x, y, width, height] = (index < 2 ? [3, 5, 11, 8] : [12, 4, 9, 7]).map((value) => value * scale), piece = new PNG({ width, height });
        PNG.bitblt(whole, piece, x, y, width, height, 0, 0);
        expect(read(`rebuilt${scale}/${index}.png`).data.equals(whole.data), `frame ${index + 1}, scale ${scale}`).toBe(true);
        expect(read(`rebuilt${scale}/panel-${index}.png`).data.equals(piece.data), `panel of frame ${index + 1}, scale ${scale}`).toBe(true);
      }
      const { offset, width, height } = atlas.frames[0];
      expect(resource(`${baseName}.tres`).text).toContain(`margin = Rect2(${offset.x}, ${offset.y}, ${24 * scale - width}, ${20 * scale - height})`);
    }
    expect((await editor.call("export_engine_assets", { outputDirectory: ".", baseName: "both", trim: true, columns: 2 })).text).toContain("Leave out one of the two.");
    expect((await editor.call("export_engine_assets", { outputDirectory: ".", baseName: "none", regions: ["door"] })).text).toContain("There is no slice 'door'.");
  });

  it("writes a TileSet, and each state of each piece in a file of its own", async () => {
    await editor.lua(`
      local sprite = Sprite(20, 16)
      for number = 2, 3 do sprite:newEmptyFrame(number) end
      for number, name in ipairs{ "normal", "hover" } do sprite:newTag(number, number).name = name end
      local button, arrow = sprite:newSlice(Rectangle(2, 3, 12, 9)), sprite:newSlice(Rectangle(15, 0, 5, 5))
      button.name = "botão ok/1" button.center = Rectangle(3, 2, 5, 6)
      arrow.name = "arrow"
      app.sprite = sprite
      return "ok"`);
    await paintNumbers();
    await editor.ok("aseprite_status");
    const text = (name: string): string => fs.readFileSync(file(name), "utf8");
    const { godotResources } = await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "ui", scale: 2, spacing: 1, columns: 2, godotPieces: true, regions: ["botão ok/1", "arrow"], godotTexturePath: "res://ui/ui.png" });
    expect(godotResources.map((name: string) => path.basename(name)).sort()).toEqual(["botão_ok_1", "arrow"].flatMap((piece) => ["3", "hover", "normal"].map((state) => `ui.${piece}.${state}.tres`)).sort());
    // The second frame is in the second column, after 40 pixels and the space.
    expect(text("ui.botão_ok_1.hover.tres")).toBe('[gd_resource type="StyleBoxTexture" load_steps=2 format=3]\n\n[ext_resource type="Texture2D" path="res://ui/ui.png" id="1_texture"]\n\n[resource]\ntexture = ExtResource("1_texture")\ntexture_margin_left = 6.0\ntexture_margin_top = 4.0\ntexture_margin_right = 8.0\ntexture_margin_bottom = 2.0\nregion_rect = Rect2(45, 6, 24, 18)\n');
    expect(text("ui.arrow.3.tres")).toContain('[resource]\natlas = ExtResource("1_texture")\nregion = Rect2(30, 33, 10, 10)\n');

    await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "ground", spacing: 1, columns: 2, godotTileSet: true });
    expect(text("ground.tileset.tres")).toContain('separation = Vector2i(1, 1)\ntexture_region_size = Vector2i(20, 16)\n0:0/0 = 0\n1:0/0 = 0\n0:1/0 = 0\n\n[resource]\ntile_size = Vector2i(20, 16)\n');

    // The number is the one of the sprite, also when the first frame does not go.
    await editor.lua(`while #app.sprite.tags > 0 do app.sprite:deleteTag(app.sprite.tags[1]) end app.sprite:newTag(2, 3).name = "move" return "ok"`);
    await editor.ok("aseprite_status");
    expect((await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "loose", onlyTagged: true, godotPieces: true, regions: ["arrow"] })).godotResources).toEqual([file("loose.arrow.2.tres"), file("loose.arrow.3.tres")]);

    const refused = async (args: object): Promise<string> => (await editor.call("export_engine_assets", { outputDirectory: ".", baseName: "never", ...args })).json.error;
    expect(await refused({ godotTileSet: true, trim: true })).toContain("Leave out one of the two.");
    expect(await refused({ godotPieces: true, regions: [] })).toContain("There is no piece to write");
    await editor.lua(`app.sprite.slices[1].name = "a b" app.sprite.slices[2].name = "a/b" return "ok"`);
    await editor.ok("aseprite_status");
    expect(await refused({ godotPieces: true, regions: ["a b", "a/b"] })).toContain(`Two pieces would be written to ${file("never.a_b.1.tres")}.`);
    expect(fs.readdirSync(editor.workspace).filter((name) => name.startsWith("never"))).toEqual([]);
    expect((await editor.call("export_engine_assets", { outputDirectory: ".", baseName: "ground", godotTileSet: true })).isError, "nothing is replaced unless asked").toBe(true);
  });

  it("lets another program rebuild every frame, anchor and event from the image and the atlas alone", async () => {
    await editor.lua(`
      local sprite = Sprite(12, 9)
      for number = 2, 6 do sprite:newEmptyFrame(number) end
      for number = 1, 6 do sprite.frames[number].duration = number / 10 end
      sprite:newTag(1, 3).name = "walk_E"
      local back = sprite:newTag(4, 6) back.name = "walk_W" back.aniDir = AniDir.PING_PONG
      local slices = {}
      for _, name in ipairs{ "foot", "muzzle", "plain" } do slices[name] = sprite:newSlice(Rectangle(1, 1, 2, 2)) slices[name].name = name end
      slices.foot.pivot = Point(0, 0)
      slices.muzzle.data = "2:11,3 5:0,4"
      app.sprite = sprite
      return "ok"`);
    await paintNumbers();
    await editor.lua(`app.sprite:saveAs(${JSON.stringify(file("art.aseprite"))}) app.sprite:close() return "ok"`);
    placeSlice(file("art.aseprite"), "foot", [{ frame: 1, x: 2, y: 5, width: 3, height: 3, pivot: [1, 2] }, { frame: 3, x: 4, y: 5, width: 3, height: 3, pivot: [1, 2] }]);
    await editor.ok("open_sprite", { filePath: "art.aseprite" });
    const { revision } = await editor.ok("aseprite_status");

    const { anchors } = await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: "art", id: "crab", scale: 2, spacing: 1, events: [{ frameNumber: 5, name: "fire" }] });
    expect(anchors).toEqual(["foot", "muzzle"]);
    const status = await editor.ok("aseprite_status");
    expect([status.revision, await editor.lua(`return tostring(app.sprite.isModified)`)], "looking at the slices changes nothing").toEqual([revision, "false"]);
    fs.mkdirSync(file("game"));
    for (const name of ["art_spritesheet.png", "art.engine.json"]) fs.renameSync(file(name), file(`game/${name}`));
    const story = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("harness/rebuild.mjs", import.meta.url)), file("game/art.engine.json"), file("rebuilt")], { encoding: "utf8" }));

    for (let index = 0; index < 6; index++) {
      await editor.ok("export_png", { outputPath: `frame-${index}.png`, frameNumber: index + 1, scale: 2 });
      const [left, right] = [read(`frame-${index}.png`), read(`rebuilt/${index}.png`)];
      expect([left.width, left.height, left.data.equals(right.data)]).toEqual([right.width, right.height, true]);
    }
    const step = (index: number, foot: number[], muzzle: number[] | null, events: string[] = []) => ({ index, durationMs: (index + 1) * 100, anchors: { foot: { x: foot[0], y: foot[1] }, muzzle: muzzle && { x: muzzle[0], y: muzzle[1] } }, events });
    const back = [step(3, [10, 14], [22, 6]), step(4, [10, 14], [0, 8], ["fire"]), step(5, [10, 14], [0, 8])];
    expect(story).toEqual([
      { action: "walk", direction: "E", loop: true, steps: [step(0, [6, 14], null), step(1, [6, 14], [22, 6]), step(2, [10, 14], [22, 6])] },
      { action: "walk", direction: "W", loop: true, steps: [...back, back[1]] },
    ]);
    // Godot plays the same regions.
    const atlas = JSON.parse(fs.readFileSync(file("game/art.engine.json"), "utf8"));
    expect(resource("art.tres").animations).toEqual(atlas.animations.map(({ name, loop, frames }: any) => ({ name, loop, frames: frames.map((index: number) => { const { x, y, width, height } = atlas.frames[index]; return { x, y, width, height }; }) })));
  });

  it("exports the whole sprite when nothing is chosen, and says what lacks a name or cannot be read", async () => {
    await editor.lua(`
      local sprite = Sprite(16, 8)
      for number = 2, 5 do sprite:newEmptyFrame(number) end
      sprite:newTag(1, 5).name = "walk"
      local foot = sprite:newSlice(Rectangle(1, 1, 2, 2)) foot.name, foot.data = "foot", "2:1,1, 3:5,5"
      app.sprite, app.frame = sprite, 3 return "ok"`);
    await paintNumbers();
    expect(await editor.ok("export_sprite_sheet", { outputPath: "whole.png" })).toMatchObject({ frameNumbers: [1, 2, 3, 4, 5] });
    const sheet = read("whole.png");
    expect([sheet.width, sheet.height]).toEqual([80, 8]);
    for (let index = 0; index < 5; index++) {
      await editor.ok("export_png", { outputPath: `whole-${index}.png`, frameNumber: index + 1 });
      expect(differences(sheet, { x: index * 16, y: 0, width: 16, height: 8 }, read(`whole-${index}.png`), 1), `frame ${index + 1}`).toBe(0);
    }
    const refused = async (): Promise<string> => { const { isError, text } = await editor.call("export_engine_assets", { outputDirectory: ".", baseName: "bad" }); expect(isError).toBe(true); return text; };
    expect(await refused()).toContain("The data of the slice 'foot' looks like positions and cannot be read");
    await editor.lua(`app.sprite.slices[1].data = "2:1,1 3:5,5" app.sprite.tags[1].name = "" return "ok"`);
    expect(await refused()).toContain("The tag of the frames 1 to 5 has no name");
    expect(fs.existsSync(file("bad.engine.json"))).toBe(false);
  });

  it("writes a GIF that repeats only when it should", async () => {
    await editor.lua(`
      local sprite = Sprite(8, 8)
      sprite:newEmptyFrame(2)
      app.sprite = sprite
      return "ok"`);
    await paintNumbers();
    await editor.ok("aseprite_status");
    for (const loop of [false, true, false]) {
      await editor.ok("export_animation", { format: "gif", outputPath: "a.gif", loop, overwrite: true });
      expect(fs.readFileSync(file("a.gif")).includes("NETSCAPE2.0"), `loop: ${loop}`).toBe(loop);
    }
  });
});
