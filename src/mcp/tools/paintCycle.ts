import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import { BridgeError } from "../../bridge/protocol.js";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
import { paintingView } from "../../image/paintingView.js";
import type { ImageBuffer } from "../../image/png.js";
import { showPainted } from "../paintingResult.js";
import { hexColor, layerIndex, layerName } from "../parameters.js";
import { bridgeToolError, bridgeToolResult } from "./common.js";
import { rowsText } from "./pixelInput.js";
import { pixelsOfRows } from "../../image/pixelRows.js";

/** New ones each time: the same one twice becomes a reference in the schema, which some clients do not follow. */
const point = () => z.array(z.number().int()).length(2);
const four = () => z.array(z.number().int()).length(4);

const stroke = z.object({
  color: hexColor().optional().describe("Needed by all but erase"),
  pixels: z.array(point()).min(1).optional().describe("[[x, y], ...]"),
  rows: rowsText().optional(),
  erase: z.array(point()).min(1).optional().describe("[[x, y], ...] to make transparent"),
  line: four().optional().describe("[x1, y1, x2, y2]"),
  thickness: z.number().int().min(1).max(64).optional().describe("Of the line"),
  rectangle: four().optional().describe("Outline: [x, y, width, height]"),
  ellipse: four().optional().describe("Outline: [x, y, width, height]"),
}).strict();

/** Drawings kept as they were at the last look, and the size of the largest one. */
const MAX_LOOKS = 4;
const MAX_LOOK_PIXELS = 1024 * 1024;

export function registerPaintCycleTools(server: McpServer, dispatcher: CommandDispatcher): void {
  const looks = new Map<string, ImageBuffer>();
  const lookedAt = (sprite: string, image: ImageBuffer): ImageBuffer | undefined => {
    const before = looks.get(sprite);
    looks.delete(sprite);
    if (image.width * image.height <= MAX_LOOK_PIXELS) looks.set(sprite, image);
    if (looks.size > MAX_LOOKS) looks.delete(looks.keys().next().value!);
    return before;
  };

  /** The picture again, for who lost it or did not read its number well. */
  const unseenResult = async (error: unknown): Promise<any> => {
    if (!(error instanceof BridgeError) || error.code !== "EVALUATION_REQUIRED") return null;
    const { resultId, bounds, frameNumber, ...details } = error.details as any;
    const preview = await dispatcher.send<any>("get_canvas", { frameNumber }).catch(() => undefined);
    const { images, about } = showPainted({ intervention: { resultId }, bounds, preview });
    return { isError: true, content: [...images, { type: "text" as const, text: JSON.stringify({ success: false, code: error.code, error: error.message, details, view: about.view }) }] };
  };

  server.tool(
    "observe_painting",
    "Look before painting. Returns the sprite as it is now, a close view of the last change, and the authorization for one intervention. After each intervention, say here what you see in its result and what you decided.",
    {
      layerName: layerName("Layer to paint on").optional(),
      layerIndex: layerIndex("Layer to paint on").optional(),
      frameNumber: z.number().int().positive().optional().describe("Frame to paint on. Default: the active one"),
      resultId: z.string().max(64).optional().describe("After an intervention: the number written under its picture"),
      evaluation: z.string().max(1000).optional().describe("After an intervention: what its picture shows, and what is right or wrong in it"),
      decision: z.enum(["continue", "correct"]).optional().describe("After an intervention: go on, or fix it next. To take it back, use undo_intervention"),
      also: z.array(z.enum(["silhouette", "difference"])).max(2).optional().describe("More pictures: only the shape, in black; what changed since your last look, over the rest faded"),
    },
    async ({ also = [], ...params }) => {
      try {
        const { rgbaBase64, pngBase64, active: _active, ...result } = await dispatcher.send<any>("observe_painting", params);
        const image = decodeBridgeCanvas({ width: result.width, height: result.height, rgbaBase64, pngBase64 });
        const before = lookedAt(`${result.documentId} ${result.frameNumber}`, image);
        const { images, view } = paintingView(image, result.lastChange?.bounds, {
          silhouette: also.includes("silhouette"), before: also.includes("difference") ? before : undefined,
        });
        return { content: [...images, { type: "text" as const, text: JSON.stringify({ ...result, view: also.includes("difference") && !before ? { ...view, difference: "This is your first look at it." } : view }) }] };
      } catch (error) {
        return await unseenResult(error) ?? bridgeToolError(error);
      }
    }
  );

  server.tool(
    "paint_intervention",
    "Paints one small set of pixels with a single visual intention, seen by the user as it is painted, and returns the picture of the result. It is one undo step.",
    {
      strokes: z.array(stroke).min(1).max(256).describe("Painted in this order. Each one is pixels or rows, erase, line, rectangle or ellipse"),
      layerName: layerName().optional(),
      layerIndex: layerIndex().optional(),
      frameNumber: z.number().int().positive().optional(),
    },
    async (params) => {
      try {
        let listed = 0;
        const strokes = params.strokes.map(({ rows, ...one }) => {
          if (rows === undefined) return one;
          if (one.pixels) throw new Error("Give the pixels of a stroke in one way: in 'pixels' or in 'rows'.");
          const pixels = pixelsOfRows(rows, listed);
          listed += pixels.length;
          return { ...one, pixels };
        });
        return bridgeToolResult({ success: true, ...await dispatcher.send<any>("paint_intervention", { ...params, strokes }) });
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );

  server.tool(
    "undo_intervention",
    "Takes back your last intervention, and returns the picture without it. Refuses when somebody changed the sprite after it.",
    {
      resultId: z.string().max(64).optional().describe("With evaluation: the number written under its picture"),
      evaluation: z.string().max(1000).optional().describe("What was wrong with it"),
    },
    async (params) => {
      try {
        const { preview, ...result } = await dispatcher.send<any>("undo_intervention", params);
        const seen = preview ? paintingView(preview, result.bounds) : { images: [], view: undefined };
        return { content: [...seen.images, { type: "text" as const, text: JSON.stringify({ ...result, view: seen.view }) }] };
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
