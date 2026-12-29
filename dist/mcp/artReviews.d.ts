import type { ReviewAspect } from "../image/artReview.js";
import type { ReviewPoint } from "../image/artReviewSheet.js";
/** What is measured or asked in every drawing, and what was learned from earlier ones. */
export type AskedAspect = ReviewAspect | "lesson";
/** Two lessons are two things to answer for, so each one goes by its name. */
interface Asked {
    aspect: AskedAspect;
    lesson?: string;
}
export type ReviewVerdict = "right" | "fix" | "intended";
export interface ReviewAnswer {
    point: string;
    verdict: ReviewVerdict;
    seen: string;
    at?: number[];
}
export interface StoredReview {
    id: string;
    frameNumber: number;
    /** Pixels that were looked at. Another drawing needs another review. */
    imageHash: string;
    points: Array<Pick<ReviewPoint, "id" | "region" | "doubt"> & Asked>;
    answers: ReviewAnswer[];
    /** What an earlier review of these same pixels said to fix. It stands: looking again does not correct a drawing. */
    saidToFix: EarlierAnswer[];
    /** What was measured in these same pixels in an earlier review. A light is only measured when it is named, and leaving it out does not settle it. */
    doubted: EarlierAnswer[];
}
interface EarlierAnswer extends Asked {
    seen: string;
    verdict: ReviewVerdict;
}
/** What the agent saw in its own art, aspect by aspect. It is an opinion: nothing here approves anything. */
export declare class ArtReviews {
    private reviews;
    isEmpty(): boolean;
    snapshot(): StoredReview[];
    restore(data: unknown): void;
    open(review: Omit<StoredReview, "answers" | "saidToFix" | "doubted">): void;
    find(id: string): StoredReview | undefined;
    /** Takes the answers to all the points at once, so that none is left out in silence. */
    answer(id: string, answers: readonly ReviewAnswer[]): StoredReview;
    /** What the last answered review of this frame said to fix, when the drawing is another one now: what was corrected since. */
    toFixBefore(frameNumber: number, imageHash: string): Array<ReviewAnswer & Asked>;
    /** The review of exactly these pixels, when it was answered. */
    of(imageHash: string): StoredReview | undefined;
}
interface Said extends Asked {
    frame: number;
    seen: string;
}
export interface ReviewSummary {
    frames: number;
    reviewed: number;
    toFix: Said[];
    /** Said to be fixed, and later said to be right, with the same pixels. */
    takenBack: Said[];
    /** The program measured a doubt, and the agent answered that it is right or on purpose. */
    doubtsSetAside: Array<Said & {
        verdict: "right" | "intended";
    }>;
    /** Aspects of a frame that the program doubted, whatever was answered. */
    doubts: number;
}
/** What the reviews say of the frames of a sprite, for whoever decides. */
export declare function summarizeReviews(reviews: ArtReviews, hashes: readonly string[]): ReviewSummary;
export {};
//# sourceMappingURL=artReviews.d.ts.map