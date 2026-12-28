export type ApprovalDecision = "approved" | "changes_requested" | "rejected";
export interface HumanApproval {
    approvalId: string;
    decision: ApprovalDecision;
    feedback: string;
    revision: number;
    documentId: string | null;
    approvedAt: string;
}
/** In-memory approval receipts. A receipt is valid only for the document and the revision that were reviewed. */
export declare class ApprovalState {
    private readonly approvals;
    record(input: Omit<HumanApproval, "approvalId" | "approvedAt">): HumanApproval;
    validate(approvalId: string | undefined, documentId: string | null, revision: number): HumanApproval;
}
//# sourceMappingURL=approvalState.d.ts.map