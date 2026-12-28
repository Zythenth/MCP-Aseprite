import { describe, expect, it } from "vitest";
import { buildClusterTween, buildSmearFrame, countHoles, type PixelGrid } from "../../src/image/pixelMotion.js";

describe("pixel motion generation", () => {
  it("moves a same-color cluster whole without interpolation colors", () => {
    const source = [["#00000000", "#FF0000FF", "#FF0000FF", "#00000000", "#00000000"]];
    const target = [["#00000000", "#00000000", "#00000000", "#FF0000FF", "#FF0000FF"]];
    const result = buildClusterTween(source, target, 0.5, "linear");
    expect(result.grid).toEqual([["#00000000", "#00000000", "#FF0000FF", "#FF0000FF", "#00000000"]]);
    expect(new Set(result.grid[0])).toEqual(new Set(["#00000000", "#FF0000FF"]));
  });

  it("keeps unmatched clusters crisp by handing them off instead of blending", () => {
    const source = [["#00FF00FF", "#00000000"]];
    const target = [["#00000000", "#0000FFFF"]];
    expect(buildClusterTween(source, target, 0.25, "linear").grid).toEqual(source);
    expect(buildClusterTween(source, target, 0.75, "linear").grid).toEqual(target);
  });

  const COLORS: Record<string, string> = { ".": "#00000000", k: "#101018FF", b: "#3060C0FF", r: "#C03030FF" };
  const draw = (...rows: string[]): PixelGrid => rows.map((row) => [...row].map((letter) => COLORS[letter]));
  const count = (grid: PixelGrid, letter: string) => grid.flat().filter((color) => color === COLORS[letter]).length;

  it("counts only the transparent pixels that the drawing closes", () => {
    expect(countHoles(draw("bbb.", "b.b.", "bbb.", "...."))).toBe(1);
    expect(countHoles(draw("bbb.", "b.b.", "b.b.", "...."))).toBe(0);
  });

  it("says how many holes the shapes that moved left behind", () => {
    const apart = buildClusterTween(draw("kkkkkk", "kbbrrk", "kkkkkk"), draw("kkkkkk", "krrbbk", "kkkkkk"), 0.4, "linear");
    expect(apart.newHoles).toBeGreaterThan(0);
    expect(buildClusterTween(draw("bb....", "bb...."), draw("....bb", "....bb"), 0.5, "linear").newHoles).toBe(0);
  });

  it("with a region, only the piece in it moves", () => {
    const source = draw("kkk.....", "krk.b...", "kkk....."), target = draw("kkk.....", "kbk....b", "kkk.....");
    const { grid, newHoles } = buildClusterTween(source, target, 0.4, "linear", { x: 4, y: 0, width: 4, height: 3 });
    expect(grid).toEqual(draw("kkk.....", "krk..b..", "kkk....."));
    expect(newHoles).toBe(0);
    expect(() => buildClusterTween(source, target, 0.5, "linear", { x: 3, y: 0, width: 1, height: 1 })).toThrow(/whole piece/);
  });

  it("the outline leaves no trail, and the trail is as long as asked for", () => {
    const at = (x: number) => draw(...["kkkk", "kbbk", "kbbk", "kkkk"].map((row) => ".".repeat(x) + row + ".".repeat(36 - x)));
    for (const stretch of [4, 10]) {
      const { grid, trailPixels } = buildSmearFrame(at(4), at(32), stretch);
      expect(count(grid, "k"), "the outline is the one of the piece").toBe(12);
      expect(trailPixels).toBe(2 * (stretch - 1));
      expect(count(grid, "b")).toBe(4 + trailPixels);
    }
  });

  it("a smear of a piece leaves the rest of the pose as it was", () => {
    const source = draw("rr..........", "rr..........", "....b......."), target = draw("rr..........", "rr..........", "...........b");
    const { grid, trailPixels } = buildSmearFrame(source, target, 3, { x: 3, y: 2, width: 9, height: 1 });
    expect(count(grid, "r")).toBe(4);
    expect(count(grid, "b")).toBe(1 + trailPixels);
  });

  it("creates a raster smear in the measured direction while preserving source colors", () => {
    const source = [["#00000000", "#FF00FFFF", "#00000000", "#00000000", "#00000000"]];
    const target = [["#00000000", "#00000000", "#00000000", "#00000000", "#FF00FFFF"]];
    const result = buildSmearFrame(source, target, 4);
    expect(result.motion).toEqual({ x: 3, y: 0 });
    expect(result.grid[0].filter((color) => color === "#FF00FFFF").length).toBeGreaterThan(1);
    expect(new Set(result.grid[0])).toEqual(new Set(["#00000000", "#FF00FFFF"]));
  });
});
