import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
export declare const batchOperationSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
    frameNumber: z.ZodOptional<z.ZodNumber>;
    layerName: z.ZodOptional<z.ZodString>;
    layerIndex: z.ZodOptional<z.ZodNumber>;
    op: z.ZodLiteral<"set_pixels">;
    pixels: z.ZodOptional<z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        color: z.ZodString;
    }, z.core.$strip>>>;
    rows: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
}, z.core.$strip>, z.ZodObject<{
    frameNumber: z.ZodOptional<z.ZodNumber>;
    layerName: z.ZodOptional<z.ZodString>;
    layerIndex: z.ZodOptional<z.ZodNumber>;
    op: z.ZodLiteral<"erase_pixels">;
    pixels: z.ZodOptional<z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
    }, z.core.$strip>>>;
    rows: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    frameNumber: z.ZodOptional<z.ZodNumber>;
    layerName: z.ZodOptional<z.ZodString>;
    layerIndex: z.ZodOptional<z.ZodNumber>;
    op: z.ZodLiteral<"set_cel_position">;
    x: z.ZodNumber;
    y: z.ZodNumber;
}, z.core.$strip>, z.ZodObject<{
    frameNumber: z.ZodOptional<z.ZodNumber>;
    layerName: z.ZodOptional<z.ZodString>;
    layerIndex: z.ZodOptional<z.ZodNumber>;
    op: z.ZodLiteral<"set_cel_opacity">;
    opacity: z.ZodNumber;
}, z.core.$strip>, z.ZodObject<{
    op: z.ZodLiteral<"set_frame_duration">;
    frameNumber: z.ZodNumber;
    durationMs: z.ZodNumber;
}, z.core.$strip>], "op">;
export type BatchOperation = z.infer<typeof batchOperationSchema>;
export declare const batchOperationsArraySchema: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
    frameNumber: z.ZodOptional<z.ZodNumber>;
    layerName: z.ZodOptional<z.ZodString>;
    layerIndex: z.ZodOptional<z.ZodNumber>;
    op: z.ZodLiteral<"set_pixels">;
    pixels: z.ZodOptional<z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        color: z.ZodString;
    }, z.core.$strip>>>;
    rows: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
}, z.core.$strip>, z.ZodObject<{
    frameNumber: z.ZodOptional<z.ZodNumber>;
    layerName: z.ZodOptional<z.ZodString>;
    layerIndex: z.ZodOptional<z.ZodNumber>;
    op: z.ZodLiteral<"erase_pixels">;
    pixels: z.ZodOptional<z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
    }, z.core.$strip>>>;
    rows: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    frameNumber: z.ZodOptional<z.ZodNumber>;
    layerName: z.ZodOptional<z.ZodString>;
    layerIndex: z.ZodOptional<z.ZodNumber>;
    op: z.ZodLiteral<"set_cel_position">;
    x: z.ZodNumber;
    y: z.ZodNumber;
}, z.core.$strip>, z.ZodObject<{
    frameNumber: z.ZodOptional<z.ZodNumber>;
    layerName: z.ZodOptional<z.ZodString>;
    layerIndex: z.ZodOptional<z.ZodNumber>;
    op: z.ZodLiteral<"set_cel_opacity">;
    opacity: z.ZodNumber;
}, z.core.$strip>, z.ZodObject<{
    op: z.ZodLiteral<"set_frame_duration">;
    frameNumber: z.ZodNumber;
    durationMs: z.ZodNumber;
}, z.core.$strip>], "op">>;
export declare function registerBatchTools(server: McpServer, dispatcher: CommandDispatcher, stateTracker: BridgeState): void;
//# sourceMappingURL=batch.d.ts.map