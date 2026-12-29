import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ArtToShow } from "../../approval/approvalRequest.js";
import type { StoredApproval } from "../../approval/approvalStore.js";
import type { WindowState } from "../../approval/approvalWindow.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
import { listNumbers } from "../../image/numberRuns.js";
import type { ImageBuffer } from "../../image/png.js";
import { resolveAnimationPlayback, type AnimationInspection } from "../animationSelection.js";
import { withoutPoints, type AnimationWorkflowState, type TargetSelection } from "../animationWorkflowState.js";
import { ApprovalError, pointsThatFit, receiptOf, type ApprovalReceipt, type ApprovalState } from "../approvalState.js";
import { summarizeReviews } from "../artReviews.js";
import { heldBack, outsideReviewOf, shownFrames, stillThere, StillToFix, tellOutside } from "../refinement.js";
import type { LessonsInUse } from "../lessonsInUse.js";
import type { ReviewState } from "../reviewState.js";
import { outsidePointsForPeople, outsideReviewForPeople, pointedOutForPeople, reviewPointsForPeople, shownAnyway } from "../../approval/labels.js";
import { hashPixels } from "../../image/pixelHash.js";
import { bridgeToolError } from "./common.js";

const MAX_ANIMATIONS = 16;
/** All frames together. The sheet goes to the editor in one message. */
const MAX_PIXELS = 16_777_216;

/** Frames of one moment. If the sprite changes meanwhile, there is nothing to judge or to export. */
export async function readFrames(dispatcher: CommandDispatcher, inspection: AnimationInspection, frameNumbers: readonly number[]): Promise<Array<{ frameNumber: number; durationMs: number; image: ImageBuffer }>> {
  const frames = [];
  for (const frameNumber of [...new Set(frameNumbers)].sort((left, right) => left - right)) {
    const canvas = await dispatcher.send<any>("get_canvas", { frameNumber });
    if (canvas.revision !== inspection.revision || canvas.documentId !== inspection.documentId) throw new ApprovalError("REVISION_CHANGED", "The sprite changed while its frames were being read. Nothing was done; try again.");
    frames.push({ frameNumber, durationMs: inspection.frames[frameNumber - 1].durationMs, image: decodeBridgeCanvas(canvas) });
  }
  return frames;
}

const NEXT: Record<WindowState["state"], string> = {
  decided: "",
  open: "The window is still open in Aseprite. Tell the user, and call request_human_approval with this approvalId to hear the answer.",
  waiting: "Another request is on the screen. Call request_human_approval with this approvalId later.",
  later: "The user closed the window without deciding. Do not open it again until they say so. This approvalId brings it back.",
};

export function approvalFailure(error: unknown): any {
  if (!(error instanceof ApprovalError) && !(error instanceof StillToFix)) return bridgeToolError(error);
  return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, code: error.code, error: error.message }) }], isError: true };
}

function describe(approval: StoredApproval): object {
  const { request } = approval;
  return receiptOf(approval) ?? {
    approvalId: request.approvalId, decision: "pending", requestedAt: request.requestedAt,
    shown: { filename: request.document.filename, frames: listNumbers(request.frames.map(({ frameNumber }) => frameNumber)), animations: request.animations.map(({ name }) => name) },
  };
}

export function registerApprovalTools(server: McpServer, dispatcher: CommandDispatcher, stateTracker: BridgeState, approvals: ApprovalState, workflow?: AnimationWorkflowState, reviews?: ReviewState, lessons?: LessonsInUse): void {
  server.tool(
    "request_human_approval",
    "Shows the art to the user in Aseprite, enlarged and moving, and only a press of theirs decides. Without tagNames or frameNumber it shows every tag, or the whole timeline. It holds for the pixels, durations and order shown, and ends when they change. If the answer is 'pending', call again with the approvalId. Final exports need an approved one.",
    {
      approvalId: z.string().uuid().optional().describe("A request that still waits"),
      title: z.string().max(128).optional().default("").describe("What is being judged"),
      summary: z.string().max(2048).optional().default("").describe("What to look at, as text of the AI"),
      tagNames: z.array(z.string().min(1).max(128)).min(1).max(MAX_ANIMATIONS).optional().describe("Animations to show side by side"),
      frameNumber: z.number().int().positive().optional().describe("Only this one. Default: every tag"),
      asIs: z.string().min(10).max(200).optional().describe("Why it goes with something to fix. They read it"),
    },
    async ({ approvalId, title, summary, tagNames, frameNumber, asIs }) => {
      const startedAt = Date.now();
      try {
        if (!stateTracker.isConnected()) throw new Error("A connected Aseprite bridge is required for human approval.");
        let notShown = 0;
        let asked: Awaited<ReturnType<ApprovalState["ask"]>>;
        if (approvalId) asked = await approvals.show(approvalId);
        else {
          const inspection = await dispatcher.send<AnimationInspection>("inspect_animation", {});
          const { art, document } = await freeze(dispatcher, stateTracker, inspection, tagNames, frameNumber);
          // Approving accepts what is still open in the work about these very animations, so it has to be on the screen.
          // What the program accuses in the others that are shown is there too, also when no work is about them.
          const shown = shownFrames(art.frames, lessons), held = reviews && heldBack(reviews, shown);
          if (held && !asIs) throw new StillToFix(`${held.message} Nothing was shown. If the user asked to see it as it is, say so in asIs.`);
          const reviewed = reviews && summarizeReviews(reviews.art, art.frames.map(({ image }) => hashPixels(image)));
          const real = <T extends { frame: number }>(points: readonly T[]): T[] => points.map((point) => ({ ...point, frame: art.frames[point.frame - 1].frameNumber }));
          const ofReview = reviewed ? reviewPointsForPeople({ toFix: real(reviewed.toFix), takenBack: real(reviewed.takenBack), doubtsSetAside: real(reviewed.doubtsSetAside), limits: real(reviewed.limits) }) : [];
          const outside = reviews && outsideReviewOf(reviews, shown);
          if (outside) ofReview.push(...outsidePointsForPeople(outside));
          if (reviews) art.outsideReview = [...pointedOutForPeople(stillThere(reviews, shown)), ...outsideReviewForPeople(outside ? tellOutside(outside) : null)];
          const points = [...ofReview, ...(workflow ? [...(workflow.isAbout(art.animations) ? workflow.openPoints() : []), ...workflow.warningPoints(art.animations)] : [])];
          if (points.length) {
            const accepted = approvals.current({ document, frames: art.frames, sequences: art.animations.map(({ frameNumbers }) => frameNumbers) })?.acceptedPoints ?? [];
            const open = withoutPoints(points.filter((point, index) => points.findIndex(({ from, text }) => from === point.from && text === point.text) === index), accepted);
            art.points = pointsThatFit(open);
            notShown = open.length - art.points.length;
          }
          asked = await approvals.ask(art, { document, title, summary: held && asIs ? `${shownAnyway(held.causes, asIs)} ${summary}`.trim() : summary }, startedAt);
        }
        const { approval, window } = asked;
        if (approval.answer) reviews?.personAnswered(Date.parse(approval.answer.decidedAt));
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, ...describe(approval), ...(window.state === "decided" ? {} : { window: window.state, next: NEXT[window.state] }),
          ...(notShown ? { pointsNotShown: notShown, more: "Not every open point fits in one window. After this answer, ask again to show the others." } : {}),
          ...(path.isAbsolute(approval.request.document.filename) ? {} : { note: "The sprite was never saved, so this is worth only until it is closed in Aseprite." }) }) }] };
      } catch (error) { return approvalFailure(error); }
    }
  );

  server.tool(
    "list_human_approvals",
    "What the user decided about the active sprite, and what still waits for them, the newest first. It stays after Aseprite or this server is restarted.",
    { limit: z.number().int().min(1).max(50).optional().default(10) },
    async ({ limit }) => {
      try {
        const inspection = await dispatcher.send<AnimationInspection>("inspect_animation", {});
        const found = approvals.list(documentOf(stateTracker, inspection));
        return { content: [{ type: "text" as const, text: JSON.stringify({ success: true, approvals: found.slice(0, limit).map(describe), total: found.length }) }] };
      } catch (error) { return approvalFailure(error); }
    }
  );
}

/** The approval of the selection as it is now, with the points that the person accepted. Null when nobody approved this art. */
export async function findCurrentApproval(dispatcher: CommandDispatcher, stateTracker: BridgeState, approvals: ApprovalState, selection: TargetSelection): Promise<ApprovalReceipt | null> {
  const inspection = await dispatcher.send<AnimationInspection>("inspect_animation", {}), document = documentOf(stateTracker, inspection);
  if (!approvals.list(document).some(({ answer }) => answer?.decision === "approved")) return null;
  const { tagName, frameRange, frameNumbers } = selection;
  const sequence = frameNumbers?.length ? frameNumbers : resolveAnimationPlayback(inspection, { tagName, fromFrame: frameRange?.from, toFrame: frameRange?.to }).frameNumbers;
  return approvals.current({ document, frames: await readFrames(dispatcher, inspection, sequence), sequences: [sequence] });
}

export function documentOf(stateTracker: BridgeState, inspection: AnimationInspection): { documentId: string; filename: string } {
  const active = stateTracker.getDocumentId(), documentId = inspection.documentId ?? active ?? "";
  return { documentId, filename: documentId === active ? stateTracker.getActiveSprite()?.filename ?? "" : "" };
}

async function freeze(dispatcher: CommandDispatcher, stateTracker: BridgeState, inspection: AnimationInspection, tagNames: string[] | undefined, frameNumber: number | undefined): Promise<{ art: ArtToShow; document: { documentId: string; filename: string } }> {
  if (tagNames && frameNumber !== undefined) throw new ApprovalError("INVALID_PARAMS", "Give tagNames or frameNumber, not both.");
  if (frameNumber !== undefined && frameNumber > inspection.frames.length) throw new ApprovalError("INVALID_PARAMS", `The sprite has ${inspection.frames.length} frame(s).`);
  const names = tagNames ?? inspection.tags.map(({ name }) => name);
  if (names.length > MAX_ANIMATIONS) throw new ApprovalError("INVALID_PARAMS", `The window shows up to ${MAX_ANIMATIONS} animations at once, and the sprite has ${names.length} tags. Choose some in tagNames.`);
  const animations = frameNumber !== undefined ? [{ name: `quadro ${frameNumber}`, frameNumbers: [frameNumber] }]
    : names.length ? [...new Set(names)].map((tagName) => ({ name: tagName, frameNumbers: resolveAnimationPlayback(inspection, { tagName }).frameNumbers }))
    : [{ name: inspection.frames.length > 1 ? "linha do tempo" : "quadro 1", frameNumbers: inspection.frames.map((frame) => frame.frameNumber) }];
  const used = new Set(animations.flatMap((animation) => animation.frameNumbers));
  if (used.size * inspection.width * inspection.height > MAX_PIXELS) throw new ApprovalError("TOO_LARGE", `The window takes up to ${MAX_PIXELS.toLocaleString("en")} pixels in all frames together. Show fewer animations at a time.`);
  const document = documentOf(stateTracker, inspection);
  const frames = await readFrames(dispatcher, inspection, [...used]);
  return { art: { width: inspection.width, height: inspection.height, frames, animations }, document };
}
