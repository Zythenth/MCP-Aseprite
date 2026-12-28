import type { ImageBuffer } from "./png.js";
/** Height of the strip, in pixels. With it, a picture with 256 pixels of side costs a model the same. */
export declare const LABEL_HEIGHT: number;
/** The picture, with a number written in white on a black strip under it. */
export declare function withLabel(image: ImageBuffer, label: string): ImageBuffer;
//# sourceMappingURL=pictureLabel.d.ts.map