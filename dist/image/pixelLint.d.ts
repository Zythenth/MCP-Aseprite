import type { ImageBuffer } from "./png.js";
import { type PixelRegion } from "./spriteMap.js";
export declare const PIXEL_ART_RULES: readonly ["orphan_pixel", "stray_pixel", "broken_outline", "banding", "pillow_shading", "symmetry_drift", "tile_seam", "off_palette_color", "near_twin_colors", "partial_alpha_edge"];
export type PixelArtRule = (typeof PIXEL_ART_RULES)[number];
export interface PixelArtFinding {
    rule: PixelArtRule;
    /** "warning" points at a likely fault; "info" is something to look at, often intentional. */
    severity: "info" | "warning";
    confidence: "low" | "medium" | "high";
    message: string;
    /** First pixel of the region, in reading order. */
    x?: number;
    y?: number;
    /** Area covered by the finding. Missing when it is about the whole image. */
    region?: PixelRegion;
    /** How many pixels the finding covers. */
    pixelCount?: number;
    details?: Record<string, unknown>;
}
export interface LintOptions {
    /** Colors the art is allowed to use, as hex values. */
    palette?: readonly string[];
    /** Checks whether opposite edges join. By default, only for images with no transparent pixel. */
    asTile?: boolean;
    /** Other tiles of the same size that may stay beside this one. */
    beside?: readonly TileBeside[];
}
export interface TileBeside {
    frameNumber: number;
    image: ImageBuffer;
}
export interface LintReport {
    findings: PixelArtFinding[];
    summary: Record<string, number>;
    truncated: boolean;
    droppedFindings: number;
    /** Rules that had nothing to work with, and why. They are not approvals. */
    notEvaluated: Array<{
        rule: PixelArtRule;
        reason: string;
    }>;
}
/** Deterministic checks for one image. They point at places to look at; they do not judge the art. */
export declare function lintPixelArt(image: ImageBuffer, maxFindings?: number, options?: LintOptions): LintReport;
//# sourceMappingURL=pixelLint.d.ts.map