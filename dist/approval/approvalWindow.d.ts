import type { CommandDispatcher } from "../bridge/dispatcher.js";
import type { Decision } from "./approvalRequest.js";
/** Clients give up on a call after a minute. */
export declare const WAIT_MS = 45000;
/** What a window shows. `facts` were checked by the server; `notes` were written by the agent and appear as such. */
export interface Review {
    approvalId: string;
    /** Of what is shown. The answer comes back with it, so that it is never taken for an answer about something else. */
    contentHash: string;
    title: string;
    facts: string[];
    /** `most` lines are shown, and then the window says that the text goes on. */
    notes: Array<{
        text: string;
        most: number;
    }>;
    /** `needsReason`: only with one of the reasons and a comment. */
    choices: Array<{
        decision: Decision;
        label: string;
        needsReason?: boolean;
    }>;
    art?: {
        sheetPng: string;
        columns: number;
        frameWidth: number;
        frameHeight: number;
        /** `frames` are positions in the sheet, from 1. */
        animations: Array<{
            name: string;
            frames: number[];
            durationsMs: number[];
        }>;
    };
    reasons?: Array<{
        id: string;
        label: string;
    }>;
}
export interface PersonAnswer {
    decision: Decision;
    feedback: string;
    reason: string | null; /** How much the art was enlarged. */
    zoom: number;
}
/** `open`: the window waits. `later`: the person closed it without deciding. `waiting`: another request is on the screen. */
export type WindowState = {
    state: "decided";
    answer: PersonAnswer;
} | {
    state: "open" | "later" | "waiting";
};
/** Text without line breaks, invisible marks or anything else that could imitate the window. */
export declare const plainText: (text: string) => string;
/** Text of the agent. The editor knows how wide its letters are, so it is the one that makes the lines. */
export declare function agentText(text: string, most?: number): Review["notes"];
/**
 * Puts what waits for a person on the screen of the editor, one at a time, and hears what they pressed.
 * `heard` runs once for each answer, also when it comes after the call that asked for it has ended.
 */
export declare class ApprovalWindow {
    private readonly dispatcher;
    private readonly waitMs;
    private readonly followed;
    constructor(dispatcher: CommandDispatcher, waitMs?: number);
    /** When a call that began at that moment has to answer its client. */
    deadline(startedAt?: number): number;
    ask(review: Review, heard: (answer: PersonAnswer) => void | Promise<void>, deadline?: number): Promise<WindowState>;
    private show;
    /** What became of a window that was on the screen. */
    private look;
    private read;
    /** Keeps listening after the call ended, so that a late click is not lost if the editor is closed. */
    private follow;
}
//# sourceMappingURL=approvalWindow.d.ts.map