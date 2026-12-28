import type { CommandDispatcher } from "./dispatcher.js";
import { type BridgeResponseError } from "./protocol.js";
type Send = CommandDispatcher["send"];
type Extras = NonNullable<Parameters<Send>[3]>;
export interface OperationStatus {
    status: "unknown" | "running" | "done" | "failed" | "cancelled";
    result?: any;
    /** While the user sees it being painted. */
    painting?: {
        painted: number;
        total: number;
        paused: boolean;
    };
    error?: BridgeResponseError;
    /** When the bridge started, in seconds. It remembers nothing from before. */
    startedAt: number;
}
/**
 * Sends a command that changes something, so that its answer always says what happened. The editor
 * keeps the result of each operation for a while and never does the same one twice, so when no answer
 * comes, because of the time or of the connection, it is asked again instead of guessing.
 */
export declare function runOperation<T>(dispatcher: CommandDispatcher, command: string, params: Record<string, unknown>, timeoutMs: number | undefined, extras?: Extras, { signal, patienceMs }?: {
    signal?: AbortSignal;
    patienceMs?: number;
}): Promise<T>;
export {};
//# sourceMappingURL=operations.d.ts.map