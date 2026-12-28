import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import { paintingView } from "../../image/paintingView.js";
import { hexColor, layerIndex, layerName } from "../parameters.js";
import { bridgeToolError, bridgeToolResult } from "./common.js";

/** New ones each time: the same one twice becomes a reference in the schema, which some clients do not follow. */
const point = () => z.array(z.number().int()).length(2);
const four = () => z.array(z.number().int()).length(4);

const stroke = z.object({
  color: hexColor().optional().describe("Needed by all but erase"),
  pixels: z.array(point()).min(1).optional().describe("[[x, y], ...]"),
  erase: z.array(point()).min(1).optional().describe("[[x, y], ...] to make transparent"),
  line: four().optional().describe("[x1, y1, x2, y2]"),
  thickness: z.number().int().min(1).max(64).optional().describe("Of the line"),
  rectangle: four().optional().describe("Outline: [x, y, width, height]"),
  ellipse: four().optional().describe("Outline: [x, y, width, height]"),
}).strict();

export function registerPaintCycleTools(server: McpServer, dispatcher: CommandDispatcher): void {
  server.tool(
    "observe_painting",
    "Look before painting. Returns the sprite as it is now, a close view of the last change, and the authorization for one intervention. After each intervention, say here what you see in its result and what you decided.",
    {
      layerName: layerName("Layer to paint on").optional(),
      layerIndex: layerIndex("Layer to paint on").optional(),
      frameNumber: z.number().int().positive().optional().describe("Frame to paint on. Default: the active one"),
      resultId: z.string().max(64).optional().describe("After an intervention: the one that came with its picture"),
      evaluation: z.string().max(1000).optional().describe("After an intervention: what its picture shows, and what is right or wrong in it"),
      decision: z.enum(["continue", "correct"]).optional().describe("After an intervention: go on, or fix it next. To take it back, use undo_intervention"),
    },
    async (params) => {
      try {
        const { rgbaBase64, pngBase64, active: _active, ...result } = await dispatcher.send<any>("observe_painting", params);
        const { images, view } = paintingView({ width: result.width, height: result.height, rgbaBase64, pngBase64 }, result.lastChange?.bounds);
        return { content: [...images, { type: "text" as const, text: JSON.stringify({ ...result, view }, null, 2) }] };
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );

  server.tool(
    "paint_intervention",
    "Paints one small set of pixels with a single visual intention, seen by the user as it is painted, and returns the picture of the result. It is one undo step.",
    {
      strokes: z.array(stroke).min(1).max(256).describe("Painted in this order. Each one is pixels, erase, line, rectangle or ellipse"),
      layerName: layerName().optional(),
      layerIndex: layerIndex().optional(),
      frameNumber: z.number().int().positive().optional(),
    },
    async (params) => {
      try {
        return bridgeToolResult({ success: true, ...await dispatcher.send<any>("paint_intervention", params) });
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );

  server.tool(
    "undo_intervention",
    "Takes back your last intervention, and returns the picture without it. Refuses when somebody changed the sprite after it.",
    {
      resultId: z.string().max(64).optional().describe("With evaluation: the one that came with its picture"),
      evaluation: z.string().max(1000).optional().describe("What was wrong with it"),
    },
    async (params) => {
      try {
        const { preview, ...result } = await dispatcher.send<any>("undo_intervention", params);
        const seen = preview ? paintingView(preview, result.bounds) : { images: [], view: undefined };
        return { content: [...seen.images, { type: "text" as const, text: JSON.stringify({ ...result, view: seen.view }, null, 2) }] };
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );

  server.tool(
    "get_painting_log",
    "Lists the interventions in this sprite since it was opened: what each one was for, the observation that authorized it, what changed, and how its result was evaluated.",
    { limit: z.number().int().min(1).max(500).optional().default(50) },
    async (params) => {
      try {
        return bridgeToolResult(await dispatcher.send<any>("get_painting_log", params));
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );
}
