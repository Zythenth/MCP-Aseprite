import { expect, it } from "vitest";
import { describeMeasurement, measure } from "./support/measure.js";
import { buildTuningSet } from "./sets/tuning.js";

const result = measure(buildTuningSet().cases);
const summary = describeMeasurement("TUNING", result);

it.each(["stills", "sequences"] as const)("sees the planted defects of the tuning %s without accusing the correct ones", (kind) => {
  const tally = result[kind];
  expect(tally.found / tally.defects, summary).toBeGreaterThanOrEqual(0.95);
  expect(tally.falseAlarms / tally.sound, summary).toBeLessThanOrEqual(0.05);
});
