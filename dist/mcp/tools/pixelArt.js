import { z } from "zod";
import { MAX_PIXELS_BATCH } from "../../config.js";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
import { analyzeImagePalette, deltaE2000, generateDitherPixels, generatePaletteRamp, lintPixelArt, parseHexColor, rgbToLab, rgbaToHex, } from "../../image/pixelArt.js";
import { bridgeToolError, bridgeToolResult } from "./common.js";
import { buildLintEvidence } from "../findingEvidence.js";
import { hexColor, layerName, layerIndex } from "../parameters.js";
async function fetchCanvas(dispatcher, params) {
    const result = await dispatcher.send("get_canvas", {
        frameNumber: params.frameNumber,
        layerName: params.layerName,
    });
    return { image: decodeBridgeCanvas(result), revision: result.revision, frameNumber: result.frameNumber, layer: result.layer };
}
/** Whether each pixel of the region is one that the dither may go over. */
async function pixelsUnder(dispatcher, { over, region, layerName, layerIndex, frameNumber }) {
    if (over === "everything")
        return undefined;
    const result = await dispatcher.send("get_pixel_grid", { layerName, layerIndex, frameNumber, region, format: "hex" });
    const { x: left, y: top } = result.region ?? region;
    const wanted = over === undefined || over === "shape" ? null : rgbaToHex(parseHexColor(over));
    return (x, y) => {
        const color = result.grid[y - top]?.[x - left];
        if (typeof color !== "string")
            return false;
        const found = rgbaToHex(parseHexColor(color));
        return wanted ? found === wanted : !found.endsWith("00");
    };
}
export function registerPixelArtTools(server, dispatcher, reviews) {
    server.tool("lint_pixel_art", "Checks a frame for stray pixels, gaps in the outline, banding, pillow shading, colors almost equal or outside a palette, half-transparent edges and tile seams, with enlarged crops. An 'info' is only a note.", {
        frameNumber: z.number().int().positive().optional(),
        layerName: layerName().optional(),
        palette: z.array(hexColor()).min(1).max(256).optional().describe("Colors the art may use. Others are reported"),
        asTile: z.boolean().optional().default(false).describe("It repeats side by side: check its seams"),
        besideFrames: z.array(z.number().int().positive()).max(64).optional().describe("Tiles that may stay beside this one: check those seams too"),
        includeEvidence: z.boolean().optional().default(true).describe("Up to three enlarged crops"),
        maxFindings: z.number().int().min(1).max(1000).optional().default(60).describe("Warnings come first"),
    }, async (params) => {
        try {
            const canvas = await fetchCanvas(dispatcher, params);
            const beside = [];
            for (const frameNumber of new Set(params.besideFrames)) {
                if (frameNumber === canvas.frameNumber)
                    continue;
                const other = await fetchCanvas(dispatcher, { frameNumber, layerName: params.layerName });
                if (other.revision !== canvas.revision)
                    throw new Error("The sprite changed while its frames were being read. Try again.");
                beside.push({ frameNumber, image: other.image });
            }
            const report = lintPixelArt(canvas.image, params.maxFindings ?? 60, { palette: params.palette, asTile: params.asTile || params.besideFrames !== undefined, beside });
            const waiverResult = reviews
                ? reviews.applyWaivers(report.findings, {
                    frameNumber: canvas.frameNumber,
                    layer: canvas.layer,
                })
                : { findings: report.findings, suppressed: [] };
            const visibleSummary = {};
            for (const finding of waiverResult.findings) {
                visibleSummary[finding.rule] = (visibleSummary[finding.rule] ?? 0) + 1;
            }
            const evidence = params.includeEvidence === false ? { images: [], notes: [] } : buildLintEvidence(canvas.image, waiverResult.findings);
            return {
                content: [...evidence.images, { type: "text", text: JSON.stringify({
                            width: canvas.image.width,
                            height: canvas.image.height,
                            frameNumber: canvas.frameNumber,
                            revision: canvas.revision,
                            truncated: report.truncated,
                            droppedFindings: report.droppedFindings,
                            findings: waiverResult.findings,
                            summary: visibleSummary,
                            evidence: evidence.notes,
                            notEvaluated: report.notEvaluated,
                            suppressedCount: waiverResult.suppressed.length,
                            suppressed: waiverResult.suppressed,
                            disclaimer: "Look at the crops before changing the art; intentional style choices are not errors. A rule under notEvaluated approved nothing. This does not judge where parts meet, light, volume or anatomy: review_artwork does.",
                        }) }],
            };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("analyze_palette", "Analyzes colors actually used in a rendered frame, including frequency, inferred harmony, and perceptually near-duplicate colors using CIEDE2000.", {
        frameNumber: z.number().int().positive().optional(),
        layerName: layerName().optional(),
        nearDuplicateThreshold: z.number().min(0.1).max(20).optional().default(3),
    }, async (params) => {
        try {
            const canvas = await fetchCanvas(dispatcher, params);
            const analysis = analyzeImagePalette(canvas.image, params.nearDuplicateThreshold ?? 3);
            return {
                content: [{ type: "text", text: JSON.stringify({
                            frameNumber: canvas.frameNumber,
                            revision: canvas.revision,
                            ...analysis,
                        }) }],
            };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("find_perceptual_palette_color", "Finds the nearest active-palette entry using CIEDE2000 rather than raw RGB distance.", {
        color: hexColor().describe("Target color in #RGB, #RGBA, #RRGGBB, or #RRGGBBAA format"),
        includeTransparent: z.boolean().optional().default(false),
    }, async (params) => {
        try {
            const target = parseHexColor(params.color);
            const targetLab = rgbToLab(target);
            const response = await dispatcher.send("get_palette", {});
            const colors = Array.isArray(response.colors) ? response.colors : [];
            const candidates = colors
                .map((entry) => ({ ...entry, parsed: parseHexColor(String(entry.hex)) }))
                .filter((entry) => params.includeTransparent || entry.parsed.a > 0);
            if (candidates.length === 0)
                throw new Error("The active palette has no eligible colors.");
            const ranked = candidates.map((entry) => ({
                index: entry.index,
                hex: entry.hex,
                deltaE: deltaE2000(targetLab, rgbToLab(entry.parsed)) + Math.abs(target.a - entry.parsed.a) / 255 * 100,
            })).sort((left, right) => left.deltaE - right.deltaE);
            return {
                content: [{ type: "text", text: JSON.stringify({
                            target: params.color,
                            match: ranked[0],
                            alternatives: ranked.slice(1, 5),
                            metric: "CIEDE2000 plus alpha-distance penalty",
                        }) }],
            };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("generate_palette_ramp", "Shades from dark to light around a base color, which is always one of them, exactly as given: baseIndex says which. With palette, every shade is a color of it. It does not modify the sprite.", {
        baseColor: hexColor(),
        steps: z.number().int().min(2).max(16).optional().default(5),
        shadowLightness: z.number().min(0).max(1).optional().default(0.18),
        highlightLightness: z.number().min(0).max(1).optional().default(0.82),
        hueShift: z.number().min(-90).max(90).optional().default(12).describe("Degrees applied in opposite directions toward shadow and highlight"),
        palette: z.array(hexColor()).min(2).max(256).optional().describe("The only colors allowed, such as those of get_palette"),
    }, async (params) => {
        try {
            if ((params.shadowLightness ?? 0.18) >= (params.highlightLightness ?? 0.82)) {
                throw new Error("shadowLightness must be lower than highlightLightness.");
            }
            const ramp = generatePaletteRamp(params.baseColor, params.steps ?? 5, params.shadowLightness ?? 0.18, params.highlightLightness ?? 0.82, params.hueShift ?? 12, params.palette);
            const warnings = [], steps = params.steps ?? 5;
            if (ramp.colors.length < steps)
                warnings.push(`The palette has only ${ramp.colors.length} different colors for these ${steps} shades.`);
            const base = rgbaToHex(parseHexColor(params.baseColor));
            if (ramp.colors[ramp.baseIndex] !== base)
                warnings.push(`The palette does not have ${base}: ${ramp.colors[ramp.baseIndex]} is the closest.`);
            return { content: [{ type: "text", text: JSON.stringify({ ...ramp, ...(warnings.length > 0 ? { warnings } : {}) }) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("apply_ordered_dither", "Applies a bounded 2x2, 4x4, or 8x8 Bayer dither as one undo step, over what is already painted in the region.", {
        region: z.object({
            x: z.number().int().min(0),
            y: z.number().int().min(0),
            width: z.number().int().positive(),
            height: z.number().int().positive(),
        }).refine((region) => region.width * region.height <= MAX_PIXELS_BATCH, {
            message: `Dither region cannot exceed ${MAX_PIXELS_BATCH} pixels.`,
        }),
        colorA: hexColor(),
        colorB: hexColor(),
        amount: z.number().min(0).max(1).optional().default(0.5).describe("Approximate share of colorB"),
        matrixSize: z.union([z.literal(2), z.literal(4), z.literal(8)]).optional().default(4),
        over: z.union([z.enum(["shape", "everything"]), hexColor()]).optional().default("shape").describe("shape: only pixels that are not transparent; everything: also the empty ones; or only the pixels of this color"),
        layerName: layerName().optional(),
        layerIndex: layerIndex().optional(),
        frameNumber: z.number().int().positive().optional(),
        returnPreview: z.boolean().optional().default(true),
    }, async (params) => {
        try {
            parseHexColor(params.colorA);
            parseHexColor(params.colorB);
            const pixels = generateDitherPixels(params.region, params.colorA, params.colorB, params.amount ?? 0.5, params.matrixSize ?? 4, await pixelsUnder(dispatcher, params));
            if (pixels.length === 0)
                throw new Error(`The region has nothing to dither${params.over === "shape" ? ". To fill an empty region, use over: everything" : ` of the color ${params.over}`}.`);
            const result = await dispatcher.send("set_pixels", {
                pixels,
                layerName: params.layerName,
                layerIndex: params.layerIndex,
                frameNumber: params.frameNumber,
                returnPreview: params.returnPreview,
            });
            return bridgeToolResult({
                ...result,
                dither: { matrixSize: params.matrixSize ?? 4, amount: params.amount ?? 0.5, region: params.region },
            }, params.returnPreview ?? true);
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
}
//# sourceMappingURL=pixelArt.js.map