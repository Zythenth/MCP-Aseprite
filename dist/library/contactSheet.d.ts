import type { ImageBuffer } from "../image/png.js";
export declare const SHEET_CAPACITY = 12;
/** Averages the pixels that share one place, so that a large image stays readable when small. Never enlarges. */
export declare function shrink(image: ImageBuffer, side: number): ImageBuffer;
/** Up to twelve small images in a grid, each under the number that the list gives it. */
export declare function composeContactSheet(entries: ReadonlyArray<{
    number: number;
    image: ImageBuffer;
}>): ImageBuffer;
/** One entry enlarged. Several frames go in a grid at the same scale. */
export declare function composeDetail(frames: readonly ImageBuffer[], side?: number): ImageBuffer;
//# sourceMappingURL=contactSheet.d.ts.map