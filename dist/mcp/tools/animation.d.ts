import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CommandDispatcher } from "../../bridge/dispatcher.js";
import { BridgeState } from "../../bridge/state.js";
import { type AnimationInspection, type AnimationPlayback } from "../animationSelection.js";
import type { AnimationWorkflowState } from "../animationWorkflowState.js";
export declare function assertAnimationPixelBudget(width: number, height: number, frameCount: number, scale: number): void;
/** The frames, tags, layers and cels of what was asked for, and nothing of the other frames. */
export declare function describeSelection(inspection: AnimationInspection, playback: AnimationPlayback): Record<string, unknown>;
/** What a GIF had to change in the timing of the sprite, or nothing when it kept it. */
export declare function gifTimingNote(gif: {
    durationsMs: number[];
    gifDurationsMs: number[];
    totalDurationMs: number;
    gifTotalDurationMs: number;
}): Record<string, unknown>;
export declare function registerAnimationInspectionTools(server: McpServer, dispatcher: CommandDispatcher, state: BridgeState, workflowState?: AnimationWorkflowState): void;
//# sourceMappingURL=animation.d.ts.map