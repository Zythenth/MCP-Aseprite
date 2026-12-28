import { type ColorEntry, type OutlineStyle, type PixelRegion, SpriteMap } from "./spriteMap.js";
/** Pixels of one material that touch: a sleeve, a shell, a plank. The outline belongs to none. */
export interface ArtPart {
    pixels: number[];
    region: PixelRegion;
    /** Mean lightness, weighted by area. */
    lightness: number;
    /** Most used color, and its share of the part. */
    main: ColorEntry;
    mainShare: number;
    /** Tones that cover at least 5% of it. */
    tones: number;
    /** Where the light side is, from the way the lightness changes. Null when nothing says it. */
    light: {
        x: number;
        y: number;
        strength: number;
    } | null;
}
export interface ArtParts {
    map: SpriteMap;
    outline: OutlineStyle | null;
    /** Painted areas closed by the outline. Without outline, whole shapes. */
    cells: number[][];
    parts: ArtPart[];
}
/** Tells whether two colors may be shades of one material. */
export declare function sameRamp(one: ColorEntry, other: ColorEntry): boolean;
export declare function correlationOf(xs: readonly number[], ys: readonly number[]): number;
/** Splits a drawing into what the outline closes, and that into materials. */
export declare function findParts(map: SpriteMap): ArtParts;
export interface LightSource {
    pixels: number[];
    region: PixelRegion;
    x: number;
    y: number;
    radius: number;
    color: {
        l: number;
        a: number;
        b: number;
    };
    declared: boolean;
}
/** A bright core inside of a vivid ring is a flame or a lamp. Bright yellow alone may be a flower or gold. */
export declare function findLights({ map }: ArtParts, declared?: ReadonlyArray<{
    x: number;
    y: number;
}>): LightSource[];
//# sourceMappingURL=artParts.d.ts.map