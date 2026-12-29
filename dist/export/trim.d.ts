import type { ImageBuffer } from "../image/png.js";
import type { Box } from "./regions.js";
/** Where the part of a frame that has art went in the sheet, and where it was in the canvas. */
export interface TrimmedFrame {
    place: Box;
    from: Box;
}
/**
 * Cuts the empty margins of every frame of a sheet and puts what is left closer. `keep` has, for each frame, the places
 * that stay even when they are empty. All in pixels of the image.
 */
export declare function trimSheet(sheet: ImageBuffer, frames: readonly Box[], keep: ReadonlyArray<readonly Box[]>, spacing: number): {
    image: ImageBuffer;
    frames: TrimmedFrame[];
};
//# sourceMappingURL=trim.d.ts.map