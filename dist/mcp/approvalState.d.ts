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
    /** Frame numbers of each animation, in the order in which the file plays them. */
    sequences: ReadonlyArray<readonly number[]>;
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
    /** Open points that were on the screen and that the person accepted by approving. */
    acceptedPoints: ApprovalRequest["points"];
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
    requireApproved(approvalId: string | undefined, { document, frames, sequences }: ArtToExport): ApprovalReceipt;
    /** The approval of this art, when there is one. When its open points took more than one window, all that were accepted. */
    current(art: ArtToExport): ApprovalReceipt | null;
    private find;
}
export declare function receiptOf({ request, answer }: StoredApproval): ApprovalReceipt | null;
/** The points that fit in the window, one of each side at least. What a person did not see, they did not accept. */
export declare function pointsThatFit(points: ApprovalRequest["points"]): ApprovalRequest["points"];
//# sourceMappingURL=approvalState.d.ts.map