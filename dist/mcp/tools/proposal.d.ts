import type { PixelGrid } from "../../image/pixelMotion.js";
/** A generated frame, as the layers that it would have, from the bottom to the top. */
export interface ProposedFrame {
    frameNumber: number;
    layers: PixelGrid[];
    newHoles?: number;
}
/** What a rule moved is not a drawing yet, and this is where it shows. */
export declare function holesWarning(frames: Array<{
    frameNumber: number;
    newHoles?: number;
}>): string[] | undefined;
/**
 * While the sprite is painted in steps, a tool that generates whole frames shows what it would do and
 * leaves the painting to who looks at it. Any other error is told as it is.
 */
export declare function proposalOr(error: unknown, frames: ProposedFrame[], instead: string): any;
//# sourceMappingURL=proposal.d.ts.map