import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { type ApprovalRequest, type ArtToShow } from "../approval/approvalRequest.js";
import { type StoredApproval } from "../approval/approvalStore.js";
import { type WindowState } from "../approval/approvalWindow.js";
import { type ImageBuffer } from "../image/png.js";
export interface DocumentName {
    documentId: string;
    filename: string;
}
export interface ArtToExport {
    document: DocumentName;
    frames: ReadonlyArray<{
        frameNumber: number;
        durationMs: number;
        image: ImageBuffer;
    }>;
    /** Frame numbers in the order in which the file plays them. */
    sequence: number[];
}
export interface ApprovalReceipt {
    approvalId: string;
    decision: string;
    feedback: string;
    decidedAt: string;
    contentHash: string;
    shown: {
        filename: string;
        frames: string;
        animations: string[];
    };
}
export declare class ApprovalError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
/**
 * What people decided about art of the open sprites. A receipt is worth only for the pixels, the durations and the
 * order that were on the screen. Counters of changes play no part in it.
 */
export declare class ApprovalState {
    private readonly store;
    private readonly window;
    /** The window is about what was frozen and not about the active sprite, so `editor` is the one that names no document. */
    constructor(folder: string | null, editor: CommandDispatcher, waitMs?: number);
    ask(art: ArtToShow, about: Pick<ApprovalRequest, "document" | "title" | "summary">, startedAt?: number): Promise<{
        approval: StoredApproval;
        window: WindowState;
    }>;
    /** Shows again what still waits. What was decided is only told. */
    show(approvalId: string, startedAt?: number): Promise<{
        approval: StoredApproval;
        window: WindowState;
    }>;
    list(document: DocumentName): StoredApproval[];
    /** The receipt, when a person approved exactly what is about to be exported. */
    requireApproved(approvalId: string | undefined, { document, frames, sequence }: ArtToExport): ApprovalReceipt;
    private find;
}
export declare function receiptOf({ request, answer }: StoredApproval): ApprovalReceipt | null;
/** `1-4,7` */
export declare function listNumbers(numbers: readonly number[]): string;
//# sourceMappingURL=approvalState.d.ts.map