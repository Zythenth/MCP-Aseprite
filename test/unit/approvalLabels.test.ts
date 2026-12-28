import { expect, it } from "vitest";
import { RULE_LABELS, warningsForPeople } from "../../src/approval/labels.js";
import { PIXEL_ART_RULES } from "../../src/image/pixelLint.js";
import { ALL_TEMPORAL_RULES } from "../../src/image/temporalAnalysis.js";

it("has words in Portuguese for every rule that can reach the window", () => {
  const rules = [...PIXEL_ART_RULES, ...ALL_TEMPORAL_RULES];
  expect(rules.filter((rule) => !RULE_LABELS[rule] || /_/.test(RULE_LABELS[rule]))).toEqual([]);
  expect(Object.keys(RULE_LABELS).filter((rule) => !(rules as string[]).includes(rule)), "names of rules that do not exist").toEqual([]);
  expect(warningsForPeople([{ rule: "part_color_change", frames: [3, 1] }, { rule: "body_gap", frames: [2] }])).toEqual(["peça que muda de cor (quadros 1,3)", "buraco no corpo (quadro 2)"]);
});
