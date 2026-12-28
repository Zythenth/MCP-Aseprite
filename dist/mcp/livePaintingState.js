import { randomUUID } from "node:crypto";
import { forgetIdentifiers } from "./knownLayer.js";
export const LIVE_PAINTING_STAGES = [
    "sketch",
    "blocks",
    "silhouette",
    "line",
    "base_colors",
    "shadows",
    "details",
    "polish",
];
const MAX_SNAPSHOTS = 16;
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;
/** How many times the usual time between one pixel and the next. */
const PACE = { slow: 3, normal: 1, fast: 0.25 };
function cloneImage(image) {
    return { width: image.width, height: image.height, data: new Uint8Array(image.data) };
}
function cloneStage(stage) {
    const { mark: _mark, ...shown } = stage;
    return shown;
}
export class LivePaintingState {
    elsewhere;
    run = null;
    snapshots = new Map();
    /** `elsewhere` tells about a process that waits in another sprite. */
    constructor(elsewhere = () => "") {
        this.elsewhere = elsewhere;
    }
    clear() {
        this.run = null;
        this.snapshots.clear();
    }
    isEmpty() {
        return this.run === null;
    }
    snapshot() {
        return { run: this.run, snapshots: this.snapshots };
    }
    restore(data) {
        if (!(data?.snapshots instanceof Map) || (data.run !== null && !Array.isArray(data.run?.stages)))
            throw new Error("the live painting is damaged");
        this.run = data.run;
        this.snapshots = data.snapshots;
    }
    /** The sprite was closed and opened again: what was not saved and its undo history are gone. */
    documentReopened() {
        forgetIdentifiers(this.snapshots.values());
        if (!this.run || !["active", "paused"].includes(this.run.status))
            return;
        this.run.status = "paused";
        this.run.activeStage = null;
        this.run.reopenedAt = new Date().toISOString();
        for (const stage of this.run.stages)
            stage.canUndo = false;
    }
    /** Title of the process, unless there is none or it ended. */
    unfinishedTitle() {
        return this.run && ["active", "paused"].includes(this.run.status) ? this.run.title : undefined;
    }
    lastSnapshot() {
        return [...this.snapshots.values()].at(-1);
    }
    start(input) {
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
    getSummary() {
        if (!this.run)
            return null;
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
    doneInPlan() {
        const { stages, stageOrder } = this.getRunOrThrow();
        return stages.reduce((done, { name }) => name === stageOrder[done] ? done + 1 : done, 0);
    }
    getRunOrThrow() {
        if (!this.run)
            throw new Error(`No live painting process is active in this sprite. Start one before painting.${this.elsewhere()}`);
        return this.run;
    }
    beginStage(input) {
        const run = this.getRunOrThrow();
        if (run.status !== "active")
            throw new Error(`Live painting is ${run.status}; continue or start a new process before painting.`);
        if (run.activeStage)
            throw new Error(`Live painting stage '${run.activeStage.name}' is already in progress.`);
        // Going back to a stage is how something is corrected.
        const expected = run.stageOrder[this.doneInPlan()];
        if (expected && input.name !== expected && !run.stages.some(({ name }) => name === input.name)) {
            throw new Error(`Expected live painting stage '${expected}', or one that was already done, and received '${input.name}'.`);
        }
        if (run.commentaryMode && !input.comment)
            throw new Error("comment is required while live painting commentary mode is enabled.");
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
    beforeSpriteMutation(toolName) {
        if (!this.run)
            return;
        const run = this.run;
        if (run.status === "cancelled" || run.status === "completed")
            return;
        if (toolName === "undo" || toolName === "redo") {
            throw new Error("Use undo_live_painting_stage while a live painting process is active.");
        }
        if (run.status !== "active")
            throw new Error(`Live painting is ${run.status}; no sprite mutations are allowed.`);
        if (!run.activeStage)
            throw new Error("Begin the next live painting stage before modifying the sprite.");
    }
    recordSpriteMutation(toolName) {
        const stage = this.run?.activeStage;
        if (stage)
            stage.mutationTool = toolName;
    }
    activeMark() {
        return this.run?.activeStage?.mark;
    }
    /** What the undo history says of the active stage, whatever its commands answered. */
    recordHistory(steps) {
        const stage = this.run?.activeStage;
        if (stage)
            stage.mutationTool = steps.length > 0 ? stage.mutationTool ?? steps[0].command ?? "unknown" : undefined;
    }
    completeStage(snapshot) {
        const run = this.getRunOrThrow();
        const stage = run.activeStage;
        if (run.status !== "active" || !stage)
            throw new Error("No active live painting stage to complete.");
        if (!stage.mutationTool)
            throw new Error("Nothing changed in the sprite in this stage. Paint before completing it.");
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
    pause() {
        const run = this.getRunOrThrow();
        if (run.status !== "active")
            throw new Error(`Live painting is already ${run.status}.`);
        if (run.activeStage)
            throw new Error("Complete or cancel the current live painting stage before pausing.");
        run.status = "paused";
        return this.getSummary();
    }
    continue() {
        const run = this.getRunOrThrow();
        if (run.status !== "paused")
            throw new Error("Only a paused live painting process can continue.");
        run.status = "active";
        return this.getSummary();
    }
    /** Milliseconds between one pixel and the next, from the usual ones and the speed. */
    pixelInterval(usual) {
        const active = this.run && ["active", "paused"].includes(this.run.status);
        return usual === 0 ? 0 : Math.max(1, Math.round(usual * (active ? PACE[this.run.speed] : 1)));
    }
    setSpeed(speed) {
        const run = this.getRunOrThrow();
        if (run.status !== "active" && run.status !== "paused")
            throw new Error(`Live painting is ${run.status}; its speed cannot be changed.`);
        run.speed = speed;
        return this.getSummary();
    }
    cancel() {
        const run = this.getRunOrThrow();
        if (run.status !== "active" && run.status !== "paused")
            throw new Error(`Live painting is already ${run.status}.`);
        run.status = "cancelled";
        run.cancelledAt = new Date().toISOString();
        run.activeStage = null;
        return this.getSummary();
    }
    complete() {
        const run = this.getRunOrThrow();
        if (run.status !== "active")
            throw new Error(`Live painting is ${run.status}; it cannot be completed.`);
        if (run.activeStage)
            throw new Error("Complete the current live painting stage before finishing the process.");
        if (this.doneInPlan() !== run.stageOrder.length)
            throw new Error("Complete every planned live painting stage before finishing the process.");
        run.status = "completed";
        run.completedAt = new Date().toISOString();
        return this.getSummary();
    }
    /** The stage that is open, or the last one, and where the undo history was before it. */
    getLastUndoableStage() {
        const run = this.getRunOrThrow();
        if (run.status !== "active" && run.status !== "paused")
            throw new Error(`Live painting is ${run.status}; no stage can be undone.`);
        if (run.activeStage)
            return { ...run.activeStage };
        const stage = run.stages.at(-1);
        if (!stage)
            throw new Error("There is no live painting stage to undo.");
        if (stage.canUndo === false)
            throw new Error("This stage cannot be undone: the sprite was closed since then, and the editor keeps no history of it. Correct it with another stage.");
        return { ...stage };
    }
    confirmUndoLastStage() {
        const run = this.getRunOrThrow();
        const stage = run.activeStage ?? run.stages.pop();
        run.activeStage = null;
        if (!stage)
            throw new Error("There is no completed live painting stage to undo.");
        if (stage.snapshotId)
            this.snapshots.delete(stage.snapshotId);
        return cloneStage(stage);
    }
    getSnapshot(id) {
        const snapshot = this.snapshots.get(id);
        return snapshot ? { ...snapshot, image: cloneImage(snapshot.image) } : undefined;
    }
    listSnapshots() {
        return [...this.snapshots.values()].map(({ image, ...snapshot }) => ({ ...snapshot, width: image.width, height: image.height }));
    }
    getReplayImages() {
        return [...this.snapshots.values()].map((snapshot) => ({ ...snapshot, image: cloneImage(snapshot.image) }));
    }
    addSnapshot(snapshot) {
        const size = snapshot.image.data.byteLength;
        if (2 * size > MAX_SNAPSHOT_BYTES)
            throw new Error(`Pictures of this size are too large for a live painting: they may have up to ${MAX_SNAPSHOT_BYTES / 2} bytes.`);
        // The first picture and the last ones stay.
        const usedBytes = () => [...this.snapshots.values()].reduce((total, item) => total + item.image.data.byteLength, 0);
        while (this.snapshots.size >= MAX_SNAPSHOTS || usedBytes() + size > MAX_SNAPSHOT_BYTES)
            this.snapshots.delete([...this.snapshots.keys()][1]);
        const stored = {
            ...snapshot,
            id: randomUUID(),
            capturedAt: new Date().toISOString(),
            image: cloneImage(snapshot.image),
        };
        this.snapshots.set(stored.id, stored);
        return stored;
    }
}
//# sourceMappingURL=livePaintingState.js.map