import { type ReviewAspect, type ReviewNote } from "./artReview.js";
import type { ImageBuffer } from "./png.js";
import type { PixelRegion } from "./spriteMap.js";
export interface ReviewPoint {
    id: string;
    aspect: ReviewAspect;
    /** Position of its pictures in the answer, from 1. */
    pictures: number[];
    region?: PixelRegion;
    measured?: Record<string, unknown>;
    /** Measured as doubtful. It may still be on purpose. */
    doubt?: string;
}
export interface ReviewPicture {
    image: ImageBuffer;
    shows: string;
    crop?: PixelRegion;
    scale: number;
}
export interface ReviewSheet {
    pictures: ReviewPicture[];
    points: ReviewPoint[];
    questions: Partial<Record<ReviewAspect, string>>;
    possibleLights: PixelRegion[]; /** Doubts about meetings that are not among the points. */
    moreMeetings: number;
    notes: ReviewNote[];
}
/** The drawing seen in one way for each thing that has to be judged, and what to answer about it. */
export declare function buildReviewSheet(image: ImageBuffer, { lights: declared }?: {
    lights?: ReadonlyArray<{
        x: number;
        y: number;
    }>;
}): ReviewSheet;
/**
 * One question for the evaluation of an intervention, about what was just painted and what it meets, or null when there is
 * nothing in particular to ask. The region holds all that has to be seen for the answer.
 */
export declare function questionFor(image: ImageBuffer, bounds: PixelRegion, { pass }?: {
    pass?: string;
}): {
    text: string;
    region?: PixelRegion;
} | null;
//# sourceMappingURL=artReviewSheet.d.ts.map