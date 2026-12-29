import type { ImageBuffer } from "../image/png.js";
import type { PixelRegion } from "../image/spriteMap.js";
export declare const SHEET_CAPACITY = 12;
/** Up to twelve small images in a grid, each under the number that the list gives it. */
export declare function composeContactSheet(entries: ReadonlyArray<{
    number: number;
    image: ImageBuffer;
}>): ImageBuffer;
/** One entry enlarged. Several frames go in a grid at the same scale. */
export declare function composeDetail(frames: readonly ImageBuffer[], side?: number): ImageBuffer;
export interface ComparedPicture {
    image: ImageBuffer;
    region?: PixelRegion;
}
/**
 * What a person criticized and, when there is one, a correction, side by side over the same color. With a region, the
 * first panel is the whole drawing with that place framed, and the others show it from close.
 */
export declare function composeComparison(before: ComparedPicture, after: ComparedPicture | null, over?: readonly number[]): {
    image: ImageBuffer;
    panels: string[];
};
//# sourceMappingURL=contactSheet.d.ts.map