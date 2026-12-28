export type PixelGrid = string[][];
export interface Region {
    x: number;
    y: number;
    width: number;
    height: number;
}
/** Transparent pixels that the drawing closes all around. */
export declare function countHoles(grid: PixelGrid): number;
export interface Tween {
    grid: PixelGrid;
    movedClusters: number;
    unmatchedClusters: number;
    /** More than in either of the poses: the parts that moved left them behind. */
    newHoles: number;
}
/** With a region, only the piece in it moves, and the rest stays as in the first pose. */
export declare function buildClusterTween(source: PixelGrid, target: PixelGrid, progress: number, easing?: "linear" | "ease_in_out", region?: Region): Tween;
export interface Smear {
    grid: PixelGrid;
    motion: {
        x: number;
        y: number;
    };
    /** Pixels of the trail, which are not in the piece itself. */
    trailPixels: number;
}
/**
 * The piece half way between the poses, as it is in the first one, with a trail of its own colors
 * behind it. The outline leaves no trail: it would cover the frame with its color.
 */
export declare function buildSmearFrame(source: PixelGrid, target: PixelGrid, stretch: number, region?: Region): Smear;
//# sourceMappingURL=pixelMotion.d.ts.map