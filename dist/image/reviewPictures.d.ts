import type { ImageBuffer } from "./png.js";
import type { PixelRegion } from "./spriteMap.js";
export type Rgb = [number, number, number];
/** A light, a middle and a dark ground. A drawing that is read on one of them can be lost on another. */
export declare const REVIEW_GROUNDS: readonly Rgb[];
export interface ReviewView {
    name: string;
    shows: string;
    image: ImageBuffer;
}
export declare function enlarge({ width, height, data }: ImageBuffer, by: number): ImageBuffer;
export declare function crop({ width, height, data }: ImageBuffer, region: PixelRegion): ImageBuffer;
/** One beside the other, on a quiet gray. */
export declare function inARow(images: readonly ImageBuffer[]): ImageBuffer;
/** The drawing at its real size, over each ground and as a shape. Nothing is enlarged, so this is what the player sees. */
export declare const atRealSize: (images: readonly ImageBuffer[], grounds?: readonly Rgb[]) => ImageBuffer;
/**
 * Everything that somebody needs to judge a drawing without a word from who made it: real size, enlarged and as a shape,
 * over several grounds, and from close the parts that were worked on. What is measured or meant is not here.
 */
export declare function reviewPictures(frames: ReadonlyArray<{
    frameNumber: number;
    image: ImageBuffer;
}>, { parts, grounds }: {
    parts: readonly PixelRegion[];
    grounds?: readonly Rgb[];
}): ReviewView[];
//# sourceMappingURL=reviewPictures.d.ts.map