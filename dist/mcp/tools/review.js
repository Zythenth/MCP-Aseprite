import { z } from "zod";
import { layerName } from "../parameters.js";
import { compareFrames } from "../../image/animation.js";
import { encodeRgbaToPngBase64 } from "../../image/png.js";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
import { findLayer } from "../knownLayer.js";
import { bridgeToolError, confirmationError } from "./common.js";
const lintRule = z.enum(["orphan_pixel", "broken_outline", "banding", "pillow_shading", "symmetry_drift", "tile_seam"]);
function requireSprite(state) {
    if (state.getDocumentId() === null)
        throw new Error("No sprite is open, so there is nothing to review.");
}
export function registerReviewTools(server, dispatcher, state, reviews) {
    server.tool("create_review_checkpoint", "Captures a visual checkpoint of the active sprite, for later comparison. It does not modify or save the sprite, and stays with it when another sprite is active or the server is restarted.", {
        label: z.string().min(1).max(120),
        frameNumber: z.number().int().positive().optional(),
        layerName: layerName().optional(),
    }, async (params) => {
        try {
            requireSprite(state);
            const result = await dispatcher.send("get_canvas", {
                frameNumber: params.frameNumber,
                layerName: params.layerName,
            }, 10_000);
            const checkpoint = reviews.addCheckpoint({
                label: params.label,
                revision: result.revision ?? state.getRevision(),
                frameNumber: result.frameNumber,
                layer: result.layer,
                image: decodeBridgeCanvas(result),
            });
            const { image, ...metadata } = checkpoint;
            return { content: [{ type: "text", text: JSON.stringify({ ...metadata, width: image.width, height: image.height }, null, 2) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("list_review_checkpoints", "Lists the visual checkpoints of the active sprite.", {}, async () => {
        try {
            requireSprite(state);
            return { content: [{ type: "text", text: JSON.stringify({ checkpoints: reviews.listCheckpoints() }, null, 2) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("compare_review_checkpoint", "Compares the current rendered frame with a checkpoint and returns a highlighted diff image, exact changed-pixel count, and bounds.", {
        checkpointId: z.string().uuid(),
        threshold: z.number().int().min(0).max(255).optional().default(0),
    }, async (params) => {
        try {
            requireSprite(state);
            const checkpoint = reviews.getCheckpoint(params.checkpointId);
            if (!checkpoint)
                throw new Error("Review checkpoint not found in this sprite.");
            const layer = checkpoint.layer && await findLayer(dispatcher, checkpoint.layer);
            const result = await dispatcher.send("get_canvas", {
                frameNumber: checkpoint.frameNumber,
                layerName: layer?.layerId,
            }, 10_000);
            const diff = compareFrames(checkpoint.image, decodeBridgeCanvas(result), params.threshold ?? 0);
            const encoded = encodeRgbaToPngBase64(diff.data, diff.width, diff.height);
            return { content: [
                    { type: "image", data: encoded.base64, mimeType: "image/png" },
                    { type: "text", text: JSON.stringify({
                            checkpointId: checkpoint.id,
                            checkpointRevision: checkpoint.revision,
                            currentRevision: result.revision,
                            frameNumber: checkpoint.frameNumber,
                            layer,
                            changedPixels: diff.changedPixels,
                            changeRatio: diff.changeRatio,
                            bounds: diff.bounds,
                            threshold: params.threshold ?? 0,
                        }, null, 2) },
                ] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("delete_review_checkpoint", "Deletes one review checkpoint. Requires confirm: true.", { checkpointId: z.string().uuid(), confirm: z.boolean() }, async (params) => {
        if (!params.confirm)
            return confirmationError("delete_review_checkpoint");
        const checkpoint = reviews.getCheckpoint(params.checkpointId);
        if (!checkpoint)
            return bridgeToolError(new Error("Review checkpoint not found."));
        return { content: [{ type: "text", text: JSON.stringify({ success: reviews.deleteCheckpoint(params.checkpointId), checkpointId: params.checkpointId }, null, 2) }] };
    });
    server.tool("add_lint_waiver", "Records an explicit, reasoned waiver for a pixel-art lint finding in the active sprite.", {
        rule: lintRule,
        reason: z.string().min(3).max(500),
        frameNumber: z.number().int().positive().optional(),
        layerName: layerName().optional(),
        x: z.number().int().min(0).optional(),
        y: z.number().int().min(0).optional(),
    }, async (params) => {
        try {
            requireSprite(state);
            const { layerName: wanted, ...waived } = params;
            const waiver = reviews.addWaiver({ ...waived, layer: wanted === undefined ? undefined : await findLayer(dispatcher, wanted) });
            return { content: [{ type: "text", text: JSON.stringify(waiver, null, 2) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("list_lint_waivers", "Lists explicit pixel-art lint waivers of the active sprite.", {}, async () => {
        try {
            requireSprite(state);
            return { content: [{ type: "text", text: JSON.stringify({ waivers: reviews.listWaivers() }, null, 2) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("delete_lint_waiver", "Deletes an explicit lint waiver. Requires confirm: true.", { waiverId: z.string().uuid(), confirm: z.boolean() }, async (params) => {
        if (!params.confirm)
            return confirmationError("delete_lint_waiver");
        const waiver = reviews.listWaivers().find((item) => item.id === params.waiverId);
        if (!waiver)
            return bridgeToolError(new Error("Lint waiver not found."));
        return { content: [{ type: "text", text: JSON.stringify({ success: reviews.deleteWaiver(params.waiverId), waiverId: params.waiverId }, null, 2) }] };
    });
}
//# sourceMappingURL=review.js.map