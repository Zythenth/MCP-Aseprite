import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashPixels } from "../../src/image/pixelHash.js";
import type { ImageBuffer } from "../../src/image/png.js";
import { REVIEW_GROUNDS, reviewPictures } from "../../src/image/reviewPictures.js";
import { ArtReviewFolder, REVIEW_ASPECTS } from "../../src/mcp/independentReview.js";
import { heldBack, outsideReviewOf, shownFrames } from "../../src/mcp/refinement.js";
import { ReviewState } from "../../src/mcp/reviewState.js";
import { readLabel } from "../harness/readLabel.js";

/** A drawing goes on while somebody sees what can be better, whoever it is. */
describe("what holds a drawing back", () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "refinement-")); });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

  /** A bar of a given height on nothing: each height is another drawing. */
  function bar(height: number): ImageBuffer {
    const data = new Uint8Array(16 * 16 * 4);
    for (let y = 0; y < height; y++) for (let x = 4; x < 12; x++) data.set([120, 90, 60, 255], (y * 16 + x) * 4);
    return { width: 16, height: 16, data };
  }
  const seen = "The bar is seen as a flat block of a single color.";
  function lookAt(reviews: ReviewState, image: ImageBuffer, frameNumber: number, verdict: "right" | "fix"): void {
    const id = `review-${reviews.art.snapshot().length}`;
    reviews.art.open({ id, frameNumber, imageHash: hashPixels(image), points: [{ id: "volume-1", aspect: "volume", region: { x: 0, y: 0, width: 16, height: 16 } }] });
    reviews.art.answer(id, [{ point: "volume-1", verdict, seen, at: [5, 1] }]);
  }
  let folders = 0;
  function fromOutside(reviews: ReviewState, image: ImageBuffer, finds: boolean, answer?: "fix" | "disagree", upTo: "first" | "asked" | "all" = "all"): void {
    const review = ArtReviewFolder.create(path.join(root, String(folders++)), { drawing: "bar", width: 16, height: 16, painted: [4, 0, 8, 6], frames: [1], imageHashes: [hashPixels(image)], views: reviewPictures([{ frameNumber: 1, image }], { parts: [{ x: 4, y: 0, width: 8, height: 4 }], grounds: REVIEW_GROUNDS }), parts: [[4, 0, 8, 4]], asked: ["A bar of wood."], defects: [], lessons: [], alsoLookFor: [], round: 1 });
    const pictures = path.join(review.folder, "pictures"), opened = review.packet.pictures.map(({ file }) => readLabel(fs.readFileSync(path.join(pictures, file)).toString("base64"))!);
    review.recordFirstLook({
      reviewer: { role: "other_agent", knew: ["nothing"] }, opened, reading: "A brown block that hangs from the top of the picture.", parts: [{ part: "bar", region: [4, 0, 8, 2], told: true }],
      aspects: Object.fromEntries(REVIEW_ASPECTS.map((aspect) => [aspect, `For ${aspect}, there is only a block with straight sides.`])),
      findings: finds ? [{ aspect: "coherence", severity: "high", picture: "1-real-size.png", region: [4, 0, 8, 2], seen: "No grain and no joint are drawn on the block.", problem: "It could be anything that is brown and square." }] : [],
    });
    if (upTo !== "first") review.recordAsked({ asked: [{ item: 1, met: "yes", seen: "The color is that of wood, on every ground." }], findings: [] });
    if (upTo === "all") review.recordComparison({ lessons: [], artist: [], findings: [] });
    if (answer) review.recordAnswers({ matters: [], answers: [{ finding: "finding-1", verdict: answer, why: "It is said here why it is so, in some words." }] });
    reviews.lookedFromOutside({ folder: review.folder, frames: [1], imageHashes: [hashPixels(image)] });
  }
  const ask = (reviews: ReviewState, frames: Array<[number, ImageBuffer]>): string => heldBack(reviews, shownFrames(frames.map(([frameNumber, image]) => ({ frameNumber, image }))))?.message ?? "shown";
  const told = (reviews: ReviewState, image: ImageBuffer): any => outsideReviewOf(reviews, shownFrames([{ frameNumber: 1, image }]));

  it("is what anybody found in these pixels: a kinder look does not take it back", () => {
    const reviews = new ReviewState(), image = bar(3);
    lookAt(reviews, image, 1, "right");
    fromOutside(reviews, image, true);
    expect(ask(reviews, [[1, image]])).toMatch(/1 thing\(s\) of the look from outside wait for the answer of the artist/);
    fromOutside(reviews, image, false);
    expect(ask(reviews, [[1, image]]), "asked again until somebody finds nothing").toMatch(/wait for the answer of the artist/);
    const other = bar(4);
    lookAt(reviews, other, 1, "right");
    fromOutside(reviews, other, true, "fix");
    fromOutside(reviews, other, false);
    expect(ask(reviews, [[1, other]])).toMatch(/still to fix: "No grain/);
    expect(told(reviews, other)).toMatchObject({ framesLooked: 1, frames: 1, toFix: [{ aspect: "coherence" }] });
    const corrected = bar(5);
    lookAt(reviews, corrected, 1, "right");
    expect(ask(reviews, [[1, corrected]]), "the eyes of the artist alone do not close it").toMatch(/^The last look from outside left 1 thing\(s\) open: "No grain/);
    expect(told(reviews, corrected)).toMatchObject({ reviewer: null, satisfactory: false, earlier: [{ aspect: "coherence" }] });
    fromOutside(reviews, corrected, true, "disagree");
    expect(ask(reviews, [[1, corrected]]), "who makes it may disagree, and the person reads that").toBe("shown");
    expect(told(reviews, corrected)).toMatchObject({ satisfactory: true, missing: [], disagreed: [{ finding: { aspect: "coherence" } }] });
  });

  it("is not over by a look that nobody finished", () => {
    const reviews = new ReviewState();
    lookAt(reviews, bar(3), 1, "right");
    fromOutside(reviews, bar(3), true, "fix");
    for (const [height, upTo] of [[4, "first"], [5, "asked"]] as const) {
      lookAt(reviews, bar(height), 1, "right");
      fromOutside(reviews, bar(height), false, undefined, upTo);
      expect(ask(reviews, [[1, bar(height)]]), upTo).toMatch(/^The last look from outside left 1 thing\(s\) open: "No grain/);
      expect(told(reviews, bar(height)), upTo).toMatchObject({ satisfactory: false, earlier: [{ aspect: "coherence" }] });
    }
    fromOutside(reviews, bar(5), false);
    expect(ask(reviews, [[1, bar(5)]])).toBe("shown");
    expect(told(reviews, bar(5))).toMatchObject({ satisfactory: true, earlier: [] });
  });

  it("tells what the artist did not agree with, also when the drawing is another one now, and does not hold it", () => {
    const reviews = new ReviewState();
    lookAt(reviews, bar(3), 1, "right");
    fromOutside(reviews, bar(3), true, "disagree");
    lookAt(reviews, bar(4), 1, "right");
    expect(ask(reviews, [[1, bar(4)]])).toBe("shown");
    expect(told(reviews, bar(4))).toMatchObject({ reviewer: null, earlier: [], earlierAside: [{ aspect: "coherence" }] });
  });

  it("does not undo a look for a small thing, unless who makes the drawing says that it matters", () => {
    const review = (matters: string[], severity: "low" | "medium"): any => {
      const image = bar(3), folder = ArtReviewFolder.create(path.join(root, String(folders++)), { drawing: "bar", width: 16, height: 16, painted: [4, 0, 8, 6], frames: [1], imageHashes: [hashPixels(image)], views: reviewPictures([{ frameNumber: 1, image }], { parts: [], grounds: REVIEW_GROUNDS }), parts: [], asked: ["A bar of wood."], defects: [{ id: "artist-1", aspect: "own", at: [5, 1], seen: "Two of the pixels on the left rhyme.", verdict: "limit", tried: "Another tone was tried there." }], lessons: [], alsoLookFor: [], round: 1 });
      const opened = folder.packet.pictures.map(({ file }) => readLabel(fs.readFileSync(path.join(folder.folder, "pictures", file)).toString("base64"))!);
      folder.recordFirstLook({ reviewer: { role: "person", knew: ["nothing"] }, opened, reading: "A brown block that hangs from the top of the picture.", parts: [{ part: "bar", region: [4, 0, 8, 2], told: true }], aspects: Object.fromEntries(REVIEW_ASPECTS.map((aspect) => [aspect, `For ${aspect}, there is only a block with straight sides.`])), findings: [] });
      folder.recordAsked({ asked: [{ item: 1, met: "yes", seen: "The color is that of wood, on every ground." }], findings: [] });
      folder.recordComparison({ lessons: [], findings: [], artist: [{ defect: "artist-1", result: "missed", severity, seen: "The two pixels are there, one beside the other.", why: "The colors were not compared pixel by pixel." }] });
      folder.recordAnswers({ answers: [], matters });
      return folder.status();
    };
    expect(review([], "low")).toMatchObject({ satisfactory: true, missing: [], missed: [], missedSmall: [{ defect: { id: "artist-1" } }] });
    for (const status of [review(["artist-1"], "low"), review([], "medium")]) expect(status).toMatchObject({ satisfactory: false, missed: [{ defect: { id: "artist-1" } }], missedSmall: [] });
    expect(() => review(["artist-2"], "low")).toThrow(/not among the defects/);
  });

  it("ends after some rounds of the same frame, and not because there are many frames", () => {
    const reviews = new ReviewState(), frames = [1, 2, 3, 4, 5, 6].map((height): [number, ImageBuffer] => [height, bar(height)]);
    for (const [frameNumber, image] of frames) lookAt(reviews, image, frameNumber, "fix");
    expect(ask(reviews, frames)).toMatch(/still to fix/);
    for (const height of [7, 8, 9]) lookAt(reviews, bar(height), 1, "fix");
    expect(ask(reviews, [[1, bar(9)]]), "the fourth").toMatch(/still to fix/);
    expect(ask(reviews, [[1, bar(10)]]), "changed, and not looked at").toMatch(/Look at it again/);
    lookAt(reviews, bar(10), 1, "fix");
    expect(ask(reviews, [[1, bar(10)]]), "the fifth").toBe("shown");
    expect(ask(reviews, [[1, bar(10)], frames[1]]), "and it frees no other frame").toMatch(/^1 thing\(s\) are still to fix/);
    reviews.personAnswered();
    expect(ask(reviews, [[1, bar(10)]]), "the person answered, and the count starts again").toMatch(/still to fix/);
  });

  it("is not over by saying that it is right, with the same drawing", () => {
    const reviews = new ReviewState(), image = bar(3);
    lookAt(reviews, image, 1, "fix");
    lookAt(reviews, image, 1, "right");
    expect(ask(reviews, [[1, image]])).toMatch(/You said to fix 1 thing\(s\), and then said nothing or that they are right, with the same drawing/);
    reviews.art.open({ id: "again", frameNumber: 1, imageHash: hashPixels(image), points: [{ id: "volume-1", aspect: "volume", region: { x: 0, y: 0, width: 16, height: 16 } }] });
    reviews.art.answer("again", [{ point: "volume-1", verdict: "limit", seen, at: [5, 1], tried: "It was a mistake: the flat side is the one in the shade." }]);
    expect(ask(reviews, [[1, image]]), "with a reason that the person reads").toBe("shown");
  });

  it("holds what a look had, when its folder is gone too, and survives being kept", () => {
    const reviews = new ReviewState(), image = bar(3), again = new ReviewState();
    lookAt(reviews, image, 1, "right");
    fromOutside(reviews, image, true);
    again.restore(reviews.snapshot());
    expect(ask(again, [[1, image]])).toMatch(/wait for the answer of the artist/);
    fs.rmSync(reviews.outside[0].folder, { recursive: true });
    expect(ask(again, [[1, image]]), "nobody knows what it had").toMatch(/^A review from outside of this drawing is gone or was changed/);
    lookAt(again, bar(4), 1, "right");
    expect(ask(again, [[1, bar(4)]]), "nor for the next drawing").toMatch(/is gone or was changed/);
    expect(told(again, image), "and it is told that there was one").toMatchObject({ lost: 1, reviewer: null, framesLooked: 0 });
    fromOutside(again, image, false);
    expect([ask(again, [[1, image]]), told(again, image).lost], "another look settles it").toEqual(["shown", 0]);
  });

  it("shows the drawing at real size, over every ground, whatever its form", () => {
    for (const [width, height, frames] of [[16, 16, 1], [200, 24, 1], [48, 48, 4], [900, 700, 1]] as const) {
      const data = new Uint8Array(width * height * 4).fill(255), image = { width, height, data };
      const views = reviewPictures(Array.from({ length: frames }, (_, index) => ({ frameNumber: index + 1, image })), { parts: [{ x: 0, y: 0, width: 5, height: 5 }], grounds: REVIEW_GROUNDS });
      expect(views[0].name).toBe("1-real-size");
      expect(new Set(views.map(({ name }) => name)).size, "each has its name").toBe(views.length);
      for (const { image: { width: across, height: down, data: bytes } } of views) expect([bytes.length, across * down < 5_000_000]).toEqual([across * down * 4, true]);
    }
  });
});
