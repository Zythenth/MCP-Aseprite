import { describe, expect, it } from "vitest";
import { pixelText, pixelsOfRows, type IndexedGrid } from "../../src/image/pixelRows.js";

const sprite = (lines: string[], palette: Record<string, string>, origin?: IndexedGrid["origin"]): IndexedGrid => {
  const letters = [...new Set(lines.join(""))];
  return { width: lines[0].length, height: lines.length, palette: letters.map((letter) => palette[letter]), grid: lines.map((line) => [...line].map((letter) => letters.indexOf(letter))), origin };
};

/** Every pixel that a text gives, whichever way it gives them. */
function read({ rows, legend, grid, firstColumn }: ReturnType<typeof pixelText>): Map<string, string> {
  const pixels = new Map<string, string>();
  for (const [color, text] of Object.entries(rows ?? {})) for (const [x, y] of pixelsOfRows(text)) pixels.set(`${x},${y}`, color);
  for (const line of grid ?? []) {
    const [y, letters] = line.split(":");
    [...letters].forEach((letter, x) => { if (letter !== ".") pixels.set(`${x + firstColumn!},${y}`, legend![letter]); });
  }
  return pixels;
}

describe("pixels as text", () => {
  it("joins columns that touch, and rows that are equal", () => {
    const image = sprite([".rr.r", ".rr.r", "..b.."], { ".": "#00000000", r: "#FF0000FF", b: "#0000FF80" }, { x: 10, y: 5 });
    expect(pixelText(image)).toEqual({ rows: { "#FF0000": "5-6:11-12,14", "#0000FF80": "7:12" } });
    expect(pixelsOfRows("5-6:11-12,14")).toEqual([[11, 5], [12, 5], [14, 5], [11, 6], [12, 6], [14, 6]]);
    expect(pixelsOfRows(" -2:-3-1;\n0:4 ")).toEqual([[-3, -2], [-2, -2], [-1, -2], [0, -2], [1, -2], [4, 0]]);
  });

  it("an empty picture is an empty text", () => {
    expect(pixelText(sprite(["..", ".."], { ".": "#00000000" }))).toEqual({ rows: {} });
  });

  it("gives every pixel, in the shortest of the two ways", () => {
    let seed = 7;
    const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    const seen = new Set<string>();
    for (const [side, colors, run] of [[16, 3, 9], [64, 12, 6], [64, 40, 1], [32, 200, 1], [1, 1, 1]]) {
      const palette = ["#00000000", ...Array.from({ length: colors }, (_, index) => `#${index.toString(16).padStart(6, "0").toUpperCase()}${index % 5 ? "FF" : "7F"}`)];
      let left = 0, color = 0;
      const grid = Array.from({ length: side }, () => Array.from({ length: side }, () => {
        if (left-- <= 0) [left, color] = [random(run), random(palette.length)];
        return color;
      }));
      const text = pixelText({ width: side, height: side, palette, grid, origin: { x: 3, y: 4 } });
      seen.add(Object.keys(text)[0]);
      const pixels = read(text);
      grid.forEach((line, y) => line.forEach((index, x) => {
        expect(pixels.get(`${x + 3},${y + 4}`)?.padEnd(9, "F")).toBe(index === 0 ? undefined : palette[index]);
      }));
    }
    expect([...seen]).toEqual(expect.arrayContaining(["rows", "legend"]));
  });

  it("says which part it did not understand", () => {
    for (const text of ["3", "3:", "3:4-", "a:4", "3:4 5", "3:4,,5", "3:1.5", "3:4-5-6"]) expect(() => pixelsOfRows(text), text).toThrow(/is not a row of pixels/);
    expect(() => pixelsOfRows("3:9-4")).toThrow(/backwards/);
    expect(() => pixelsOfRows("0-999999:0-999999")).toThrow(/more than/);
    expect(() => pixelsOfRows("0-1:0-1", 0, 3)).toThrow("These rows are more than 3 pixels in one call.");
    expect(() => pixelsOfRows("0:0-1", 2, 3)).toThrow("more than 3 pixels");
  });
});
