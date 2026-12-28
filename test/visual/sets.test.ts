import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROBLEMS } from "./support/cases.js";
import { caseFingerprint, imageHash } from "./support/measure.js";
import { buildTuningSet } from "./sets/tuning.js";
import { buildValidationSet } from "./sets/validation.js";

const MINIMUM_PER_VERDICT = 5;

describe("visual case sets", () => {
  const tuning = buildTuningSet().cases;
  const validation = buildValidationSet().cases;

  it.each(PROBLEMS)("has enough correct and incorrect images of %s in both sets", (problem) => {
    for (const cases of [tuning, validation]) for (const verdict of ["defect", "sound"] as const) {
      const images = cases.filter((entry) => entry.problem === problem && entry.verdict === verdict);
      expect(new Set(images.map(imageHash)).size).toBeGreaterThanOrEqual(MINIMUM_PER_VERDICT);
    }
  });

  it("never labels the same image as correct and incorrect", () => {
    const verdicts = new Map<string, string>();
    for (const entry of [...tuning, ...validation]) {
      const hash = imageHash(entry);
      expect(verdicts.get(hash) ?? entry.verdict, entry.id).toBe(entry.verdict);
      verdicts.set(hash, entry.verdict);
    }
  });

  it("shares no image between the two sets", () => {
    const known = new Set(tuning.map(imageHash));
    expect(validation.filter((entry) => known.has(imageHash(entry))).map((entry) => entry.id)).toEqual([]);
  });

  it("keeps the validation set exactly as it was frozen", () => {
    const lock = JSON.parse(readFileSync(new URL("./validation.lock.json", import.meta.url), "utf8")) as Record<string, string>;
    expect(Object.fromEntries(validation.map((entry) => [entry.id, caseFingerprint(entry)]))).toEqual(lock);
  });
});
