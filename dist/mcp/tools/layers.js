import { z } from "zod";
import { layerName, layerIndex } from "../parameters.js";
import { bridgeToolError, bridgeToolResult, confirmationError } from "./common.js";
export function registerLayerTools(server, dispatcher) {
    // list_layers
    server.tool("list_layers", "Lists all layers in the active sprite with visibility, opacity and position. Any tool takes a layer by its name or by its layerId, which tells apart layers with the same name.", {}, async () => {
        try {
            const res = await dispatcher.send("list_layers", {}, 5000);
            return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // create_layer
    server.tool("create_layer", "Creates a new image layer in the active sprite.", {
        name: z.string().describe("New layer name"),
        parentGroup: layerName("Parent group").optional(),
        returnPreview: z.boolean().optional().default(false),
    }, async (params) => {
        try {
            const res = await dispatcher.send("create_layer", params, 10000);
            return bridgeToolResult(res, params.returnPreview);
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // rename_layer
    server.tool("rename_layer", "Renames an existing layer.", {
        oldName: layerName("Layer to rename"),
        newName: z.string().describe("New layer name"),
        returnPreview: z.boolean().optional().default(false),
    }, async (params) => {
        try {
            const res = await dispatcher.send("rename_layer", params, 5000);
            return bridgeToolResult(res, params.returnPreview);
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // delete_layer
    server.tool("delete_layer", "Deletes a layer from the active sprite, and everything inside it when it is a group. Refused when it or a layer inside it is locked. Requires confirm: true for safety.", {
        layerName: layerName(),
        confirm: z.boolean().describe("Explicit confirmation to delete (must be true)"),
        returnPreview: z.boolean().optional().default(false),
    }, async ({ layerName, ...params }) => {
        if (!params.confirm) {
            return {
                content: [{ type: "text", text: JSON.stringify({ success: false, error: "Destructive operation aborted: confirm parameter must be true." }, null, 2) }],
                isError: true,
            };
        }
        try {
            const res = await dispatcher.send("delete_layer", { ...params, name: layerName }, 10000);
            return bridgeToolResult(res, params.returnPreview);
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // select_layer
    server.tool("select_layer", "Sets the active working layer in Aseprite.", {
        layerName: layerName(),
    }, async ({ layerName, ...params }) => {
        try {
            const res = await dispatcher.send("select_layer", { ...params, name: layerName }, 5000);
            return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // set_layer_visibility
    server.tool("set_layer_visibility", "Shows or hides a layer.", {
        layerName: layerName(),
        visible: z.boolean().describe("true to show, false to hide"),
        returnPreview: z.boolean().optional().default(false),
    }, async ({ layerName, ...params }) => {
        try {
            const res = await dispatcher.send("set_layer_visibility", { ...params, name: layerName }, 5000);
            return bridgeToolResult(res, params.returnPreview);
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // set_layer_opacity
    server.tool("set_layer_opacity", "Adjusts opacity for a layer (0 to 255).", {
        layerName: layerName(),
        opacity: z.number().int().min(0).max(255).describe("Opacity value (0 = transparent, 255 = fully opaque)"),
        returnPreview: z.boolean().optional().default(false),
    }, async ({ layerName, ...params }) => {
        try {
            const res = await dispatcher.send("set_layer_opacity", { ...params, name: layerName }, 5000);
            return bridgeToolResult(res, params.returnPreview);
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // move_layer
    server.tool("move_layer", "Reorders a layer position in the layer stack.", {
        layerName: layerName(),
        targetIndex: z.number().int().min(1).describe("New position inside its group, from 1 at the bottom (stackIndex of list_layers)"),
        returnPreview: z.boolean().optional().default(false),
    }, async ({ layerName, ...params }) => {
        try {
            const res = await dispatcher.send("move_layer", { ...params, name: layerName }, 5000);
            return bridgeToolResult(res, params.returnPreview);
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    // create_group
    server.tool("create_group", "Creates a folder layer group for organizing layers.", {
        name: z.string().describe("Group folder name"),
        parentGroup: layerName("Parent group").optional(),
        returnPreview: z.boolean().optional().default(false),
    }, async (params) => {
        try {
            const res = await dispatcher.send("create_group", params, 5000);
            return bridgeToolResult(res, params.returnPreview);
        }
        catch (err) {
            return bridgeToolError(err);
        }
    });
    server.tool("list_layer_tree", "Lists the complete recursive layer/group hierarchy with the layerId and position of each one.", {}, async () => {
        try {
            return bridgeToolResult(await dispatcher.send("list_layer_tree", {}, 5000));
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("move_layer_to_group", "Moves a layer or group to a target group, or to the sprite root when parentGroup is omitted.", {
        layerName: layerName(),
        parentGroup: layerName("Parent group").optional(),
        targetIndex: z.number().int().positive().optional().describe("Position inside the new group, from 1 at the bottom. Default: the top"),
        returnPreview: z.boolean().optional().default(false),
    }, async ({ layerName, ...params }) => {
        try {
            return bridgeToolResult(await dispatcher.send("move_layer_to_group", { ...params, name: layerName }, 10000), params.returnPreview);
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("ungroup_layer", "Dissolves a group while preserving and reparenting all of its children.", {
        layerName: layerName(),
        returnPreview: z.boolean().optional().default(false),
    }, async ({ layerName, ...params }) => {
        try {
            return bridgeToolResult(await dispatcher.send("ungroup_layer", { ...params, name: layerName }, 10000), params.returnPreview);
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("set_layer_blend_mode", "Sets the blend mode of a non-group image or tilemap layer.", {
        layerName: layerName().optional(),
        layerIndex: layerIndex().optional(),
        blendMode: z.enum([
            "normal", "src", "multiply", "screen", "overlay", "darken", "lighten",
            "color_dodge", "color_burn", "hard_light", "soft_light", "difference", "exclusion",
            "hsl_hue", "hsl_saturation", "hsl_color", "hsl_luminosity", "addition", "subtract", "divide",
        ]),
        returnPreview: z.boolean().optional().default(false),
    }, async (params) => {
        try {
            return bridgeToolResult(await dispatcher.send("set_layer_blend_mode", params, 10000), params.returnPreview);
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("merge_down_layer", "Merges an image layer with the layer directly below it. Requires confirmation.", {
        layerName: layerName().optional(),
        layerIndex: layerIndex().optional(),
        confirm: z.boolean(),
        returnPreview: z.boolean().optional().default(false),
    }, async (params) => {
        if (!params.confirm)
            return confirmationError("merge_down_layer");
        try {
            return bridgeToolResult(await dispatcher.send("merge_down_layer", params, 15000), params.returnPreview);
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("flatten_layers", "Flattens every layer into one composited image layer. Refused while any layer is locked. Requires confirmation.", {
        confirm: z.boolean(),
        returnPreview: z.boolean().optional().default(false),
    }, async (params) => {
        if (!params.confirm)
            return confirmationError("flatten_layers");
        try {
            return bridgeToolResult(await dispatcher.send("flatten_layers", params, 15000), params.returnPreview);
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
}
//# sourceMappingURL=layers.js.map