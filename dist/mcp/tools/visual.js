import { z } from "zod";
import { layerName, layerIndex } from "../parameters.js";
import { applyCheckerboardBackdrop } from "../../image/checkerboard.js";
import { colorName, neutralBackground, onBackground, silhouetteOf } from "../../image/looks.js";
import { generatePixelGridPreview } from "../../image/preview.js";
import { decodeBridgeCanvas, showImage } from "../../image/bridgeCanvas.js";
import { pixelText } from "../../image/pixelRows.js";
import { bridgeToolError } from "./common.js";
export function applyLegacyRegionFallback(res, region) {
    if (!res || !Array.isArray(res.grid)) {
        return res;
    }
    const origW = res.width;
    const origH = res.height;
    if (typeof origW !== "number" ||
        typeof origH !== "number" ||
        !Number.isFinite(origW) ||
        !Number.isFinite(origH) ||
        !Number.isInteger(origW) ||
        !Number.isInteger(origH) ||
        origW <= 0 ||
        origH <= 0) {
        throw new Error("Invalid canvas dimensions returned from bridge.");
    }
    const rx = region.x;
    const ry = region.y;
    const rw = region.width;
    const rh = region.height;
    if (rx >= origW || ry >= origH) {
        throw new Error("Region origin outside canvas bounds.");
    }
    const endX = Math.min(origW, rx + rw);
    const endY = Math.min(origH, ry + rh);
    const croppedWidth = endX - rx;
    const croppedHeight = endY - ry;
    const subGrid = [];
    for (let y = ry; y < endY; y++) {
        const row = [];
        for (let x = rx; x < endX; x++) {
            row.push(res.grid[y]?.[x] ?? (res.format === "compact" ? 0 : "#00000000"));
        }
        subGrid.push(row);
    }
    if (res.format === "compact" && Array.isArray(res.palette)) {
        const oldPalette = res.palette;
        const newPalette = [];
        const indexMap = new Map();
        for (let y = 0; y < subGrid.length; y++) {
            for (let x = 0; x < subGrid[y].length; x++) {
                const oldIdx = subGrid[y][x];
                if (typeof oldIdx === "number" && oldIdx >= 0 && oldIdx < oldPalette.length) {
                    if (!indexMap.has(oldIdx)) {
                        indexMap.set(oldIdx, newPalette.length);
                        newPalette.push(oldPalette[oldIdx]);
                    }
                    subGrid[y][x] = indexMap.get(oldIdx);
                }
            }
        }
        res.palette = newPalette;
    }
    res.grid = subGrid;
    res.width = croppedWidth;
    res.height = croppedHeight;
    res.origin = { x: rx, y: ry };
    res.region = { x: rx, y: ry, width: croppedWidth, height: croppedHeight };
    return res;
}
/** The bridge gives the shortest format that it has, and here it becomes shorter. */
const asked = (format) => (format === "rows" ? "compact" : format);
const FORMAT = "rows: where each color is, as set_pixels takes it. A very mixed picture comes as a legend and a grid";
const regionSchema = z.object({
    x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().positive(), height: z.number().int().positive(),
});
/** An agent reads this answer again and again. The pixels of a sprite of 128 x 128 usually fit in it, and the ones of a building do not. */
const MAX_PIXEL_LETTERS = 24_000;
export function registerVisualTools(server, dispatcher) {
    // 1. get_sprite_info
    server.tool("get_sprite_info", "Returns the size, color mode, layers, frames and active layer and frame of the sprite.", {}, async () => {
        try {
            const result = await dispatcher.send("get_sprite_info", {});
            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify(result),
                    },
                ],
            };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // 2. get_canvas
    server.tool("get_canvas", "Shows a frame of the sprite as a sharp PNG, whole or only a part.", {
        frameNumber: z.number().int().positive().optional().describe("Default: the active frame"),
        scale: z.number().int().min(1).max(32).optional().default(1).describe("Times larger"),
        checkerboard: z.boolean().optional().default(false).describe("Overlay checkerboard backdrop behind transparent pixels"),
        look: z.enum(["drawing", "neutral", "silhouette"]).optional().default("drawing").describe("neutral: over a color that the drawing does not have; silhouette: only the shape, black on white"),
        layerName: layerName().optional(),
        region: regionSchema.optional().describe("Only this part of the canvas, to see it closer"),
    }, async (params) => {
        try {
            const res = await dispatcher.send("get_canvas", {
                frameNumber: params.frameNumber,
                layerName: params.layerName,
                region: params.region,
            });
            const img = decodeBridgeCanvas(res);
            const background = params.look === "neutral" ? neutralBackground(img) : undefined;
            const looked = params.look === "silhouette" ? silhouetteOf(img)
                : background ? onBackground(img, background)
                    : params.checkerboard ? { ...img, data: applyCheckerboardBackdrop(img.data, img.width, img.height) } : img;
            const { pngBase64, width, height, scale, warning } = showImage(looked, params.scale ?? 1);
            return {
                content: [
                    {
                        type: "image",
                        data: pngBase64,
                        mimeType: "image/png",
                    },
                    {
                        type: "text",
                        text: JSON.stringify({
                            width,
                            height,
                            originalWidth: res.width,
                            originalHeight: res.height,
                            scale,
                            region: res.region,
                            background: background && colorName(background),
                            ...(warning ? { warnings: [warning] } : {}),
                            frameNumber: res.frameNumber,
                            revision: res.revision,
                        }),
                    },
                ],
            };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // 3. get_pixel_grid
    server.tool("get_pixel_grid", "Returns the exact pixels of a cel, or of a part of it, in canvas coordinates (0,0 is top-left).", {
        frameNumber: z.number().int().positive().optional().describe("Frame number (1-indexed)"),
        layerName: layerName().optional(),
        layerIndex: layerIndex().optional(),
        format: z.enum(["rows", "hex", "rgba", "indexed", "compact"]).optional().default("rows").describe(FORMAT),
        region: z.object({
            x: z.number().int().min(0),
            y: z.number().int().min(0),
            width: z.number().int().positive(),
            height: z.number().int().positive(),
        }).optional().describe("Optional sub-region of pixels to inspect"),
    }, async (params) => {
        try {
            const res = await dispatcher.send("get_pixel_grid", { ...params, format: asked(params.format) });
            // Apply region filter fallback only for older bridges that do not return region/origin natively
            if (params.region && !res.region && !res.origin && Array.isArray(res.grid)) {
                applyLegacyRegionFallback(res, params.region);
            }
            if (params.format === "rows") {
                const { grid: _grid, palette: _palette, format: _format, origin: _origin, ...about } = res;
                return { content: [{ type: "text", text: JSON.stringify({ ...about, ...pixelText(res) }) }] };
            }
            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify(res),
                    },
                ],
            };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // 4. inspect_sprite (Primary Vision Tool)
    server.tool("inspect_sprite", "The tool to begin with. Shows the sprite, and answers with its size, active layer and frame, and the pixels of that layer.", {
        frameNumber: z.number().int().positive().optional().describe("Frame number (1-indexed)"),
        scale: z.number().int().min(1).max(32).optional().default(4).describe("Nearest-neighbor scale multiplier for PNG preview (default 4x)"),
        format: z.enum(["rows", "compact", "hex", "rgba"]).optional().default("rows").describe(FORMAT),
        includePixels: z.boolean().optional().default(true).describe("Also answer the pixels, as text"),
    }, async (params) => {
        try {
            const { scale: imageScale, ...command } = params;
            const res = await dispatcher.send("inspect_sprite", { ...command, format: asked(command.format) });
            const { pngBase64, scale, warning } = showImage(decodeBridgeCanvas(res), imageScale ?? 4);
            const metadata = {
                width: res.width,
                height: res.height,
                activeLayer: res.activeLayer,
                activeFrame: res.activeFrame,
                revision: res.revision,
                scale,
            };
            const warnings = warning ? [warning] : [];
            const pixels = res.pixelGrid && (params.format === "rows" ? pixelText(res.pixelGrid) : res.pixelGrid), letters = pixels ? JSON.stringify(pixels).length : 0;
            if (letters > MAX_PIXEL_LETTERS)
                warnings.push(`The pixels are left out, because they would take ${letters} letters. Use get_pixel_grid with the region that you need.`);
            else if (pixels)
                metadata.pixels = pixels;
            else if (params.includePixels)
                warnings.push("The pixels are too many to list. Use get_pixel_grid with a region.");
            if (warnings.length > 0)
                metadata.warnings = warnings;
            return {
                content: [
                    {
                        type: "image",
                        data: pngBase64,
                        mimeType: "image/png",
                    },
                    {
                        type: "text",
                        text: JSON.stringify(metadata),
                    },
                ],
            };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // 5. get_pixel_grid_preview
    server.tool("get_pixel_grid_preview", "Returns an enlarged picture with a line between pixels, X and Y rulers, and optional highlights.", {
        frameNumber: z.number().int().positive().optional().describe("Frame number (1-indexed)"),
        scale: z.number().int().min(4).max(48).optional().default(16).describe("Pixel zoom scale (default 16x)"),
        showGrid: z.boolean().optional().default(true).describe("Draw grid lines between pixel boundaries"),
        showCoordinates: z.boolean().optional().default(true).describe("Display coordinate numbers along top and left rulers"),
        checkerboard: z.boolean().optional().default(true).describe("Show checkerboard backdrop for transparent pixels"),
        highlightRegion: z.object({
            x: z.number().int().min(0),
            y: z.number().int().min(0),
            width: z.number().int().positive(),
            height: z.number().int().positive(),
        }).optional().describe("Highlight bounding box area with gold outline"),
        highlightPixels: z.array(z.object({
            x: z.number().int().min(0),
            y: z.number().int().min(0),
        })).optional().describe("List of specific pixel coordinates to highlight with cyan outline"),
    }, async (params) => {
        try {
            const canvasRes = await dispatcher.send("get_canvas", { frameNumber: params.frameNumber });
            const img = decodeBridgeCanvas(canvasRes);
            const preview = generatePixelGridPreview(img.data, img.width, img.height, {
                scale: params.scale,
                showGrid: params.showGrid,
                showCoordinates: params.showCoordinates,
                checkerboard: params.checkerboard,
                highlightRegion: params.highlightRegion,
                highlightPixels: params.highlightPixels,
            });
            return {
                content: [
                    {
                        type: "image",
                        data: preview.base64,
                        mimeType: "image/png",
                    },
                    {
                        type: "text",
                        text: JSON.stringify({
                            spriteWidth: img.width,
                            spriteHeight: img.height,
                            renderedWidth: preview.width,
                            renderedHeight: preview.height,
                            scale: preview.scale,
                            revision: canvasRes.revision,
                            grid: params.showGrid ?? true,
                            coordinates: params.showCoordinates ?? true,
                        }),
                    },
                ],
            };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
}
//# sourceMappingURL=visual.js.map