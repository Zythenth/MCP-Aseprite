import { expect, it } from "vitest";
import { RULE_LABELS, reviewPointsForPeople, selfReviewForPeople, warningsForPeople } from "../../src/approval/labels.js";
import { PIXEL_ART_RULES } from "../../src/image/pixelLint.js";
import { ALL_TEMPORAL_RULES } from "../../src/image/temporalAnalysis.js";

it("has words in Portuguese for every rule that can reach the window", () => {
  const rules = [...PIXEL_ART_RULES, ...ALL_TEMPORAL_RULES];
  expect(rules.filter((rule) => !RULE_LABELS[rule] || /_/.test(RULE_LABELS[rule]))).toEqual([]);
  expect(Object.keys(RULE_LABELS).filter((rule) => !(rules as string[]).includes(rule)), "names of rules that do not exist").toEqual([]);
  expect(warningsForPeople([{ rule: "part_color_change", frames: [3, 1] }, { rule: "body_gap", frames: [2] }])).toEqual(["peça que muda de cor (quadros 1,3)", "buraco no corpo (quadro 2)"]);
});

it("says to the person, in one line for each aspect, what the agent waved away", () => {
  const at = (aspect: string, ...frames: number[]) => frames.map((frame) => ({ frame, aspect, seen: "The arm is drawn over the body." }));
  const points = reviewPointsForPeople({ toFix: at("light", 2), takenBack: at("volume", 1), doubtsSetAside: [...at("contact", 3, 1, 2), ...at("volume", 1)].map((one) => ({ ...one, verdict: "right" })) });
  expect(points).toEqual([
    { from: "agent", text: "luz, quadro 2: The arm is drawn over the body." },
    { from: "program", text: "encontro das partes (quadros 1-3) em dúvida, e a IA disse que está certo" },
    { from: "program", text: "volume (quadro 1) em dúvida, e a IA disse para corrigir e depois que está certo, sem mudar o desenho" },
  ]);
  expect(selfReviewForPeople({ frames: 1, reviewed: 1, toFix: [], takenBack: [], doubtsSetAside: [] })).toEqual([expect.stringContaining("não achou mais o que corrigir")]);
  expect(selfReviewForPeople({ frames: 1, reviewed: 1, toFix: [], takenBack: [], doubtsSetAside: at("contact", 1) }).join("\n")).not.toContain("não achou mais");
});
