import type { CandidateCard, Limit, Measure, StandardAnswer, StandardCard, Subject } from "./cards.js";
import type { ItemEntry } from "./library.js";
import { SUBJECT_FIELDS } from "./libraryConfig.js";

/** Worked out from the files, like the state of a version. */
export type StandardState = "proposed" | "confirmed" | "refused" | "superseded" | "altered";
export interface StandardEntry { id: string; folder: string; state: StandardState; card: StandardCard; proposalHash: string; answer: StandardAnswer | null }

/** Fewer pieces than this show a coincidence, not a habit. */
const PIECES_FOR_A_HABIT = 3;
const SUGGESTED: readonly Measure[] = ["canvasWidth", "canvasHeight", "figureHeight", "colors"];

const sameSubject = (left: Subject, right: Subject): boolean => SUBJECT_FIELDS.every((field) => left[field] === right[field]);

/** Whether something about this subject has to follow the rule. */
export const appliesTo = ({ subject: scope }: StandardCard, subject: Subject): boolean => SUBJECT_FIELDS.every((field) => scope[field] === undefined || scope[field] === subject[field]);

export function limitText({ measure, min, max }: Limit): string {
  return `${measure} ${min === undefined ? `up to ${max}` : max === undefined ? `${min} or more` : min === max ? min : `${min} to ${max}`}`;
}

/** Smallest and largest value of a measure in one version. Null when it was not measured. */
export function valueOf(measure: Measure, frames: CandidateCard["frames"], measured: Readonly<Record<string, unknown>>): readonly [number, number] | null {
  if (measure === "canvasWidth") return [frames.width, frames.width];
  if (measure === "canvasHeight") return [frames.height, frames.height];
  if (measure === "frames") return [frames.count, frames.count];
  const found = /^(\d+)(?:-(\d+))?$/.exec(String(measured[measure] ?? ""));
  return found ? [Number(found[1]), Number(found[2] ?? found[1])] : null;
}

/** Compares a version with the confirmed limits. It informs the person and refuses nothing. */
export function compareWithStandards(standards: readonly StandardEntry[], subject: Subject, frames: CandidateCard["frames"], measured: Readonly<Record<string, unknown>>): { followed: string[]; outside: string[]; notMeasured: string[] } | null {
  const result = { followed: [] as string[], outside: [] as string[], notMeasured: [] as string[] };
  const limits = standards.filter(({ state, card }) => state === "confirmed" && card.limit && appliesTo(card, subject));
  for (const { id, card } of limits) {
    const limit = card.limit!, value = valueOf(limit.measure, frames, measured);
    if (!value) result.notMeasured.push(id);
    else if (value[0] < (limit.min ?? 0) || value[1] > (limit.max ?? Infinity)) result.outside.push(`${id}: ${value[0] === value[1] ? value[0] : value.join("-")}, and the rule is ${limitText(limit)}`);
    else result.followed.push(id);
  }
  return limits.length ? result : null;
}

/**
 * Habits seen in the art that a person approved. They are never rules: they are worked out again each time, are written
 * nowhere, and one that a person already answered is not offered again.
 */
export function suggestStandards(items: readonly ItemEntry[], standards: readonly StandardEntry[], subject: Subject): Array<{ limit: Limit; pieces: number; scope: Subject }> {
  const scope: Subject = Object.fromEntries((["faction", "type"] as const).flatMap((field) => subject[field] === undefined ? [] : [[field, subject[field]]]));
  const cards = items.flatMap((item) => !item.trial && item.current?.card && SUBJECT_FIELDS.every((field) => scope[field] === undefined || scope[field] === item.current!.card!.subject[field]) ? [item.current.card] : []);
  if (cards.length < PIECES_FOR_A_HABIT) return [];
  return SUGGESTED.flatMap((measure) => {
    if (standards.some(({ state, card }) => state !== "superseded" && card.limit?.measure === measure && (sameSubject(card.subject, scope) || state === "confirmed" && appliesTo(card, scope)))) return [];
    const values = cards.flatMap((card) => { const value = valueOf(measure, card.frames, card.measured); return value ? [value] : []; });
    if (values.length < PIECES_FOR_A_HABIT) return [];
    const min = Math.min(...values.map(([low]) => low)), max = Math.max(...values.map(([, high]) => high));
    // Values that are all over the place say nothing about how the art is made.
    return max > Math.max(min * 1.5, min + 3) ? [] : [{ limit: { measure, min, max }, pieces: values.length, scope }];
  });
}
