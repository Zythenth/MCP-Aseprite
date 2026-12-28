// src/mcp/tools/shapes.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CommandDispatcher } from "../../bridge/dispatcher.js";
import { BridgeState } from "../../bridge/state.js";
import { bridgeToolError, bridgeToolResult } from "./common.js";
import { hexColor, layerName, layerIndex } from "../parameters.js";

const TOLERANCE = "How far each channel, from 0 to 255, may be from the color. Transparent pixels are close only to transparent ones";
const withinSelection = () => z.boolean().optional().default(false).describe("Paint only what is selected");

export function registerShapeTools(
  server: McpServer,
  dispatcher: CommandDispatcher,
  stateTracker: BridgeState
): void {
  // 1. draw_line
  server.tool(
    "draw_line",
    "Draws a pixel art line from (x1, y1) to (x2, y2) using Bresenham's algorithm in a single undo transaction.",
    {
      x1: z.number().int().describe("Start X coordinate"),
      y1: z.number().int().describe("Start Y coordinate"),
      x2: z.number().int().describe("End X coordinate"),
      y2: z.number().int().describe("End Y coordinate"),
      color: hexColor().describe("Hex color string e.g. #FF0000FF"),
      thickness: z.number().int().min(1).max(32).optional().default(1).describe("Line thickness in pixels"),
      layerName: layerName().optional(),
      layerIndex: layerIndex().optional(),
      frameNumber: z.number().int().positive().optional(),
      withinSelection: withinSelection(),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("draw_line", params);
        return bridgeToolResult(res, params.returnPreview ?? false);
      } catch (err: unknown) {
        return bridgeToolError(err);
      }
    }
  );

  // 2. draw_rectangle
  server.tool(
    "draw_rectangle",
    "Draws a rectangle (outline or filled) on the canvas in a single undo transaction.",
    {
      x: z.number().int().describe("Top-left X"),
      y: z.number().int().describe("Top-left Y"),
      width: z.number().int().positive().describe("Width in pixels"),
      height: z.number().int().positive().describe("Height in pixels"),
      color: hexColor().describe("Hex color"),
      filled: z.boolean().optional().default(false).describe("Whether to fill interior"),
      layerName: layerName().optional(),
      layerIndex: layerIndex().optional(),
      frameNumber: z.number().int().positive().optional(),
      withinSelection: withinSelection(),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("draw_rectangle", params);
        return bridgeToolResult(res, params.returnPreview ?? false);
      } catch (err: unknown) {
        return bridgeToolError(err);
      }
    }
  );

  // 3. draw_ellipse
  server.tool(
    "draw_ellipse",
    "Draws an ellipse within a bounding box in a single undo transaction: filled, or an outline of one pixel without gaps.",
    {
      x: z.number().int().describe("Bounding box top-left X"),
      y: z.number().int().describe("Bounding box top-left Y"),
      width: z.number().int().positive().describe("Bounding box width"),
      height: z.number().int().positive().describe("Bounding box height"),
      color: hexColor().describe("Hex color"),
      filled: z.boolean().optional().default(false).describe("Whether to fill interior"),
      layerName: layerName().optional(),
      layerIndex: layerIndex().optional(),
      frameNumber: z.number().int().positive().optional(),
      withinSelection: withinSelection(),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("draw_ellipse", params);
        return bridgeToolResult(res, params.returnPreview ?? false);
      } catch (err: unknown) {
        return bridgeToolError(err);
      }
    }
  );

  // 4. flood_fill
  server.tool(
    "flood_fill",
    "Fills a contiguous area of matching pixels starting from (x, y) with color in a single undo transaction.",
    {
      x: z.number().int().describe("Seed point X"),
      y: z.number().int().describe("Seed point Y"),
      color: hexColor().describe("New fill color (hex)"),
      tolerance: z.number().int().min(0).max(255).optional().default(0).describe(TOLERANCE),
      layerName: layerName().optional(),
      layerIndex: layerIndex().optional(),
      frameNumber: z.number().int().positive().optional(),
      withinSelection: withinSelection(),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("flood_fill", params);
        return bridgeToolResult(res, params.returnPreview ?? false);
      } catch (err: unknown) {
        return bridgeToolError(err);
      }
    }
  );

  // 5. replace_color
  server.tool(
    "replace_color",
    "Replaces all occurrences of fromColor with toColor across the cel or sprite in a single undo transaction.",
    {
      fromColor: hexColor().describe("Source color to replace (hex)"),
      toColor: hexColor().describe("Replacement color (hex)"),
      tolerance: z.number().int().min(0).max(255).optional().default(0).describe(TOLERANCE),
      layerName: layerName().optional(),
      frameNumber: z.number().int().positive().optional(),
      withinSelection: withinSelection(),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("replace_color", params);
        return bridgeToolResult(res, params.returnPreview ?? false);
      } catch (err: unknown) {
        return bridgeToolError(err);
      }
    }
  );

  // 6. get_changes_since
  server.tool(
    "get_changes_since",
    "Differential inspection: returns modified regions and pixel deltas since a specified revision number, avoiding re-reading the entire canvas.",
    {
      documentId: z.string().max(64).optional().describe("Sprite that the revision is of. Default: the one of the last answer"),
      sinceRevision: z.number().int().nonnegative().describe("Base revision to diff against"),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>(
          "get_changes_since",
          { ...params, sessionId: stateTracker.getSessionId() });
        if (
          res.resyncRequired === false &&
          res.gap === false &&
          res.fullRefreshRequired !== true &&
          typeof res.sessionId === "string" &&
          typeof res.currentRevision === "number"
        ) {
          stateTracker.markSynchronized(res.sessionId, res.currentRevision);
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(res, null, 2) }],
        };
      } catch (err: any) {
        return bridgeToolError(err);
      }
    }
  );
}
