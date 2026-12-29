import { describe, expect, it } from "vitest";
import { encodeRgbaToPngBase64, decodePngBase64Sync } from "../../src/image/png.js";
import { LABEL_HEIGHT } from "../../src/image/pictureLabel.js";
import { LessonsInUse } from "../../src/mcp/lessonsInUse.js";
import { Questions, showPainted } from "../../src/mcp/paintingResult.js";
import { ReviewState } from "../../src/mcp/reviewState.js";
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
    expect(show("one").question, "the drawing was there before, so the part is seen in the whole").toMatch(/^This changes one part of a drawing\. Look now at the whole picture/);
    expect(show("one").question).toBeUndefined();
    expect(show("two").question).toBe(first.question);
  });

  it("asks about a corrected part against the whole, in any drawing, once for each place, and never about a new one", () => {
    const at = (share: number) => ({ width: 48, height: 48, data: new Uint8Array(48 * 48 * 4).fill(200, 0, Math.round(48 * 48 * share) * 4) });
    const part = { x: 2, y: 2, width: 8, height: 6 }, other = { x: 30, y: 10, width: 6, height: 6 }, questions = new Questions();
    const ask = (area = part, share = 0.6): string | undefined => questions.next("one", at(share), area)?.text;
    expect(ask(part, 0.02), "it is being made").toBeUndefined();
    expect(ask(), "and goes on being made").toBeUndefined();
    questions.correctsNext("one");
    expect(ask()).toMatch(/size.*right place.*reach.*space around/);
    expect(ask()).toBeUndefined();
    questions.correctsNext("one");
    expect(ask(), "the same place is not asked about at every touch").toBeUndefined();
    questions.correctsNext("one");
    expect(ask(other)).toMatch(/^This changes one part/);
    questions.correctsNext("one");
    expect(ask({ x: 2, y: 2, width: 30, height: 14 }), "a small part inside it was another place").toMatch(/^This changes one part/);
    questions.correctsNext("one");
    expect(ask({ x: 14, y: 4, width: 5, height: 5 }), "and so is another one").toMatch(/^This changes one part/);
    questions.correctsNext("one", true);
    expect(ask(), "a review found it wrong again").toMatch(/^This changes one part/);
    questions.correctsNext("one");
    expect(ask({ x: 0, y: 0, width: 48, height: 26 }), "nearly all of it is the whole already").toBeUndefined();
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
    const far = new Questions(), corner = { x: 40, y: 40, width: 3, height: 3 };
    far.next("one", { width: 48, height: 48, data: new Uint8Array(48 * 48 * 4) }, corner);
    expect(far.next("one", boxes(48), corner)).toBeNull();
    expect(new Questions().next("one", boxes(400), near)).toBeNull();
  });
});

describe("what was learned from an earlier drawing", () => {
  const filled = (share: number) => ({ width: 48, height: 48, data: new Uint8Array(48 * 48 * 4).fill(200, 0, Math.round(48 * 48 * share) * 4) });
  const all = { x: 0, y: 0, width: 48, height: 4 };
  const claw = { id: "claw-joint", aspects: ["anatomy"], quoted: "The claw does not convince me.", lookFor: "Where does it bend?" };
  const edge = { id: "dark-edge", aspects: ["light"], quoted: "It is lost in the dark.", lookFor: "Does the outline read on dark?" };

  it("is asked once for each sprite, when what was painted lets it be seen, and one at a time", () => {
    const lessons = new LessonsInUse(new ReviewState()), questions = new Questions((document, image, pass) => lessons.next(document, image, pass));
    const ask = (document: string, share: number, pass?: string): string | undefined => questions.next(document, filled(share), all, pass)?.text;
    lessons.found([claw, edge]);
    expect(ask("one", 0.02), "there is too little to judge").toBeUndefined();
    expect(ask("one", 0.02, "line"), "the pass says what is being made").toMatch(/^The person pointed out in an earlier drawing: "The claw does not convince me\." Where does it bend\?/);
    expect(ask("one", 0.5, "line")).toBeUndefined();
    expect(ask("one", 0.5)).toContain("lost in the dark");
    expect(ask("one", 0.5)).toBeUndefined();
    ask("two", 0);
    expect(ask("two", 0.5), "another sprite is another drawing").toContain("claw");
  });

  it("stays with its sprite after a restart, and a new search adds to it", () => {
    const before = new ReviewState(), lessons = new LessonsInUse(before);
    lessons.source = { count: () => 2, compare: () => null };
    expect(lessons.neverLookedUp()).toBe(2);
    lessons.found([claw]);
    expect(lessons.ofSprite()).toEqual([claw]);
    expect([lessons.neverLookedUp(), before.isEmpty()]).toEqual([0, false]);
    const after = new ReviewState();
    after.restore(before.snapshot());
    const again = new LessonsInUse(after);
    again.found([edge]);
    expect(again.ofSprite().map(({ id }) => id)).toEqual(["dark-edge", "claw-joint"]);
  });
});
