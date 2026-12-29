import { questionsFor } from "../image/artReviewSheet.js";
import { type BridgeCanvasPayload } from "../image/bridgeCanvas.js";
import type { ImageBuffer } from "../image/png.js";
type Bounds = {
    x: number;
    y: number;
    width: number;
    height: number;
};
type Question = ReturnType<typeof questionsFor>[number];
/** One more question about the whole drawing, from what was learned before. */
type AskOfLessons = (document: string, image: ImageBuffer, pass?: string) => string | null;
/** What the bridge says of an intervention. */
export interface PaintedPart {
    intervention: {
        resultId?: string;
    } & Record<string, unknown>;
    bounds?: Bounds;
    preview?: BridgeCanvasPayload;
}
/** What to look at in this result, once for each doubt. The same doubt is not asked at every stroke near it. */
export declare class Questions {
    private readonly lessons;
    private readonly asked;
    constructor(lessons?: AskOfLessons);
    next(document: string, image: ImageBuffer, bounds: Bounds, pass?: string): Question | null;
}
/**
 * The picture of a result, with its number written in it and nowhere else. The next look asks for that
 * number, so an evaluation cannot be written by who did not get to see the picture.
 */
export declare function showPainted({ intervention, bounds, preview }: PaintedPart, ask?: (image: ImageBuffer, bounds: Bounds) => Question | null): {
    images: any[];
    about: {
        intervention: object;
        view?: object;
        question?: string;
    };
};
export {};
//# sourceMappingURL=paintingResult.d.ts.map