import { describe, expect, it } from "vitest";
import { encodeRgbaToPngBase64, decodePngBase64Sync } from "../../src/image/png.js";
import { LABEL_HEIGHT } from "../../src/image/pictureLabel.js";
import { Questions, showPainted } from "../../src/mcp/paintingResult.js";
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

describe("what to look at in a result", () => {
  /** Boxes, each with its own outline, one right below the other. */
  const boxes = (side: number, count = 2) => {
    const data = new Uint8Array(side * side * 4);
    for (const [top, color] of [[2, [76, 116, 180, 255]], [12, [169, 56, 69, 255]], [22, [70, 150, 60, 255]]].slice(0, count) as Array<[number, number[]]>) for (let y = 0; y < 10; y++) for (let x = 0; x < 14; x++) {
      data.set(x === 0 || y === 0 || x === 13 || y === 9 ? [32, 24, 42, 255] : color, ((top + y) * side + 4 + x) * 4);
    }
    return { width: side, height: side, data };
  };
  const near = { x: 5, y: 13, width: 12, height: 4 };

  it("is asked once for each doubt of each sprite, and shown from close", () => {
    const questions = new Questions(), image = boxes(48);
    const preview = { width: 48, height: 48, pngBase64: encodeRgbaToPngBase64(image.data, 48, 48).base64 };
    const show = (sprite: string) => showPainted({ intervention: { number: 1, resultId: "12345" }, bounds: near, preview }, (seen, bounds) => questions.next(sprite, seen, bounds)).about as any;
    const first = show("one");
    expect(first.question).toContain("Answer it in 'evaluation'");
    expect(first.view.changedPart.y, "both sides of the doubt are in the picture").toBeLessThan(11);
    expect(show("one").question).toBeUndefined();
    expect(show("two").question).toBe(first.question);
  });

  it("does not hide the other doubts, and the one about the light comes last", () => {
    const questions = new Questions(), image = boxes(48, 3), whole = { x: 5, y: 5, width: 12, height: 24 };
    const ask = (area = whole, pass?: string) => questions.next("one", image, area, pass)?.text ?? "none";
    const first = ask(near), second = ask();
    expect(first).toMatch(/around \d+,1\d\?/);
    expect(second).toMatch(/around \d+,2\d\?/);
    expect(ask()).toBe("none");
    expect(ask(whole, "shadows")).toContain("shade or light");
    expect(ask(whole, "shadows")).toBe("none");
  });

  it("is nothing far from the doubt, and does not hold up a large drawing", () => {
    expect(new Questions().next("one", boxes(48), { x: 40, y: 40, width: 3, height: 3 })).toBeNull();
    expect(new Questions().next("one", boxes(400), near)).toBeNull();
  });
});
