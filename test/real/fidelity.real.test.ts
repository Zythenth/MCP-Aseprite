import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { celPixels, hasRealEditor, RealEditor } from "./harness/editor.js";

const RED = "#FF0000FF";
const BLEND_MODES = [
  "normal", "multiply", "screen", "overlay", "darken", "lighten", "color_dodge", "color_burn", "hard_light", "soft_light",
  "difference", "exclusion", "hsl_hue", "hsl_saturation", "hsl_color", "hsl_luminosity", "addition", "subtract", "divide",
];

describe.skipIf(!hasRealEditor)("what is read is what can be written", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_INTERVAL: "0" } }); });
  afterAll(async () => { await editor?.stop(); });

  it("every blend mode is read with the name that sets it", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    await editor.ok("create_layer", { name: "Light" });
    for (const blendMode of BLEND_MODES) {
      const { changed } = await editor.ok("set_layer_blend_mode", { layerName: "Light", blendMode });
      expect(changed, blendMode).toBe(blendMode !== "normal");
      for (const tool of ["get_sprite_info", "list_layer_tree", "inspect_animation"]) {
        const { layers } = await editor.ok(tool);
        expect(layers.find(({ name }: { name: string }) => name === "Light").blendMode, tool).toBe(blendMode);
      }
      expect((await editor.ok("set_layer_blend_mode", { layerName: "Light", blendMode })).changed).toBe(false);
    }
  });

  it("each value read, sent again, changes nothing, and gives an equal copy", async () => {
    await editor.ok("new_sprite", { width: 16, height: 16 });
    await editor.ok("set_pixel", { x: 3, y: 3, color: RED });
    await editor.ok("create_frame", { duration: 70 });
    await editor.ok("create_tag", { name: "walk", fromFrame: 1, toFrame: 2, color: "#12345678", direction: "pingpong", repeats: 3 });
    await editor.ok("create_slice", { name: "hand", bounds: { x: 1, y: 2, width: 9, height: 8 }, center: { x: 2, y: 2, width: 3, height: 3 }, pivot: { x: 4, y: 5 }, color: "#ABCDEF80", data: "left" });
    await editor.ok("set_layer_opacity", { name: "Layer 1", opacity: 77 });
    await editor.ok("set_cel_position", { frameNumber: 1, x: -2, y: 5 });
    await editor.ok("set_cel_opacity", { frameNumber: 1, opacity: 33 });

    const again = async (tool: string, args: Record<string, unknown>) => expect((await editor.ok(tool, args)).changed, `${tool} ${JSON.stringify(args)}`).toBe(false);
    const { tags: [tag] } = await editor.ok("list_tags");
    const { from, to, name, ...look } = tag;
    await again("update_tag", { name, fromFrame: from, toFrame: to, ...look });
    await editor.ok("create_tag", { name: "copy", fromFrame: from, toFrame: to, ...look });
    expect((await editor.ok("list_tags")).tags[1]).toEqual({ ...tag, name: "copy" });

    // In no order that the editor promises.
    const { slices: [slice] } = await editor.ok("list_slices");
    await again("update_slice", slice);
    await editor.ok("create_slice", { ...slice, name: "copy" });
    expect((await editor.ok("list_slices")).slices.find((other: any) => other.name === "copy")).toEqual({ ...slice, name: "copy" });

    for (const { frameNumber, durationMs } of (await editor.ok("list_frames")).frames) await again("set_frame_duration", { frameNumber, durationMs });
    const [layer] = (await editor.ok("list_layer_tree")).layers;
    await again("set_layer_opacity", { name: layer.layerId, opacity: layer.opacity });
    await again("set_layer_visibility", { name: layer.layerId, visible: layer.isVisible });
    const { cel } = await editor.ok("get_cel", { frameNumber: 1 });
    await again("set_cel_opacity", { frameNumber: 1, opacity: cel.opacity });
    await again("set_cel_position", { frameNumber: 1, x: cel.position.x, y: cel.position.y });
    const { colors } = await editor.ok("get_palette");
    for (const { index, hex } of colors.slice(0, 8)) await again("set_palette_color", { index, color: hex });
  });

  it("the pivot and the center of a slice can be removed and given back", async () => {
    await editor.ok("new_sprite", { width: 16, height: 16 });
    const bounds = { x: 1, y: 2, width: 9, height: 8 }, center = { x: 2, y: 2, width: 3, height: 3 }, pivot = { x: 4, y: 5 };
    await editor.ok("create_slice", { name: "hand", bounds, center, pivot });
    expect((await editor.ok("update_slice", { name: "hand", pivot: null })).slice).toMatchObject({ center, pivot: null });
    expect((await editor.ok("update_slice", { name: "hand", pivot })).slice).toMatchObject({ center, pivot });
    expect((await editor.ok("update_slice", { name: "hand", center: null })).slice).toMatchObject({ center: null, pivot });
    expect((await editor.ok("update_slice", { name: "hand", center, pivot: null })).slice).toMatchObject({ center, pivot: null });
  });

  it("the outline of an ellipse is one pixel wide, without gaps, from 1x1 to 64x64", async () => {
    const problems: string[] = [];
    // Each row of the sprite has the ellipses of one height, side by side.
    for (const sizes of [Array.from({ length: 16 }, (_, index) => index + 1), [17, 20, 24, 31, 32, 33, 48, 63, 64]]) {
      const starts = sizes.map((_, index) => sizes.slice(0, index).reduce((total, size) => total + size + 2, 1));
      const side = starts.at(-1)! + sizes.at(-1)! + 1;
      await editor.ok("new_sprite", { width: side, height: side });
      for (const [row, height] of sizes.entries()) for (const [column, width] of sizes.entries()) {
        await editor.ok("draw_ellipse", { x: starts[column], y: starts[row], width, height, color: RED });
      }
      const painted = new Set(Object.keys(celPixels(await editor.sprite(), "Layer 1")));
      for (const [row, height] of sizes.entries()) for (const [column, width] of sizes.entries()) {
        const has = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && painted.has(`${starts[column] + x},${starts[row] + y}`);
        const all: Array<[number, number]> = [];
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (has(x, y)) all.push([x, y]);
        // From outside, by the sides only, nothing may leak in: the pixels reached and the outline are all but the inside.
        const reached = new Set<string>(), pending: Array<[number, number]> = [[-1, -1]];
        while (pending.length > 0) {
          const [x, y] = pending.pop()!;
          if (x < -1 || y < -1 || x > width || y > height || has(x, y) || reached.has(`${x},${y}`)) continue;
          reached.add(`${x},${y}`);
          pending.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
        }
        const name = `${width}x${height}`;
        if (width > 4 && height > 4 && reached.has(`${width >> 1},${height >> 1}`)) problems.push(`${name} is open`);
        const touches = (x: number, y: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => reached.has(`${x + dx},${y + dy}`));
        if (!all.every(([x, y]) => touches(x, y))) problems.push(`${name} is thicker than one pixel`);
        if (!all.every(([x, y]) => has(width - 1 - x, y) && has(x, height - 1 - y))) problems.push(`${name} is not symmetrical`);
        for (const edge of [all.some(([x]) => x === 0), all.some(([x]) => x === width - 1), all.some(([, y]) => y === 0), all.some(([, y]) => y === height - 1)]) if (!edge) problems.push(`${name} does not fill its box`);
      }
    }
    expect(problems).toEqual([]);
  }, 60_000);
});
