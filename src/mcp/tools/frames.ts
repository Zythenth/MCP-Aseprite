// src/mcp/tools/frames.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CommandDispatcher } from "../../bridge/dispatcher.js";
import { BridgeState } from "../../bridge/state.js";
import { bridgeToolError, bridgeToolResult, confirmationError, requireBridgeCapability } from "./common.js";
import { frameDuration, frameEvent, hexColor } from "../parameters.js";

export function registerFrameTools(
  server: McpServer,
  dispatcher: CommandDispatcher,
  stateTracker: BridgeState
): void {
  // list_frames
  server.tool(
    "list_frames",
    "Lists all animation frames with their frame numbers and durations in milliseconds.",
    {},
    async () => {
      try {
        const res = await dispatcher.send<any>("list_frames", {});
        return { content: [{ type: "text" as const, text: JSON.stringify(res) }] };
      } catch (err: any) {
        return bridgeToolError(err);
      }
    }
  );

  // select_frame
  server.tool(
    "select_frame",
    "Changes active frame number in the editor.",
    {
      frameNumber: z.number().int().positive().describe("Frame number to select (1-indexed)"),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("select_frame", params);
        return { content: [{ type: "text" as const, text: JSON.stringify(res) }] };
      } catch (err: any) {
        return bridgeToolError(err);
      }
    }
  );

  // create_frame
  server.tool(
    "create_frame",
    "Creates a blank frame after another one, or at the end.",
    {
      afterFrame: z.number().int().positive().optional().describe("Insert after this frame number (defaults to end)"),
      duration: frameDuration().optional().default(100),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("create_frame", params);
        return bridgeToolResult(res, params.returnPreview);
      } catch (err: any) {
        return bridgeToolError(err);
      }
    }
  );

  // duplicate_frame
  server.tool(
    "duplicate_frame",
    "Duplicates an existing frame and its cels.",
    {
      frameNumber: z.number().int().positive().describe("Frame number to duplicate (1-indexed)"),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("duplicate_frame", params);
        return bridgeToolResult(res, params.returnPreview);
      } catch (err: any) {
        return bridgeToolError(err);
      }
    }
  );

  // delete_frame
  server.tool(
    "delete_frame",
    "Deletes a frame from every layer, locked layers included.",
    {
      frameNumber: z.number().int().positive().describe("Frame number to delete (1-indexed)"),
      confirm: z.boolean().describe("Must be true"),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      if (!params.confirm) return confirmationError("delete_frame");
      try {
        const res = await dispatcher.send<any>("delete_frame", params);
        return bridgeToolResult(res, params.returnPreview);
      } catch (err: any) {
        return bridgeToolError(err);
      }
    }
  );

  // set_frame_duration
  server.tool(
    "set_frame_duration",
    "Sets how long one frame lasts. set_frame_durations does this too, for many.",
    {
      frameNumber: z.number().int().positive().describe("Target frame number"),
      durationMs: frameDuration(),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("set_frame_duration", params);
        return bridgeToolResult(res, params.returnPreview);
      } catch (err: any) {
        return bridgeToolError(err);
      }
    }
  );

  // create_tag
  server.tool(
    "create_tag",
    "Creates a tag, such as 'walk', for a range of frames.",
    {
      name: z.string().describe("Tag name e.g. 'idle', 'run'"),
      fromFrame: z.number().int().positive().describe("Start frame number"),
      toFrame: z.number().int().positive().describe("End frame number"),
      color: hexColor().optional().describe("Optional UI color for tag"),
      direction: z.enum(["forward", "reverse", "pingpong", "pingpong_reverse"]).optional().default("forward").describe("Playback direction for the tag"),
      repeats: z.number().int().min(0).max(65535).optional().default(0).describe("Playback repetitions; 0 means continuous looping"),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const res = await dispatcher.send<any>("create_tag", params);
        return bridgeToolResult(res, params.returnPreview);
      } catch (err: any) {
        return bridgeToolError(err);
      }
    }
  );

  // list_tags
  server.tool(
    "list_tags",
    "Lists all animation tags defined in the sprite.",
    {},
    async () => {
      try {
        const res = await dispatcher.send<any>("list_tags", {});
        return { content: [{ type: "text" as const, text: JSON.stringify(res) }] };
      } catch (err: any) {
        return bridgeToolError(err);
      }
    }
  );

  server.tool(
    "move_frame",
    "Moves one complete frame to a new timeline position and shifts intervening frames in one Undo transaction.",
    {
      fromFrame: z.number().int().positive(),
      toFrame: z.number().int().positive(),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        requireBridgeCapability(stateTracker, "timelineEditing");
        return bridgeToolResult(await dispatcher.send("move_frame", params), params.returnPreview);
      } catch (error) { return bridgeToolError(error); }
    }
  );

  server.tool(
    "set_frame_durations",
    "Sets how long frames last, as one step: a list in durations, or one durationMs from fromFrame to toFrame. Also for one frame.",
    {
      durations: z.array(z.object({
        frameNumber: z.number().int().positive(),
        durationMs: frameDuration(),
      })).min(1).max(256).optional().describe("A duration for each frame"),
      fromFrame: z.number().int().positive().optional().describe("First frame of the range"),
      toFrame: z.number().int().positive().optional().describe("Last frame of the range"),
      durationMs: frameDuration("Milliseconds, for all of the range").optional(),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        const hasDurations = params.durations !== undefined;
        const hasRangePart = params.fromFrame !== undefined || params.toFrame !== undefined || params.durationMs !== undefined;
        if (hasDurations && hasRangePart) {
          throw new Error("Cannot mix 'durations' and range parameters ('fromFrame', 'toFrame', 'durationMs'). Provide exactly one mode.");
        }
        if (!hasDurations && !hasRangePart) {
          throw new Error("Must provide either 'durations' or 'fromFrame', 'toFrame', and 'durationMs'.");
        }
        if (hasRangePart && (params.fromFrame === undefined || params.toFrame === undefined || params.durationMs === undefined)) {
          throw new Error("Range mode requires all of 'fromFrame', 'toFrame', and 'durationMs'.");
        }
        requireBridgeCapability(stateTracker, "timelineEditing");
        return bridgeToolResult(await dispatcher.send("set_frame_durations", params), params.returnPreview);
      } catch (error) { return bridgeToolError(error); }
    }
  );

  server.tool(
    "update_tag",
    "Updates an existing animation tag's name, range, direction, repeats, UI color, or events atomically.",
    {
      name: z.string().min(1).max(128).describe("Exact current tag name"),
      newName: z.string().min(1).max(128).optional(),
      fromFrame: z.number().int().positive().optional(),
      toFrame: z.number().int().positive().optional(),
      color: hexColor().optional(),
      direction: z.enum(["forward", "reverse", "pingpong", "pingpong_reverse"]).optional(),
      repeats: z.number().int().min(0).max(65535).optional(),
      events: z.array(frameEvent()).max(256).optional().describe("What the game does in a frame, such as 'shot', to stay in the file and go in the export. It replaces the ones there were"),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      try {
        requireBridgeCapability(stateTracker, "timelineEditing");
        return bridgeToolResult(await dispatcher.send("update_tag", params), params.returnPreview);
      } catch (error) { return bridgeToolError(error); }
    }
  );

  server.tool(
    "delete_tag",
    "Deletes an animation tag without deleting its frames. Requires confirm: true.",
    {
      name: z.string().min(1).max(128),
      confirm: z.boolean(),
      returnPreview: z.boolean().optional().default(false),
    },
    async (params) => {
      if (!params.confirm) return confirmationError("delete_tag");
      try {
        requireBridgeCapability(stateTracker, "timelineEditing");
        return bridgeToolResult(await dispatcher.send("delete_tag", params), params.returnPreview);
      } catch (error) { return bridgeToolError(error); }
    }
  );
}
