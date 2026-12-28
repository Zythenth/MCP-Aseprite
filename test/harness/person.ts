import type { MockAsepriteEngine } from "../../src/mock/mockEngine.js";

/** Waits for the window and does what a person would: presses a button or, without a decision, closes it. */
export async function whenAsked(engine: MockAsepriteEngine, decision?: "approved" | "changes_requested" | "rejected", feedback = "", reason?: string): Promise<any> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const window = engine.approvalOnScreen;
    if (window) { engine.pressApproval(decision, feedback, reason); return window.review; }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("The window did not appear.");
}
