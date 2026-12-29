import type { ReviewAspect } from "../image/artReview.js";
import type { ReviewPoint } from "../image/artReviewSheet.js";
import type { PointedOut } from "./pointedOut.js";
/** What is measured or asked in every drawing, and what was learned from earlier ones. */
/** `own` is what the artist sees as weak and no question asked. */
export type AskedAspect = ReviewAspect | "lesson" | "own";
/** Two lessons are two things to answer for, so each one goes by its name. */
interface Asked {
    aspect: AskedAspect;
    lesson?: string;
    place?: string;
}
/** `limit`: weak, and trying showed that it does not get better here, or only by losing something else, or the user wants that part as it is. */
export type ReviewVerdict = "right" | "fix" | "intended" | "limit";
export interface ReviewAnswer {
    point: string;
    verdict: ReviewVerdict;
    seen: string;
    at?: number[];
    tried?: string;
}
export interface StoredReview {
    id: string;
    frameNumber: number;
    /** Pixels that were looked at. Another drawing needs another review. */
    imageHash: string;
    points: Array<Pick<ReviewPoint, "id" | "region" | "doubt"> & Asked>;
    answers: ReviewAnswer[];
    /** Where the person criticized an earlier version of this drawing. Missing in older ones. */
    pointedOut?: PointedOut[];
    /** When it was answered. */
    at?: number;
    /** What an earlier review of these same pixels said to fix. It stands: looking again does not correct a drawing. */
    saidToFix: EarlierAnswer[];
    /** What was left as it is in earlier reviews of these same pixels. The person hears of it where they had criticized. Missing in older ones. */
    leftBefore?: LeftAsIs[];
    /** What was measured in these same pixels in an earlier review. A light is only measured when it is named, and leaving it out does not settle it. */
    doubted: EarlierAnswer[];
}
/** A weak thing that stays: `limit`, or odd on purpose. */
export interface LeftAsIs extends Asked {
    seen: string;
    at?: number[];
}
interface EarlierAnswer extends Asked {
    seen: string;
    verdict: ReviewVerdict;
    at?: number[];
}
/** What the agent saw in its own art, aspect by aspect. It is an opinion: nothing here approves anything. */
export declare class ArtReviews {
    private reviews;
    isEmpty(): boolean;
    snapshot(): StoredReview[];
    restore(data: unknown): void;
    open(review: Omit<StoredReview, "answers" | "saidToFix" | "leftBefore" | "doubted">): void;
    find(id: string): StoredReview | undefined;
    /** Takes the answers to all the points at once, so that none is left out in silence. */
    answer(id: string, answers: readonly ReviewAnswer[], nothingElseWeak?: boolean): StoredReview;
    /** What the last answered review of this frame said to fix, when the drawing is another one now: what was corrected since. */
    toFixBefore(frameNumber: number, imageHash: string): Array<ReviewAnswer & Asked>;
    /** What the artist sees as weak in exactly these pixels, for somebody else to compare. */
    defectsOf(imageHash: string): Array<{
        aspect: string;
        at?: number[];
        seen: string;
        verdict: "fix" | "limit" | "intended";
        tried?: string;
    }>;
    /** The review of exactly these pixels, when it was answered. */
    of(imageHash: string): StoredReview | undefined;
}
/** All that the artist left as it is in these pixels, in this review of them and in the ones before. Looking again does not correct a drawing. */
export declare function leftAsIs(review: StoredReview): LeftAsIs[];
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
    /** Weak, and tried without getting better. */
    limits: Array<Said & {
        tried: string;
    }>;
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