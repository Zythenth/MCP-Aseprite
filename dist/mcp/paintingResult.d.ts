import type { BridgeCanvasPayload } from "../image/bridgeCanvas.js";
/** What the bridge says of an intervention. */
export interface PaintedPart {
    intervention: {
        resultId?: string;
    } & Record<string, unknown>;
    bounds?: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    preview?: BridgeCanvasPayload;
}
/**
 * The picture of a result, with its number written in it and nowhere else. The next look asks for that
 * number, so an evaluation cannot be written by who did not get to see the picture.
 */
export declare function showPainted({ intervention, bounds, preview }: PaintedPart): {
    images: any[];
    about: {
        intervention: object;
        view?: object;
    };
};
//# sourceMappingURL=paintingResult.d.ts.map