import type { Point, SliceWithKeys } from "./anchors.js";
export interface Box extends Point {
    width: number;
    height: number;
}
/** How far from each side of the region the middle of the nine slices starts. */
export interface Margins {
    left: number;
    top: number;
    right: number;
    bottom: number;
}
/** A named piece of the canvas, such as a button or a panel, and where it is in each frame. */
export interface RegionTrack {
    name: string;
    places: ReadonlyArray<{
        box: Box;
        margins: Margins | null;
    } | null>;
}
/** Slices that a person or an agent divided in nine, so that a game may stretch only the middle. */
export declare const isNineSlice: ({ keys }: SliceWithKeys) => boolean;
/** Where a slice is in each frame, in pixels of the canvas. In the editor, a place holds until the next one. */
export declare function regionPlaces({ name, keys }: SliceWithKeys, frames: number, canvas: {
    width: number;
    height: number;
}): RegionTrack;
//# sourceMappingURL=regions.d.ts.map