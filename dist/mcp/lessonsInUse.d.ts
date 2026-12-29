import type { Subject } from "../library/cards.js";
import type { ImageBuffer } from "../image/png.js";
import { type Criticized, type PointedOut } from "./pointedOut.js";
import type { LessonNote, ReviewState } from "./reviewState.js";
/** What a search says of the drawing that will be made. */
export type DrawingInMind = Subject & {
    assetId?: string;
};
/** What the library tools offer to the ones that look at the art. */
export interface LessonSource {
    /** How many lessons the library has in use. */
    count(): number;
    /**
     * Before and after, or null when the lesson is not there any more, when its picture was changed, or when its correction is
     * what another of `asked` criticizes: then the picture of that one shows how the story went on.
     */
    compare(id: string, asked: readonly string[]): {
        image: ImageBuffer;
        panels: string[];
    } | null;
    /** The places that were criticized in earlier versions of this very drawing, looked up or not, while the person approved no correction of them. */
    pointedOut?(image: ImageBuffer): Criticized[];
    /** What earlier outside looks did not see, as questions for the next one. */
    questions?(): string[];
    /** Files one more of them. */
    missed?(gap: {
        id: string;
        aspect: string;
        why: string;
        ask: string;
        review: string;
    }): Promise<boolean>;
}
/** For who reviews without having asked for the lessons of this drawing. */
export declare const nobodyLooked: (count: number) => string;
/**
 * The lessons that library_query brought. They go to the sprite that is painted or reviewed next and stay with it, also
 * after a restart. Asking again about the same drawing adds to them, and asking about another one starts over. They only ask: no answer stops the painting or the review.
 */
export declare class LessonsInUse {
    private readonly reviews;
    source: LessonSource | null;
    private waiting;
    private about;
    private readonly asked;
    constructor(reviews: ReviewState);
    /** An empty search also counts: it says that nothing is known about this drawing. */
    found(lessons: readonly LessonNote[], about?: DrawingInMind): void;
    /** Those of the active sprite. */
    ofSprite(): readonly LessonNote[];
    /** Where the person criticized an earlier version of this drawing, as it is in the library now. */
    pointedOut(image: ImageBuffer): PointedOut[];
    /** How many there are, when nobody looked for the ones of this sprite. */
    neverLookedUp(): number;
    /** One of them, once for each sprite, when what was just painted lets it be seen. */
    next(document: string, image: ImageBuffer, pass?: string): string | null;
}
//# sourceMappingURL=lessonsInUse.d.ts.map