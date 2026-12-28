/**
 * src/mcp/tools/workflow.ts
 * MCP tools for the animation workflow lifecycle.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { SuspendedWork } from "../documentWork.js";
import type { BridgeState } from "../../bridge/state.js";
import { AnimationWorkflowState } from "../animationWorkflowState.js";
import type { ApprovalState } from "../approvalState.js";
export declare const transparencySummarySchema: z.ZodObject<{
    hasTransparency: z.ZodBoolean;
    transparentPixels: z.ZodNumber;
    translucentPixels: z.ZodNumber;
}, z.core.$strict>;
export declare const findingInputSchema: z.ZodObject<{
    id: z.ZodString;
    category: z.ZodString;
    severity: z.ZodEnum<{
        low: "low";
        medium: "medium";
        high: "high";
        critical: "critical";
    }>;
    frameOrRange: z.ZodUnion<readonly [z.ZodNumber, z.ZodString, z.ZodObject<{
        from: z.ZodNumber;
        to: z.ZodNumber;
    }, z.core.$strict>]>;
    bounds: z.ZodOptional<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>>;
    description: z.ZodString;
    evidence: z.ZodString;
    suggestion: z.ZodString;
}, z.core.$strict>;
export declare function registerWorkflowTools(server: McpServer, dispatcher: CommandDispatcher, stateTracker: BridgeState, workflowState: AnimationWorkflowState, others?: () => {
    suspended: SuspendedWork[];
    notKept?: string;
}, approvals?: ApprovalState): void;
//# sourceMappingURL=workflow.d.ts.map