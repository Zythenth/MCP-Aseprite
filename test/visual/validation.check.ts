import { expect, it } from "vitest";
import { describeMeasurement, measure } from "./support/measure.js";
import { buildTuningSet } from "./sets/tuning.js";
import { buildValidationSet } from "./sets/validation.js";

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
