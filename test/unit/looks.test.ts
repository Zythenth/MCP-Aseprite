import { describe, expect, it } from "vitest";
import { colorName, differenceOf, neutralBackground, onBackground, silhouetteOf } from "../../src/image/looks.js";
import { paintingView } from "../../src/image/paintingView.js";
import { decodePngBase64Sync, type ImageBuffer } from "../../src/image/png.js";

type Pixel = [number, number, number, number];
const RED: Pixel = [255, 0, 0, 255], NONE: Pixel = [0, 0, 0, 0];

function drawing(width: number, height: number, pixels: Record<string, Pixel> = {}): ImageBuffer {
  const data = new Uint8Array(width * height * 4);
  for (const [place, color] of Object.entries(pixels)) {
    const [x, y] = place.split(",").map(Number);
    data.set(color, (y * width + x) * 4);
  }
  return { width, height, data };
}
const at = ({ data, width }: ImageBuffer, x: number, y: number): Pixel => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)] as Pixel;
/** What a picture costs to the models that charge by area. */
const tokens = ({ width, height }: ImageBuffer) => Math.ceil(width / 28) * Math.ceil(height / 28);

describe("ways of looking at a drawing", () => {
  it("the background is a quiet color that the drawing does not have", () => {
    expect(colorName(neutralBackground(drawing(4, 4)))).toBe("#808080");
    const gray = drawing(4, 1, { "0,0": [128, 128, 128, 255], "1,0": [110, 128, 128, 255] });
    expect(colorName(neutralBackground(gray))).not.toBe("#808080");
    const all = drawing(5, 1, { "0,0": [128, 128, 128, 255], "1,0": [170, 170, 170, 255], "2,0": [90, 90, 90, 255], "3,0": [136, 152, 168, 255], "4,0": [160, 160, 136, 255] });
    expect(neutralBackground(all), "the farthest one, when all are taken").toHaveLength(3);
  });

  it("puts the background behind transparent and half transparent pixels, and leaves the drawing as it was", () => {
    const image = drawing(3, 1, { "0,0": RED, "1,0": [255, 0, 0, 128] });
    const shown = onBackground(image, [100, 100, 100]);
    expect([at(shown, 0, 0), at(shown, 1, 0), at(shown, 2, 0)]).toEqual([RED, [178, 50, 50, 255], [100, 100, 100, 255]]);
    expect(at(image, 2, 0)).toEqual(NONE);
  });

  it("the silhouette has only the shape", () => {
    const shape = silhouetteOf(drawing(3, 1, { "0,0": RED, "1,0": [255, 255, 255, 60] }));
    expect([at(shape, 0, 0), at(shape, 1, 0), at(shape, 2, 0)]).toEqual([[0, 0, 0, 255], [255, 255, 255, 255], [255, 255, 255, 255]]);
  });

  it("the difference has what was painted, what was erased, and the rest faded", () => {
    const before = drawing(8, 8, { "1,1": RED, "2,2": RED }), now = drawing(8, 8, { "1,1": RED, "5,4": [0, 0, 255, 255] });
    const difference = differenceOf(before, now, [128, 128, 128])!;
    expect(difference).toMatchObject({ pixels: 2, bounds: { x: 2, y: 2, width: 4, height: 3 } });
    expect(at(difference.image, 5, 4)).toEqual([0, 0, 255, 255]);
    expect(at(difference.image, 2, 2)).toEqual([255, 0, 255, 255]);
    expect(at(difference.image, 1, 1)).toEqual([153, 102, 102, 255]);
    expect(differenceOf(now, now, [0, 0, 0])).toBeNull();
    expect(differenceOf(drawing(4, 4), now, [0, 0, 0])).toBeNull();
  });

  it("shows every changed pixel from close, for a few tokens, in any corner of the drawing", () => {
    for (const [x, y] of [[0, 0], [56, 60], [30, 2], [3, 59]]) {
      const pixels = Object.fromEntries(Array.from({ length: 32 }, (_, index) => [`${x + (index % 8)},${y + (index >> 3)}`, [index * 8, 255, 0, 255] as Pixel]));
      const { images, view } = paintingView(drawing(64, 64, pixels), { x, y, width: 8, height: 4 }, { silhouette: true, before: drawing(64, 64) }) as any;
      expect(images).toHaveLength(4);
      const [whole, part, silhouette, difference] = images.map((image: any) => decodePngBase64Sync(image.data));
      expect(view.changedPart).toMatchObject({ width: 12, height: 12, scale: 16 });
      expect(tokens(part)).toBeLessThanOrEqual(60);
      expect(tokens(difference)).toBeLessThanOrEqual(60);
      expect(tokens(silhouette)).toBeLessThanOrEqual(60);
      expect(tokens(whole)).toBeLessThanOrEqual(100);
      for (const [place, color] of Object.entries(pixels)) {
        const [left, top] = place.split(",").map(Number);
        expect(at(part, (left - view.changedPart.x) * 16 + 8, (top - view.changedPart.y) * 16 + 8), place).toEqual(color);
      }
      expect(view.difference).toMatchObject({ pixels: 32, erased: "#FF00FF" });
    }
  });

  it("a large drawing is seen whole in a small picture, next to its changed part in full", () => {
    for (const [width, height] of [[512, 512], [2048, 300], [1000, 1023]]) {
      // A wall with a dark line, one pixel wide, that the small picture must not lose.
      const image = drawing(width, height, Object.fromEntries(Array.from({ length: height }, (_, y) => [`101,${y}`, [0, 0, 0, 255] as Pixel])));
      const before = drawing(width, height);
      const { images, view } = paintingView(image, { x: 100, y: 10, width: 8, height: 4 }, { silhouette: true, before }) as any;
      const [whole, part, silhouette, difference] = images.map((picture: any) => decodePngBase64Sync(picture.data));
      expect(view.changedPart.scale).toBe(16);
      expect(at(part, (101 - view.changedPart.x) * 16 + 8, 8)).toEqual([0, 0, 0, 255]);
      for (const [picture, { scale }] of [[whole, view.whole], [silhouette, view.silhouette]]) {
        expect(tokens(picture)).toBeLessThanOrEqual(100);
        const by = Math.round(1 / scale);
        expect([picture.width, picture.height]).toEqual([Math.ceil(width / by), Math.ceil(height / by)]);
        expect(at(picture, Math.floor(101 / by), 3), "the line is there").not.toEqual(at(picture, Math.floor(101 / by) + 2, 3));
      }
      expect(difference.width).toBeGreaterThan(0);
    }
  });

  it("says that the canvas has another size, and not that nothing changed", () => {
    const { images, view } = paintingView(drawing(16, 16, { "3,3": RED }), undefined, { before: drawing(8, 8) }) as any;
    expect(images).toHaveLength(1);
    expect(view.difference).toMatchObject({ canvasWas: { width: 8, height: 8 } });
    expect(view.difference.pixels).toBeUndefined();
  });

  it("no picture is repeated when the change is nearly the whole drawing", () => {
    const { images, view } = paintingView(drawing(16, 16, { "3,3": RED }), { x: 1, y: 1, width: 12, height: 12 });
    expect(images).toHaveLength(1);
    expect(view).toEqual({ background: "#808080", whole: { scale: 16 } });
  });
});
