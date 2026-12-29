import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
import type { ImageBuffer } from "../../image/png.js";
import { type AnimationInspection } from "../animationSelection.js";
import { type AnimationWorkflowState, type TargetSelection } from "../animationWorkflowState.js";
import { type ApprovalReceipt, type ApprovalState } from "../approvalState.js";
import type { LessonsInUse } from "../lessonsInUse.js";
import type { ReviewState } from "../reviewState.js";
/** Frames of one moment. If the sprite changes meanwhile, there is nothing to judge or to export. */
export declare function readFrames(dispatcher: CommandDispatcher, inspection: AnimationInspection, frameNumbers: readonly number[]): Promise<Array<{
    frameNumber: number;
    durationMs: number;
    image: ImageBuffer;
}>>;
export declare function approvalFailure(error: unknown): any;
export declare function registerApprovalTools(server: McpServer, dispatcher: CommandDispatcher, stateTracker: BridgeState, approvals: ApprovalState, workflow?: AnimationWorkflowState, reviews?: ReviewState, lessons?: LessonsInUse): void;
/** The approval of the selection as it is now, with the points that the person accepted. Null when nobody approved this art. */
export declare function findCurrentApproval(dispatcher: CommandDispatcher, stateTracker: BridgeState, approvals: ApprovalState, selection: TargetSelection): Promise<ApprovalReceipt | null>;
export declare function documentOf(stateTracker: BridgeState, inspection: AnimationInspection): {
    documentId: string;
    filename: string;
};
//# sourceMappingURL=approval.d.ts.map