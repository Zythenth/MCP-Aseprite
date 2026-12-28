import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodePngBase64Sync } from "../../src/image/png.js";
import { celPixels, hasRealEditor, RealEditor } from "./harness/editor.js";

const RED = "#FF0000FF";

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
});
