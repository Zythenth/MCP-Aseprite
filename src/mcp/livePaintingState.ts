import { randomUUID } from "node:crypto";
import type { ImageBuffer } from "../image/png.js";

import { forgetIdentifiers, type KnownLayer } from "./knownLayer.js";

export const LIVE_PAINTING_STAGES = [
  "sketch",
  "blocks",
  "silhouette",
  "line",
  "base_colors",
  "shadows",
  "details",
  "polish",
] as const;

export type LivePaintingStageName = (typeof LIVE_PAINTING_STAGES)[number];
export type LivePaintingSpeed = "slow" | "normal" | "fast";
export type LivePaintingStatus = "active" | "paused" | "cancelled" | "completed";

const MAX_SNAPSHOTS = 16;
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;

/** How many times the usual time between one pixel and the next. */
const PACE: Record<LivePaintingSpeed, number> = { slow: 3, normal: 1, fast: 0.25 };

export interface LivePaintingSnapshot {
  id: string;
  kind: "initial" | "stage";
  stage?: LivePaintingStageName;
  description?: string;
  comment?: string;
  frameNumber: number;
  layer?: KnownLayer;
  revision: number;
  capturedAt: string;
  image: ImageBuffer;
}

export interface LivePaintingStage {
  id: string;
  name: LivePaintingStageName;
  description: string;
  comment?: string;
  startedAt: string;
  completedAt?: string;
  mutationTool?: string;
  /** Where the undo history was when the stage began. */
  mark?: string;
  /** False when the undo history of the editor no longer has this stage. */
  canUndo?: boolean;
  snapshotId?: string;
}

export interface LivePaintingRun {
  id: string;
  title: string;
  spriteIdentifier: string;
  createdRevision: number;
  status: LivePaintingStatus;
  speed: LivePaintingSpeed;
  commentaryMode: boolean;
  stageOrder: LivePaintingStageName[];
  stages: LivePaintingStage[];
  activeStage: LivePaintingStage | null;
  createdAt: string;
  /** When the sprite was opened again, after being closed in the middle. */
  reopenedAt?: string;
  cancelledAt?: string;
  completedAt?: string;
}

export interface LivePaintingSummary {
  id: string;
  title: string;
  status: LivePaintingStatus;
  speed: LivePaintingSpeed;
  commentaryMode: boolean;
  stageOrder: LivePaintingStageName[];
  completedStages: Array<Omit<LivePaintingStage, "id"> & { id: string }>;
  activeStage: LivePaintingStage | null;
  nextStage: LivePaintingStageName | null;
  snapshotCount: number;
  spriteIdentifier: string;
}

function cloneImage(image: ImageBuffer): ImageBuffer {
  return { width: image.width, height: image.height, data: new Uint8Array(image.data) };
}

function cloneStage(stage: LivePaintingStage): LivePaintingStage {
  const { mark: _mark, ...shown } = stage;
  return shown;
}

export class LivePaintingState {
  private run: LivePaintingRun | null = null;
  private snapshots = new Map<string, LivePaintingSnapshot>();

  /** `elsewhere` tells about a process that waits in another sprite. */
  constructor(private readonly elsewhere: () => string = () => "") {}

  public clear(): void {
    this.run = null;
    this.snapshots.clear();
  }

  public isEmpty(): boolean {
    return this.run === null;
  }

  public snapshot(): unknown {
    return { run: this.run, snapshots: this.snapshots };
  }

  public restore(data: any): void {
    if (!(data?.snapshots instanceof Map) || (data.run !== null && !Array.isArray(data.run?.stages))) throw new Error("the live painting is damaged");
    this.run = data.run;
    this.snapshots = data.snapshots;
  }

  /** The sprite was closed and opened again: what was not saved and its undo history are gone. */
  public documentReopened(): void {
    forgetIdentifiers(this.snapshots.values());
    if (!this.run || !["active", "paused"].includes(this.run.status)) return;
    this.run.status = "paused";
    this.run.activeStage = null;
    this.run.reopenedAt = new Date().toISOString();
    for (const stage of this.run.stages) stage.canUndo = false;
  }

  /** Title of the process, unless there is none or it ended. */
  public unfinishedTitle(): string | undefined {
    return this.run && ["active", "paused"].includes(this.run.status) ? this.run.title : undefined;
  }

  public lastSnapshot(): LivePaintingSnapshot | undefined {
    return [...this.snapshots.values()].at(-1);
  }

  public start(input: {
    title: string;
      spriteIdentifier: string;
    revision: number;
    speed: LivePaintingSpeed;
    commentaryMode: boolean;
    stageOrder: LivePaintingStageName[];
    initialSnapshot: Omit<LivePaintingSnapshot, "id" | "kind" | "capturedAt">;
  }): LivePaintingRun {
    this.clear();
    this.run = {
      id: randomUUID(),
      title: input.title,
      spriteIdentifier: input.spriteIdentifier,
      createdRevision: input.revision,
      status: "active",
      speed: input.speed,
      commentaryMode: input.commentaryMode,
      stageOrder: [...input.stageOrder],
      stages: [],
      activeStage: null,
      createdAt: new Date().toISOString(),
    };
    this.addSnapshot({ ...input.initialSnapshot, kind: "initial" });
    return this.getRunOrThrow();
  }

  public getSummary(): LivePaintingSummary | null {
    if (!this.run) return null;
    const run = this.run;
    const completed = run.stages.map(cloneStage);
    return {
      id: run.id,
      title: run.title,
      status: run.status,
      speed: run.speed,
      commentaryMode: run.commentaryMode,
      stageOrder: [...run.stageOrder],
      completedStages: completed,
      activeStage: run.activeStage ? cloneStage(run.activeStage) : null,
      nextStage: run.status === "active" && !run.activeStage ? run.stageOrder[this.doneInPlan()] ?? null : null,
      snapshotCount: this.snapshots.size,
      spriteIdentifier: run.spriteIdentifier,
    };
  }

  /** How many stages of the plan are done, in its order. The others were repeated. */
  private doneInPlan(): number {
    const { stages, stageOrder } = this.getRunOrThrow();
    return stages.reduce((done, { name }) => name === stageOrder[done] ? done + 1 : done, 0);
  }

  public getRunOrThrow(): LivePaintingRun {
    if (!this.run) throw new Error(`No live painting process is active in this sprite. Start one before painting.${this.elsewhere()}`);
    return this.run;
  }

  public beginStage(input: { name: LivePaintingStageName; description: string; comment?: string; mark?: string }): LivePaintingStage {
    const run = this.getRunOrThrow();
    if (run.status !== "active") throw new Error(`Live painting is ${run.status}; continue or start a new process before painting.`);
    if (run.activeStage) throw new Error(`Live painting stage '${run.activeStage.name}' is already in progress.`);
    // Going back to a stage is how something is corrected.
    const expected = run.stageOrder[this.doneInPlan()];
    if (expected && input.name !== expected && !run.stages.some(({ name }) => name === input.name)) {
      throw new Error(`Expected live painting stage '${expected}', or one that was already done, and received '${input.name}'.`);
    }
    if (run.commentaryMode && !input.comment) throw new Error("comment is required while live painting commentary mode is enabled.");
    run.activeStage = {
      id: randomUUID(),
      name: input.name,
      description: input.description,
      comment: input.comment,
      startedAt: new Date().toISOString(),
      mark: input.mark,
    };
    return cloneStage(run.activeStage);
  }

  public beforeSpriteMutation(toolName: string): void {
    if (!this.run) return;
    const run = this.run;
    if (run.status === "cancelled" || run.status === "completed") return;
    if (toolName === "undo" || toolName === "redo") {
      throw new Error("Use undo_live_painting_stage while a live painting process is active.");
    }
    if (run.status !== "active") throw new Error(`Live painting is ${run.status}; no sprite mutations are allowed.`);
    if (!run.activeStage) throw new Error("Begin the next live painting stage before modifying the sprite.");
  }

  public recordSpriteMutation(toolName: string): void {
    const stage = this.run?.activeStage;
    if (stage) stage.mutationTool = toolName;
  }

  public activeMark(): string | undefined {
    return this.run?.activeStage?.mark;
  }

  /** What the undo history says of the active stage, whatever its commands answered. */
  public recordHistory(steps: Array<{ command?: string }>): void {
    const stage = this.run?.activeStage;
    if (stage) stage.mutationTool = steps.length > 0 ? stage.mutationTool ?? steps[0].command ?? "unknown" : undefined;
  }

  public completeStage(snapshot: Omit<LivePaintingSnapshot, "id" | "kind" | "stage" | "description" | "comment" | "capturedAt">): LivePaintingStage {
    const run = this.getRunOrThrow();
    const stage = run.activeStage;
    if (run.status !== "active" || !stage) throw new Error("No active live painting stage to complete.");
    if (!stage.mutationTool) throw new Error("Nothing changed in the sprite in this stage. Paint before completing it.");
    stage.completedAt = new Date().toISOString();
    const saved = this.addSnapshot({
      ...snapshot,
      kind: "stage",
      stage: stage.name,
      description: stage.description,
      comment: stage.comment,
    });
    stage.snapshotId = saved.id;
    run.stages.push(stage);
    run.activeStage = null;
    return cloneStage(stage);
  }

  public pause(): LivePaintingSummary {
    const run = this.getRunOrThrow();
    if (run.status !== "active") throw new Error(`Live painting is already ${run.status}.`);
    if (run.activeStage) throw new Error("Complete or cancel the current live painting stage before pausing.");
    run.status = "paused";
    return this.getSummary()!;
  }

  public continue(): LivePaintingSummary {
    const run = this.getRunOrThrow();
    if (run.status !== "paused") throw new Error("Only a paused live painting process can continue.");
    run.status = "active";
    return this.getSummary()!;
  }

  /** Milliseconds between one pixel and the next, from the usual ones and the speed. */
  public pixelInterval(usual: number): number {
    const active = this.run && ["active", "paused"].includes(this.run.status);
    return usual === 0 ? 0 : Math.max(1, Math.round(usual * (active ? PACE[this.run!.speed] : 1)));
  }

  public setSpeed(speed: LivePaintingSpeed): LivePaintingSummary {
    const run = this.getRunOrThrow();
    if (run.status !== "active" && run.status !== "paused") throw new Error(`Live painting is ${run.status}; its speed cannot be changed.`);
    run.speed = speed;
    return this.getSummary()!;
  }

  public cancel(): LivePaintingSummary {
    const run = this.getRunOrThrow();
    if (run.status !== "active" && run.status !== "paused") throw new Error(`Live painting is already ${run.status}.`);
    run.status = "cancelled";
    run.cancelledAt = new Date().toISOString();
    run.activeStage = null;
    return this.getSummary()!;
  }

  public complete(): LivePaintingSummary {
    const run = this.getRunOrThrow();
    if (run.status !== "active") throw new Error(`Live painting is ${run.status}; it cannot be completed.`);
    if (run.activeStage) throw new Error("Complete the current live painting stage before finishing the process.");
    if (this.doneInPlan() !== run.stageOrder.length) throw new Error("Complete every planned live painting stage before finishing the process.");
    run.status = "completed";
    run.completedAt = new Date().toISOString();
    return this.getSummary()!;
  }

  /** The stage that is open, or the last one, and where the undo history was before it. */
  public getLastUndoableStage(): LivePaintingStage & { mark?: string } {
    const run = this.getRunOrThrow();
    if (run.status !== "active" && run.status !== "paused") throw new Error(`Live painting is ${run.status}; no stage can be undone.`);
    if (run.activeStage) return { ...run.activeStage };
    const stage = run.stages.at(-1);
    if (!stage) throw new Error("There is no live painting stage to undo.");
    if (stage.canUndo === false) throw new Error("This stage cannot be undone: the sprite was closed since then, and the editor keeps no history of it. Correct it with another stage.");
    return { ...stage };
  }

  public confirmUndoLastStage(): LivePaintingStage {
    const run = this.getRunOrThrow();
    const stage = run.activeStage ?? run.stages.pop();
    run.activeStage = null;
    if (!stage) throw new Error("There is no completed live painting stage to undo.");
    if (stage.snapshotId) this.snapshots.delete(stage.snapshotId);
    return cloneStage(stage);
  }

  public getSnapshot(id: string): LivePaintingSnapshot | undefined {
    const snapshot = this.snapshots.get(id);
    return snapshot ? { ...snapshot, image: cloneImage(snapshot.image) } : undefined;
  }

  public listSnapshots(): Array<Omit<LivePaintingSnapshot, "image"> & { width: number; height: number }> {
    return [...this.snapshots.values()].map(({ image, ...snapshot }) => ({ ...snapshot, width: image.width, height: image.height }));
  }

  public getReplayImages(): LivePaintingSnapshot[] {
    return [...this.snapshots.values()].map((snapshot) => ({ ...snapshot, image: cloneImage(snapshot.image) }));
  }

  private addSnapshot(snapshot: Omit<LivePaintingSnapshot, "id" | "capturedAt">): LivePaintingSnapshot {
    const size = snapshot.image.data.byteLength;
    if (2 * size > MAX_SNAPSHOT_BYTES) throw new Error(`Pictures of this size are too large for a live painting: they may have up to ${MAX_SNAPSHOT_BYTES / 2} bytes.`);
    // The first picture and the last ones stay.
    const usedBytes = () => [...this.snapshots.values()].reduce((total, item) => total + item.image.data.byteLength, 0);
    while (this.snapshots.size >= MAX_SNAPSHOTS || usedBytes() + size > MAX_SNAPSHOT_BYTES) this.snapshots.delete([...this.snapshots.keys()][1]);
    const stored: LivePaintingSnapshot = {
      ...snapshot,
      id: randomUUID(),
      capturedAt: new Date().toISOString(),
      image: cloneImage(snapshot.image),
    };
    this.snapshots.set(stored.id, stored);
    return stored;
  }
}
