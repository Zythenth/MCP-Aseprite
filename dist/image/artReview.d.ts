import { type ArtParts, type LightSource } from "./artParts.js";
import type { ImageBuffer } from "./png.js";
import { type PixelRegion } from "./spriteMap.js";
export declare const REVIEW_ASPECTS: readonly ["contact", "light", "volume", "anatomy", "proportion", "coherence"];
export type ReviewAspect = (typeof REVIEW_ASPECTS)[number];
export type ReviewRule = "joined_by_line_only" | "parts_apart" | "light_without_effect" | "opposite_light" | "flat_part";
/** Something measured that is worth a look. It accuses nothing: the drawing may want it so. */
export interface ReviewNote {
    rule: ReviewRule;
    aspect: ReviewAspect;
    region: PixelRegion;
    message: string;
    details: Record<string, unknown>;
}
/**
 * What a light does to the things near it. `colored` is the share of what is near that has a color of its own, closer to
 * the light than the colors used away from it: what no light reaches is painted alike near and far. `brighter` compares
 * the near side of each thing with its far side, and is the share, by area, of those lighter there.
 */
export declare function effectOf({ map, outline, cells }: ArtParts, light: LightSource): {
    near: number[];
    colored: number;
    brighter: number;
} | null;
export declare function sideOf({ x, y, strength }: {
    x: number;
    y: number;
    strength: number;
}): string;
export interface ArtReview {
    parts: ArtParts;
    lights: LightSource[];
    notes: ReviewNote[];
}
/**
 * Measures what can be measured of contact, light and volume. The rest is for whoever looks. Which things give light
 * is said by who painted them: what is only bright may be gold or a flower, so without that it is a guess and accuses nothing.
 */
export declare function reviewArt(image: ImageBuffer, { lights: declared }?: {
    lights?: ReadonlyArray<{
        x: number;
        y: number;
    }>;
}): ArtReview;
//# sourceMappingURL=artReview.d.ts.map