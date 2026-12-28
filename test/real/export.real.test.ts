import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasRealEditor, RealEditor } from "./harness/editor.js";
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
