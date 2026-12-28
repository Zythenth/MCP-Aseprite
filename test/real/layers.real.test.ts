import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { BridgeError } from "../../src/bridge/protocol.js";
import { SharedBridgeClient } from "../../src/bridge/sharedClient.js";
import { BridgeState } from "../../src/bridge/state.js";
import { celPixels, hasRealEditor, RealEditor } from "./harness/editor.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { SharedBridgeClient } from "../../src/bridge/sharedClient.js";
import { BridgeState } from "../../src/bridge/state.js";

async function linkableCel(editor: RealEditor): Promise<void> {
  await editor.ok("new_sprite", { width: 8, height: 8 });
  await editor.ok("set_pixel", { x: 1, y: 1, color: "#FF0000FF" });
  await editor.ok("create_frame", {});
}

describe.skipIf(!hasRealEditor)("layers and frames in the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_INTERVAL: "0" } }); });
  afterAll(async () => { await editor?.stop(); });

  it("lists layers of a plain sprite, a group and nested groups", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    const plain = await editor.ok("list_layers");
    expect(plain.layers.map((l: any) => [l.name, l.parent])).toEqual([["Layer 1", null]]);

    await editor.ok("create_group", { name: "Body" });
    await editor.ok("create_group", { name: "Arms", parentGroup: "Body" });
    await editor.ok("create_layer", { name: "Hand", parentGroup: "Arms" });
    const nested = await editor.ok("list_layers");
    expect(nested.layers.map((l: any) => [l.name, l.parent])).toEqual([
      ["Layer 1", null], ["Body", null], ["Arms", "Body"], ["Hand", "Arms"],
    ]);
  });

  it("links a cel to another frame while the timeline is open", async () => {
    await linkableCel(editor);
    await editor.lua("app.command.Timeline{open=true} return ''");
    await editor.ok("link_cel", { sourceFrame: 1, targetFrame: 2 });
    await editor.ok("set_pixel", { frameNumber: 2, x: 3, y: 3, color: "#00FF00FF" });
    expect(celPixels(await editor.onDisk(), "Layer 1")).toEqual({ "1,1": "#FF0000FF", "3,3": "#00FF00FF" });
  });

  it("a linked cel says which other frames change, and stops after unlink_cel", async () => {
    await linkableCel(editor);
    await editor.lua("app.command.Timeline{open=true} return ''");
    await editor.ok("select_frame", { frameNumber: 2 });
    expect(await editor.ok("link_cel", { sourceFrame: 1, targetFrame: 2 }), "the user stays on the same frame").not.toHaveProperty("activeFrame");
    await editor.ok("set_cel_opacity", { frameNumber: 1, opacity: 90 });
    await editor.lua(`local cel=app.sprite.layers[1]:cel(2) cel.properties.a=5 cel.properties("someone/else").b=6 cel.data="note" return ''`);
    expect(await editor.ok("set_pixel", { frameNumber: 2, x: 3, y: 3, color: "#00FF00FF" })).toMatchObject({ frameNumber: 2, alsoChangedFrames: [1] });
    const unlinked = await editor.ok("unlink_cel", { frameNumber: 2 });
    expect(unlinked).toMatchObject({ linked: false, frameNumber: 2 });
    expect(unlinked).not.toHaveProperty("alsoChangedFrames");
    expect(await editor.ok("set_pixel", { frameNumber: 2, x: 4, y: 4, color: "#00FF00FF" })).not.toHaveProperty("alsoChangedFrames");
    expect(await editor.lua(`local cel=app.sprite.layers[1]:cel(2) return cel.properties.a..cel.properties("someone/else").b..cel.data..app.frame.frameNumber`), "nothing of the cel is lost").toBe("56note2");
    const saved = await editor.onDisk();
    expect(celPixels(saved, "Layer 1", 1)).toEqual({ "1,1": "#FF0000FF", "3,3": "#00FF00FF" });
    expect(celPixels(saved, "Layer 1", 2)).toEqual({ "1,1": "#FF0000FF", "3,3": "#00FF00FF", "4,4": "#00FF00FF" });
    expect((await editor.ok("get_cel", { frameNumber: 2 })).cel).toMatchObject({ opacity: 90, isLinked: false });
    await editor.ok("undo");
    await editor.ok("undo");
    expect((await editor.ok("get_cel", { frameNumber: 2 })).cel.linkedFrames).toEqual([1]);
  });

  it("a cel can be linked to an earlier frame, with its links and all that it has", async () => {
    await linkableCel(editor);
    await editor.ok("create_frame");
    await editor.ok("link_cel", { sourceFrame: 1, targetFrame: 3 });
    await editor.ok("unlink_cel", { frameNumber: 1 });
    await editor.ok("link_cel", { sourceFrame: 3, targetFrame: 2 });
    await editor.ok("set_pixel", { frameNumber: 1, x: 5, y: 5, color: "#00FF00FF" });
    await editor.lua(`local cel=app.sprite.layers[1]:cel(3) cel.properties("someone/else").b=6 cel.data="note" return ''`);
    expect(await editor.ok("link_cel", { sourceFrame: 3, targetFrame: 1, replaceExisting: true })).toMatchObject({ linked: true, targetFrame: 1 });
    expect((await editor.ok("get_cel", { frameNumber: 3 })).cel.linkedFrames).toEqual([1, 2]);
    expect(await editor.lua(`local cel=app.sprite.layers[1]:cel(1) return cel.properties("someone/else").b..cel.data`)).toBe("6note");
    expect(celPixels(await editor.onDisk(), "Layer 1", 1)).toEqual({ "1,1": "#FF0000FF" });
  });

  const link = { sourceLayerName: "Background", targetLayerName: "Background", replaceExisting: true };
  // Four frames of the Background, 1 to 4, each with its art and its note. The second and the third are linked.
  it.each([
    ["unlink_cel", { layerName: "Background", frameNumber: 2 }, "1a 2b 2b 4d"],
    ["link_cel", { ...link, sourceFrame: 1, targetFrame: 2 }, "1a 1a 2b 4d"],
    ["link_cel", { ...link, sourceFrame: 4, targetFrame: 2 }, "1a 4d 2b 4d"],
    ["delete_cel", { layerName: "Background", frameNumber: 2, confirm: true }, "1a 0 2b 4d"],
    ["copy_cel", { ...link, sourceFrame: 1, targetFrame: 2 }, "1a 1a 2b 4d"],
    ["move_cel", { ...link, sourceFrame: 2, targetFrame: 1 }, "2b 0 2b 4d"],
    ["move_cel", { ...link, sourceFrame: 4, targetFrame: 3 }, "1a 2b 4d 0"],
    ["move_frame", { fromFrame: 1, toFrame: 3 }, "2b 2b 1a 4d"],
    ["move_frame", { fromFrame: 3, toFrame: 1 }, "2b 1a 2b 4d"],
    ["duplicate_frame", { frameNumber: 2 }, "1a 2b 2b 2b 4d"],
    ["create_frame", { copyFrom: 3 }, "1a 2b 2b 4d 2b"],
    ["delete_frame", { frameNumber: 2, confirm: true }, "1a 2b 4d"],
  ])("on the Background, %s %o changes that frame only", async (command, params, expected) => {
    await editor.ok("new_sprite", { width: 4, height: 4 });
    await editor.lua(`local s=app.sprite app.bgColor=Color(0,0,0) app.layer=s.layers[1] app.command.BackgroundFromLayer()
      for f=1,4 do if f>1 then s:newEmptyFrame(f) end local c=s.layers[1]:cel(f) local i=c.image:clone() i:drawPixel(1,1,app.pixelColor.rgba(f,0,0)) c.image=i
        c.data=("abcd"):sub(f,f) c.properties.own=c.data c.color=Color(f,0,0) end return ''`);
    await editor.ok("aseprite_status");
    await editor.ok("link_cel", { ...link, sourceFrame: 2, targetFrame: 3 });
    const read = () => editor.lua(`local s,o=app.sprite,{} local l=s.layers[1] assert(#l.cels==#s.frames) for f=1,#s.frames do local c=l:cel(f)
      assert(c.data==(c.properties.own or "")) assert(c.data=="" or c.color.red==(" abcd"):find(c.data)-1)
      o[f]=app.pixelColor.rgbaR(c.image:getPixel(1,1))..c.data assert(app.pixelColor.rgbaA(c.image:getPixel(0,0))==255) end return table.concat(o," ")`);
    const before = await read();
    expect(before).toBe("1a 2b 2b 4d");
    if (command === "create_frame") {
      // Only the tools that build animations ask for a copy.
      const { documentId: id, revision } = await editor.ok("aseprite_status");
      const dispatcher = new CommandDispatcher();
      const peer = new SharedBridgeClient(dispatcher, new BridgeState(), { host: "127.0.0.1", port: editor.port, token: editor.token, access: editor.access });
      await peer.connect();
      await dispatcher.send(command, params, 5_000, { document: { id, revision } });
      await peer.close();
    } else await editor.ok(command, params);
    expect(await read()).toBe(expected);
    await editor.ok("undo", { includeOthers: true });
    expect(await read()).toBe(before);
    await editor.ok("redo", { includeOthers: true });
    expect(await read()).toBe(expected);
  });

  // The editor itself crashes when it undoes these, one after the other.
  it.each([
    ["with a continuous Background", true, [
      ["link_cel", { ...link, sourceLayerName: "Top", targetLayerName: "Top", sourceFrame: 4, targetFrame: 3 }], ["link_cel", { ...link, sourceFrame: 5, targetFrame: 4 }],
      ["duplicate_frame", { frameNumber: 5 }], ["link_cel", { ...link, sourceFrame: 6, targetFrame: 2 }],
    ]],
    ["with a linked frame that goes away", false, [
      ["link_cel", { ...link, sourceFrame: 2, targetFrame: 5 }], ["delete_frame", { frameNumber: 2, confirm: true }], ["link_cel", { ...link, sourceFrame: 1, targetFrame: 4 }],
    ]],
    ["with a frame that moves among linked ones", true, [
      ["link_cel", { ...link, sourceFrame: 2, targetFrame: 5 }], ["move_frame", { fromFrame: 5, toFrame: 1 }], ["link_cel", { ...link, sourceFrame: 3, targetFrame: 4 }], ["delete_frame", { frameNumber: 3, confirm: true }],
    ]],
  ] as Array<[string, boolean, Array<[string, Record<string, unknown>]>]>)("linking and deleting can be undone and done again %s", async (_, continuous, steps) => {
    await editor.ok("new_sprite", { width: 4, height: 4 });
    await editor.lua(`local s=app.sprite app.layer=s.layers[1] app.command.BackgroundFromLayer() local top=s:newLayer() top.name="Top"
      for f=1,5 do if f>1 then s:newEmptyFrame(f) end for i,l in ipairs(s.layers) do local image=Image(4,4) image:clear(app.pixelColor.rgba(f*10,i*50,0,255)) if l:cel(f) then l:cel(f).image=image else s:newCel(l,f,image) end end end
      s.layers[1].isContinuous=${continuous} return ''`);
    await editor.ok("aseprite_status");
    const read = () => editor.lua(`local o={} for _,l in ipairs(app.sprite.layers) do o[#o+1]=l.name..tostring(l.isContinuous) for f=1,#app.sprite.frames do local c,first=l:cel(f) if c then
      for g=1,f do if not first and l:cel(g) and l:cel(g).image.id==c.image.id then first=g end end o[#o+1]=f..":"..app.pixelColor.rgbaR(c.image:getPixel(1,1)).."L"..first end end end return table.concat(o," ")`);
    const states = [await read()];
    for (const [command, params] of steps) {
      await editor.ok(command, params);
      states.push(await read());
    }
    for (let round = 0; round < 3; round++) {
      for (let step = states.length - 2; step >= 0; step--) {
        await editor.ok("undo");
        expect(await read(), `undone to ${step}`).toBe(states[step]);
      }
      for (let step = 1; step < states.length; step++) {
        await editor.ok("redo");
        expect(await read(), `done again to ${step}`).toBe(states[step]);
      }
    }
  });

  it("a small image copied to the Background is put over its color", async () => {
    await editor.ok("new_sprite", { width: 4, height: 4 });
    await editor.lua(`local s=app.sprite app.bgColor=Color(0,0,255) app.layer=s.layers[1] app.command.BackgroundFromLayer() return ''`);
    await editor.ok("aseprite_status");
    await editor.ok("create_layer", { name: "Top" });
    await editor.ok("set_pixel", { layerName: "Top", x: 2, y: 2, color: "#FF0000FF" });
    await editor.ok("copy_cel", { sourceLayerName: "Top", targetLayerName: "Background", sourceFrame: 1, targetFrame: 1, replaceExisting: true });
    const pixels = celPixels(await editor.onDisk(), "Background", 1);
    expect(Object.keys(pixels)).toHaveLength(16);
    expect([pixels["2,2"], pixels["0,0"]]).toEqual(["#FF0000FF", "#0000FFFF"]);
  });

  it("the identifier and the index of any reading lead to the same layer, with groups and repeated names", async () => {
    await editor.ok("new_sprite", { width: 16, height: 16 });
    await editor.ok("create_group", { name: "Body" });
    await editor.ok("create_layer", { name: "Ink", parentGroup: "Body" });
    await editor.ok("create_group", { name: "Body", parentGroup: "Body" });
    const repeated = await editor.ok("create_layer", { name: "Ink" });
    expect(repeated).toMatchObject({ layerId: expect.stringMatching(/^[0-9a-f-]{36}$/), warnings: [expect.stringContaining("also named 'Ink'")] });
    const group = (await editor.ok("list_layers")).layers.find((layer: any) => layer.name === "Body" && layer.parent === "Body");
    await editor.ok("create_layer", { name: "Deep", parentGroup: group.layerId });
    await editor.ok("rename_layer", { oldName: repeated.layerId, newName: "Layer 1" });

    const flat = (nodes: any[]): any[] => nodes.flatMap((node) => [node, ...flat(node.children ?? [])]);
    const list = (await editor.ok("list_layers")).layers;
    const tree = flat((await editor.ok("list_layer_tree")).layers);
    const animation = flat((await editor.ok("inspect_animation")).layers);
    const place = ({ layerId, name }: any) => ({ layerId, name });
    expect(tree.map(place)).toEqual(list.map(place));
    expect(animation.map(place)).toEqual(list.map(place));
    expect(list.map((layer: any) => layer.layerIndex)).toEqual(list.map((_: any, position: number) => position + 1));
    expect(tree.map(({ layerIndex, stackIndex }) => [layerIndex, stackIndex])).toEqual(list.map(({ layerIndex, stackIndex }: any) => [layerIndex, stackIndex]));
    const info = (await editor.ok("get_sprite_info")).layers;
    for (const layer of info) expect(list[layer.layerIndex - 1]).toMatchObject(place(layer));

    const images = list.filter((layer: any) => !layer.isGroup);
    expect(new Set(images.map((layer: any) => layer.name)).size, "some names repeat").toBeLessThan(images.length);
    for (const { layerId, layerIndex } of images) {
      const color = `#0000${(layerIndex * 16).toString(16)}FF`.toUpperCase();
      await editor.ok("set_pixel", { layerName: layerId, x: layerIndex, y: 0, color });
      await editor.ok("draw_line", { layerIndex, x1: layerIndex, y1: 1, x2: layerIndex, y2: 1, color });
      await editor.ok("batch_animation_edits", { operations: [{ op: "set_pixels", layerName: layerId, pixels: [{ x: layerIndex, y: 2, color }] }] });
      const { grid } = await editor.ok("get_pixel_grid", { layerName: layerId, format: "hex" });
      expect(grid.slice(0, 3).map((row: string[]) => row.map((pixel, x) => pixel === "#00000000" ? null : [x, pixel]).filter(Boolean))).toEqual(Array(3).fill([[layerIndex, color]]));
    }

    const shared = images.filter((layer: any) => layer.name === "Layer 1");
    const ambiguous = (await editor.call("set_pixel", { layerName: "Layer 1", x: 0, y: 9, color: "#FF0000FF" })).json;
    expect(ambiguous.code).toBe("AMBIGUOUS_LAYER");
    for (const { layerId } of shared) expect(ambiguous.error).toContain(layerId);
    expect(await editor.ok("select_layer", { layerName: shared[0].layerId })).toMatchObject({ activeLayer: "Layer 1" });
    expect((await editor.ok("aseprite_status")).activeLayerId).toBe(shared[0].layerId);
    expect(await editor.ok("set_pixel", { x: 0, y: 9, color: "#FF0000FF" }), "the name is not enough to tell").toMatchObject({ layer: "Layer 1", layerId: shared[0].layerId });
    expect(await editor.ok("move_layer", { layerName: shared[1].layerId, targetIndex: 1 })).toMatchObject({ targetIndex: 1 });
    await editor.ok("export_sprite_sheet", { outputPath: path.join(editor.workspace, "one.png"), layerNames: [shared[1].layerId] });
    await editor.ok("delete_layer", { layerName: shared[1].layerId, confirm: true });
    expect((await editor.ok("undo")).success).toBe(true);
    expect((await editor.ok("list_layers")).layers[0].layerId, "the identifier survives undo").toBe(shared[1].layerId);
    expect((await editor.call("set_pixel", { layerIndex: 0, x: 0, y: 0, color: "#FF0000FF" })).isError).toBe(true);
  });

  it("links a cel while the timeline is closed, and leaves it closed", async () => {
    await linkableCel(editor);
    await editor.lua("app.command.Timeline{close=true} return ''");
    await editor.ok("link_cel", { sourceFrame: 1, targetFrame: 2 });
    expect(await editor.lua("return app.sprite.layers[1]:cel(1).image.id == app.sprite.layers[1]:cel(2).image.id")).toBe("true");
    expect(await editor.lua("local v = app.preferences.general.visible_timeline app.command.Timeline{open=true} return v")).toBe("false");
  });

  it("refuses to delete the last frame and keeps it", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    const refused = await editor.call("delete_frame", { frameNumber: 1, confirm: true });
    expect(refused.isError).toBe(true);
    expect(refused.json.code).toBe("CANNOT_DELETE_LAST_FRAME");
    expect((await editor.sprite()).durations).toHaveLength(1);
  });

  it("reports an error raised inside an edit without the path of the script", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    fs.writeFileSync(path.join(editor.workspace, "file"), "");
    const dispatcher = new CommandDispatcher();
    const peer = new SharedBridgeClient(dispatcher, new BridgeState(), { host: "127.0.0.1", port: editor.port, token: editor.token, access: editor.access });
    await peer.connect();
    try {
      // The preview runs in a protected call that raises the error again after cleaning up.
      const outputPath = path.join(editor.workspace, "file", "art.gif");
      const failure = await dispatcher.send("render_animation_gif", { frameNumbers: [1], outputPath }).catch((error) => error);
      expect(failure).toBeInstanceOf(BridgeError);
      expect(failure.message).not.toContain(".lua");
    } finally { await peer.close(); }
  });

  it("paints a thousand pixels in one call without holding the editor", async () => {
    await editor.ok("new_sprite", { width: 64, height: 64 });
    const pixels = Array.from({ length: 1000 }, (_, i) => ({ x: i % 64, y: i >> 6, color: "#336699FF" }));
    const result = await editor.call("set_pixels", { pixels });
    expect(result.json.pixelsModified).toBe(1000);
    expect(result.ms).toBeLessThan(250);
    expect((await editor.onDisk()).layers[0].cels[0].count).toBe(1000);
  });
});
