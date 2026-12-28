import { type BridgeCanvasPayload } from "./bridgeCanvas.js";
import { type ImageBuffer } from "./png.js";
interface Bounds {
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface MoreViews {
    silhouette?: boolean;
    /** The drawing as it was, to show what is different. */
    before?: ImageBuffer;
    /** Written under the picture of the whole. */
    label?: string;
}
/** The whole drawing, and from close the part that changed, unless that is nearly all of it. */
export declare function paintingView(canvas: BridgeCanvasPayload | ImageBuffer, changed?: Bounds, { silhouette, before, label }?: MoreViews): {
    images: any[];
    view: object;
};
export {};
//# sourceMappingURL=paintingView.d.ts.map