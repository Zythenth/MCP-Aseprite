import { expect, it } from "vitest";
import { SHEET_LIMITS } from "../../src/bridge/contracts/commands.js";
import { layOutSheet, regionOf } from "../../src/export/sheetLayout.js";

const sprite = (count: number, tags: Array<[number, number]> = [], width = 32, height = 32) => ({ width, height, frames: Array(count).fill(0), tags: tags.map(([from, to]) => ({ from, to })) });
const plain = { scale: 1, spacing: 0 };

it("gives a row to each direction when all have the same length, and otherwise makes the sheet square", () => {
  const rows = Array.from({ length: 8 }, (_, index): [number, number] => [index * 30 + 1, index * 30 + 30]);
  expect(layOutSheet(sprite(240, rows), plain)).toMatchObject({ columns: 30, rows: 8 });
  expect(layOutSheet(sprite(240, [...rows].reverse()), plain).columns).toBe(30);
  expect(layOutSheet(sprite(241, rows), plain).columns).toBe(16);
  expect(layOutSheet(sprite(10, [[1, 4], [3, 10]]), plain)).toMatchObject({ columns: 3, rows: 4 });
  expect(layOutSheet(sprite(12, [], 64, 16), plain), "wide frames go in few columns").toMatchObject({ columns: 2, rows: 6 });
});

it("puts regions apart by the scaled frame and the spacing, up to the last pixel of the sheet", () => {
  const layout = layOutSheet(sprite(7, [], 10, 6), { scale: 3, spacing: 2, columns: 4 });
  expect(regionOf(5, layout)).toEqual({ x: 32, y: 20, width: 30, height: 18 });
  expect([layout.width, layout.height]).toEqual([4 * 32 - 2, 2 * 20 - 2]);
});

it("says what to do when it does not fit", () => {
  expect(() => layOutSheet(sprite(SHEET_LIMITS.frames + 1), plain)).toThrow(/up to 1024 frames/);
  expect(() => layOutSheet(sprite(300, [], 128, 128), { ...plain, columns: 200 })).toThrow(/Leave out 'columns'/);
  expect(() => layOutSheet(sprite(400, [], 1024, 1024), plain)).toThrow(/smaller scale/);
});
