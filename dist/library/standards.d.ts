import type { CandidateCard, Limit, Measure, StandardAnswer, StandardCard, Subject } from "./cards.js";
import type { ItemEntry } from "./library.js";
/** Worked out from the files, like the state of a version. */
export type StandardState = "proposed" | "confirmed" | "refused" | "superseded" | "altered";
export interface StandardEntry {
    id: string;
    folder: string;
    state: StandardState;
    card: StandardCard;
    proposalHash: string;
    answer: StandardAnswer | null;
}
/** Whether something about this subject has to follow the rule. */
export declare const appliesTo: ({ subject: scope }: StandardCard, subject: Subject) => boolean;
export declare function limitText({ measure, min, max }: Limit): string;
/** Smallest and largest value of a measure in one version. Null when it was not measured. */
export declare function valueOf(measure: Measure, frames: CandidateCard["frames"], measured: Readonly<Record<string, unknown>>): readonly [number, number] | null;
/** Compares a version with the confirmed limits. It informs the person and refuses nothing. */
export declare function compareWithStandards(standards: readonly StandardEntry[], subject: Subject, frames: CandidateCard["frames"], measured: Readonly<Record<string, unknown>>): {
    followed: string[];
    outside: string[];
    notMeasured: string[];
} | null;
/**
 * Habits seen in the art that a person approved. They are never rules: they are worked out again each time, are written
 * nowhere, and one that a person already answered is not offered again.
 */
export declare function suggestStandards(items: readonly ItemEntry[], standards: readonly StandardEntry[], subject: Subject): Array<{
    limit: Limit;
    pieces: number;
    scope: Subject;
}>;
//# sourceMappingURL=standards.d.ts.map