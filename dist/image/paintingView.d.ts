import { type BridgeCanvasPayload } from "./bridgeCanvas.js";
interface Bounds {
    x: number;
    y: number;
    width: number;
    height: number;
}
/** The whole drawing, and from close the part that changed, unless that is nearly all of it. */
export declare function paintingView(canvas: BridgeCanvasPayload, changed?: Bounds): {
    images: any[];
    view: object;
};
export {};
//# sourceMappingURL=paintingView.d.ts.map