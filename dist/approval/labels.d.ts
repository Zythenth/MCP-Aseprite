import type { PixelArtRule } from "../image/pixelLint.js";
import type { ALL_TEMPORAL_RULES } from "../image/temporalAnalysis.js";
/** What the person reads about each rule of the analyses. */
export declare const RULE_LABELS: Record<PixelArtRule | (typeof ALL_TEMPORAL_RULES)[number], string>;
interface Asked {
    aspect: string;
    lesson?: string;
}
export declare const aspectForPeople: ({ aspect, lesson }: Asked) => string;
type ReviewPoints<Point> = Record<"toFix" | "takenBack" | "doubtsSetAside", ReadonlyArray<Point>>;
/** What the person reads about the review that the AI made of its own art, one line for each thing. */
export declare function selfReviewForPeople({ frames, reviewed, toFix, takenBack, doubtsSetAside }: {
    frames: number;
    reviewed: number;
} & ReviewPoints<Asked>): string[];
/** The same, for the points that a person accepts by approving. What the agent waved away is short, and one line for each aspect. */
export declare function reviewPointsForPeople({ toFix, takenBack, doubtsSetAside }: ReviewPoints<Asked & {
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
export {};
//# sourceMappingURL=labels.d.ts.map