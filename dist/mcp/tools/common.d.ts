import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
export declare function bridgeToolResult(result: any, returnPreview?: boolean): any;
export declare function bridgeToolError(error: unknown): any;
export declare function confirmationError(operation: string): any;
export declare function requireBridgeCapability(state: BridgeState, capability: string): void;
export interface Step {
    command: string;
    params: Record<string, unknown>;
}
/** All of them or none, as one step of undo, and with nobody else in between. */
export declare function runTogether(dispatcher: CommandDispatcher, label: string, steps: Step[]): Promise<{
    results: any[];
}>;
export declare function changedPixels(source: string[][], grid: string[][]): Array<{
    x: number;
    y: number;
    color: string;
}>;
/** Goes in the answer of every export that no person approved, so that nobody takes the file for the official art. */
export declare const DRAFT: {
    readonly delivery: "draft";
};
//# sourceMappingURL=common.d.ts.map