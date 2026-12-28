const POLL_MS = 400;
/** Clients give up on a call after a minute. */
export const WAIT_MS = 45_000;
const MAX_NOTE_LINES = 3;
const MAX_LOST_POLLS = 30;
/** Text without line breaks, invisible marks or anything else that could imitate the window. */
export const plainText = (text) => text.normalize("NFC").replace(/[\p{C}\p{Z}]+/gu, " ").trim();
/** Text of the agent. The editor knows how wide its letters are, so it is the one that makes the lines. */
export function agentText(text, most = MAX_NOTE_LINES) {
    const plain = plainText(text);
    return plain ? [{ text: plain, most }] : [];
}
/**
 * Puts what waits for a person on the screen of the editor, one at a time, and hears what they pressed.
 * `heard` runs once for each answer, also when it comes after the call that asked for it has ended.
 */
export class ApprovalWindow {
    dispatcher;
    waitMs;
    followed = new Set();
    constructor(dispatcher, waitMs = WAIT_MS) {
        this.dispatcher = dispatcher;
        this.waitMs = waitMs;
    }
    /** When a call that began at that moment has to answer its client. */
    deadline(startedAt = Date.now()) { return startedAt + this.waitMs; }
    async ask(review, heard, deadline = this.deadline()) {
        let shown = false;
        for (;;) {
            const result = shown ? await this.look(review) : await this.show(review);
            if (result.state === "decided") {
                await heard(result.answer);
                return result;
            }
            if (result.state === "later")
                return result;
            shown = result.state === "open";
            if (Date.now() + POLL_MS > deadline) {
                if (shown)
                    this.follow(review, heard);
                return result;
            }
            await pause(POLL_MS);
        }
    }
    async show(review) {
        const { approvalId, contentHash, ...content } = review;
        return this.read(review, await this.dispatcher.send("show_human_approval", { approvalId, contentHash, review: content }, 30_000));
    }
    /** What became of a window that was on the screen. */
    async look(review) {
        return this.read(review, await this.dispatcher.send("show_human_approval", { approvalId: review.approvalId }, 10_000));
    }
    read(review, result) {
        if (result.state === "busy")
            return { state: "waiting" };
        // The editor was restarted with the window open: nobody decided.
        if (result.state === "unknown")
            return { state: "later" };
        if (result.state !== "decided")
            return { state: result.state };
        if (result.contentHash !== review.contentHash)
            throw new Error("The answer that came from the editor is about other art, so it was not taken.");
        if (!review.choices.some(({ decision }) => decision === result.decision))
            throw new Error("The editor returned a decision that the window did not offer.");
        const reason = review.reasons?.some(({ id }) => id === result.reason) ? result.reason : null;
        return { state: "decided", answer: { decision: result.decision, feedback: String(result.feedback ?? "").trim().slice(0, 2_000), reason, zoom: Number(result.zoom) || 1 } };
    }
    /** Keeps listening after the call ended, so that a late click is not lost if the editor is closed. */
    follow(review, heard) {
        if (this.followed.has(review.approvalId))
            return;
        this.followed.add(review.approvalId);
        let lost = 0;
        const next = () => {
            setTimeout(async () => {
                try {
                    const result = await this.look(review);
                    lost = 0;
                    if (result.state === "decided")
                        await heard(result.answer);
                    if (result.state === "open")
                        return next();
                }
                catch {
                    if (++lost < MAX_LOST_POLLS)
                        return next();
                }
                this.followed.delete(review.approvalId);
            }, 1_000).unref();
        };
        next();
    }
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
//# sourceMappingURL=approvalWindow.js.map