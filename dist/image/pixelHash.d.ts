import type { ImageBuffer } from "./png.js";
/** The pixels as a person sees them: the color under a fully transparent pixel does not count. */
export declare function visiblePixels(image: ImageBuffer): Buffer;
export declare const hashPixels: (image: ImageBuffer) => string;
//# sourceMappingURL=pixelHash.d.ts.map