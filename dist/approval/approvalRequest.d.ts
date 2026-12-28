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
    }, "strip", z.ZodTypeAny, {
        documentId: string;
        filename: string;
    }, {
        documentId: string;
        filename: string;
    }>;
    title: z.ZodString;
    summary: z.ZodString;
    width: z.ZodNumber;
    height: z.ZodNumber;
    /** The frames that were shown, by their number in the sprite. */
    frames: z.ZodArray<z.ZodObject<{
        frameNumber: z.ZodNumber;
        durationMs: z.ZodNumber;
        pixels: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        frameNumber: number;
        pixels: string;
        durationMs: number;
    }, {
        frameNumber: number;
        pixels: string;
        durationMs: number;
    }>, "many">;
    /** What was playing in the window, in order of playback. */
    animations: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        frameNumbers: z.ZodArray<z.ZodNumber, "many">;
    }, "strip", z.ZodTypeAny, {
        name: string;
        frameNumbers: number[];
    }, {
        name: string;
        frameNumbers: number[];
    }>, "many">;
    /** Open points of the work that were on the screen. Approving accepts them, for this art only. */
    points: z.ZodArray<z.ZodObject<{
        from: z.ZodEnum<["program", "agent"]>;
        text: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        text: string;
        from: "agent" | "program";
    }, {
        text: string;
        from: "agent" | "program";
    }>, "many">;
    contentHash: z.ZodString;
}, "strip", z.ZodTypeAny, {
    document: {
        documentId: string;
        filename: string;
    };
    frames: {
        frameNumber: number;
        pixels: string;
        durationMs: number;
    }[];
    width: number;
    height: number;
    format: 1;
    points: {
        text: string;
        from: "agent" | "program";
    }[];
    approvalId: string;
    contentHash: string;
    title: string;
    summary: string;
    animations: {
        name: string;
        frameNumbers: number[];
    }[];
    requestedAt: string;
}, {
    document: {
        documentId: string;
        filename: string;
    };
    frames: {
        frameNumber: number;
        pixels: string;
        durationMs: number;
    }[];
    width: number;
    height: number;
    format: 1;
    points: {
        text: string;
        from: "agent" | "program";
    }[];
    approvalId: string;
    contentHash: string;
    title: string;
    summary: string;
    animations: {
        name: string;
        frameNumbers: number[];
    }[];
    requestedAt: string;
}>;
export type ApprovalRequest = z.infer<typeof requestSchema>;
export declare const answerSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    approvalId: z.ZodString;
    contentHash: z.ZodString;
    decision: z.ZodEnum<["approved", "changes_requested", "rejected"]>;
    feedback: z.ZodString;
    decidedAt: z.ZodString;
}, "strip", z.ZodTypeAny, {
    format: 1;
    decision: "approved" | "rejected" | "changes_requested";
    approvalId: string;
    contentHash: string;
    feedback: string;
    decidedAt: string;
}, {
    format: 1;
    decision: "approved" | "rejected" | "changes_requested";
    approvalId: string;
    contentHash: string;
    feedback: string;
    decidedAt: string;
}>;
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
}
/** Identity of what the window shows: pixels, durations, the order in which they play, and the open points. */
export declare function hashShown({ width, height, frames, animations, points }: Pick<ApprovalRequest, "width" | "height" | "frames" | "animations" | "points">): string;
export declare function createRequest(art: ArtToShow, about: Pick<ApprovalRequest, "document" | "title" | "summary">, now?: Date): ApprovalRequest;
//# sourceMappingURL=approvalRequest.d.ts.map