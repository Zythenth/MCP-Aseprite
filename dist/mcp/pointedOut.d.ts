import type { ImageBuffer } from "../image/png.js";
import type { PixelRegion } from "../image/spriteMap.js";
/** Where a person criticized an earlier version of this very drawing, and what they said. */
export interface Criticized {
    lesson: string;
    quoted: string;
    region: PixelRegion;
}
/** The same, in one drawing: `pixels` says what is there now. While that stays, what was said of it stays too. */
export interface PointedOut extends Criticized {
    pixels: string;
}
/** Something that stays as it is, where the person had already criticized. They have to know, whoever thinks that it is small. */
export interface StillThere {
    aspect: string;
    seen: string;
    lesson: string;
    quoted: string;
}
/** Two versions of one drawing have most pixels in common, whatever part was painted again. */
export declare function isVersionOf(one: ImageBuffer, other: ImageBuffer): boolean;
export declare const area: ({ width, height }: PixelRegion) => number;
export declare function sharedArea(a: PixelRegion, b: PixelRegion): number;
/** What is drawn there, whatever changed elsewhere. */
export declare function pixelsAt({ width, height, data }: ImageBuffer, region: PixelRegion): string;
/** Is something seen in `region` about this place? Half of the smaller one has to be in the other. */
export declare const isAbout: (region: PixelRegion, place: PixelRegion) => boolean;
export declare const isPlaceIn: (region: PixelRegion, painted: PixelRegion) => boolean;
/** The places to look at from close that none of `parts` shows yet. Those that overlap are one, unless together they are no place any more. */
export declare function placesToShow(pointed: ReadonlyArray<Pick<Criticized, "region">>, parts: readonly PixelRegion[], painted: PixelRegion): PixelRegion[];
/** The smallest region with everything that is drawn, in any of the frames. Null when nothing is. */
export declare function paintedRegion(images: readonly ImageBuffer[]): PixelRegion | null;
//# sourceMappingURL=pointedOut.d.ts.map