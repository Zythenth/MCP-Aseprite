import { expect, it } from "vitest";
import { describeMeasurement, measure } from "./support/measure.js";
import { buildVariations } from "./sets/variations.js";

it("judges the same movement alike at other amplitudes, frame counts and playback, and sees faults that last two frames", () => {
  const result = measure(buildVariations().cases);
  const summary = describeMeasurement("VARIATIONS", result);
  expect(result.sequences.falseAlarms / result.sequences.sound, summary).toBeLessThanOrEqual(0.02);
  expect(result.sequences.found / result.sequences.defects, summary).toBeGreaterThanOrEqual(0.9);
}, 60_000);
