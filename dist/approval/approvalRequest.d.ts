import { z } from "zod";
import type { ImageBuffer } from "../image/png.js";
export declare const APPROVAL_FORMAT = 1;
export declare const DECISIONS: readonly ["approved", "changes_requested", "rejected"];
export type Decision = (typeof DECISIONS)[number];
/** What was frozen for a person to judge. It never changes: other art is another request. */
export declare const requestSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    approvalId: z.ZodString;
    requestedAt: z.ZodString;
    document: z.ZodObject<{
        documentId: z.ZodString;
        filename: z.ZodString;
    }, z.core.$strip>;
    title: z.ZodString;
    summary: z.ZodString;
    width: z.ZodNumber;
    height: z.ZodNumber;
    frames: z.ZodArray<z.ZodObject<{
        frameNumber: z.ZodNumber;
        durationMs: z.ZodNumber;
        pixels: z.ZodString;
    }, z.core.$strip>>;
    animations: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        frameNumbers: z.ZodArray<z.ZodNumber>;
    }, z.core.$strip>>;
    points: z.ZodArray<z.ZodObject<{
        from: z.ZodEnum<{
            agent: "agent";
            program: "program";
        }>;
        text: z.ZodString;
    }, z.core.$strip>>;
    outsideReview: z.ZodOptional<z.ZodArray<z.ZodString>>;
    contentHash: z.ZodString;
}, z.core.$strip>;
export type ApprovalRequest = z.infer<typeof requestSchema>;
export declare const answerSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    approvalId: z.ZodString;
    contentHash: z.ZodString;
    decision: z.ZodEnum<{
        approved: "approved";
        rejected: "rejected";
        changes_requested: "changes_requested";
    }>;
    feedback: z.ZodString;
    decidedAt: z.ZodString;
}, z.core.$strip>;
export type ApprovalAnswer = z.infer<typeof answerSchema>;
export interface ArtToShow {
    width: number;
    height: number;
    frames: ReadonlyArray<{
        frameNumber: number;
        durationMs: number;
        image: ImageBuffer;
    }>;
    animations: ReadonlyArray<{
        name: string;
        frameNumbers: number[];
    }>;
    points?: ApprovalRequest["points"];
    outsideReview?: string[];
}
/** Identity of what the window shows: pixels, durations, the order in which they play, and the open points. */
export declare function hashShown({ width, height, frames, animations, points }: Pick<ApprovalRequest, "width" | "height" | "frames" | "animations" | "points">): string;
export declare function createRequest(art: ArtToShow, about: Pick<ApprovalRequest, "document" | "title" | "summary">, now?: Date): ApprovalRequest;
//# sourceMappingURL=approvalRequest.d.ts.map