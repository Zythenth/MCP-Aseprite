import { describe, expect, it } from "vitest";
import { hashPixels } from "../../src/image/pixelHash.js";
import type { ImageBuffer } from "../../src/image/png.js";
import { isPlaceIn, isVersionOf, paintedRegion, pixelsAt, placesToShow, type Criticized } from "../../src/mcp/pointedOut.js";
import { heldBack, MOST_ROUNDS, stillThere } from "../../src/mcp/refinement.js";
import { ReviewState } from "../../src/mcp/reviewState.js";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
function drawing(size: number, ...boxes: Array<[ReturnType<typeof box>, number[]]>): ImageBuffer {
  const data = new Uint8Array(size * size * 4);
  for (const [{ x, y, width, height }, color] of boxes) for (let row = y; row < y + height; row++) for (let at = x; at < x + width; at++) data.set(color, (row * size + at) * 4);
  return { width: size, height: size, data };
}
const BROWN = [120, 90, 60, 255], STEEL = [90, 100, 130, 255], body = box(4, 0, 8, 12), arm = box(0, 4, 4, 6);

describe("a place that a person already pointed at", () => {
  it("is one of an earlier version of this very drawing", () => {
    const before = drawing(16, [body, BROWN], [arm, BROWN]);
    expect(isVersionOf(drawing(16, [body, BROWN], [arm, STEEL]), before), "one part was painted again").toBe(true);
    expect(isVersionOf(drawing(16, [body, BROWN]), before), "or taken out").toBe(true);
    expect(isVersionOf(drawing(16, [body, STEEL], [arm, BROWN]), before), "another thing, of the same shape").toBe(false);
    expect(isVersionOf(drawing(32, [body, BROWN], [arm, BROWN]), before), "another size has other places").toBe(false);
    expect(isVersionOf(drawing(16), drawing(16)), "nothing is no drawing").toBe(false);
  });

  it("is a small part of the drawing", () => {
    const painted = paintedRegion([drawing(16, [body, BROWN], [arm, BROWN])])!;
    expect(painted).toEqual(box(0, 0, 12, 12));
    expect(isPlaceIn(arm, painted)).toBe(true);
    expect([box(0, 0, 6, 6), box(0, 0, 7, 6), box(0, 0, 16, 16)].map((region) => isPlaceIn(region, painted))).toEqual([true, false, false]);
    expect(paintedRegion([drawing(16)])).toBeNull();
  });

  it("is shown from close once, whatever was said of it", () => {
    const painted = box(0, 0, 32, 32), where = (...places: Array<ReturnType<typeof box>>) => places.map((region) => ({ region }));
    expect(placesToShow(where(arm), [box(0, 2, 8, 10)], painted), "a part already shows it").toEqual([]);
    expect(placesToShow(where(arm, box(2, 6, 6, 6)), [], painted), "two that overlap are one").toEqual([box(0, 4, 8, 8)]);
    expect(placesToShow(where(box(0, 0, 14, 14), box(12, 12, 14, 14)), [], painted), "unless together they are most of it").toHaveLength(2);
    expect(placesToShow(where(...[0, 8, 16, 24].map((x) => box(x, 0, 4, 4))), [], painted)).toHaveLength(3);
  });

  const loose = { lesson: "loose-joint", quoted: "The joint sticks out.", region: arm };
  const seen = "The joint is two pixels out of the line of the arm.";
  const at = (image: ImageBuffer, places: ReadonlyArray<Criticized>) => places.map((one) => ({ ...one, pixels: pixelsAt(image, one.region) }));
  function looked(reviews: ReviewState, image: ImageBuffer, answer: object, places: ReadonlyArray<Criticized> = [loose]): void {
    const id = `review-${reviews.art.snapshot().length}-${Math.random()}`;
    reviews.art.open({ id, frameNumber: 1, imageHash: hashPixels(image), points: [], pointedOut: at(image, places) });
    reviews.art.answer(id, [{ point: "weak-1", verdict: "limit", seen, at: [1, 6], tried: "It was drawn inside the arm, and it got lost there.", ...answer }]);
  }
  const shown = (image: ImageBuffer, places: ReadonlyArray<Criticized> = [loose]) => [{ frameNumber: 1, hash: hashPixels(image), pointedOut: at(image, places) }];
  const held = (reviews: ReviewState, image: ImageBuffer, options = {}, places?: ReadonlyArray<Criticized>) => heldBack(reviews, shown(image, places), options);

  it("holds what the artist leaves there, until the person is asked about it", () => {
    const reviews = new ReviewState(), image = drawing(16, [body, BROWN], [arm, STEEL]);
    looked(reviews, image, {});
    expect(held(reviews, image)).toMatchObject({ causes: ["pointed_out_before"], message: expect.stringMatching(/already criticized this place of the drawing \("The joint sticks out\."\), and 1 thing\(s\) there stay as they are: "The joint is two[^]*ask with asIs/) });
    expect(held(reviews, image, { alone: true }), "somebody else can look meanwhile").toBeNull();
    expect(stillThere(reviews, shown(image))).toEqual([{ aspect: "own", seen, lesson: "loose-joint", quoted: "The joint sticks out." }]);
  });

  it("goes on holding it while that place is the same, whatever is said later or changed elsewhere", () => {
    const image = drawing(16, [body, BROWN], [arm, STEEL]), elsewhere = drawing(16, [body, BROWN], [arm, STEEL], [box(10, 0, 1, 1), STEEL]), solved = drawing(16, [body, BROWN], [arm, STEEL], [box(3, 5, 1, 1), BROWN]);
    const far = { at: [10, 9], seen: "The foot is a bit flat, seen from this side." };
    for (const verdict of ["limit", "intended"]) {
      const reviews = new ReviewState();
      looked(reviews, image, { verdict });
      looked(reviews, image, far);
      expect(held(reviews, image)?.causes, "the same drawing, looked at again").toEqual(["pointed_out_before"]);
      expect(held(reviews, elsewhere)?.causes, "changed somewhere else, and not looked at").toEqual(["pointed_out_before"]);
      looked(reviews, elsewhere, far);
      expect(stillThere(reviews, shown(elsewhere)), "and looked at").toMatchObject([{ seen }]);
      looked(reviews, solved, far);
      expect(held(reviews, solved), "that place is another one now").toBeNull();
    }
  });

  it("holds nothing in another place, or that nobody had pointed at", () => {
    const image = drawing(16, [body, BROWN], [arm, STEEL]);
    for (const [answer, places, causes] of [[{ at: [10, 2] }, [loose], undefined], [{}, [], undefined], [{ at: [5, 6] }, [loose], ["pointed_out_before"]], [{ at: [6, 6] }, [loose], undefined]] as const) {
      const reviews = new ReviewState();
      looked(reviews, image, answer, places);
      expect(held(reviews, image, {}, places)?.causes, "right beside it is still about it").toEqual(causes);
    }
  });

  it("asks where it is, when something there may be odd on purpose", () => {
    const image = drawing(16, [body, BROWN], [arm, STEEL]);
    const answer = (reviews: ReviewState, places: Criticized[], where: object) => {
      reviews.art.open({ id: "look", frameNumber: 1, imageHash: hashPixels(image), points: [{ id: "anatomy-1", aspect: "anatomy", region: body, doubt: undefined }], pointedOut: at(image, places) });
      return reviews.art.answer("look", [{ point: "anatomy-1", verdict: "intended", seen: "Nothing holds the arm, and that is how I want it.", ...where }]);
    };
    expect(() => answer(new ReviewState(), [loose], {})).toThrow(/Give in 'at' the pixel/);
    expect(() => answer(new ReviewState(), [], {})).not.toThrow();
    const reviews = new ReviewState();
    answer(reviews, [loose], { at: [1, 6] });
    expect(held(reviews, image)?.causes, "in a point of the list too").toEqual(["pointed_out_before"]);
  });

  it("tells the words that were about that very place, and not about a larger one around it", () => {
    const image = drawing(16, [body, BROWN], [arm, STEEL]), reviews = new ReviewState(), places = [{ lesson: "whole-side", quoted: "This side is weak.", region: box(0, 0, 6, 12) }, loose];
    looked(reviews, image, {}, places);
    expect(stillThere(reviews, shown(image, places))).toMatchObject([{ lesson: "loose-joint" }]);
  });

  it("holds a problem that is back, wherever it is, when the artist calls it a limit", () => {
    const image = drawing(16, [body, BROWN]), reviews = new ReviewState();
    reviews.useLessons([{ id: "lost-in-the-dark", aspects: ["silhouette"], quoted: "It gets lost at night.", lookFor: "Is the edge seen?" }]);
    for (const [verdict, causes] of [["right", undefined], ["limit", ["pointed_out_before"]]] as const) {
      reviews.art.open({ id: verdict, frameNumber: 1, imageHash: hashPixels(image), points: [{ id: "lesson-1", aspect: "lesson", lesson: "lost-in-the-dark" }] });
      reviews.art.answer(verdict, [{ point: "lesson-1", verdict, seen: "The edge is dark against the night.", at: [10, 2], tried: "A paler edge was tried, and it looked like a halo." }]);
      expect(held(reviews, image, {}, [])?.causes).toEqual(causes);
    }
    expect(stillThere(reviews, shown(image, []))).toMatchObject([{ lesson: "lost-in-the-dark", quoted: "It gets lost at night." }]);
  });

  it("ends with the rounds, and is told all the same", () => {
    const reviews = new ReviewState(), rounds = Array.from({ length: MOST_ROUNDS }, (_, index) => drawing(16, [body, BROWN], [box(0, 4, 4, index + 1), STEEL]));
    for (const image of rounds) looked(reviews, image, { verdict: "fix", at: [10, 2] });
    const last = rounds.at(-1)!;
    looked(reviews, last, {});
    expect(held(reviews, last)).toBeNull();
    expect(stillThere(reviews, shown(last))).toHaveLength(1);
  });
});
