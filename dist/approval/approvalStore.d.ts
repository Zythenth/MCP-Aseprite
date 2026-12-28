import { type ApprovalAnswer, type ApprovalRequest } from "./approvalRequest.js";
export interface StoredApproval {
    request: ApprovalRequest;
    sheet: Buffer;
    answer: ApprovalAnswer | null;
}
/**
 * Requests and what people answered, each in its own folder, so they outlive the server and the editor. All the
 * servers of the computer share them. Without a folder they live as long as this server.
 */
export declare class ApprovalStore {
    private readonly folder;
    private readonly memory;
    constructor(folder: string | null);
    add(request: ApprovalRequest, sheet: Buffer): void;
    /** Writes the answer once. The first one stands. */
    answer(answer: ApprovalAnswer): ApprovalAnswer;
    get(approvalId: string): StoredApproval | null;
    /** The newest first. */
    list(): StoredApproval[];
    private checkAnswer;
    private names;
    private clean;
}
//# sourceMappingURL=approvalStore.d.ts.map