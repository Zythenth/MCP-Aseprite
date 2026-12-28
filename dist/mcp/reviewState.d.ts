import type { ImageBuffer } from "../image/png.js";
import type { PixelArtFinding } from "../image/pixelArt.js";
export interface ReviewCheckpoint {
    id: string;
    label: string;
    createdAt: string;
    revision: number;
    frameNumber: number;
    layerName?: string;
    image: ImageBuffer;
}
export interface LintWaiver {
    id: string;
    rule: PixelArtFinding["rule"];
    reason: string;
    createdAt: string;
    frameNumber?: number;
    layerName?: string;
    x?: number;
    y?: number;
}
export declare class ReviewState {
    private checkpoints;
    private waivers;
    isEmpty(): boolean;
    snapshot(): unknown;
    restore(data: any): void;
    addCheckpoint(checkpoint: Omit<ReviewCheckpoint, "id" | "createdAt">): ReviewCheckpoint;
    getCheckpoint(id: string): ReviewCheckpoint | undefined;
    listCheckpoints(): Array<Omit<ReviewCheckpoint, "image"> & {
        width: number;
        height: number;
    }>;
    deleteCheckpoint(id: string): boolean;
    addWaiver(waiver: Omit<LintWaiver, "id" | "createdAt">): LintWaiver;
    listWaivers(): LintWaiver[];
    deleteWaiver(id: string): boolean;
    applyWaivers(findings: PixelArtFinding[], context: {
        frameNumber?: number;
        layerName?: string;
    }): {
        findings: PixelArtFinding[];
        suppressed: Array<{
            finding: PixelArtFinding;
            waiverId: string;
        }>;
    };
}
//# sourceMappingURL=reviewState.d.ts.map