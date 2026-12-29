import { randomUUID } from "node:crypto";
import type { ImageBuffer } from "../image/png.js";
import type { PixelArtFinding } from "../image/pixelArt.js";

const MAX_CHECKPOINTS = 32;
const MAX_CHECKPOINT_BYTES = 64 * 1024 * 1024;
const MAX_WAIVERS = 1000;

import { ArtReviews } from "./artReviews.js";
import { forgetIdentifiers, isSameLayer, type KnownLayer } from "./knownLayer.js";
export interface ReviewCheckpoint {
  id: string;
  label: string;
  createdAt: string;
  revision: number;
  frameNumber: number;
  layer?: KnownLayer;
  image: ImageBuffer;
}

export interface LintWaiver {
  id: string;
  rule: PixelArtFinding["rule"];
  reason: string;
  createdAt: string;
  frameNumber?: number;
  layer?: KnownLayer;
  x?: number;
  y?: number;
}

/** A problem that a person pointed out in earlier art, as a question for this sprite. */
export interface LessonNote { id: string; aspects: string[]; quoted: string; lookFor: string }

export class ReviewState {
  private checkpoints = new Map<string, ReviewCheckpoint>();
  private waivers = new Map<string, LintWaiver>();
  public readonly art = new ArtReviews();
  /** The folders where somebody else looked, or will, at this sprite, the newest last. */
  public outside: Array<{ folder: string; frames: number[]; imageHashes: string[] }> = [];
  /** When the person last said something of this art. The rounds of refining count from there. */
  public answeredAt = 0;
  /** Null while nobody looked in the library for this sprite. */
  private lessons: LessonNote[] | null = null;

  public isEmpty(): boolean {
    return this.checkpoints.size === 0 && this.waivers.size === 0 && this.art.isEmpty() && this.outside.length === 0 && this.answeredAt === 0 && this.lessons === null;
  }

  public snapshot(): unknown {
    return { checkpoints: this.checkpoints, waivers: this.waivers, art: this.art.snapshot(), lessons: this.lessons, outside: this.outside, answeredAt: this.answeredAt };
  }

  public lookedFromOutside(review: { folder: string; frames: number[]; imageHashes: string[] }): void { this.outside = [...this.outside, review].slice(-100); }
  public personAnswered(at = Date.now()): void { this.answeredAt = Math.max(this.answeredAt, at); }
  public useLessons(lessons: LessonNote[]): void { this.lessons = lessons; }
  public lessonsInUse(): readonly LessonNote[] | null { return this.lessons; }

  public restore(data: any): void {
    if (!(data?.checkpoints instanceof Map) || !(data.waivers instanceof Map)) throw new Error("the review checkpoints are damaged");
    this.checkpoints = data.checkpoints;
    this.waivers = data.waivers;
    this.art.restore(data.art);
    this.outside = Array.isArray(data.outside) ? data.outside : [];
    this.answeredAt = Number.isFinite(data.answeredAt) ? data.answeredAt : 0;
    this.lessons = Array.isArray(data.lessons) ? data.lessons : null;
  }

  /** The sprite was closed and opened again. */
  public documentReopened(): void {
    forgetIdentifiers([...this.checkpoints.values(), ...this.waivers.values()]);
  }

  public addCheckpoint(checkpoint: Omit<ReviewCheckpoint, "id" | "createdAt">): ReviewCheckpoint {
    if (this.checkpoints.size >= MAX_CHECKPOINTS) {
      throw new Error(`Review checkpoints are limited to ${MAX_CHECKPOINTS}; delete an old checkpoint first.`);
    }
    const usedBytes = [...this.checkpoints.values()].reduce((total, item) => total + item.image.data.byteLength, 0);
    if (usedBytes + checkpoint.image.data.byteLength > MAX_CHECKPOINT_BYTES) {
      throw new Error(`Review checkpoint images are limited to ${MAX_CHECKPOINT_BYTES} bytes per sprite.`);
    }
    const stored: ReviewCheckpoint = {
      ...checkpoint,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      image: { ...checkpoint.image, data: new Uint8Array(checkpoint.image.data) },
    };
    this.checkpoints.set(stored.id, stored);
    return stored;
  }

  public getCheckpoint(id: string): ReviewCheckpoint | undefined {
    return this.checkpoints.get(id);
  }

  public listCheckpoints(): Array<Omit<ReviewCheckpoint, "image"> & { width: number; height: number }> {
    return [...this.checkpoints.values()]
      .map(({ image, ...checkpoint }) => ({ ...checkpoint, width: image.width, height: image.height }));
  }

  public deleteCheckpoint(id: string): boolean {
    return this.checkpoints.delete(id);
  }

  public addWaiver(waiver: Omit<LintWaiver, "id" | "createdAt">): LintWaiver {
    if (this.waivers.size >= MAX_WAIVERS) throw new Error(`Lint waivers are limited to ${MAX_WAIVERS}.`);
    const stored: LintWaiver = { ...waiver, id: randomUUID(), createdAt: new Date().toISOString() };
    this.waivers.set(stored.id, stored);
    return stored;
  }

  public listWaivers(): LintWaiver[] {
    return [...this.waivers.values()];
  }

  public deleteWaiver(id: string): boolean {
    return this.waivers.delete(id);
  }

  public applyWaivers(
    findings: PixelArtFinding[],
    context: { frameNumber?: number; layer?: KnownLayer }
  ): { findings: PixelArtFinding[]; suppressed: Array<{ finding: PixelArtFinding; waiverId: string }> } {
    const waivers = this.listWaivers();
    const kept: PixelArtFinding[] = [];
    const suppressed: Array<{ finding: PixelArtFinding; waiverId: string }> = [];
    for (const finding of findings) {
      const waiver = waivers.find((candidate) =>
        candidate.rule === finding.rule
        && (candidate.frameNumber === undefined || candidate.frameNumber === context.frameNumber)
        && (candidate.layer === undefined || isSameLayer(candidate.layer, context.layer))
        && (candidate.x === undefined || candidate.x === finding.x)
        && (candidate.y === undefined || candidate.y === finding.y)
      );
      if (waiver) suppressed.push({ finding, waiverId: waiver.id });
      else kept.push(finding);
    }
    return { findings: kept, suppressed };
  }
}
