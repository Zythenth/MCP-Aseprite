import type { PixelArtFinding } from "../image/pixelLint.js";
import { type ImageBuffer } from "../image/png.js";
import type { PixelRegion } from "../image/spriteMap.js";
import type { TemporalAnalysisFinding } from "../image/temporalAnalysis.js";
export declare const MAX_EVIDENCE_IMAGES = 3;
type ImageBlock = {
    type: "image";
    data: string;
    mimeType: "image/png";
};
export interface EvidenceNote {
    /** Position of the image in the response, starting at one. */
    image: number;
    /** What the panels show, from left to right. */
    panels: string[];
    crop: PixelRegion;
    scale: number;
    findings: string[];
}
/** Enlarged crops of the areas that the warnings point at, with close findings sharing one crop. */
export declare function buildLintEvidence(image: ImageBuffer, findings: readonly PixelArtFinding[]): {
    images: ImageBlock[];
    notes: EvidenceNote[];
};
/** The frame with the finding between its neighbors, all cropped to the same area. */
export declare function buildTemporalEvidence(frameNumbers: readonly number[], frames: readonly ImageBuffer[], loops: boolean, findings: readonly TemporalAnalysisFinding[]): {
    images: ImageBlock[];
    notes: EvidenceNote[];
};
export {};
//# sourceMappingURL=findingEvidence.d.ts.map