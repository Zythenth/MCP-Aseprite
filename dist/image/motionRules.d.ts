import type { ImageBuffer } from "./png.js";
import { type PixelRegion } from "./spriteMap.js";
export declare const BODY_RULES: readonly ["body_jitter", "proportion_change", "missing_part", "part_color_change", "body_gap", "outline_loss", "blended_frame", "facing_flip", "foot_sliding"];
export type BodyRule = (typeof BODY_RULES)[number];
/** How the character moves through the canvas while the cycle plays. */
export interface LocomotionInput {
    /** "in_place": the game moves the unit, so a planted foot must recede. "travelling": the figure crosses the canvas and a planted foot must stay. */
    kind: "in_place" | "travelling";
    /** Pixels the unit advances per frame. */
    stridePx: number;
    facing: "left" | "right";
}
export interface BodyFinding {
    rule: BodyRule | "isolated_pixel_flicker";
    severity: "warning" | "info";
    confidence: "high" | "medium" | "low";
    /** Positions in the playback sequence, starting at zero. */
    steps: number[];
    /** Positions of the good frames that show the difference. */
    comparedWith?: number[];
    region?: PixelRegion;
    metrics: Record<string, unknown>;
    description: string;
    suggestion: string;
}
export interface BodyReport {
    findings: BodyFinding[];
    notEvaluated: Array<{
        rule: BodyFinding["rule"];
        reason: string;
    }>;
}
/** Rules that look at the figure itself: they measure against its size and against the neighboring frames. */
export declare function analyzeBody(images: readonly ImageBuffer[], loop: boolean, locomotion?: LocomotionInput): BodyReport;
//# sourceMappingURL=motionRules.d.ts.map