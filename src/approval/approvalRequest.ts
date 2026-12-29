import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { hashPixels } from "../image/pixelHash.js";
import type { ImageBuffer } from "../image/png.js";

export const APPROVAL_FORMAT = 1;
export const DECISIONS = ["approved", "changes_requested", "rejected"] as const;
export type Decision = (typeof DECISIONS)[number];

const hash = z.string().regex(/^[0-9a-f]{64}$/);

/** What was frozen for a person to judge. It never changes: other art is another request. */
export const requestSchema = z.object({
  format: z.literal(APPROVAL_FORMAT),
  approvalId: z.string().uuid(),
  requestedAt: z.string(),
  document: z.object({ documentId: z.string(), filename: z.string() }),
  title: z.string(),
  summary: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** The frames that were shown, by their number in the sprite. */
  frames: z.array(z.object({ frameNumber: z.number().int().positive(), durationMs: z.number().int().positive(), pixels: hash })).min(1),
  /** What was playing in the window, in order of playback. */
  animations: z.array(z.object({ name: z.string(), frameNumbers: z.array(z.number().int().positive()).min(1) })).min(1),
  /** Open points of the work that were on the screen. Approving accepts them, for this art only. */
  points: z.array(z.object({ from: z.enum(["program", "agent"]), text: z.string().max(200) })).max(64),
  /** What the person read about the look of somebody who did not make it. It is a report, and approving accepts nothing in it. Missing in older requests. */
  outsideReview: z.array(z.string().max(300)).max(16).optional(),
  contentHash: hash,
});
export type ApprovalRequest = z.infer<typeof requestSchema>;

export const answerSchema = z.object({
  format: z.literal(APPROVAL_FORMAT),
  approvalId: z.string().uuid(),
  contentHash: hash,
  decision: z.enum(DECISIONS),
  feedback: z.string(),
  decidedAt: z.string(),
});
export type ApprovalAnswer = z.infer<typeof answerSchema>;

export interface ArtToShow {
  width: number;
  height: number;
  frames: ReadonlyArray<{ frameNumber: number; durationMs: number; image: ImageBuffer }>;
  animations: ReadonlyArray<{ name: string; frameNumbers: number[] }>;
  points?: ApprovalRequest["points"];
  outsideReview?: string[];
}

/** Identity of what the window shows: pixels, durations, the order in which they play, and the open points. */
export function hashShown({ width, height, frames, animations, points }: Pick<ApprovalRequest, "width" | "height" | "frames" | "animations" | "points">): string {
  return createHash("sha256").update(JSON.stringify({
    width, height,
    frames: frames.map(({ frameNumber, durationMs, pixels }) => [frameNumber, durationMs, pixels]),
    animations: animations.map(({ name, frameNumbers }) => [name, frameNumbers]),
    points: points.map(({ from, text }) => [from, text]),
  })).digest("hex");
}

export function createRequest(art: ArtToShow, about: Pick<ApprovalRequest, "document" | "title" | "summary">, now = new Date()): ApprovalRequest {
  const shown = {
    width: art.width, height: art.height,
    frames: art.frames.map(({ frameNumber, durationMs, image }) => ({ frameNumber, durationMs, pixels: hashPixels(image) })),
    animations: art.animations.map(({ name, frameNumbers }) => ({ name, frameNumbers: [...frameNumbers] })),
    points: (art.points ?? []).map(({ from, text }) => ({ from, text })),
  };
  return requestSchema.parse({ format: APPROVAL_FORMAT, approvalId: randomUUID(), requestedAt: now.toISOString(), ...about, ...shown, ...(art.outsideReview ? { outsideReview: art.outsideReview.slice(0, 16).map((line) => line.slice(0, 300)) } : {}), contentHash: hashShown(shown) });
}
