import { type LabColor } from "./color.js";
import type { ImageBuffer } from "./png.js";
export interface PixelRegion {
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface ColorEntry {
    /** Packed RGBA, used as the identity of the color. */
    id: number;
    r: number;
    g: number;
    b: number;
    a: number;
    lab: LabColor;
    chroma: number;
    count: number;
}
export interface PixelGroup {
    pixels: number[];
    region: PixelRegion;
}
/**
 * Read-only view of one image with the measurements that the still and temporal rules share.
 * Pixels are addressed by index (y * width + x).
 */
export declare class SpriteMap {
    readonly width: number;
    readonly height: number;
    readonly ids: Uint32Array;
    readonly colors: Map<number, ColorEntry>;
    /** Number of visible pixels. */
    readonly area: number;
    constructor(image: ImageBuffer);
    x(index: number): number;
    y(index: number): number;
    solid(index: number): boolean;
    color(index: number): ColorEntry | undefined;
    lightness(index: number): number;
    private collect;
    visible(): number[];
    /** Neighbors that share an edge and are inside the canvas. */
    edges(index: number): number[];
    /** Neighbors that share an edge or a corner and are inside the canvas. */
    around(index: number): number[];
    /** Visible pixels next to transparency. A shape cropped by the canvas has no rim on that side. */
    rim(): number[];
    regionOf(pixels: Iterable<number>): PixelRegion;
    /** Splits pixels into groups whose members are at most `reach` pixels apart. */
    group(pixels: Iterable<number>, reach?: number): PixelGroup[];
    /** Connected shapes, the largest first. */
    shapes(accept?: (index: number) => boolean): PixelGroup[];
}
/** Colors that read as light being given off, not as a material: very bright, or bright and vivid. */
export declare function looksEmissive(color: ColorEntry): boolean;
export interface OutlineStyle {
    /** Dominant outline color. */
    ink: number;
    /** Share of the rim painted with it. */
    coverage: number;
}
/** Finds the dark line drawn around the figure, or null when the art has no outline. */
export declare function findOutline(map: SpriteMap, rim?: number[], thin?: number): OutlineStyle | null;
//# sourceMappingURL=spriteMap.d.ts.map