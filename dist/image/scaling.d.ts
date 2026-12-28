import type { ImageBuffer } from "./png.js";
export interface ScaledImageResult {
    data: Uint8Array;
    width: number;
    height: number;
    scale: number;
}
/** The largest picture for a client. Models see less than this, and larger ones take gigabytes. */
export declare const MAX_SHOWN_PIXELS: number;
/** The scale asked for, or the largest one that fits. */
export declare function fittingScale(width: number, height: number, scale: number): number;
/**
 * Scales an RGBA image buffer using strict nearest-neighbor integer scaling.
 * `scale` in the result is smaller than asked for when the picture would be too large.
 * Guarantees zero bilinear blurring or anti-aliasing interpolation for pixel art.
 */
export declare function scaleNearestNeighbor(srcData: Uint8Array, srcWidth: number, srcHeight: number, scale: number): ScaledImageResult;
/**
 * Resizes an RGBA buffer to arbitrary target dimensions using nearest-neighbor point sampling.
 */
export declare function resizeNearestNeighbor(srcData: Uint8Array, srcWidth: number, srcHeight: number, targetWidth: number, targetHeight: number): {
    data: Uint8Array;
    width: number;
    height: number;
};
/** Averages the pixels that share one place, so that a large image stays readable when small. Never enlarges. */
export declare function shrink(image: ImageBuffer, side: number): ImageBuffer;
//# sourceMappingURL=scaling.d.ts.map