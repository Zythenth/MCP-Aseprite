// src/image/scaling.ts
import { InvalidDimensionError, BufferSizeMismatchError } from "./png.js";
/** The largest picture for a client. Models see less than this, and larger ones take gigabytes. */
export const MAX_SHOWN_PIXELS = 2048 * 2048;
/** The scale asked for, or the largest one that fits. */
export function fittingScale(width, height, scale) {
    return Math.max(1, Math.min(Math.floor(scale), Math.floor(Math.sqrt(MAX_SHOWN_PIXELS / (width * height)))));
}
/**
 * Scales an RGBA image buffer using strict nearest-neighbor integer scaling.
 * `scale` in the result is smaller than asked for when the picture would be too large.
 * Guarantees zero bilinear blurring or anti-aliasing interpolation for pixel art.
 */
export function scaleNearestNeighbor(srcData, srcWidth, srcHeight, scale) {
    if (!Number.isInteger(srcWidth) || !Number.isInteger(srcHeight) || srcWidth <= 0 || srcHeight <= 0) {
        throw new InvalidDimensionError(srcWidth, srcHeight);
    }
    const expectedBytes = srcWidth * srcHeight * 4;
    if (srcData.length < expectedBytes) {
        throw new BufferSizeMismatchError(expectedBytes, srcData.length);
    }
    const s = fittingScale(srcWidth, srcHeight, scale);
    if (s === 1) {
        return {
            data: new Uint8Array(srcData.subarray(0, expectedBytes)),
            width: srcWidth,
            height: srcHeight,
            scale: 1,
        };
    }
    const dstWidth = srcWidth * s;
    const dstHeight = srcHeight * s;
    const dstBuffer = new ArrayBuffer(dstWidth * dstHeight * 4);
    const dst32 = new Uint32Array(dstBuffer);
    // Safe typed array alignment check
    const alignedSrc = srcData.byteOffset % 4 === 0
        ? srcData
        : new Uint8Array(srcData.subarray(0, expectedBytes));
    const src32 = new Uint32Array(alignedSrc.buffer, alignedSrc.byteOffset, srcWidth * srcHeight);
    for (let y = 0; y < srcHeight; y++) {
        const srcRowOffset = y * srcWidth;
        const dstFirstRowOffset = (y * s) * dstWidth;
        // 1. Construct the first scaled row by repeating each pixel s times
        let dstX = 0;
        for (let x = 0; x < srcWidth; x++) {
            const pixel = src32[srcRowOffset + x];
            for (let dx = 0; dx < s; dx++) {
                dst32[dstFirstRowOffset + dstX++] = pixel;
            }
        }
        // 2. Replicate the first row into the remaining s - 1 sub-rows using copyWithin
        const rowLength = dstWidth;
        for (let dy = 1; dy < s; dy++) {
            const targetRowOffset = (y * s + dy) * dstWidth;
            dst32.copyWithin(targetRowOffset, dstFirstRowOffset, dstFirstRowOffset + rowLength);
        }
    }
    return {
        data: new Uint8Array(dstBuffer),
        width: dstWidth,
        height: dstHeight,
        scale: s,
    };
}
/**
 * Resizes an RGBA buffer to arbitrary target dimensions using nearest-neighbor point sampling.
 */
export function resizeNearestNeighbor(srcData, srcWidth, srcHeight, targetWidth, targetHeight) {
    if (!Number.isInteger(srcWidth) || !Number.isInteger(srcHeight) || srcWidth <= 0 || srcHeight <= 0) {
        throw new InvalidDimensionError(srcWidth, srcHeight);
    }
    if (!Number.isInteger(targetWidth) || !Number.isInteger(targetHeight) || targetWidth <= 0 || targetHeight <= 0) {
        throw new InvalidDimensionError(targetWidth, targetHeight);
    }
    const expectedBytes = srcWidth * srcHeight * 4;
    if (srcData.length < expectedBytes) {
        throw new BufferSizeMismatchError(expectedBytes, srcData.length);
    }
    const dstBuffer = new ArrayBuffer(targetWidth * targetHeight * 4);
    const dst32 = new Uint32Array(dstBuffer);
    const alignedSrc = srcData.byteOffset % 4 === 0
        ? srcData
        : new Uint8Array(srcData.subarray(0, expectedBytes));
    const src32 = new Uint32Array(alignedSrc.buffer, alignedSrc.byteOffset, srcWidth * srcHeight);
    // Precompute X mapping table
    const xMap = new Int32Array(targetWidth);
    for (let dstX = 0; dstX < targetWidth; dstX++) {
        xMap[dstX] = Math.min(srcWidth - 1, Math.floor((dstX * srcWidth) / targetWidth));
    }
    for (let dstY = 0; dstY < targetHeight; dstY++) {
        const srcY = Math.min(srcHeight - 1, Math.floor((dstY * srcHeight) / targetHeight));
        const srcRowOffset = srcY * srcWidth;
        const dstRowOffset = dstY * targetWidth;
        for (let dstX = 0; dstX < targetWidth; dstX++) {
            dst32[dstRowOffset + dstX] = src32[srcRowOffset + xMap[dstX]];
        }
    }
    return {
        data: new Uint8Array(dstBuffer),
        width: targetWidth,
        height: targetHeight,
    };
}
/** Averages the pixels that share one place, so that a large image stays readable when small. Never enlarges. */
export function shrink(image, side) {
    const ratio = Math.max(image.width, image.height) / side;
    if (ratio <= 1)
        return image;
    const width = Math.max(1, Math.round(image.width / ratio)), height = Math.max(1, Math.round(image.height / ratio));
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const left = Math.floor(x * image.width / width), right = Math.max(left + 1, Math.floor((x + 1) * image.width / width));
            const top = Math.floor(y * image.height / height), bottom = Math.max(top + 1, Math.floor((y + 1) * image.height / height));
            const sum = [0, 0, 0, 0];
            for (let row = top; row < bottom; row++)
                for (let column = left; column < right; column++) {
                    const from = (row * image.width + column) * 4, alpha = image.data[from + 3];
                    for (let channel = 0; channel < 3; channel++)
                        sum[channel] += image.data[from + channel] * alpha;
                    sum[3] += alpha;
                }
            if (sum[3] === 0)
                continue;
            data.set([sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3], sum[3] / ((right - left) * (bottom - top))].map(Math.round), (y * width + x) * 4);
        }
    return { width, height, data };
}
//# sourceMappingURL=scaling.js.map