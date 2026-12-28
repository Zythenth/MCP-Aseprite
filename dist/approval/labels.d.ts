import type { PixelArtRule } from "../image/pixelLint.js";
import type { ALL_TEMPORAL_RULES } from "../image/temporalAnalysis.js";
/** What the person reads about each rule of the analyses. */
export declare const RULE_LABELS: Record<PixelArtRule | (typeof ALL_TEMPORAL_RULES)[number], string>;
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
//# sourceMappingURL=labels.d.ts.map