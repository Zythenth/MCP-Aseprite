import type { CommandDispatcher } from "../bridge/dispatcher.js";
import type { Decision } from "./approvalRequest.js";

const POLL_MS = 400;
/** Clients give up on a call after a minute. */
export const WAIT_MS = 45_000;
const MAX_NOTE_LINES = 3;
const MAX_LOST_POLLS = 30;

/** What a window shows. `facts` were checked by the server; `notes` were written by the agent and appear as such. */
export interface Review {
  approvalId: string;
  /** Of what is shown. The answer comes back with it, so that it is never taken for an answer about something else. */
  contentHash: string;
  title: string;
  facts: string[];
  /** `most` lines are shown, and then the window says that the text goes on. */
  notes: Array<{ text: string; most: number }>;
  /** `needsReason`: only with one of the reasons and a comment. */
  choices: Array<{ decision: Decision; label: string; needsReason?: boolean }>;
  art?: {
    sheetPng: string;
    columns: number;
    frameWidth: number;
    frameHeight: number;
    /** `frames` are positions in the sheet, from 1. */
    animations: Array<{ name: string; frames: number[]; durationsMs: number[] }>;
  };
  reasons?: Array<{ id: string; label: string }>;
}

export interface PersonAnswer { decision: Decision; feedback: string; reason: string | null; /** How much the art was enlarged. */ zoom: number }

/** `open`: the window waits. `later`: the person closed it without deciding. `waiting`: another request is on the screen. */
export type WindowState = { state: "decided"; answer: PersonAnswer } | { state: "open" | "later" | "waiting" };

/** Text without line breaks, invisible marks or anything else that could imitate the window. */
export const plainText = (text: string): string => text.normalize("NFC").replace(/[\p{C}\p{Z}]+/gu, " ").trim();

/** Text of the agent. The editor knows how wide its letters are, so it is the one that makes the lines. */
export function agentText(text: string, most = MAX_NOTE_LINES): Review["notes"] {
  const plain = plainText(text);
  return plain ? [{ text: plain, most }] : [];
}

/**
 * Puts what waits for a person on the screen of the editor, one at a time, and hears what they pressed.
 * `heard` runs once for each answer, also when it comes after the call that asked for it has ended.
 */
export class ApprovalWindow {
  private readonly followed = new Set<string>();

  constructor(private readonly dispatcher: CommandDispatcher, private readonly waitMs = WAIT_MS) {}

  /** When a call that began at that moment has to answer its client. */
  public deadline(startedAt = Date.now()): number { return startedAt + this.waitMs; }

  public async ask(review: Review, heard: (answer: PersonAnswer) => void | Promise<void>, deadline = this.deadline()): Promise<WindowState> {
    let shown = false;
    for (;;) {
      const result: WindowState = shown ? await this.look(review) : await this.show(review);
      if (result.state === "decided") {
        await heard(result.answer);
        return result;
      }
      if (result.state === "later") return result;
      shown = result.state === "open";
      if (Date.now() + POLL_MS > deadline) {
        if (shown) this.follow(review, heard);
        return result;
      }
      await pause(POLL_MS);
    }
  }

  private async show(review: Review): Promise<WindowState> {
    const { approvalId, contentHash, ...content } = review;
    return this.read(review, await this.dispatcher.send<any>("show_human_approval", { approvalId, contentHash, review: content }, 30_000));
  }

  /** What became of a window that was on the screen. */
  private async look(review: Review): Promise<WindowState> {
    return this.read(review, await this.dispatcher.send<any>("show_human_approval", { approvalId: review.approvalId }, 10_000));
  }

  private read(review: Review, result: any): WindowState {
    if (result.state === "busy") return { state: "waiting" };
    // The editor was restarted with the window open: nobody decided.
    if (result.state === "unknown") return { state: "later" };
    if (result.state !== "decided") return { state: result.state };
    if (result.contentHash !== review.contentHash) throw new Error("The answer that came from the editor is about other art, so it was not taken.");
    if (!review.choices.some(({ decision }) => decision === result.decision)) throw new Error("The editor returned a decision that the window did not offer.");
    const reason = review.reasons?.some(({ id }) => id === result.reason) ? result.reason as string : null;
    return { state: "decided", answer: { decision: result.decision, feedback: String(result.feedback ?? "").trim().slice(0, 2_000), reason, zoom: Number(result.zoom) || 1 } };
  }

  /** Keeps listening after the call ended, so that a late click is not lost if the editor is closed. */
  private follow(review: Review, heard: (answer: PersonAnswer) => void | Promise<void>): void {
    if (this.followed.has(review.approvalId)) return;
    this.followed.add(review.approvalId);
    let lost = 0;
    const next = (): void => {
      setTimeout(async () => {
        try {
          const result = await this.look(review);
          lost = 0;
          if (result.state === "decided") await heard(result.answer);
          if (result.state === "open") return next();
        } catch { if (++lost < MAX_LOST_POLLS) return next(); }
        this.followed.delete(review.approvalId);
      }, 1_000).unref();
    };
    next();
  }
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
