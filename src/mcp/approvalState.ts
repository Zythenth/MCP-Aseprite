import path from "node:path";
import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { APPROVAL_FORMAT, createRequest, type ApprovalRequest, type ArtToShow } from "../approval/approvalRequest.js";
import { ApprovalStore, type StoredApproval } from "../approval/approvalStore.js";
import { agentText, ApprovalWindow, plainText, type Review, type WindowState } from "../approval/approvalWindow.js";
import { roughWidth, TEXT_WIDTH } from "../approval/labels.js";
import { hashPixels } from "../image/pixelHash.js";
import { listNumbers } from "../image/numberRuns.js";
import { decodePngBufferSync, type ImageBuffer } from "../image/png.js";
import { buildFrameSheet, cutFrameSheet, sheetColumns } from "../library/artHash.js";

export interface DocumentName { documentId: string; filename: string }

export interface ArtToExport {
  document: DocumentName;
  frames: ReadonlyArray<{ frameNumber: number; durationMs: number; image: ImageBuffer }>;
  /** Frame numbers of each animation, in the order in which the file plays them. */
  sequences: ReadonlyArray<readonly number[]>;
}

export interface ApprovalReceipt {
  approvalId: string;
  decision: string;
  feedback: string;
  decidedAt: string;
  contentHash: string;
  shown: { filename: string; frames: string; animations: string[] };
  /** Open points that were on the screen and that the person accepted by approving. */
  acceptedPoints: ApprovalRequest["points"];
}

export class ApprovalError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

const ALL_CHOICES: Review["choices"] = [
  { decision: "rejected", label: "Recusar" }, { decision: "changes_requested", label: "Pedir mudanças" }, { decision: "approved", label: "Aprovar" },
];

/**
 * What people decided about art of the open sprites. A receipt is worth only for the pixels, the durations and the
 * order that were on the screen. Counters of changes play no part in it.
 */
export class ApprovalState {
  private readonly store: ApprovalStore;

  private readonly window: ApprovalWindow;

  /** The window is about what was frozen and not about the active sprite, so `editor` is the one that names no document. */
  constructor(folder: string | null, editor: CommandDispatcher, waitMs?: number) {
    this.store = new ApprovalStore(folder);
    this.window = new ApprovalWindow(editor, waitMs);
  }

  public async ask(art: ArtToShow, about: Pick<ApprovalRequest, "document" | "title" | "summary">, startedAt = Date.now()): Promise<{ approval: StoredApproval; window: WindowState }> {
    const request = createRequest(art, about);
    this.store.add(request, buildFrameSheet(art.frames.map(({ image }) => image)).png);
    return this.show(request.approvalId, startedAt);
  }

  /** Shows again what still waits. What was decided is only told. */
  public async show(approvalId: string, startedAt = Date.now()): Promise<{ approval: StoredApproval; window: WindowState }> {
    const approval = this.find(approvalId);
    if (approval.answer) return { approval, window: { state: "decided", answer: { ...approval.answer, reason: null, zoom: 1 } } };
    const { request } = approval;
    if (!showsWhatWasFrozen(approval)) throw new ApprovalError("APPROVAL_DAMAGED", "The picture of this request is not of the art that was sent to be approved, so it was not shown. Ask again without an approvalId.");
    const window = await this.window.ask(reviewOf(approval), ({ decision, feedback }) => {
      this.store.answer({ format: APPROVAL_FORMAT, approvalId, contentHash: request.contentHash, decision, feedback, decidedAt: new Date().toISOString() });
    }, this.window.deadline(startedAt));
    return { approval: this.find(approvalId), window };
  }

  public list(document: DocumentName): StoredApproval[] {
    return this.store.list().filter(({ request }) => isSameDocument(request.document, document));
  }

  /** The receipt, when a person approved exactly what is about to be exported. */
  public requireApproved(approvalId: string | undefined, { document, frames, sequences }: ArtToExport): ApprovalReceipt {
    if (!approvalId) throw new ApprovalError("APPROVAL_REQUIRED", "Final export requires humanApprovalId from request_human_approval.");
    const approval = this.find(approvalId), { request, answer } = approval;
    if (!answer) throw new ApprovalError("APPROVAL_PENDING", "Nobody decided about this art yet. Call request_human_approval with this approvalId when the user is ready.");
    if (answer.decision !== "approved") throw new ApprovalError("NOT_APPROVED", `Final export blocked by human decision: ${answer.decision}.${answer.feedback ? ` They said: ${JSON.stringify(answer.feedback)}` : ""}`);
    if (!isSameDocument(request.document, document)) throw new ApprovalError("APPROVAL_OF_OTHER_ART", `This approval is about '${path.basename(request.document.filename)}', which is another sprite.`);
    const shown = new Map(request.frames.map((frame) => [frame.frameNumber, frame]));
    const missing = frames.filter(({ frameNumber }) => !shown.has(frameNumber)).map(({ frameNumber }) => frameNumber);
    if (missing.length) throw new ApprovalError("APPROVAL_OF_OTHER_ART", `The person did not see frame(s) ${missing.join(", ")}. Ask for approval of what will be exported.`);
    const changed = frames.filter(({ frameNumber, durationMs, image }) => shown.get(frameNumber)!.durationMs !== durationMs || shown.get(frameNumber)!.pixels !== hashPixels(image));
    if (changed.length) throw new ApprovalError("APPROVAL_STALE", `Frame(s) ${changed.map(({ frameNumber }) => frameNumber).join(", ")} changed after the person approved them. Ask for approval again.`);
    if (sequences.some((sequence) => sequence.length > 1 && !request.animations.some(({ frameNumbers }) => frameNumbers.join() === sequence.join()))) {
      throw new ApprovalError("APPROVAL_OF_OTHER_ART", `The person saw these animations: ${request.animations.map(({ name }) => name).join(", ")}. The one to export plays other frames or another order.`);
    }
    return receiptOf(approval)!;
  }

  /** The approval of this art, when there is one. When its open points took more than one window, all that were accepted. */
  public current(art: ArtToExport): ApprovalReceipt | null {
    const receipts = this.list(art.document).filter(({ answer }) => answer?.decision === "approved").flatMap(({ request }) => {
      try { return [this.requireApproved(request.approvalId, art)]; } catch { return []; }
    });
    return receipts.length ? { ...receipts[0], acceptedPoints: receipts.flatMap(({ acceptedPoints }) => acceptedPoints) } : null;
  }

  private find(approvalId: string): StoredApproval {
    const approval = this.store.get(approvalId);
    if (!approval) throw new ApprovalError("APPROVAL_UNKNOWN", "There is no approval request with this id on this computer.");
    return approval;
  }
}

/** The same open sprite, or the same file when it was opened again. */
function isSameDocument(left: DocumentName, right: DocumentName): boolean {
  return left.documentId === right.documentId || (path.isAbsolute(left.filename) && left.filename === right.filename);
}

export function receiptOf({ request, answer }: StoredApproval): ApprovalReceipt | null {
  if (!answer) return null;
  const { approvalId, decision, feedback, decidedAt, contentHash } = answer;
  return {
    approvalId, decision, feedback, decidedAt, contentHash,
    shown: { filename: request.document.filename, frames: listNumbers(request.frames.map(({ frameNumber }) => frameNumber)), animations: request.animations.map(({ name }) => name) },
    acceptedPoints: decision === "approved" ? request.points : [],
  };
}

/** The picture was on disk, where something else may have written. */
function showsWhatWasFrozen({ request, sheet }: StoredApproval): boolean {
  try {
    const { width, height, frames } = request;
    return cutFrameSheet(decodePngBufferSync(sheet), frames.length, sheetColumns(frames.length), width, height)
      .every((image, index) => hashPixels(image) === frames[index].pixels);
  } catch { return false; }
}

const TIMELINE = /^(?:linha do tempo|quadro \d+)$/;

/** Two lines of the window for the points of each side. */
const POINTS_WIDTH = 2 * TEXT_WIDTH;
const pointsText = (points: ApprovalRequest["points"], from: ApprovalRequest["points"][number]["from"]): string[] => {
  const texts = points.filter((point) => point.from === from).map(({ text }) => text);
  return texts.length ? [`${from === "program" ? "O programa aponta" : "Em aberto"}: ${texts.join("; ")}`] : [];
};

/** The points that fit in the window, one of each side at least. What a person did not see, they did not accept. */
export function pointsThatFit(points: ApprovalRequest["points"]): ApprovalRequest["points"] {
  const kept: ApprovalRequest["points"] = [];
  for (const point of points) {
    if (!kept.some(({ from }) => from === point.from) || roughWidth(pointsText([...kept, point], point.from)[0]) <= POINTS_WIDTH) kept.push(point);
  }
  return kept;
}

function reviewOf({ request, sheet }: StoredApproval): Review {
  const { width, height, frames, animations, document, points, outsideReview = [] } = request;
  const position = new Map(frames.map(({ frameNumber }, index) => [frameNumber, index + 1]));
  const duration = new Map(frames.map(({ frameNumber, durationMs }) => [frameNumber, durationMs]));
  const many = (count: number, one: string, more: string): string => `${count} ${count === 1 ? one : more}`;
  const name = plainText(path.basename(document.filename));
  return {
    approvalId: request.approvalId, contentHash: request.contentHash, title: "Aprovação de arte",
    facts: [`Arquivo "${name.length > 48 ? `${name.slice(0, 45)}...` : name}": ${width}x${height}, ${many(frames.length, "quadro", "quadros")}, ${many(animations.length, "animação", "animações")}`, ...pointsText(points, "program"), ...outsideReview.map(plainText)],
    notes: [...agentText([request.title, request.summary].filter(Boolean).join(": ")), ...pointsText(points, "agent").flatMap((text) => agentText(text, 99))],
    choices: ALL_CHOICES,
    art: {
      sheetPng: sheet.toString("base64"), columns: sheetColumns(frames.length), frameWidth: width, frameHeight: height,
      animations: animations.map(({ name: animation, frameNumbers }) => ({
        name: TIMELINE.test(animation) ? animation : `tag "${plainText(animation).slice(0, 24)}"`, frames: frameNumbers.map((frame) => position.get(frame)!), durationsMs: frameNumbers.map((frame) => duration.get(frame)!),
      })),
    },
  };
}
