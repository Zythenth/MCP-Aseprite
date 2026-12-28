import { createHash } from "node:crypto";
import { lintPixelArt } from "../../../src/image/pixelArt.js";
import { analyzeAnimationTemporalPure } from "../../../src/image/temporalAnalysis.js";
import { resolveAnimationPlayback, type AnimationInspection } from "../../../src/mcp/animationSelection.js";
import type { Region } from "./canvas.js";
import { PROBLEMS, RULES_FOR, type Problem, type SequenceCase, type StillCase, type VisualCase } from "./cases.js";

export interface Observation {
  rule: string;
  severity: "info" | "warning";
  frames?: number[];
  region?: Region;
}

function observeStill(entry: StillCase): Observation[] {
  return lintPixelArt(entry.image, 10_000, { palette: entry.palette, asTile: entry.asTile }).findings
    .map(({ rule, severity, region, x, y }) => ({
      rule, severity, region: region ?? (x === undefined || y === undefined ? undefined : { x, y, width: 1, height: 1 }),
    }));
}

function observeSequence(entry: SequenceCase): Observation[] {
  const [first] = entry.frames;
  const inspection: AnimationInspection = {
    width: first.width,
    height: first.height,
    colorMode: "rgb",
    frames: entry.frames.map((_, index) => ({ frameNumber: index + 1, durationMs: entry.durationsMs?.[index] ?? 100 })),
    tags: [{ name: "case", from: 1, to: entry.frames.length, direction: "forward", repeats: entry.loop ? 0 : 1 }],
    layers: [],
  };
  const report = analyzeAnimationTemporalPure({
    width: first.width,
    height: first.height,
    playback: resolveAnimationPlayback(inspection, { tagName: "case" }),
    frameBuffers: entry.frames,
    locomotion: entry.locomotion,
  });
  return report.findings.map((finding) => ({ rule: finding.ruleId, severity: finding.severity, frames: finding.affectedFrames }));
}

export function observe(entry: VisualCase): Observation[] {
  return entry.kind === "still" ? observeStill(entry) : observeSequence(entry);
}

const REGION_MARGIN = 2;

/** A finding only counts as a hit when it points at the planted defect. */
export function pointsAtDefect(entry: VisualCase, observation: Observation): boolean {
  if (entry.kind === "sequence") return observation.frames?.some((frame) => entry.defectFrames?.includes(frame)) ?? false;
  // A finding without a position does not say where the defect is.
  if (!entry.region || !observation.region) return false;
  const a = entry.region, b = observation.region;
  return b.x <= a.x + a.width - 1 + REGION_MARGIN && b.x + b.width - 1 >= a.x - REGION_MARGIN
    && b.y <= a.y + a.height - 1 + REGION_MARGIN && b.y + b.height - 1 >= a.y - REGION_MARGIN;
}

export function imageHash(entry: VisualCase): string {
  const hash = createHash("sha256");
  for (const image of entry.kind === "still" ? [entry.image] : entry.frames) {
    hash.update(`${image.width}x${image.height}:`).update(image.data);
  }
  hash.update(JSON.stringify(entry.kind === "still"
    ? [entry.palette ?? null, entry.asTile ?? false]
    : [entry.loop, entry.durationsMs ?? null, entry.locomotion ?? null]));
  return hash.digest("hex");
}

/** Everything a case declares, so a changed label is noticed as much as a changed pixel. */
export function caseFingerprint(entry: VisualCase): string {
  const label = entry.kind === "still" ? entry.region ?? (entry.silent ? "silent" : null) : entry.defectFrames ?? null;
  return createHash("sha256").update(JSON.stringify([entry.id, entry.verdict, label])).update(imageHash(entry)).digest("hex");
}

export interface Tally {
  defects: number;
  /** Defects accused in the right place by a rule meant for that problem. */
  found: number;
  /** Defects with any warning in the right place, for comparison only. */
  touched: number;
  sound: number;
  falseAlarms: number;
}
export interface Measurement {
  byProblem: Record<Problem, Tally>;
  /** Sound images are shared between problems; here each distinct one counts once. */
  overall: Tally;
  stills: Tally;
  sequences: Tally;
  byRule: Record<string, { found: number; falseAlarms: number }>;
  missed: string[];
  alarmed: Array<{ id: string; rules: string[] }>;
}

const emptyTally = (): Tally => ({ defects: 0, found: 0, touched: 0, sound: 0, falseAlarms: 0 });

/** Only warnings count, because an "info" finding is a note. Plain surfaces are the exception: they must raise nothing at all. */
export function measure(cases: readonly VisualCase[]): Measurement {
  const byProblem = Object.fromEntries(PROBLEMS.map((problem) => [problem, emptyTally()])) as Record<Problem, Tally>;
  const overall = emptyTally(), stills = emptyTally(), sequences = emptyTally();
  const byRule: Measurement["byRule"] = {};
  const missed: string[] = [];
  const alarmed: Measurement["alarmed"] = [];
  const seen = new Set<string>();
  for (const entry of cases) {
    const everything = observe(entry);
    const accusations = entry.kind === "still" && entry.silent ? everything : everything.filter((observation) => observation.severity === "warning");
    const distinct = !seen.has(imageHash(entry));
    seen.add(imageHash(entry));
    const touching = entry.verdict === "defect" ? accusations.filter((observation) => pointsAtDefect(entry, observation)) : accusations;
    const relevant = entry.verdict === "defect" ? touching.filter((observation) => RULES_FOR[entry.problem].includes(observation.rule)) : touching;
    const rules = [...new Set(relevant.map((observation) => observation.rule))].sort();
    for (const target of distinct ? [byProblem[entry.problem], overall, entry.kind === "still" ? stills : sequences] : [byProblem[entry.problem]]) {
      if (entry.verdict === "defect") {
        target.defects++;
        if (rules.length > 0) target.found++;
        if (touching.length > 0) target.touched++;
      } else {
        target.sound++;
        if (rules.length > 0) target.falseAlarms++;
      }
    }
    if (distinct) for (const rule of rules) {
      byRule[rule] ??= { found: 0, falseAlarms: 0 };
      byRule[rule][entry.verdict === "defect" ? "found" : "falseAlarms"]++;
    }
    if (entry.verdict === "defect" && rules.length === 0) missed.push(entry.id);
    if (entry.verdict === "sound" && rules.length > 0) alarmed.push({ id: entry.id, rules });
  }
  return { byProblem, overall, stills, sequences, byRule, missed, alarmed };
}

export function describeMeasurement(title: string, result: Measurement, showCases = true): string {
  const line = (name: string, tally: Tally): string =>
    `${name.padEnd(22)} found ${`${tally.found}/${tally.defects}`.padEnd(7)} false alarms ${`${tally.falseAlarms}/${tally.sound}`.padEnd(7)} (any warning on the defect: ${tally.touched})`;
  return [
    title,
    ...PROBLEMS.map((problem) => line(problem, result.byProblem[problem])),
    line("distinct stills", result.stills),
    line("distinct sequences", result.sequences),
    line("all distinct images", result.overall),
    ...Object.entries(result.byRule).sort(([a], [b]) => a.localeCompare(b))
      .map(([rule, count]) => `  rule ${rule.padEnd(28)} found ${count.found}, false alarms ${count.falseAlarms}`),
    ...(showCases ? [
      `missed: ${result.missed.join(", ") || "none"}`,
      `alarmed: ${result.alarmed.map(({ id, rules }) => `${id} [${rules.join(" ")}]`).join(", ") || "none"}`,
    ] : []),
  ].join("\n");
}
