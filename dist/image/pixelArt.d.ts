import type { ImageBuffer } from "./png.js";
export { deltaE2000, parseHexColor, rgbaToHex, rgbToLab, type LabColor, type RgbaColor } from "./color.js";
export { lintPixelArt, PIXEL_ART_RULES, type LintOptions, type LintReport, type PixelArtFinding, type PixelArtRule } from "./pixelLint.js";
export interface PaletteRamp {
    /** From the darkest to the lightest. */
    colors: string[];
    /** Where the base color is, or the closest one when the palette does not have it. */
    baseIndex: number;
}
/**
 * Shades around a base color, which is always one of them, as it was given. It is at the step that its own
 * lightness asks for, and the others go from it to the darkest and to the lightest. With a palette, all of
 * them are colors of it, and there may be fewer than asked for.
 */
export declare function generatePaletteRamp(baseColor: string, steps: number, shadowLightness: number, highlightLightness: number, hueShift: number, palette?: string[]): PaletteRamp;
export declare function analyzeImagePalette(image: ImageBuffer, nearDuplicateThreshold?: number): Record<string, unknown>;
/**
 * The palette of a picture from outside, short enough to be read. A photo or a compressed file has thousands of colors
 * that no eye tells apart, so those are counted together, and the picture is not refused for them.
 */
export declare function analyzeReferencePalette(image: ImageBuffer, nearDuplicateThreshold?: number): Record<string, unknown>;
export declare function generateDitherPixels(region: {
    x: number;
    y: number;
    width: number;
    height: number;
}, colorA: string, colorB: string, amount: number, matrixSize: 2 | 4 | 8, 
/** Whether a pixel takes the dither. All do when it is not given. */
takes?: (x: number, y: number) => boolean): Array<{
    x: number;
    y: number;
    color: string;
}>;
//# sourceMappingURL=pixelArt.d.ts.map