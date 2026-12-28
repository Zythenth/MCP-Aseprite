import type { ImageBuffer } from "./png.js";
export interface RgbaColor {
    r: number;
    g: number;
    b: number;
    a: number;
}
export interface LabColor {
    l: number;
    a: number;
    b: number;
}
export interface PixelArtFinding {
    rule: "orphan_pixel" | "broken_outline" | "banding" | "pillow_shading" | "symmetry_drift" | "tile_seam";
    severity: "info" | "warning";
    confidence: "low" | "medium" | "high";
    message: string;
    x?: number;
    y?: number;
    details?: Record<string, unknown>;
}
export declare function rgbaToHex(color: RgbaColor): string;
export declare function parseHexColor(input: string): RgbaColor;
export declare function rgbToLab(color: RgbaColor): LabColor;
/** CIEDE2000 perceptual color difference. */
export declare function deltaE2000(left: LabColor, right: LabColor): number;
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
export declare function lintPixelArt(image: ImageBuffer, maxFindings?: number): {
    findings: PixelArtFinding[];
    summary: Record<string, number>;
    truncated: boolean;
    droppedFindings: number;
};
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