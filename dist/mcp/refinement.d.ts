import type { HeldCause } from "../approval/labels.js";
import type { ImageBuffer } from "../image/png.js";
import { type Finding, type ReviewStatus } from "./independentReview.js";
import type { LessonsInUse } from "./lessonsInUse.js";
import { type PointedOut, type StillThere } from "./pointedOut.js";
import type { ReviewState } from "./reviewState.js";
/** After this many different drawings of a frame with something to fix, since the user last answered, they see it as it is, with what is still open. Otherwise it could go on for ever. */
export declare const MOST_ROUNDS = 5;
export declare class StillToFix extends Error {
    readonly code = "STILL_TO_FIX";
}
type Left = Pick<Finding, "severity" | "seen"> & {
    aspect: string;
};
export interface Shown {
    frameNumber: number;
    hash: string; /** Where the person criticized an earlier version of it, as it is now. */
    pointedOut?: readonly PointedOut[];
}
/** What was written down by whoever looked from outside at any of these pixels, the newest first. */
export declare function outsideLooks(reviews: ReviewState, hashes: readonly string[]): ReviewStatus[];
export interface OutsideTold extends Omit<ReviewStatus, "own"> {
    frames: number;
    framesLooked: number;
    earlier: Left[];
    earlierAside: Left[];
    lost: number;
}
/** Of every look at a version, what the person is told. A better look after a bad one takes its place, but what the other found stays: asking again does not correct a drawing. Null when nobody ever looked. */
export declare function outsideReviewOf(reviews: ReviewState, shown: readonly Shown[]): OutsideTold | null;
/** The same, in the few words that a card and a window hold. */
export declare function tellOutside({ id, frames, framesLooked, reviewer, blind, guided, satisfactory, missing, back, notMet, missed, missedSmall, disputed, earlier, earlierAside, lost, toFix, open, limits, disagreed }: OutsideTold): {
    id: string;
    frames: number;
    framesLooked: number;
    reviewer: {
        role: "person" | "other_agent" | "artist";
        knew: ("artist_reasons" | "nothing" | "another_version" | "the_request" | "earlier_criticism")[];
    } | null;
    blind: boolean;
    guided: boolean;
    satisfactory: boolean;
    missing: string[];
    back: string[];
    notMet: string[];
    missed: number;
    missedSmall: number;
    lost: number;
    disputed: {
        aspect: string;
        seen: string;
        why: string;
        accepted: true | null;
    }[];
    earlier: Left[];
    earlierAside: Left[];
    toFix: Left[];
    open: Left[];
    limits: {
        notTried?: string | undefined;
        why: string;
        tried: string | undefined;
        severity: "low" | "medium" | "high";
        seen: string;
        aspect: string;
    }[];
    disagreed: {
        why: string;
        severity: "low" | "medium" | "high";
        seen: string;
        aspect: string;
    }[];
};
/**
 * What the artist and who looked from outside leave as it is, in a place that the person had already pointed at. That all of
 * them find it small says nothing of what the person finds: they were the ones who did not. It counts while the pixels of
 * that place are the ones that it was said of, whatever changed elsewhere and whatever was answered later.
 */
export declare function stillThere(reviews: ReviewState, frames: readonly Shown[]): StillThere[];
/** Frames that had something to fix, were changed, and were not looked at again. */
export declare const notLookedAgain: (reviews: ReviewState, frames: readonly Shown[]) => number[];
export interface Held {
    causes: HeldCause[];
    message: string;
}
/** Why these frames do not go to the user yet, or null. Each frame has its own rounds, so one that took too many frees no other. */
export declare function heldBack(reviews: ReviewState, frames: readonly Shown[], { alone }?: {
    alone?: boolean;
}): Held | null;
export declare const shownFrames: (frames: ReadonlyArray<{
    frameNumber: number;
    image: ImageBuffer;
}>, lessons?: LessonsInUse) => Shown[];
export {};
//# sourceMappingURL=refinement.d.ts.map