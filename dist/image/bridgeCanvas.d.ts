import { type ImageBuffer } from "./png.js";
export interface BridgeCanvasPayload {
    width: number;
    height: number;
    pngBase64?: string;
    rgbaBase64?: string;
}
export interface BridgePreviewPayload {
    preview?: BridgeCanvasPayload;
    width?: number;
    height?: number;
    pngBase64?: string;
    rgbaBase64?: string;
}
export declare function decodeBridgeCanvas(payload: BridgeCanvasPayload): ImageBuffer;
export interface ShownImage {
    pngBase64: string;
    width: number;
    height: number;
    /** Below 1 when even the picture itself is too large to show. */
    scale: number;
    /** When it is not the scale that was asked for. */
    warning?: string;
}
/** The picture for the client, as large as asked for or as large as fits. */
export declare function showImage(image: ImageBuffer, scale: number): ShownImage;
export declare function bridgeCanvasPngBase64(payload: BridgeCanvasPayload): string;
export declare function bridgePreviewPngBase64(payload: BridgePreviewPayload): string | undefined;
//# sourceMappingURL=bridgeCanvas.d.ts.map