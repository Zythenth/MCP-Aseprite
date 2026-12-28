import type { ImageBuffer } from "./png.js";
export { deltaE2000, parseHexColor, rgbaToHex, rgbToLab, type LabColor, type RgbaColor } from "./color.js";
export { lintPixelArt, PIXEL_ART_RULES, type LintOptions, type LintReport, type PixelArtFinding, type PixelArtRule } from "./pixelLint.js";
export declare function generatePaletteRamp(baseColor: string, steps: number, shadowLightness: number, highlightLightness: number, hueShift: number): string[];
export declare function analyzeImagePalette(image: ImageBuffer, nearDuplicateThreshold?: number): Record<string, unknown>;
export declare function generateDitherPixels(region: {
    x: number;
    y: number;
    width: number;
    height: number;
}, colorA: string, colorB: string, amount: number, matrixSize: 2 | 4 | 8): Array<{
    x: number;
    y: number;
    color: string;
}>;
//# sourceMappingURL=pixelArt.d.ts.map