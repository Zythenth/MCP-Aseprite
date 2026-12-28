import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pixelsOfRows } from "../../src/image/pixelRows.js";
import { RealEditor, hasRealEditor } from "./harness/editor.js";

/** A character of 32x32 with 13 colors, painted with the tools of this server. */
const CHARACTER: Record<string, string> = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/character.json"), "utf8"));

describe.skipIf(!hasRealEditor)("pixels in little text", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start(); });
  afterAll(async () => { await editor?.stop(); });

  const canvas = async () => (await editor.call("get_canvas")).images[0].data;

  it("a sprite painted in rows or pixel by pixel is the same, and what is read can be sent back", async () => {
    const pixels = Object.entries(CHARACTER).flatMap(([color, rows]) => pixelsOfRows(rows).map(([x, y]) => ({ x, y, color })));
    const pictures: string[] = [];
    for (const [tool, args] of [
      ["set_pixels", { pixels }], ["set_pixels", { rows: CHARACTER }],
      ["paint_intervention", { strokes: Object.entries(CHARACTER).map(([color, rows]) => ({ color, rows })) }],
      ["batch_animation_edits", { operations: [{ op: "set_pixels", rows: CHARACTER }] }],
    ] as const) {
      await editor.ok("new_sprite", { width: 32, height: 32 });
      await editor.ok(tool, args);
      pictures.push(await canvas());
      expect((await editor.ok("inspect_sprite")).pixels).toEqual({ rows: CHARACTER });
      expect((await editor.ok("get_pixel_grid")).rows).toEqual(CHARACTER);
    }
    expect(new Set(pictures).size).toBe(1);

    await editor.ok("erase_pixels", { rows: "0-15:0-31" });
    const { rows } = await editor.ok("get_pixel_grid", { region: { x: 0, y: 0, width: 32, height: 17 } });
    expect(Object.values(rows as Record<string, string>).every((places) => pixelsOfRows(places).every(([, y]) => y === 16))).toBe(true);
  });

  it("costs little to paint and to read", async () => {
    // Each number and each sign as one token, which is more than any model takes.
    const tokens = (value: string) => value.match(/\d+|[^\d\s]/g)!.length;
    expect(tokens(Object.values(CHARACTER).join(" "))).toBeLessThanOrEqual(600);
    expect(JSON.stringify(CHARACTER).length).toBeLessThanOrEqual(1000);

    // The worst a small scene does: every pixel of its own color, among sixteen.
    await editor.ok("new_sprite", { width: 64, height: 64 });
    const colors = Array.from({ length: 16 }, (_, index) => `#${(index * 0x0f0b07 + 0x102030).toString(16).padStart(6, "0").toUpperCase()}`);
    await editor.ok("set_pixels", { pixels: Array.from({ length: 4096 }, (_, index) => ({ x: index % 64, y: index >> 6, color: colors[(index * 7919 + (index >> 6) * 13) % 16] })) });
    const inspected = await editor.call("inspect_sprite");
    expect(inspected.json.pixels.grid).toHaveLength(64);
    expect(inspected.text.length).toBeLessThanOrEqual(9000);
  });

  it("says what changed with the pixels as they are now, and only when that is one cel", async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 });
    const { revision } = await editor.ok("aseprite_status");
    await editor.ok("set_pixels", { rows: { "#FF0000": "3:4-9" } });
    await editor.ok("set_pixels", { rows: { "#00FF00": "4:6", "#00000000": "3:5" } });
    const changes = await editor.ok("get_changes_since", { sinceRevision: revision });
    expect(changes.pixels).toMatchObject({ frameNumber: 1, region: { x: 4, y: 3, width: 6, height: 2 }, rows: { "#FF0000": "3:4,6-9", "#00FF00": "4:6" } });
    await editor.ok("create_layer", { name: "Above" });
    await editor.ok("set_pixels", { layerName: "Above", rows: { "#0000FF": "1:1" } });
    expect((await editor.ok("get_changes_since", { sinceRevision: revision })).pixels).toBeUndefined();
  });

  it("explains what is wrong with the text", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    for (const [tool, args, problem] of [
      ["set_pixels", { rows: { "#FF0000": "3;4" } }, /"3" is not a row of pixels/],
      ["set_pixels", { rows: { red: "3:4" } }, /'red' is not a color/],
      ["set_pixels", { rows: {} }, /no pixels/],
      ["set_pixels", {}, /in one way/],
      ["erase_pixels", { rows: "1:1", pixels: [{ x: 1, y: 1 }] }, /in one way/],
      ["paint_intervention", { strokes: [{ color: "#FF0000", rows: "1:1", pixels: [[1, 1]] }] }, /in one way/],
    ] as const) {
      const result = await editor.call(tool, args);
      expect(result.isError).toBe(true);
      expect(result.json.error).toMatch(problem);
    }
  });
});
