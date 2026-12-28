import type { ImageBuffer } from "./png.js";
type Rgb = [number, number, number];
/** One color for behind all the pictures of a drawing: one that none of its own can be taken for. */
export declare function neutralBackground(image: ImageBuffer): Rgb;
export declare const colorName: ([r, g, b]: Rgb) => string;
/** Transparent pixels alone are shown by some models as black, and by others as white. */
export declare function onBackground(image: ImageBuffer, [r, g, b]: Rgb): ImageBuffer;
/** Only the shape: what is mostly opaque in black, and the rest in white. */
export declare function silhouetteOf(image: ImageBuffer): ImageBuffer;
export interface Difference {
    image: ImageBuffer;
    pixels: number;
    bounds: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
}
/** What changed as it is now, over the rest almost gone. Null when nothing changed, or when the size did. */
export declare function differenceOf(before: ImageBuffer, now: ImageBuffer, background: Rgb): Difference | null;
export declare const ERASED_COLOR: string;
export {};
//# sourceMappingURL=looks.d.ts.map