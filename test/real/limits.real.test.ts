import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodePngBase64Sync } from "../../src/image/png.js";
import { hasRealEditor, RealEditor, SLACK } from "./harness/editor.js";

const RED = "#FF0000FF";

describe.skipIf(!hasRealEditor)("large sprites in the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_INTERVAL: "0" } }); });
  afterAll(async () => { await editor?.stop(); });

  const connections = () => editor.daemonLog().match(/Bridge client authenticated/g)!.length;
  const megabytes = () => editor.memoryOf({ pid: (editor.client.transport as any).pid } as any);
  /** Colors that do not compress. */
  const noise = () => editor.lua(`local spr = app.sprite local image = Image(spr.width, spr.height, ColorMode.RGB) local seed = 7
    for y = 0, spr.height - 1 do for x = 0, spr.width - 1 do seed = (seed * 1103515245 + 12345) & 0x7fffffff image:drawPixel(x, y, seed | 0xff000000) end end
    app.transaction(function() spr:newCel(spr.layers[1], 1, image, Point(0, 0)) end) return ''`, 60_000);

  for (const [width, height, scale] of [[1280, 720, 2], [1700, 1700, 1], [1792, 1792, 1], [4096, 4096, 1 / 2]]) {
    it(`shows a canvas of ${width}x${height}, and nobody loses the connection`, async () => {
      await editor.ok("new_sprite", { width, height });
      expect(await editor.ok("set_pixel", { x: 3, y: 3, color: RED, returnPreview: true })).not.toHaveProperty("previewError");
      const { json, images, isError } = await editor.call("get_canvas", { scale: 8 });
      expect(isError).toBe(false);
      expect(json).toMatchObject({ originalWidth: width, originalHeight: height, scale, warnings: [expect.stringContaining("region")] });
      const shown = decodePngBase64Sync(images[0].data);
      expect([shown.width, shown.height]).toEqual([width * scale, height * scale]);
      const closer = await editor.call("get_canvas", { scale: 8, region: { x: 0, y: 0, width: 8, height: 8 } });
      expect(closer.json).toMatchObject({ scale: 8, region: { x: 0, y: 0, width: 8, height: 8 }, width: 64, height: 64 });
      const part = decodePngBase64Sync(closer.images[0].data);
      expect([...part.data.slice((25 * 64 + 25) * 4, (25 * 64 + 25) * 4 + 4)]).toEqual([255, 0, 0, 255]);
      expect(connections()).toBe(1);
      expect(megabytes()).toBeLessThan(300 * SLACK);
    }, 60_000);
  }

  it("a picture that does not fit is refused without closing the connection, and does not undo the painting", async () => {
    await editor.ok("new_sprite", { width: 2600, height: 2600 });
    await noise();
    await editor.ok("aseprite_status");
    expect((await editor.call("get_canvas")).json).toMatchObject({ code: "IMAGE_TOO_LARGE" });
    expect(await editor.ok("set_pixel", { x: 1, y: 1, color: RED, returnPreview: true })).toMatchObject({ pixelsModified: 1, previewError: expect.stringContaining("The change was made") });
    expect((await editor.call("get_pixel_grid")).json).toMatchObject({ code: "RESPONSE_TOO_LARGE" });
    const region = await editor.call("get_canvas", { scale: 2, region: { x: 0, y: 0, width: 1024, height: 1024 } });
    expect(region.images[0].data.length, "larger pictures end the connection of the client").toBeLessThan(5 * 1024 * 1024 + 1);
    expect(region.json).toMatchObject({ scale: 1, warnings: [expect.stringContaining("instead of 2x")] });
    expect((await editor.call("get_canvas", { region: { x: 0, y: 0, width: 512, height: 512 } })).isError).toBe(false);
    expect(connections()).toBe(1);
  }, 60_000);

  it("enlarging has a limit", async () => {
    await editor.ok("new_sprite", { width: 512, height: 512 });
    for (const [tool, args] of [["get_canvas", { scale: 32 }], ["inspect_sprite", { scale: 32, includePixels: false }], ["get_pixel_grid_preview", { scale: 48 }]] as const) {
      const { json, images } = await editor.call(tool, args);
      expect(json.scale, tool).toBe(4);
      expect(decodePngBase64Sync(images[0].data).width, tool).toBeLessThan(2_200);
    }
    expect(megabytes()).toBeLessThan(300 * SLACK);
  }, 60_000);

  it("fills and shapes work on the whole canvas", async () => {
    await editor.ok("new_sprite", { width: 1024, height: 1024 });
    expect(await editor.ok("flood_fill", { x: 5, y: 5, color: RED })).toMatchObject({ pixelsModified: 1024 * 1024 });
    expect(await editor.ok("replace_color", { fromColor: RED, toColor: "#0000FFFF" })).toMatchObject({ pixelsModified: 1024 * 1024 });
    expect(await editor.ok("draw_rectangle", { x: -10, y: 100, width: 5000, height: 800, color: RED, filled: true })).toMatchObject({ pixelsModified: 1024 * 800 });
    expect(await editor.ok("draw_ellipse", { x: 0, y: 0, width: 1024, height: 1024, color: "#00FF00FF", filled: true })).toMatchObject({ bounds: { x: 0, y: 0, width: 1024, height: 1024 } });
    expect((await editor.history()).undo).toBe(4);

    await editor.ok("new_sprite", { width: 4096, height: 4096 });
    await editor.ok("draw_line", { x1: 0, y1: 2048, x2: 4095, y2: 2048, color: RED });
    const { json, ms } = await editor.call("flood_fill", { x: 0, y: 0, color: "#00FF00FF" });
    expect(json).toMatchObject({ pixelsModified: 4096 * 2048, bounds: { x: 0, y: 0, width: 4096, height: 2048 } });
    // 8 million pixels took 15 seconds with two other editors at work on the same computer.
    expect(ms).toBeLessThan(25_000 * SLACK);
  }, 90_000);

  it("the colors are exact, also the ones that cannot be seen", async () => {
    await editor.ok("new_sprite", { width: 200, height: 200 });
    const colors = ["#0A141E00", "#0A141E01", "#0A141E80", "#0A141EFF"];
    await editor.lua(`local image = Image(200, 200, ColorMode.RGB) ${colors.map((color, index) => `image:drawPixel(${index}, 0, app.pixelColor.rgba(${[1, 3, 5, 7].map((at) => parseInt(color.slice(at, at + 2), 16)).join(",")}))`).join(" ")}
      app.sprite:newCel(app.sprite.layers[1], 1, image, Point(0, 0)) return ''`);
    const { images } = await editor.call("get_canvas", { layerName: "Layer 1" });
    const { data } = decodePngBase64Sync(images[0].data);
    expect([...data.slice(4, 16)]).toEqual([10, 20, 30, 1, 10, 20, 30, 128, 10, 20, 30, 255]);
  });
});
