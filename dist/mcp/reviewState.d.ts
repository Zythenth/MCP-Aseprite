import type { ImageBuffer } from "../image/png.js";
import type { PixelArtFinding } from "../image/pixelArt.js";
import { ArtReviews } from "./artReviews.js";
import { type KnownLayer } from "./knownLayer.js";
export interface ReviewCheckpoint {
    id: string;
    label: string;
    createdAt: string;
    revision: number;
    frameNumber: number;
    layer?: KnownLayer;
    image: ImageBuffer;
}
export interface LintWaiver {
    id: string;
    rule: PixelArtFinding["rule"];
    reason: string;
    createdAt: string;
    frameNumber?: number;
    layer?: KnownLayer;
    x?: number;
    y?: number;
}
/** A problem that a person pointed out in earlier art, as a question for this sprite. */
export interface LessonNote {
    id: string;
    aspects: string[];
    quoted: string;
    lookFor: string;
}
export declare class ReviewState {
    private checkpoints;
    private waivers;
    readonly art: ArtReviews;
    /** Null while nobody looked in the library for this sprite. */
    private lessons;
    isEmpty(): boolean;
    snapshot(): unknown;
    useLessons(lessons: LessonNote[]): void;
    lessonsInUse(): readonly LessonNote[] | null;
    restore(data: any): void;
    /** The sprite was closed and opened again. */
    documentReopened(): void;
    addCheckpoint(checkpoint: Omit<ReviewCheckpoint, "id" | "createdAt">): ReviewCheckpoint;
    getCheckpoint(id: string): ReviewCheckpoint | undefined;
    listCheckpoints(): Array<Omit<ReviewCheckpoint, "image"> & {
        width: number;
        height: number;
    }>;
    deleteCheckpoint(id: string): boolean;
    addWaiver(waiver: Omit<LintWaiver, "id" | "createdAt">): LintWaiver;
    listWaivers(): LintWaiver[];
    deleteWaiver(id: string): boolean;
    applyWaivers(findings: PixelArtFinding[], context: {
        frameNumber?: number;
        layer?: KnownLayer;
    }): {
        findings: PixelArtFinding[];
        suppressed: Array<{
            finding: PixelArtFinding;
            waiverId: string;
        }>;
    };
}
//# sourceMappingURL=reviewState.d.ts.map