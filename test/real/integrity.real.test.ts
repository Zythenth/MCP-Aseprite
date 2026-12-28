import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { canMount, mountSmallDisk, remountReadOnly } from "./harness/disk.js";
import { celPixels, hasRealEditor, RealEditor, SLACK, sleep } from "./harness/editor.js";

const RED = "#FF0000FF";
const GREEN = "#00FF00FF";
const BLUE = "#0000FFFF";
const noise = Array.from({ length: 40_000 }, (_, i) => ({
  x: i % 256, y: i >> 8, color: `#${((i * 7919) % 0xffffff).toString(16).padStart(6, "0")}FF`,
}));

/** Frame delays, in ms, read from the graphic control extensions of a GIF. */
function gifDelays(bytes: Buffer): number[] {
  const delays: number[] = [];
  for (let at = bytes.indexOf("21f904", 0, "hex"); at >= 0; at = bytes.indexOf("21f904", at + 1, "hex")) delays.push(bytes.readUInt16LE(at + 4) * 10);
  return delays;
}

describe.skipIf(!hasRealEditor)("artwork integrity in the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_INTERVAL: "0" } }); });
  afterAll(async () => { await editor?.stop(); });
  beforeEach(async () => { await editor.ok("new_sprite", { width: 16, height: 16 }); });

  it("repainting a pixel with the color it already has changes nothing", async () => {
    await editor.lua(`app.useTool{tool="pencil",color=Color{r=255,g=0,b=0},points={Point(6,6),Point(9,9)}}`);
    const before = await editor.onDisk();
    const history = await editor.history();
    const repaint = await editor.ok("set_pixels", { pixels: [{ x: 6, y: 6, color: RED }] });
    expect(repaint.pixelsModified, "the pixels were rewritten").toBe(0);
    await editor.ok("erase_pixels", { points: [{ x: 0, y: 0 }] });
    expect((await editor.onDisk()).layers, "the cel changed").toEqual(before.layers);
    expect(await editor.history(), "an undo step was added").toEqual(history);
  });

  it("painting keeps the artwork that lies outside the canvas", async () => {
    await editor.ok("create_layer", { name: "Ship" });
    await editor.ok("create_cel", { layerName: "Ship", x: 2, y: 2, width: 6, height: 6, color: GREEN });
    await editor.ok("set_cel_position", { layerName: "Ship", x: -4, y: 2 });
    await editor.ok("set_pixel", { layerName: "Ship", x: 0, y: 0, color: RED });
    await editor.ok("set_cel_position", { layerName: "Ship", dx: 6, dy: 0 });
    const pixels = celPixels(await editor.onDisk(), "Ship");
    expect(Object.values(pixels).filter((color) => color === GREEN), "artwork outside the canvas was lost").toHaveLength(36);
    expect(Object.values(pixels).filter((color) => color === RED)).toHaveLength(1);
  });

  it.each([["left", -4, 5], ["top", 5, -4], ["right", 14, 5], ["bottom", 5, 14], ["every side", -3, -3, 22]])(
    "painting next to a cel that leaves the canvas by the %s only adds the painted pixels", async (_side, x, y, size = 6) => {
      await editor.ok("create_layer", { name: "Ship" });
      await editor.ok("create_cel", { layerName: "Ship", x, y, width: size, height: size, color: "#33669980" });
      const before = celPixels(await editor.onDisk(), "Ship");
      const cel = (await editor.sprite()).layers[1].cels[0];
      await editor.ok("batch_animation_edits", { operations: [{ op: "erase_pixels", layerName: "Ship", points: [{ x: 0, y: 0 }] }] });
      const erased = { ...before };
      delete erased["0,0"];
      expect(celPixels(await editor.onDisk(), "Ship")).toEqual(erased);
      expect((await editor.sprite()).layers[1].cels[0]).toMatchObject({ x: cel.x, y: cel.y, width: cel.width, height: cel.height });
      await editor.ok("set_pixels", { layerName: "Ship", pixels: [{ x: 0, y: 0, color: RED }, { x: 15, y: 15, color: BLUE }] });
      expect(celPixels(await editor.onDisk(), "Ship")).toEqual({ ...before, "0,0": RED, "15,15": BLUE });
      const steps = (await editor.history()).undo;
      await editor.ok("undo");
      expect((await editor.history()).undo).toBe(steps - 1);
      expect(celPixels(await editor.onDisk(), "Ship")).toEqual(erased);
    });

  it("a stroke without effect leaves cel, revision and history as they were", async () => {
    await editor.lua(`app.useTool{tool="pencil",color=Color{r=255,g=0,b=0},points={Point(6,6),Point(9,9)}}`);
    const before = await editor.sprite();
    const { revision } = await editor.ok("aseprite_status");
    const history = await editor.history();
    for (const [tool, args] of [
      ["set_pixel", { x: 7, y: 7, color: RED }], ["erase_pixels", { points: [{ x: 0, y: 0 }, { x: 9, y: 6 }] }], ["set_pixel", { x: -3, y: 40, color: RED }],
      ["draw_line", { x1: 6, y1: 6, x2: 9, y2: 9, color: RED }], ["replace_color", { fromColor: RED, toColor: RED }],
      ["batch_animation_edits", { operations: [{ op: "set_pixels", pixels: [{ x: 6, y: 6, color: BLUE }, { x: 6, y: 6, color: RED }] }] }],
    ] as const) {
      const result = await editor.ok(tool, args);
      expect(result.pixelsErased ?? result.pixelsModified ?? result.pixelsChanged, tool).toBe(0);
    }
    expect(await editor.sprite()).toEqual(before);
    expect((await editor.ok("aseprite_status")).revision).toBe(revision);
    expect(await editor.history()).toEqual(history);
  });

  it("erasing the background leaves the background color, not a hole", async () => {
    await editor.lua(`app.bgColor=Color{r=10,g=20,b=30} app.command.BackgroundFromLayer()`);
    await editor.ok("set_pixels", { pixels: [{ x: 1, y: 1, color: RED }, { x: 2, y: 1, color: RED }, { x: 3, y: 1, color: RED }] });
    await editor.ok("erase_pixels", { points: [{ x: 1, y: 1 }] });
    await editor.ok("set_pixel", { x: 2, y: 1, color: "#00000000" });
    const pixels = celPixels(await editor.onDisk(), "Background");
    expect([pixels["1,1"], pixels["2,1"], pixels["3,1"]]).toEqual(["#0A141EFF", "#0A141EFF", RED]);
    expect(Object.keys(pixels)).toHaveLength(256);
  });

  const paintingTools = (layerName: string): Array<[string, Record<string, unknown>]> => [
    ["set_pixel", { layerName, x: 1, y: 1, color: GREEN }],
    ["set_pixels", { layerName, pixels: [{ x: 1, y: 1, color: GREEN }] }],
    ["erase_pixels", { layerName, points: [{ x: 1, y: 1 }] }],
    ["draw_line", { layerName, x1: 0, y1: 0, x2: 9, y2: 0, color: GREEN }],
    ["draw_rectangle", { layerName, x: 0, y: 0, width: 4, height: 4, color: GREEN }],
    ["draw_ellipse", { layerName, x: 0, y: 0, width: 4, height: 4, color: GREEN }],
    ["flood_fill", { layerName, x: 1, y: 1, color: GREEN }],
    ["replace_color", { layerName, fromColor: RED, toColor: GREEN }],
    ["batch_animation_edits", { operations: [{ op: "set_pixels", layerName, pixels: [{ x: 1, y: 1, color: GREEN }] }] }],
    ["batch_animation_edits", { operations: [{ op: "erase_pixels", layerName, points: [{ x: 1, y: 1 }] }] }],
  ];

  it("pixel tools refuse a tilemap layer and leave the map intact", async () => {
    await editor.ok("create_tileset", { name: "Ground", tileWidth: 8, tileHeight: 8, tileCount: 3 });
    await editor.ok("set_tile_pixels", { tilesetIndex: 0, tileIndex: 1, pixels: [{ x: 1, y: 1, color: RED }] });
    await editor.ok("create_tilemap_layer", { name: "Map", tilesetIndex: 0 });
    await editor.ok("set_tiles", { layerName: "Map", tiles: [{ x: 0, y: 0, tileIndex: 1 }, { x: 1, y: 1, tileIndex: 1 }] });
    const before = await editor.onDisk();
    const history = await editor.history();
    for (const [tool, args] of paintingTools("Map")) {
      const refused = await editor.call(tool, args);
      expect(refused.json.code, tool).toBe("TILEMAP_LAYER");
      expect(refused.text, tool).toContain("set_tiles");
    }
    expect((await editor.onDisk()).layers).toEqual(before.layers);
    expect(await editor.history()).toEqual(history);
  });

  it("reads a tilemap layer as the pixels it shows, in every orientation", async () => {
    await editor.ok("create_tileset", { name: "Ground", tileWidth: 4, tileHeight: 4, tileCount: 2 });
    await editor.ok("set_tile_pixels", { tilesetIndex: 0, tileIndex: 1, pixels: [{ x: 0, y: 0, color: RED }, { x: 1, y: 0, color: GREEN }, { x: 0, y: 3, color: BLUE }] });
    await editor.ok("create_tilemap_layer", { name: "Map", tilesetIndex: 0 });
    await editor.ok("set_tiles", { layerName: "Map", tiles: Array.from({ length: 8 }, (_, flags) => ({
      x: flags % 4, y: flags >> 2, tileIndex: 1, xFlip: (flags & 1) !== 0, yFlip: (flags & 2) !== 0, diagonalFlip: (flags & 4) !== 0,
    })) });
    const composite = JSON.parse(await editor.lua(`local image=Image(app.sprite.spec) image:drawSprite(app.sprite,1) local rows={}
      for y=0,15 do local row={} for x=0,15 do local p=image:getPixel(x,y) row[#row+1]=string.format('"#%02X%02X%02X%02X"',app.pixelColor.rgbaR(p),app.pixelColor.rgbaG(p),app.pixelColor.rgbaB(p),app.pixelColor.rgbaA(p)) end
      rows[#rows+1]="["..table.concat(row,",").."]" end return "["..table.concat(rows,",").."]"`));
    expect(composite.flat().filter((color: string) => color === RED)).toHaveLength(8);
    expect((await editor.ok("get_pixel_grid", { layerName: "Map", format: "hex" })).grid).toEqual(composite);
    const image = PNG.sync.read(Buffer.from((await editor.call("get_canvas", { layerName: "Map", checkerboard: false, scale: 1 })).images[0].data, "base64"));
    const shown = Array.from({ length: 16 }, (_, y) => Array.from({ length: 16 }, (__, x) => `#${image.data.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4).toString("hex").toUpperCase()}`));
    expect(shown).toEqual(composite);
  });

  it("a locked layer or group protects everything below it", async () => {
    await editor.ok("create_group", { name: "Outer" });
    await editor.ok("create_group", { name: "Inner", parentGroup: "Outer" });
    await editor.ok("create_layer", { name: "Art", parentGroup: "Inner" });
    await editor.ok("create_layer", { name: "Free" });
    for (const layerName of ["Art", "Free"]) await editor.ok("set_pixel", { layerName, x: 1, y: 1, color: RED });
    const structural: Array<[string, Record<string, unknown>]> = [
      ["create_cel", { layerName: "Art", frameNumber: 2 }], ["delete_cel", { layerName: "Art", frameNumber: 1, confirm: true }],
      ["set_cel_position", { layerName: "Art", frameNumber: 1, dx: 1 }], ["set_cel_opacity", { layerName: "Art", frameNumber: 1, opacity: 9 }],
      ["copy_cel", { sourceLayerName: "Free", sourceFrame: 1, targetLayerName: "Art", targetFrame: 2 }],
      ["move_cel", { sourceLayerName: "Art", sourceFrame: 1, targetLayerName: "Art", targetFrame: 2 }],
      ["delete_layer", { name: "Art", confirm: true }],
    ];
    await editor.ok("create_frame", {});
    for (const locked of ["Art", "Inner", "Outer"]) {
      await editor.lua(`local function find(c) for _,l in ipairs(c.layers) do if l.name=="${locked}" then return l end if l.isGroup then local f=find(l) if f then return f end end end end find(app.sprite).isEditable=false`);
      const before = await editor.sprite();
      for (const [tool, args] of [...paintingTools("Art"), ...structural]) {
        const refused = await editor.call(tool, args);
        expect(refused.json.code, `${tool} with ${locked} locked`).toBe("LAYER_LOCKED");
        expect(refused.text).toContain(locked);
      }
      expect((await editor.sprite()).layers).toEqual(before.layers);
      await editor.lua(`local function open(c) for _,l in ipairs(c.layers) do l.isEditable=true if l.isGroup then open(l) end end end open(app.sprite)`);
    }
    await editor.ok("set_pixel", { layerName: "Art", x: 2, y: 2, color: GREEN });
  });

  it("a locked layer survives when its group is deleted or the sprite is flattened", async () => {
    await editor.ok("create_group", { name: "Outer" });
    await editor.ok("create_group", { name: "Inner", parentGroup: "Outer" });
    await editor.ok("create_layer", { name: "Art", parentGroup: "Inner" });
    await editor.ok("set_pixel", { layerName: "Art", x: 1, y: 1, color: RED });
    await editor.lua('app.layer.isEditable=false assert(app.layer.name=="Art")');
    const before = await editor.sprite();
    for (const [tool, args] of [["delete_layer", { name: "Outer", confirm: true }], ["delete_layer", { name: "Inner", confirm: true }], ["flatten_layers", { confirm: true }]] as const) {
      const refused = await editor.call(tool, args);
      expect(refused.json.code, tool).toBe("LAYER_LOCKED");
      expect(refused.text, tool).toContain("Art");
    }
    expect((await editor.sprite()).layers).toEqual(before.layers);
    await editor.lua("app.layer.isEditable=true");
    await editor.ok("delete_layer", { name: "Outer", confirm: true });
  });

  it("thousands of approximated colors stay fast and are summarized", async () => {
    await editor.ok("new_sprite", { width: 200, height: 100, colorMode: "indexed" });
    const pixels = Array.from({ length: 20_000 }, (_, index) => ({ x: index % 200, y: Math.floor(index / 200), color: `#${(index * 800 + 1).toString(16).padStart(6, "0")}` }));
    const result = await editor.call("set_pixels", { pixels });
    expect(result.isError, result.text.slice(0, 300)).toBe(false);
    expect(result.ms).toBeLessThan(10_000 * SLACK);
    expect(result.json.approximatedColors).toHaveLength(32);
    expect(result.json.approximatedColorCount).toBeGreaterThan(19_000);
  });

  it("an error of the editor itself arrives as its message, without the stack", async () => {
    await editor.lua(`local layer=app.sprite:newLayer() app.sprite:deleteLayer(layer)
      RealRectangle=Rectangle Rectangle=function() return layer.name end return ''`);
    const refused = await editor.call("draw_rectangle", { x: 1, y: 1, width: 2, height: 2, color: RED });
    await editor.lua("Rectangle=RealRectangle RealRectangle=nil return ''");
    expect(refused.json.error).toContain("deleted 'Layer'");
    expect(refused.json.error).not.toMatch(/traceback|\.lua|\n/);
  });

  it("merging a layer by name merges that layer, not the active one", async () => {
    for (const [x, name] of ["A", "B", "C"].entries()) {
      await editor.ok("create_layer", { name });
      await editor.ok("set_pixel", { layerName: name, x, y: 0, color: RED });
    }
    await editor.ok("select_layer", { name: "C" });
    await editor.ok("merge_down_layer", { name: "B", confirm: true });
    const sprite = await editor.onDisk();
    expect(sprite.layers.map((layer) => layer.name), "another layer was merged").toEqual(["Layer 1", "A", "C"]);
    expect(celPixels(sprite, "A")).toEqual({ "0,0": RED, "1,0": RED });
  });

  it("an animation preview at 8 fps opens no window and keeps the document active", async () => {
    await editor.ok("create_frame", { duration: 125 });
    await editor.ok("set_frame_duration", { frameNumber: 1, durationMs: 125 });
    await editor.ok("create_tag", { name: "walk", fromFrame: 1, toFrame: 2 });
    const name = await editor.lua("return tostring(app.sprite.id)");
    const preview = editor.call("render_animation_preview", { tagName: "walk" });
    await sleep(500);
    expect(await editor.lua("return tostring(app.sprite.id)"), "another document became active").toBe(name);
    expect((await preview).isError).toBe(false);
  });

  it("a GIF at any frame rate opens no window, and the next pixel lands in the same sprite", async () => {
    await editor.ok("create_frame", {});
    await editor.ok("create_frame", {});
    const before = await editor.lua("return app.sprite.id .. ' ' .. #app.sprites");
    for (const [index, fps] of [6, 8, 12, 15, 24, 60].entries()) {
      const durationMs = Math.round(1000 / fps);
      for (const frameNumber of [1, 2, 3]) await editor.ok("set_frame_duration", { frameNumber, durationMs });
      const outputPath = path.join(editor.workspace, `${fps}.gif`);
      const [preview, exported] = [await editor.ok("render_animation_preview", { includeGif: true }), await editor.ok("export_animation", { format: "gif", outputPath })];
      const delays = gifDelays(fs.readFileSync(outputPath));
      expect(delays, `${fps} fps`).toEqual(exported.gifDurationsMs);
      expect(preview.gif.timingAdjusted ?? {}).toEqual(exported.timingAdjusted ?? {});
      if (fps < 50) expect(Math.abs(delays.reduce((sum, delay) => sum + delay, 0) - 3 * durationMs), `${fps} fps`).toBeLessThanOrEqual(5);
      expect(await editor.lua("return app.sprite.id .. ' ' .. #app.sprites"), `${fps} fps`).toBe(before);
      await editor.ok("set_pixel", { x: index, y: 0, color: RED, frameNumber: 1 });
    }
    const sprite = await editor.onDisk();
    expect(Object.keys(celPixels(sprite, "Layer 1"))).toEqual(["0,0", "1,0", "2,0", "3,0", "4,0", "5,0"]);
    expect(sprite.durations).toEqual([17, 17, 17]);
  });

  it("a huge shape is clipped to the canvas without holding the editor", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [
      ["draw_line", { x1: 0, y1: 0, x2: 1_000_000, y2: 5 }], ["draw_rectangle", { x: 0, y: 0, width: 4000, height: 4000, filled: true }],
      ["draw_ellipse", { x: 0, y: 0, width: 6000, height: 6000 }], ["draw_ellipse", { x: -10, y: -10, width: 1_000_000, height: 1_000_000, filled: true }],
    ];
    for (const [name, shape] of calls) {
      const result = await editor.call(name, { ...shape, color: RED });
      expect(result.isError, `${name}: ${result.text}`).toBe(false);
      expect(result.ms, name).toBeLessThan(500 * SLACK);
    }
    expect((await editor.call("draw_line", { x1: 0, y1: 0, x2: 9_000_000_000_000_000, y2: 0, color: RED })).isError).toBe(true);
  });

  describe.skipIf(!canMount)("on a disk that refuses the file", () => {
    let folder: string;
    let unmount: () => void;
    const file = (name: string) => path.join(folder, name);
    const outputs: Array<[string, string, Record<string, unknown>]> = [
      ["save_sprite_as", "art.aseprite", { filePath: "" }], ["export_png", "art.png", { outputPath: "", scale: 4 }],
      ["export_sprite_sheet", "sheet.png", { outputPath: "", scale: 4 }], ["export_animation", "art.gif", { format: "gif", outputPath: "", scale: 4 }],
    ];
    const write = (tool: string, name: string, args: Record<string, unknown>, overwrite = false) =>
      editor.call(tool, { ...args, ["filePath" in args ? "filePath" : "outputPath"]: file(name), overwrite });
    beforeEach(() => {
      folder = path.join(editor.workspace, `disk-${Date.now()}`);
      unmount = mountSmallDisk(folder, 64);
    });
    afterEach(() => unmount());

    it.each(outputs)("%s to a read-only folder is an error, and the sprite stays unsaved", async (tool, name, args) => {
      remountReadOnly(folder);
      await editor.ok("set_pixel", { x: 1, y: 1, color: BLUE });
      const result = await write(tool, name, args);
      expect(result.json).toMatchObject({ success: false, code: "NOT_WRITABLE" });
      expect((await editor.sprite()).isModified).toBe(true);
    });

    it.each(outputs)("%s without disk space keeps the previous file, byte by byte", async (tool, name, args) => {
      await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
      expect((await write(tool, name, args)).isError).toBe(false);
      const original = fs.readFileSync(file(name));
      await editor.ok("resize_canvas", { width: 256, height: 256 });
      await editor.ok("set_pixels", { pixels: noise });
      // Room for part of the file, and then for none of it.
      const space = 64 * 1024 - 4096 - Math.ceil(original.length / 4096) * 4096;
      for (const free of ["part", "none"]) {
        try { fs.writeFileSync(file("filler"), Buffer.alloc(free === "none" ? 64 * 1024 : space - 4096)); } catch { /* The disk is full, as wanted. */ }
        const result = await write(tool, name, args, true);
        expect(result.json, free).toMatchObject({ success: false, code: "WRITE_INCOMPLETE" });
        expect(fs.readFileSync(file(name)).equals(original), free).toBe(true);
        expect((await editor.sprite()).isModified, free).toBe(true);
        expect(fs.readdirSync(folder).filter((entry) => entry.startsWith(".")), "a temporary file was left behind").toEqual([]);
      }
    });
  });

  it.each<[string, string, Record<string, unknown>]>([
    ["two layers", "create_layer", { name: "Top" }], ["two frames", "create_frame", {}], ["a tag", "create_tag", { name: "one", fromFrame: 1, toFrame: 1 }],
  ])("saving %s as PNG is refused without opening a window", async (_what, tool, args) => {
    await editor.ok(tool, args);
    const refused = await editor.call("save_sprite_as", { filePath: path.join(editor.workspace, "flat.png") });
    expect(refused.json).toMatchObject({ success: false, code: "FORMAT_LOSES_DATA" });
    expect(refused.json.error).toContain("export_png");
    expect(refused.ms).toBeLessThan(1000 * SLACK);
  });

  it("opening a numbered image asks nothing, and the sequence is an explicit choice", async () => {
    for (const number of [1, 2, 3]) await editor.ok("export_png", { outputPath: path.join(editor.workspace, `walk${number}.png`), overwrite: true });
    const first = path.join(editor.workspace, "walk1.png");
    expect(await editor.ok("open_sprite", { filePath: first })).toMatchObject({ filename: first, frames: 1 });
    expect(await editor.ok("open_sprite", { filePath: first, asAnimation: true })).toMatchObject({ filename: first, frames: 3 });
    fs.writeFileSync(path.join(editor.workspace, "broken.png"), "not an image");
    const active = (await editor.sprite()).filename;
    expect((await editor.call("open_sprite", { filePath: path.join(editor.workspace, "broken.png") })).json).toMatchObject({ code: "OPEN_FAILED" });
    expect((await editor.sprite()).filename).toBe(active);
  });

  it("names that are not UTF-8, as other programs may write, do not end the connection", async () => {
    await editor.lua(`app.sprite.layers[1].name = "Fran\\xe7a \\xff" app.sprite:newTag(1, 1).name = "\\xc3" return ""`);
    expect((await editor.ok("aseprite_status")).activeLayer).toBe("Fran\uFFFDa \uFFFD");
    const { layers } = await editor.ok("list_layers");
    await editor.ok("set_pixel", { x: 1, y: 1, color: RED, layerName: layers[0].layerId });
    expect((await editor.ok("list_tags")).tags[0].name).toBe("\uFFFD");
    await editor.ok("rename_layer", { oldName: layers[0].layerId, newName: "Layer 1" });
  });

  it("a damaged sprite is refused before the editor opens a window about it", async () => {
    const [whole, cut] = ["whole.aseprite", "cut.aseprite"].map((name) => path.join(editor.workspace, name));
    await editor.lua(`app.sprite:saveCopyAs(${JSON.stringify(whole)}) return ""`);
    fs.writeFileSync(cut, fs.readFileSync(whole).subarray(0, -40));
    const refused = await editor.call("open_sprite", { filePath: cut });
    expect(refused.json.error).toContain("damaged");
    expect(refused.ms).toBeLessThan(1000 * SLACK);
    expect(await editor.ok("open_sprite", { filePath: whole })).toMatchObject({ filename: whole });
  });

  it("a new sprite explains how to be saved, and one opened through a link saves its real file", async () => {
    expect((await editor.call("save_sprite")).json.error).toMatch(/never saved.*save_project/);
    const file = path.join(editor.workspace, "linked.aseprite");
    await editor.ok("save_sprite_as", { filePath: file });
    const link = path.join(editor.workspace, "shortcut.aseprite");
    fs.symlinkSync(file, link);
    await editor.lua(`app.open(${JSON.stringify(link)}) return ""`);
    await editor.ok("set_pixel", { x: 3, y: 3, color: RED });
    await editor.ok("save_sprite");
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(celPixels(editor.readFile(file), "Layer 1")).toEqual({ "3,3": RED });
    fs.rmSync(file);
    fs.rmSync(link);
    await editor.ok("save_sprite_as", { filePath: file });
    fs.rmSync(file);
    await editor.ok("save_sprite");
    expect(fs.existsSync(file)).toBe(true);
  });

  it("saving marks the sprite as saved, keeps its history and leaves only the file", async () => {
    const folder = path.join(editor.workspace, "saving");
    fs.mkdirSync(folder);
    const file = path.join(folder, "art.aseprite");
    await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
    const history = await editor.history();
    expect(await editor.ok("save_sprite_as", { filePath: file })).toMatchObject({ filename: file, isModified: false, sizeBytes: fs.statSync(file).size });
    expect((await editor.sprite())).toMatchObject({ filename: file, isModified: false });
    expect(await editor.history()).toEqual(history);
    fs.chmodSync(file, 0o640);
    await editor.ok("set_pixel", { x: 2, y: 1, color: GREEN });
    expect(await editor.ok("save_sprite")).toMatchObject({ filename: file, isModified: false });
    expect(fs.statSync(file).mode & 0o777, "the permissions of the file changed").toBe(process.platform === "win32" ? 0o666 : 0o640);
    expect(celPixels(editor.readFile(file), "Layer 1")).toEqual({ "1,1": RED, "2,1": GREEN });
    expect(fs.readdirSync(folder)).toEqual(["art.aseprite"]);
  });

  it.skipIf(process.platform === "win32")("writes a file with the longest name that the disk allows, and refuses a longer one", async () => {
    const folder = path.join(editor.workspace, "long-names");
    fs.mkdirSync(folder);
    for (const length of [240, 255]) {
      const name = (extension: string) => "n".repeat(length - extension.length) + extension;
      await editor.ok("export_png", { outputPath: path.join(folder, name(".png")) });
      await editor.ok("save_sprite_as", { filePath: path.join(folder, name(".aseprite")) });
      expect(fs.readdirSync(folder).sort()).toEqual([name(".aseprite"), name(".png")].sort());
      fs.rmSync(folder, { recursive: true });
      fs.mkdirSync(folder);
    }
    const tooLong = await editor.call("export_png", { outputPath: path.join(folder, `${"n".repeat(252)}.png`) });
    expect(tooLong.isError).toBe(true);
    expect(fs.readdirSync(folder)).toEqual([]);
    await editor.ok("aseprite_status");
  });
});

describe.skipIf(!hasRealEditor)("editor survival", () => {
  const LINE = { x1: 0, y1: 0, x2: 5, y2: 5, color: RED };
  const cases: Array<[string, string, (editor: RealEditor) => Promise<void>]> = [
    ["the only layer", "Layer 1", async () => undefined],
    ["the group that holds every layer", "All", async (editor) => {
      await editor.ok("create_group", { name: "All" });
      await editor.ok("move_layer_to_group", { name: "Layer 1", parentGroup: "All" });
      await editor.ok("select_layer", { name: "Layer 1" });
    }],
    ["the outer group of nested groups", "Outer", async (editor) => {
      await editor.ok("create_group", { name: "Outer" });
      await editor.ok("create_group", { name: "Inner", parentGroup: "Outer" });
      await editor.ok("move_layer_to_group", { name: "Layer 1", parentGroup: "Inner" });
      await editor.ok("create_group", { name: "Empty" });
      await editor.ok("select_layer", { name: "Layer 1" });
    }],
  ];
  it.each(cases)("refuses to delete %s and keeps painting", async (_, name, prepare) => {
    const editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_INTERVAL: "0" } });
    try {
      await editor.ok("new_sprite", { width: 8, height: 8 });
      await prepare(editor);
      const layers = (await editor.sprite()).layers.map((layer) => layer.path);
      const removed = await editor.call("delete_layer", { name, confirm: true });
      await sleep(300);
      expect(removed.json.code).toBe("CANNOT_DELETE_LAST_LAYER");
      expect((await editor.sprite()).layers.map((layer) => layer.path)).toEqual(layers);
      await editor.ok("draw_line", LINE);
      expect(editor.isAlive).toBe(true);
    } finally { await editor.stop(); }
  });

  it("answers with an error on a sprite that lost every layer by other means", async () => {
    const editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_INTERVAL: "0" } });
    try {
      await editor.ok("new_sprite", { width: 8, height: 8 });
      await editor.lua("app.sprite:deleteLayer(app.sprite.layers[1])");
      expect((await editor.ok("aseprite_status")).activeLayer).toBe("");
      for (const [tool, args] of [["draw_line", LINE], ["set_pixel", { x: 1, y: 1, color: RED }], ["get_pixel_grid", {}]] as const) {
        const refused = await editor.call(tool, args);
        expect(refused.isError, tool).toBe(true);
        expect(refused.json.code).toBe("NO_LAYER");
      }
      expect(editor.isAlive).toBe(true);
    } finally { await editor.stop(); }
  });
});
