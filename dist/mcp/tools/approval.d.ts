import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
import type { ImageBuffer } from "../../image/png.js";
import { type AnimationInspection } from "../animationSelection.js";
import { type ApprovalState } from "../approvalState.js";
/** Frames of one moment. If the sprite changes meanwhile, there is nothing to judge or to export. */
export declare function readFrames(dispatcher: CommandDispatcher, inspection: AnimationInspection, frameNumbers: readonly number[]): Promise<Array<{
    frameNumber: number;
    durationMs: number;
    image: ImageBuffer;
}>>;
export declare function approvalFailure(error: unknown): any;
export declare function registerApprovalTools(server: McpServer, dispatcher: CommandDispatcher, stateTracker: BridgeState, approvals: ApprovalState): void;
export declare function documentOf(stateTracker: BridgeState, inspection: AnimationInspection): {
    documentId: string;
    filename: string;
};
//# sourceMappingURL=approval.d.ts.map