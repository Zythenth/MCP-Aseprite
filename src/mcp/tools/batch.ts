import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
import {
  MAX_PIXELS_BATCH,
  MAX_ANIMATION_BATCH_OPERATIONS,
  MAX_ANIMATION_BATCH_FRAMES,
  MAX_ANIMATION_BATCH_PAYLOAD_BYTES,
} from "../../config.js";
import { bridgeToolError, bridgeToolResult, requireBridgeCapability } from "./common.js";
import { frameDuration, hexColor, layerName, layerIndex } from "../parameters.js";
import { coloredPixels, plainPixels, rowsByColor, rowsText } from "./pixelInput.js";

const layerSelector = () => ({
  layerName: layerName().optional(),
  layerIndex: layerIndex().optional(),
});

const frameSelector = () => ({
  frameNumber: z.number().int().positive().optional().describe("Target frame (1-indexed; defaults to active frame)"),
});

export const batchOperationSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("set_pixels"),
    pixels: z.array(
      z.object({
        x: z.number().int().describe("X coordinate in canvas space (0-indexed)"),
        y: z.number().int().describe("Y coordinate in canvas space (0-indexed)"),
        color: hexColor().describe("Hex color e.g. #FF0000FF, #363636FF, or #00000000"),
      })
    ).min(1).max(MAX_PIXELS_BATCH).optional().describe("Each pixel to paint, one by one"),
    rows: rowsByColor().optional(),
    ...layerSelector(),
    ...frameSelector(),
  }),
  z.object({
    op: z.literal("erase_pixels"),
    pixels: z.array(
      z.object({
        x: z.number().int().describe("X coordinate in canvas space"),
        y: z.number().int().describe("Y coordinate in canvas space"),
      })
    ).min(1).max(MAX_PIXELS_BATCH).optional().describe("Each pixel to erase, one by one"),
    rows: rowsText().optional(),
    ...layerSelector(),
    ...frameSelector(),
  }),
  z.object({
    op: z.literal("set_cel_position"),
    x: z.number().int().describe("Target absolute X coordinate"),
    y: z.number().int().describe("Target absolute Y coordinate"),
    ...layerSelector(),
    ...frameSelector(),
  }),
  z.object({
    op: z.literal("set_cel_opacity"),
    opacity: z.number().int().min(0).max(255).describe("Target opacity (0-255)"),
    ...layerSelector(),
    ...frameSelector(),
  }),
  z.object({
    op: z.literal("set_frame_duration"),
    frameNumber: z.number().int().positive().describe("Target frame number (1-indexed)"),
    durationMs: frameDuration(),
  }),
]);

export type BatchOperation = z.infer<typeof batchOperationSchema>;

export const batchOperationsArraySchema = z
  .array(batchOperationSchema)
  .min(1)
  .max(MAX_ANIMATION_BATCH_OPERATIONS);

export function registerBatchTools(
  server: McpServer,
  dispatcher: CommandDispatcher,
  stateTracker: BridgeState
): void {
  server.tool(
    "batch_animation_edits",
    "Changes timing, position and opacity of many cels, and pixels in many frames, as one undo step. Refused while the sprite is painted in steps: use the single tools then.",
    {
      operations: batchOperationsArraySchema.describe(
        "Atomic array of animation edit operations (1..64)"
      ),
      returnPreview: z
        .boolean()
        .optional()
        .default(false)
        .describe("When true, returns updated preview image"),
    },
    async (params) => {
      try {
        requireBridgeCapability(stateTracker, "animationBatch");

        let listed = 0;
        const counted = <T>(pixels: T[]): T[] => { listed += pixels.length; return pixels; };
        const ops = params.operations.map((op) => {
          if (op.op === "set_pixels") return { ...op, rows: undefined, pixels: counted(coloredPixels(op, listed)) };
          if (op.op === "erase_pixels") return { ...op, rows: undefined, pixels: undefined, points: counted(plainPixels(op, listed)) };
          return op;
        });

        // Verify payload byte size in UTF-8
        const payloadJson = JSON.stringify(params);
        const payloadBytes = Buffer.byteLength(payloadJson, "utf8");
        if (payloadBytes > MAX_ANIMATION_BATCH_PAYLOAD_BYTES) {
          throw new Error(
            `Batch payload size (${payloadBytes} bytes) exceeds safety limit of ${MAX_ANIMATION_BATCH_PAYLOAD_BYTES} bytes (4 MiB).`
          );
        }

        // Verify total pixels and points count across all operations
        let totalPixelsOrPoints = 0;
        const touchedFrames = new Set<number>();

        for (const op of ops) {
          if (op.op === "set_pixels") {
            totalPixelsOrPoints += op.pixels.length;
          } else if (op.op === "erase_pixels") {
            totalPixelsOrPoints += op.points.length;
          }

          if ("frameNumber" in op && typeof op.frameNumber === "number") {
            touchedFrames.add(op.frameNumber);
          }
        }

        if (totalPixelsOrPoints > MAX_PIXELS_BATCH) {
          throw new Error(
            `Total pixels/points across batch operations (${totalPixelsOrPoints}) exceeds safety limit of ${MAX_PIXELS_BATCH}.`
          );
        }

        if (touchedFrames.size > MAX_ANIMATION_BATCH_FRAMES) {
          throw new Error(
            `Batch affects ${touchedFrames.size} unique frames, exceeding limit of ${MAX_ANIMATION_BATCH_FRAMES}.`
          );
        }

        const res = await dispatcher.send<any>("batch_animation_edits", {
          ...params,
          operations: ops,
        });
        return bridgeToolResult(res, params.returnPreview);
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );
}
