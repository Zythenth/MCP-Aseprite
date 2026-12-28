import { type ImageBuffer } from "../image/png.js";
import type { FrameTag } from "./cards.js";
export interface Artwork {
    frames: ReadonlyArray<ImageBuffer>;
    durationsMs: readonly number[];
    tags: readonly FrameTag[];
}
/**
 * Identity of what a person sees: the pixels of every frame, their durations and the tags.
 * Saving a file again changes its bytes and not this value. The color under a fully transparent pixel does not count.
 */
export declare function hashArtwork({ frames, durationsMs, tags }: Artwork): string;
export interface FrameSheet {
    png: Buffer;
    columns: number;
    rows: number;
}
export declare const sheetColumns: (frames: number) => number;
/** All frames in one image, side by side and without gaps. */
export declare function buildFrameSheet(frames: ReadonlyArray<ImageBuffer>): FrameSheet;
export declare function cutFrameSheet(sheet: ImageBuffer, count: number, columns: number, width: number, height: number): ImageBuffer[];
//# sourceMappingURL=artHash.d.ts.map