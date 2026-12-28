import { expect, it } from "vitest";
import { describeMeasurement, measure } from "./support/measure.js";
import { buildTuningSet } from "./sets/tuning.js";
import { buildValidationSet } from "./sets/validation.js";
import { reviewArt } from "../../src/image/artReview.js";
import { ASPECTS, describeScore, score } from "./review/measure.js";
import { buildReviewValidation } from "./review/validation.js";

// Runs only through "npm run test:visual:validation". See README.md in this folder.
const result = measure(buildValidationSet().cases);
console.info(describeMeasurement("TUNING", measure(buildTuningSet().cases)));
// Case names stay hidden by default, so a failure is not fixed by looking at the image that failed.
console.info(describeMeasurement("VALIDATION", result, process.env.SHOW_VALIDATION_CASES === "1"));

it.each(["stills", "sequences"] as const)("sees at least 80%% of the defects in %s with at most 20%% of false alarms", (kind) => {
  const tally = result[kind];
  expect(tally.found / tally.defects).toBeGreaterThanOrEqual(0.8);
  expect(tally.falseAlarms / tally.sound).toBeLessThanOrEqual(0.2);
});

const review = score(buildReviewValidation().cases, ({ image, lights, aspect }) => reviewArt(image, { lights }).notes.filter((note) => note.aspect === aspect).map(({ region }) => region));
console.info(describeScore("REVIEW OF CONTACT, LIGHT AND VOLUME", review, process.env.SHOW_VALIDATION_CASES === "1"));

it.each(ASPECTS)("doubts most of the drawings with a defect of %s, and few of the others", (aspect) => {
  expect(review[aspect].found / review[aspect].defects).toBeGreaterThanOrEqual(0.8);
  expect(review[aspect].alarmed / review[aspect].sound).toBeLessThanOrEqual(0.25);
});
