import type { ImageBuffer } from "./png.js";
import type { PixelRegion } from "./spriteMap.js";
export interface EvidenceImage extends ImageBuffer {
    /** Canvas area shown in each panel. */
    crop: PixelRegion;
    scale: number;
    panels: number;
}
/** Smallest box that holds every region. */
export declare function joinRegions(regions: readonly PixelRegion[]): PixelRegion;
/**
 * Enlarges the same area of one or more frames, side by side on a neutral gray.
 * The panels that carry the finding get a colored frame outside the art, so no pixel is covered.
 */
export declare function composeEvidence(images: readonly ImageBuffer[], region: PixelRegion, markedPanels?: readonly number[], smallestSide?: number): EvidenceImage;
//# sourceMappingURL=evidence.d.ts.map