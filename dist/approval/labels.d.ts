import type { PixelArtRule } from "../image/pixelLint.js";
import type { ALL_TEMPORAL_RULES } from "../image/temporalAnalysis.js";
/** What the person reads about each rule of the analyses. */
export declare const RULE_LABELS: Record<PixelArtRule | (typeof ALL_TEMPORAL_RULES)[number], string>;
interface Asked {
    aspect: string;
    lesson?: string;
    place?: string; /** Of a limit: what was tried, or who asked to keep it. */
    tried?: string;
}
export declare const aspectForPeople: ({ aspect, lesson }: Asked) => string;
type ReviewPoints<Point> = Record<"toFix" | "takenBack" | "doubtsSetAside", ReadonlyArray<Point>> & {
    limits?: ReadonlyArray<Point>;
};
/** What the person reads about the review that the AI made of its own art, one line for each thing. */
export declare function selfReviewForPeople({ frames, reviewed, toFix, takenBack, doubtsSetAside, limits, notLookedAgain }: {
    notLookedAgain?: readonly number[];
    frames: number;
    reviewed: number;
} & ReviewPoints<Asked>): string[];
/** The same, for the points that a person accepts by approving. What the agent waved away is short, and one line for each aspect. */
export declare function reviewPointsForPeople({ toFix, takenBack, doubtsSetAside, limits }: ReviewPoints<Asked & {
    frame: number;
    seen: string;
}>): Array<{
    from: "agent" | "program";
    text: string;
}>;
export declare const warningForPeople: (rule: string, frames: string) => string;
export declare function deviationsForPeople(deviations: ReadonlyArray<{
    rule: string;
    frames?: readonly number[];
}>): string[];
/** One text for each thing that a person can recognize, with all of its frames. */
export declare function warningsForPeople(warnings: ReadonlyArray<{
    rule: string;
    frames: readonly number[];
}>): string[];
/** Of the texts in the window, at least, in points of the interface. */
export declare const TEXT_WIDTH = 480;
/** How much of the window a text takes, never less than it really does. The exact lines are made by the editor. */
export declare const roughWidth: (text: string) => number;
/** Something that a person has to read whole, in one line. */
export declare function pointText(text: string): string;
/** Why something was held back before it was shown to a person. */
export type HeldCause = "to_fix" | "taken_back" | "not_answered" | "not_looked_again" | "needs_another_look" | "pointed_out_before" | "no_outside_look";
/** What the person reads when something that was held is shown anyway. */
export declare const shownAnyway: (causes: readonly HeldCause[], reason: string) => string;
/** What stays as it is where the person had already criticized: their words, and what the AI says of it. */
export declare const pointedOutForPeople: (there: ReadonlyArray<{
    aspect: string;
    seen: string;
    quoted: string;
}>) => string[];
interface Seen {
    aspect: string;
    seen: string;
}
interface OutsideReview {
    frames: number;
    framesLooked: number;
    reviewer: {
        role: string;
        knew: string[];
    } | null;
    blind: boolean;
    guided?: boolean;
    satisfactory: boolean;
    missing: string[];
    limits: ReadonlyArray<Seen & {
        tried?: string;
        notTried?: string;
    }>;
    disagreed: ReadonlyArray<Seen & {
        why: string;
    }>;
    toFix: ReadonlyArray<Seen>;
    back: string[];
    notMet: string[];
    missedSmall: number;
    disputed: ReadonlyArray<Seen & {
        why: string;
    }>;
    earlier: ReadonlyArray<Seen>;
    earlierAside: ReadonlyArray<Seen>;
    lost: number;
}
/** What the person reads about the look of somebody else. Who that was is what the agent wrote down. */
export declare function outsideReviewForPeople(review: OutsideReview | null): string[];
/** What somebody else found and is still there, for the window of an approval. */
export declare function outsidePointsForPeople({ toFix, open, limits, disagreed }: {
    toFix: ReadonlyArray<{
        aspect: string;
        seen: string;
    }>;
    open: ReadonlyArray<{
        aspect: string;
        seen: string;
    }>;
    limits: ReadonlyArray<{
        finding: {
            aspect: string;
            seen: string;
        };
    }>;
    disagreed: ReadonlyArray<{
        finding: {
            aspect: string;
            seen: string;
        };
    }>;
}): Array<{
    from: "agent";
    text: string;
}>;
export {};
//# sourceMappingURL=labels.d.ts.map