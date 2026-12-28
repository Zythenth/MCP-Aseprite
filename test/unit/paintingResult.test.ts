import { describe, expect, it } from "vitest";
import { encodeRgbaToPngBase64, decodePngBase64Sync } from "../../src/image/png.js";
import { LABEL_HEIGHT } from "../../src/image/pictureLabel.js";
import { showPainted } from "../../src/mcp/paintingResult.js";
import { readLabel } from "../harness/readLabel.js";

const canvas = (width: number, height: number) => ({ width, height, pngBase64: encodeRgbaToPngBase64(new Uint8Array(width * height * 4).fill(200), width, height).base64 });
const bounds = { x: 0, y: 0, width: 2, height: 2 };

describe("the result of an intervention", () => {
  it.each([["01234", 32, 32], ["56789", 2, 60], ["90817", 700, 300]])("has its number %s only in the picture of the whole, under the drawing", (resultId, width, height) => {
    const { images, about } = showPainted({ intervention: { number: 3, resultId }, bounds, preview: canvas(width, height) });
    expect(images.map(({ data }) => readLabel(data)).filter(Boolean)).toEqual([resultId]);
    expect(readLabel(images[0].data)).toBe(resultId);
    expect(JSON.stringify(about)).not.toContain(resultId);
    const without = showPainted({ intervention: { number: 3 }, bounds, preview: canvas(width, height) }).images[0].data;
    const plain = decodePngBase64Sync(without), shown = decodePngBase64Sync(images[0].data);
    expect(shown.height).toBe(plain.height + LABEL_HEIGHT);
    for (let y = 0; y < plain.height; y++) {
      expect(Buffer.compare(shown.data.subarray(y * shown.width * 4, y * shown.width * 4 + plain.width * 4), plain.data.subarray(y * plain.width * 4, (y + 1) * plain.width * 4))).toBe(0);
    }
  });

  it("costs a model no more pictures than before", () => {
    const [whole] = showPainted({ intervention: { resultId: "12345" }, bounds, preview: canvas(32, 32) }).images;
    const { width, height } = decodePngBase64Sync(whole.data);
    expect(Math.ceil(width / 28) * Math.ceil(height / 28)).toBe(100);
  });

  it("without its picture, says how to get it", () => {
    const { images, about } = showPainted({ intervention: { number: 3, resultId: "12345", next: "Look at the picture." }, bounds });
    expect(images).toEqual([]);
    expect(about.intervention).toEqual({ number: 3, next: expect.stringContaining("observe_painting") });
  });
});
