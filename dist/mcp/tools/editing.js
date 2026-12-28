import { z } from "zod";
import { decodePngBase64Sync, encodeRgbaToPngBase64 } from "../../image/png.js";
import { bridgePreviewPngBase64 } from "../../image/bridgeCanvas.js";
import { scaleNearestNeighbor } from "../../image/scaling.js";
import { MAX_PIXELS_BATCH } from "../../config.js";
import { bridgeToolError, bridgeToolResult } from "./common.js";
import { hexColor, layerName, layerIndex } from "../parameters.js";
import { coloredPixels, plainPixels, rowsByColor, rowsText } from "./pixelInput.js";
const historyParameters = (action) => ({
    steps: z.number().int().min(1).max(100).optional().default(1),
    includeOthers: z.boolean().optional().default(false).describe(`Also ${action} steps that are not yours. Only when the user asks for it`),
    returnPreview: z.boolean().optional().default(false),
});
/** What an answer says of the change, besides how much changed. */
function whereAndHow({ layer, layerId, frameNumber, alsoChangedFrames, approximatedColors, approximatedColorCount, previewError, undoSteps, warnings, revision }) {
    return { layer, layerId, frameNumber, alsoChangedFrames, approximatedColors, approximatedColorCount, previewError, undoSteps, warnings, revision };
}
export function registerEditingTools(server, dispatcher) {
    // 1. set_pixels (PRIMARY DRAWING TOOL)
    server.tool("set_pixels", "Paints the pixels you list, each with its own color, as one undo step. For a small set with one intention, paint_intervention is shorter.", {
        pixels: z.array(z.object({
            x: z.number().int().describe("X coordinate in canvas space (0-indexed)"),
            y: z.number().int().describe("Y coordinate in canvas space (0-indexed)"),
            color: hexColor().describe("Hex color e.g. #FF0000FF, #363636FF, or #00000000 for transparent"),
        })).min(1).max(MAX_PIXELS_BATCH).optional().describe("Each pixel to paint, one by one"),
        rows: rowsByColor().optional(),
        layerName: layerName().optional(),
        layerIndex: layerIndex().optional(),
        frameNumber: z.number().int().positive().optional().describe("Target frame number (1-indexed, defaults to active frame)"),
        returnPreview: z.boolean().optional().default(false).describe("When true, returns updated PNG image content in the same response"),
        previewScale: z.number().int().min(1).max(16).optional().default(1).describe("Scale factor for returnPreview (default 1x)"),
    }, async (params) => {
        try {
            const { previewScale, rows, ...command } = params;
            command.pixels = coloredPixels(params);
            const res = await dispatcher.send("set_pixels", command);
            const content = [];
            // If preview was requested and returned
            const returnedPreview = params.returnPreview ? bridgePreviewPngBase64(res) : undefined;
            if (returnedPreview) {
                let previewData = returnedPreview;
                const scale = previewScale ?? 1;
                if (scale > 1) {
                    const img = decodePngBase64Sync(previewData);
                    const scaled = scaleNearestNeighbor(img.data, img.width, img.height, scale);
                    previewData = encodeRgbaToPngBase64(scaled.data, scaled.width, scaled.height).base64;
                }
                content.push({
                    type: "image",
                    data: previewData,
                    mimeType: "image/png",
                });
            }
            content.push({
                type: "text",
                text: JSON.stringify({
                    success: true,
                    pixelsModified: res.pixelsModified ?? res.modifiedPixels ?? command.pixels.length,
                    bounds: res.bounds ?? { x: 0, y: 0, width: 0, height: 0 },
                    ...whereAndHow(res),
                }),
            });
            return { content };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // 2. set_pixel
    server.tool("set_pixel", "Paints a single pixel at (x, y) with the specified color within an atomic undo transaction.", {
        x: z.number().int().describe("X coordinate in canvas space"),
        y: z.number().int().describe("Y coordinate in canvas space"),
        color: hexColor().describe("Hex color (#RRGGBBAA or #RRGGBB)"),
        layerName: layerName().optional(),
        layerIndex: layerIndex().optional(),
        frameNumber: z.number().int().positive().optional().describe("Target frame number (1-indexed)"),
        returnPreview: z.boolean().optional().default(false).describe("When true, returns updated preview image"),
    }, async (params) => {
        try {
            const res = await dispatcher.send("set_pixel", params);
            const content = [];
            const returnedPreview = params.returnPreview ? bridgePreviewPngBase64(res) : undefined;
            if (returnedPreview) {
                content.push({
                    type: "image",
                    data: returnedPreview,
                    mimeType: "image/png",
                });
            }
            content.push({
                type: "text",
                text: JSON.stringify({
                    success: true,
                    pixelsModified: res.pixelsModified ?? 1,
                    bounds: res.bounds ?? { x: params.x, y: params.y, width: 1, height: 1 },
                    ...whereAndHow(res),
                }),
            });
            return { content };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // 3. erase_pixels
    server.tool("erase_pixels", "Erases a list of pixel coordinates by turning them transparent (#00000000) within a single undo transaction.", {
        pixels: z.array(z.object({
            x: z.number().int(),
            y: z.number().int(),
        })).min(1).max(MAX_PIXELS_BATCH).optional().describe("Each pixel to erase, one by one"),
        rows: rowsText().optional(),
        layerName: layerName().optional(),
        layerIndex: layerIndex().optional(),
        frameNumber: z.number().int().positive().optional().describe("Target frame number (1-indexed)"),
        returnPreview: z.boolean().optional().default(false).describe("When true, returns updated preview image"),
    }, async (params) => {
        try {
            const { pixels: _pixels, rows: _rows, ...command } = params;
            const points = plainPixels(params);
            const res = await dispatcher.send("erase_pixels", { ...command, points });
            const content = [];
            const returnedPreview = params.returnPreview ? bridgePreviewPngBase64(res) : undefined;
            if (returnedPreview) {
                content.push({
                    type: "image",
                    data: returnedPreview,
                    mimeType: "image/png",
                });
            }
            content.push({
                type: "text",
                text: JSON.stringify({
                    success: true,
                    pixelsErased: res.pixelsErased ?? res.pixelsModified ?? points.length,
                    bounds: res.bounds ?? { x: 0, y: 0, width: 0, height: 0 },
                    ...whereAndHow(res),
                }),
            });
            return { content };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // 4. undo
    server.tool("undo", "Undoes your last changes to the sprite, one step for each tool call. Refuses, and undoes nothing, when a step is of the user or of another conversation.", historyParameters("undo"), async (params) => {
        try {
            return bridgeToolResult(await dispatcher.send("undo", params), params.returnPreview);
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    // 5. redo
    server.tool("redo", "Redoes the steps that you undid last. Refuses when the user undid them.", historyParameters("redo"), async (params) => {
        try {
            return bridgeToolResult(await dispatcher.send("redo", params), params.returnPreview);
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
}
//# sourceMappingURL=editing.js.map