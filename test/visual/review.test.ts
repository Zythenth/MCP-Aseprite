import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reviewArt } from "../../src/image/artReview.js";
import { buildReviewSheet } from "../../src/image/artReviewSheet.js";
import { describeScore, fingerprint, score } from "./review/measure.js";
import type { ReviewCase } from "./review/shapes.js";
import { buildReviewTuning } from "./review/tuning.js";
import { buildReviewValidation } from "./review/validation.js";

const tuning = buildReviewTuning().cases, validation = buildReviewValidation().cases;
const doubts = ({ image, lights, aspect }: ReviewCase) => reviewArt(image, { lights }).notes.filter((note) => note.aspect === aspect).map(({ region }) => region);

describe("review of contact, light and volume", () => {
  it("doubts the planted defects of the tuning drawings, and hardly ever the correct ones", () => {
    const result = score(tuning, doubts), summary = describeScore("TUNING", result);
    expect(result.all.found / result.all.defects, summary).toBeGreaterThanOrEqual(0.95);
    expect(result.all.alarmed / result.all.sound, summary).toBeLessThanOrEqual(0.05);
  });

  it("keeps the drawings held back exactly as they were frozen, and shares none with the tuning ones", () => {
    const lock = JSON.parse(readFileSync(new URL("./review/validation.lock.json", import.meta.url), "utf8"));
    expect(Object.fromEntries(validation.map((entry) => [entry.id, fingerprint(entry)]))).toEqual(lock);
    const pixels = ({ image }: ReviewCase): string => `${image.width} ${Buffer.from(image.data).toString("base64")}`, known = new Set(tuning.map(pixels));
    expect(validation.filter((entry) => known.has(pixels(entry))).map(({ id }) => id)).toEqual([]);
  });

  it("guesses what gives light, and accuses nothing for a guess", () => {
    const { image } = tuning.find(({ id }) => id.endsWith("lights-nothing"))!, guessed = reviewArt(image);
    expect(guessed.lights).toMatchObject([{ declared: false }]);
    expect(guessed.notes.filter(({ aspect }) => aspect === "light")).toEqual([]);
  });

  it("shows from close every place that it doubts", () => {
    for (const entry of [...tuning, ...validation].filter(({ aspect }) => aspect === "contact")) {
      const { points, pictures, notes } = buildReviewSheet(entry.image);
      for (const { region } of notes.filter(({ aspect }) => aspect === "contact").slice(0, 3)) {
        const shown = points.filter(({ aspect }) => aspect === "contact").flatMap((point) => point.pictures.map((number) => pictures[number - 1]));
        const seen = shown.find(({ crop }) => crop && crop.x <= region.x && crop.y <= region.y && crop.x + crop.width >= region.x + region.width && crop.y + crop.height >= region.y + region.height);
        expect(seen?.scale, entry.id).toBeGreaterThanOrEqual(8);
      }
      expect(pictures.length).toBeLessThanOrEqual(8);
      expect(pictures.every(({ image }) => image.width <= 480 && image.height <= 260), entry.id).toBe(true);
    }
  });

  it("tells how many doubts it leaves out, and measures two long borders in the time of their size", { timeout: 20_000 }, () => {
    const draw = (width: number, height: number, solid: (x: number, y: number) => boolean) => {
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (solid(x, y)) data.set([80, 120, 200, 255], (y * width + x) * 4);
      return { width, height, data };
    };
    // Four bars in a row, with one empty column between each and the next, and a base under none of them.
    const bars = draw(24, 24, (x, y) => x % 6 !== 5 && y > 2 && y < 20);
    expect(buildReviewSheet(bars)).toMatchObject({ moreMeetings: 0, notes: [{ rule: "parts_apart" }, { rule: "parts_apart" }, { rule: "parts_apart" }] });
    const corners = draw(23, 23, (x, y) => x !== 11 && y !== 11);
    expect(buildReviewSheet(corners).moreMeetings, "each touches the other three").toBe(3);
    const combs = draw(1024, 1024, (x, y) => (x < 511 ? y % 2 === 0 || x < 4 : x > 513 && (y % 2 === 0 || x > 1020)));
    expect(reviewArt(combs).notes).toMatchObject([{ rule: "parts_apart", details: { transparentPixelsBetween: 3 } }]);
  });
});
