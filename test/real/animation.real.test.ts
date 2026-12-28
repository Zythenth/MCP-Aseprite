import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodePngBase64Sync } from "../../src/image/png.js";
import { celPixels, hasRealEditor, RealEditor } from "./harness/editor.js";

const RED = "#FF0000FF", BLUE = "#0000FFFF";

describe.skipIf(!hasRealEditor)("animation in the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_INTERVAL: "0" } }); });
  afterAll(async () => { await editor?.stop(); });

  it("a sprite with none, one or two of each thing can be inspected, shown and exported", async () => {
    await editor.ok("new_sprite", { width: 16, height: 16 });
    await editor.ok("set_pixel", { x: 3, y: 3, color: RED });
    for (let count = 0; count <= 2; count++) {
      if (count > 0) {
        await editor.ok("create_frame", {});
        await editor.ok("create_tag", { name: `tag ${count}`, fromFrame: count, toFrame: count });
        await editor.ok("create_slice", { name: `slice ${count}`, bounds: { x: 0, y: 0, width: 4, height: 4 } });
        await editor.ok("create_tileset", { name: `tiles ${count}`, tileWidth: 4, tileHeight: 4 });
      }
      for (const [tool, list] of [["list_tags", "tags"], ["list_slices", "slices"], ["list_tilesets", "tilesets"], ["inspect_animation", "tags"]]) {
        const { [list]: found } = await editor.ok(tool);
        expect(Array.isArray(found) && found.length, `${tool} with ${count}`).toBe(count);
      }
      expect((await editor.ok("list_frames")).frames).toHaveLength(count + 1);
      expect((await editor.call("render_animation_preview")).images).not.toHaveLength(0);
      expect((await editor.ok("analyze_animation_temporal")).playback.fromFrame).toBe(1);
      const exported = await editor.ok("export_engine_assets", { outputDirectory: editor.workspace, baseName: `art-${count}` });
      expect(exported.success).toBe(true);
      const resource = await editor.client.readResource({ uri: "aseprite://active-sprite/preview" });
      const [{ mimeType, blob }] = resource.contents as Array<{ mimeType: string; blob: string }>;
      expect(mimeType).toBe("image/png");
      expect(decodePngBase64Sync(blob)).toMatchObject({ width: 16, height: 16 });
    }
  });

  it("each answer about the timeline is what the file has", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    for (let x = 0; x < 6; x++) {
      if (x > 0) await editor.ok("create_frame", {});
      await editor.ok("set_pixel", { frameNumber: x + 1, x, y: 0, color: RED });
    }
    await editor.ok("create_tag", { name: "walk", fromFrame: 1, toFrame: 2 });
    await editor.ok("select_frame", { frameNumber: 3 });
    const moved = await editor.ok("move_frame", { fromFrame: 1, toFrame: 5 });
    expect(moved).toMatchObject({ changedTags: [{ name: "walk", fromFrame: 1, toFrame: 2, entered: 2, left: 5 }] });
    expect(moved.warnings.join()).toContain("update_tag");
    expect(await editor.lua("return tostring(app.frame.frameNumber)"), "the user looks at the same art").toBe("2");
    await editor.ok("set_frame_duration", { frameNumber: 2, durationMs: 65_535 });
    for (const durationMs of [0, 65_536, 100_000_000]) expect((await editor.call("set_frame_duration", { frameNumber: 2, durationMs })).isError).toBe(true);
    const file = await editor.onDisk();
    expect([1, 2, 3, 4, 5, 6].map((frame) => Object.keys(celPixels(file, "Layer 1", frame)).join())).toEqual(["1,0", "2,0", "3,0", "4,0", "0,0", "5,0"]);
    expect((await editor.ok("list_frames")).frames[1]).toEqual({ frameNumber: 2, durationMs: 65_535 });
  });

  it("a dither stays on the shape, or on one color of it", async () => {
    await editor.ok("new_sprite", { width: 16, height: 16 });
    await editor.ok("draw_rectangle", { x: 4, y: 4, width: 8, height: 8, color: RED, filled: true });
    await editor.ok("draw_rectangle", { x: 4, y: 4, width: 8, height: 2, color: BLUE, filled: true });
    const region = { x: 0, y: 0, width: 16, height: 16 };
    expect(await editor.ok("apply_ordered_dither", { region, colorA: RED, colorB: "#00FF00FF", over: RED })).toMatchObject({ pixelsModified: 24 });
    let pixels = celPixels(await editor.sprite(), "Layer 1");
    expect(Object.values(pixels).filter((color) => color === BLUE)).toHaveLength(16);
    await editor.ok("apply_ordered_dither", { region, colorA: "#111111FF", colorB: "#EEEEEEFF" });
    pixels = celPixels(await editor.sprite(), "Layer 1");
    expect(Object.keys(pixels)).toHaveLength(64);
    expect(new Set(Object.values(pixels))).toEqual(new Set(["#111111FF", "#EEEEEEFF"]));
    await editor.ok("create_layer", { name: "Empty" });
    const refused = await editor.call("apply_ordered_dither", { region, colorA: RED, colorB: BLUE, layerName: "Empty" });
    expect(refused.text).toContain("over: everything");
    expect(await editor.ok("apply_ordered_dither", { region, colorA: RED, colorB: BLUE, layerName: "Empty", over: "everything" })).toMatchObject({ pixelsModified: 256 });
  });

  it("a tween of one piece leaves the rest alone, and says when it opens holes", async () => {
    await editor.ok("new_sprite", { width: 24, height: 12 });
    await editor.ok("draw_rectangle", { x: 1, y: 2, width: 6, height: 8, color: RED, filled: true });
    await editor.ok("duplicate_frame", { frameNumber: 1 });
    for (const [frameNumber, x] of [[1, 9], [2, 19]]) await editor.ok("draw_rectangle", { frameNumber, x, y: 5, width: 3, height: 2, color: BLUE, filled: true });
    const region = { x: 8, y: 0, width: 16, height: 12 };
    const { generatedFrames, warnings } = await editor.ok("create_pixel_art_tween", { fromFrame: 1, toFrame: 2, inBetweenFrames: 1, region });
    expect(generatedFrames).toMatchObject([{ frameNumber: 2, newHoles: 0 }]);
    expect(warnings).toBeUndefined();
    const between = celPixels(await editor.sprite(), "Layer 1", 2);
    expect(Object.values(between).filter((color) => color === RED)).toHaveLength(48);
    expect(between["14,5"]).toBe(BLUE);
    expect(await editor.ok("create_smear_frame", { fromFrame: 1, toFrame: 3, stretch: 4, region })).toMatchObject({ trailPixels: 8 });
    await editor.ok("new_sprite", { width: 12, height: 5 });
    await editor.ok("draw_rectangle", { x: 0, y: 0, width: 12, height: 5, color: RED });
    await editor.ok("duplicate_frame", { frameNumber: 1 });
    for (const [frameNumber, blue, green] of [[1, 1, 6], [2, 6, 1]]) {
      await editor.ok("draw_rectangle", { frameNumber, x: blue, y: 1, width: 5, height: 3, color: BLUE, filled: true });
      await editor.ok("draw_rectangle", { frameNumber, x: green, y: 1, width: 5, height: 3, color: "#00FF00FF", filled: true });
    }
    const open = await editor.ok("create_pixel_art_tween", { fromFrame: 1, toFrame: 2, inBetweenFrames: 2 });
    expect(open.generatedFrames.every(({ newHoles }: { newHoles: number }) => newHoles > 0)).toBe(true);
    expect(open.warnings.join()).toContain("holes");
  });
});
