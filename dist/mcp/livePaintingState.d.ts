import type { ImageBuffer } from "../image/png.js";
import { type KnownLayer } from "./knownLayer.js";
export declare const LIVE_PAINTING_STAGES: readonly ["sketch", "blocks", "silhouette", "line", "base_colors", "shadows", "details", "polish"];
export type LivePaintingStageName = (typeof LIVE_PAINTING_STAGES)[number];
export type LivePaintingSpeed = "slow" | "normal" | "fast";
export type LivePaintingStatus = "active" | "paused" | "cancelled" | "completed";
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
    completedStages: Array<Omit<LivePaintingStage, "id"> & {
        id: string;
    }>;
    activeStage: LivePaintingStage | null;
    nextStage: LivePaintingStageName | null;
    snapshotCount: number;
    spriteIdentifier: string;
}
export declare class LivePaintingState {
    private readonly elsewhere;
    private run;
    private snapshots;
    /** `elsewhere` tells about a process that waits in another sprite. */
    constructor(elsewhere?: () => string);
    clear(): void;
    isEmpty(): boolean;
    snapshot(): unknown;
    restore(data: any): void;
    /** The sprite was closed and opened again: what was not saved and its undo history are gone. */
    documentReopened(): void;
    /** Title of the process, unless there is none or it ended. */
    unfinishedTitle(): string | undefined;
    lastSnapshot(): LivePaintingSnapshot | undefined;
    start(input: {
        title: string;
        spriteIdentifier: string;
        revision: number;
        speed: LivePaintingSpeed;
        commentaryMode: boolean;
        stageOrder: LivePaintingStageName[];
        initialSnapshot: Omit<LivePaintingSnapshot, "id" | "kind" | "capturedAt">;
    }): LivePaintingRun;
    getSummary(): LivePaintingSummary | null;
    /** How many stages of the plan are done, in its order. The others were repeated. */
    private doneInPlan;
    getRunOrThrow(): LivePaintingRun;
    beginStage(input: {
        name: LivePaintingStageName;
        description: string;
        comment?: string;
        mark?: string;
    }): LivePaintingStage;
    beforeSpriteMutation(toolName: string): void;
    recordSpriteMutation(toolName: string): void;
    activeMark(): string | undefined;
    /** What the undo history says of the active stage, whatever its commands answered. */
    recordHistory(steps: Array<{
        command?: string;
    }>): void;
    completeStage(snapshot: Omit<LivePaintingSnapshot, "id" | "kind" | "stage" | "description" | "comment" | "capturedAt">): LivePaintingStage;
    pause(): LivePaintingSummary;
    continue(): LivePaintingSummary;
    /** Milliseconds between one pixel and the next, from the usual ones and the speed. */
    pixelInterval(usual: number): number;
    setSpeed(speed: LivePaintingSpeed): LivePaintingSummary;
    cancel(): LivePaintingSummary;
    complete(): LivePaintingSummary;
    /** The stage that is open, or the last one, and where the undo history was before it. */
    getLastUndoableStage(): LivePaintingStage & {
        mark?: string;
    };
    confirmUndoLastStage(): LivePaintingStage;
    getSnapshot(id: string): LivePaintingSnapshot | undefined;
    listSnapshots(): Array<Omit<LivePaintingSnapshot, "image"> & {
        width: number;
        height: number;
    }>;
    getReplayImages(): LivePaintingSnapshot[];
    private addSnapshot;
}
//# sourceMappingURL=livePaintingState.d.ts.map