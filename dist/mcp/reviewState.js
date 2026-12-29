import { randomUUID } from "node:crypto";
const MAX_CHECKPOINTS = 32;
const MAX_CHECKPOINT_BYTES = 64 * 1024 * 1024;
const MAX_WAIVERS = 1000;
import { ArtReviews } from "./artReviews.js";
import { forgetIdentifiers, isSameLayer } from "./knownLayer.js";
export class ReviewState {
    checkpoints = new Map();
    waivers = new Map();
    art = new ArtReviews();
    /** The folders where somebody else looked, or will, at this sprite, the newest last. */
    outside = [];
    /** When the person last said something of this art. The rounds of refining count from there. */
    answeredAt = 0;
    /** Null while nobody looked in the library for this sprite. */
    lessons = null;
    isEmpty() {
        return this.checkpoints.size === 0 && this.waivers.size === 0 && this.art.isEmpty() && this.outside.length === 0 && this.answeredAt === 0 && this.lessons === null;
    }
    snapshot() {
        return { checkpoints: this.checkpoints, waivers: this.waivers, art: this.art.snapshot(), lessons: this.lessons, outside: this.outside, answeredAt: this.answeredAt };
    }
    lookedFromOutside(review) { this.outside = [...this.outside, review].slice(-100); }
    personAnswered(at = Date.now()) { this.answeredAt = Math.max(this.answeredAt, at); }
    useLessons(lessons) { this.lessons = lessons; }
    lessonsInUse() { return this.lessons; }
    restore(data) {
        if (!(data?.checkpoints instanceof Map) || !(data.waivers instanceof Map))
            throw new Error("the review checkpoints are damaged");
        this.checkpoints = data.checkpoints;
        this.waivers = data.waivers;
        this.art.restore(data.art);
        this.outside = Array.isArray(data.outside) ? data.outside : [];
        this.answeredAt = Number.isFinite(data.answeredAt) ? data.answeredAt : 0;
        this.lessons = Array.isArray(data.lessons) ? data.lessons : null;
    }
    /** The sprite was closed and opened again. */
    documentReopened() {
        forgetIdentifiers([...this.checkpoints.values(), ...this.waivers.values()]);
    }
    addCheckpoint(checkpoint) {
        if (this.checkpoints.size >= MAX_CHECKPOINTS) {
            throw new Error(`Review checkpoints are limited to ${MAX_CHECKPOINTS}; delete an old checkpoint first.`);
        }
        const usedBytes = [...this.checkpoints.values()].reduce((total, item) => total + item.image.data.byteLength, 0);
        if (usedBytes + checkpoint.image.data.byteLength > MAX_CHECKPOINT_BYTES) {
            throw new Error(`Review checkpoint images are limited to ${MAX_CHECKPOINT_BYTES} bytes per sprite.`);
        }
        const stored = {
            ...checkpoint,
            id: randomUUID(),
            createdAt: new Date().toISOString(),
            image: { ...checkpoint.image, data: new Uint8Array(checkpoint.image.data) },
        };
        this.checkpoints.set(stored.id, stored);
        return stored;
    }
    getCheckpoint(id) {
        return this.checkpoints.get(id);
    }
    listCheckpoints() {
        return [...this.checkpoints.values()]
            .map(({ image, ...checkpoint }) => ({ ...checkpoint, width: image.width, height: image.height }));
    }
    deleteCheckpoint(id) {
        return this.checkpoints.delete(id);
    }
    addWaiver(waiver) {
        if (this.waivers.size >= MAX_WAIVERS)
            throw new Error(`Lint waivers are limited to ${MAX_WAIVERS}.`);
        const stored = { ...waiver, id: randomUUID(), createdAt: new Date().toISOString() };
        this.waivers.set(stored.id, stored);
        return stored;
    }
    listWaivers() {
        return [...this.waivers.values()];
    }
    deleteWaiver(id) {
        return this.waivers.delete(id);
    }
    applyWaivers(findings, context) {
        const waivers = this.listWaivers();
        const kept = [];
        const suppressed = [];
        for (const finding of findings) {
            const waiver = waivers.find((candidate) => candidate.rule === finding.rule
                && (candidate.frameNumber === undefined || candidate.frameNumber === context.frameNumber)
                && (candidate.layer === undefined || isSameLayer(candidate.layer, context.layer))
                && (candidate.x === undefined || candidate.x === finding.x)
                && (candidate.y === undefined || candidate.y === finding.y));
            if (waiver)
                suppressed.push({ finding, waiverId: waiver.id });
            else
                kept.push(finding);
        }
        return { findings: kept, suppressed };
    }
}
//# sourceMappingURL=reviewState.js.map