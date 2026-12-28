export interface Point {
    x: number;
    y: number;
}
export interface SliceWithKeys {
    name: string;
    data?: string;
    keys: ReadonlyArray<{
        frameNumber: number;
        bounds: Point & {
            width: number;
            height: number;
        };
        pivot: Point | null;
    }>;
}
/** Slices that mark a point of the art, such as a foot or the tip of a weapon: the ones with a pivot, or with positions written in their data. */
export declare const isAnchor: ({ data, keys }: SliceWithKeys) => boolean;
/**
 * Where an anchor is in each frame, in pixels of the canvas, or null where it is not. A person moves the slice in the
 * editor, frame by frame. A script can only place it once, so an agent writes the other frames in the data of the slice,
 * as in "1:12,20 5:13,20". In both, a position holds until the next one.
 */
export declare function anchorPositions(slice: SliceWithKeys, frames: number): Array<Point | null>;
//# sourceMappingURL=anchors.d.ts.map