/**
 * src/mcp/documentWork.ts
 * What an agent has in progress on each sprite: live painting, animation workflow, references,
 * checkpoints and waivers. It belongs to the sprite, so it waits while another one is active and
 * goes on when that sprite comes back, also after the server or the editor is restarted.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decodePngBase64Sync, encodeRgbaToPngBase64 } from "../image/png.js";
import { logger } from "../logger.js";
import { AnimationWorkflowState } from "./animationWorkflowState.js";
import { LivePaintingState } from "./livePaintingState.js";
import { ReviewState } from "./reviewState.js";
const FORMAT = 1;
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_KEPT = 200;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Closed sprites whose work stays in memory. The others come back from the disk. */
const MAX_CLOSED = 10;
/** The owner of a folder touches it this often, and lost it when it did not for much longer. */
const TOUCH_MS = 5_000;
const LOST_MS = 20_000;
const PARTS = ["livePainting", "workflow", "reviews"];
/** Folder of the work in progress, or null when nothing is kept after the server ends. */
export function workFolder(env = process.env) {
    const configured = env.ASEPRITE_MCP_WORK_DIR;
    if (configured === undefined)
        return path.join(os.homedir(), ".aseprite-mcp", "work");
    return configured.trim() === "" ? null : path.resolve(configured);
}
/** Folder of what people were asked to approve, and of their answers, beside the work in progress. */
export function approvalFolder(env = process.env) {
    const work = workFolder(env);
    return work === null ? null : env.ASEPRITE_MCP_WORK_DIR === undefined ? path.join(path.dirname(work), "approvals") : path.join(work, "approvals");
}
/** Folder of what the batch exports have already written. */
export function batchFolder(env = process.env) {
    const approvals = approvalFolder(env);
    return approvals === null ? null : path.join(path.dirname(approvals), "batches");
}
export class DocumentWork {
    state;
    folder;
    ofCall;
    /** These always answer for the active sprite. */
    livePainting = ofActive(() => this.current().livePainting);
    workflow = ofActive(() => this.current().workflow);
    reviews = ofActive(() => this.current().reviews);
    works = new Map();
    /** While no sprite is open. References loaded then go to the first sprite that opens. */
    withoutDocument;
    touched = new Set();
    /** Several servers may run at once, one for each conversation, and each one has its own folders. */
    suffix = `.${process.pid}-${randomBytes(4).toString("hex")}`;
    /** `ofCall` is the sprite that the running tool is about, which stays the same when the user goes to another one. */
    constructor(state, folder, ofCall = () => null) {
        this.state = state;
        this.folder = folder;
        this.ofCall = ofCall;
        this.withoutDocument = this.create(null, "");
        state.on("document", () => this.follow());
        if (folder !== null)
            setInterval(() => this.touch(), TOUCH_MS).unref();
    }
    /** Work of other sprites, which goes on when they are active again. */
    suspended() {
        const active = this.state.getDocumentId();
        return [...this.works.values()]
            .filter((work) => work.documentId !== active && this.state.getOpenDocuments().includes(work.documentId))
            .map((work) => ({
            documentId: work.documentId, filename: work.filename,
            livePainting: work.livePainting.unfinishedTitle(), workflow: work.workflow.getWorkflow()?.name,
        }))
            .filter((work) => work.livePainting !== undefined || work.workflow !== undefined);
    }
    /** Why the work of the active sprite would not survive a restart, if that is so. */
    problem() {
        return this.current().problem;
    }
    /** Writes what changed since the last time. Losing this file never loses art, so an error only goes to the log. */
    save() {
        if (this.folder === null)
            return;
        for (const work of this.touched)
            this.keep(work);
        this.touched.clear();
    }
    keep(work) {
        try {
            this.write(work);
            work.problem = undefined;
        }
        catch (error) {
            work.problem = `The work in progress is not kept on disk, and would not survive a restart: ${error instanceof Error ? error.message : String(error)}`;
            logger.warn(work.problem);
        }
    }
    /** Follows the name and the revision of the active sprite, and lets go of what nobody can come back to. */
    follow() {
        const active = this.works.get(this.state.getDocumentId() ?? "");
        if (active) {
            const { filename } = this.state.getActiveSprite();
            active.revision = this.state.getRevision();
            if (active.filename !== filename) {
                active.filename = filename;
                // The user may save it in the editor and leave, without any other tool call.
                if (active.saved !== null)
                    this.keep(active);
            }
        }
        const open = this.state.getOpenDocuments();
        if (open.length === 0)
            return; // Perhaps only the connection is gone.
        const closed = [...this.works].filter(([documentId]) => !open.includes(documentId));
        for (const [index, [documentId, work]] of closed.entries()) {
            const unnamed = !path.isAbsolute(work.filename);
            if (unnamed)
                this.remove(documentId);
            if (unnamed || index < closed.length - MAX_CLOSED)
                this.works.delete(documentId);
        }
    }
    touch() {
        const now = new Date();
        for (const { documentId, saved } of this.works.values()) {
            if (saved !== null)
                try {
                    fs.utimesSync(path.join(this.folderOf(documentId), "work.json"), now, now);
                }
                catch { /* The next change writes it again. */ }
        }
    }
    create(documentId, filename) {
        const elsewhere = (kind) => () => {
            const other = this.suspended().find((work) => work[kind] !== undefined);
            return other ? ` '${path.basename(other.filename)}' has '${other[kind]}' waiting: use select_document with ${other.documentId} to go on with it.` : "";
        };
        const work = {
            documentId, filename, revision: this.state.getRevision(), saved: null, images: new Map(),
            livePainting: new LivePaintingState(elsewhere("livePainting")),
            workflow: new AnimationWorkflowState({ getRevision: () => documentId === null ? this.state.getRevision() : work.revision }, elsewhere("workflow")),
            reviews: new ReviewState(),
        };
        return work;
    }
    current() {
        const documentId = this.ofCall() ?? this.state.getDocumentId();
        if (documentId === null)
            return this.withoutDocument;
        let work = this.works.get(documentId);
        if (!work || (work.lookAgain !== undefined && Date.now() > work.lookAgain && isEmpty(work))) {
            const filename = documentId === this.state.getDocumentId() ? this.state.getActiveSprite().filename : "";
            const again = work !== undefined;
            const { found, ownersRunning } = this.restore(documentId, filename);
            work = found ?? this.reopened(documentId, filename) ?? this.create(documentId, filename);
            if (ownersRunning && !again)
                work.lookAgain = Date.now() + LOST_MS;
            for (const reference of this.withoutDocument.workflow.getLoadedReferences())
                work.workflow.registerLoadedReference(reference);
            this.withoutDocument = this.create(null, "");
            this.works.set(documentId, work);
        }
        this.touched.add(work);
        return work;
    }
    /** The same file, closed and opened again, is another sprite for the editor, but not for who works on it. */
    reopened(documentId, filename) {
        if (!path.isAbsolute(filename))
            return null;
        for (const [former, work] of this.works) {
            if (work.filename !== filename || this.state.getOpenDocuments().includes(former))
                continue;
            this.works.delete(former);
            this.remove(former);
            this.rebind(work, documentId);
            return work;
        }
        return null;
    }
    rebind(work, documentId) {
        work.documentId = documentId;
        work.saved = null;
        work.images.clear();
        work.livePainting.documentReopened();
        work.workflow.documentReopened();
        work.reviews.documentReopened();
    }
    folderOf(documentId) {
        return path.join(this.folder, documentId + this.suffix);
    }
    remove(documentId) {
        if (this.folder !== null)
            fs.rmSync(this.folderOf(documentId), { recursive: true, force: true });
    }
    /** The state in one file, and each image in its own, which is written only once. */
    write(work) {
        if (work.documentId === null || !/^[\w-]+$/.test(work.documentId))
            return;
        if (isEmpty(work)) {
            if (work.saved !== null)
                this.remove(work.documentId);
            work.saved = null;
            work.images.clear();
            return;
        }
        const folder = this.folderOf(work.documentId);
        if (work.saved !== null && !fs.existsSync(path.join(folder, "work.json"))) {
            // Another server took it, as when this one seemed lost while the computer slept.
            work.saved = null;
            work.images.clear();
        }
        const images = new Map();
        const pending = [];
        let bytes = 0;
        const content = JSON.stringify({
            format: FORMAT, documentId: work.documentId, filename: work.filename,
            ...Object.fromEntries(PARTS.map((part) => [part, work[part].snapshot()])),
        }, (_key, item) => {
            if (item instanceof Map)
                return { $map: [...item] };
            if (!(item?.data instanceof Uint8Array))
                return item;
            const name = images.get(item.data) ?? work.images.get(item.data) ?? `${randomBytes(8).toString("hex")}.png`;
            if (!images.has(item.data))
                bytes += item.data.byteLength;
            images.set(item.data, name);
            if (!work.images.has(item.data)) {
                pending.push(() => fs.writeFileSync(path.join(folder, name), Buffer.from(encodeRgbaToPngBase64(item.data, item.width, item.height).base64, "base64"), { mode: 0o600 }));
            }
            return { $png: name };
        });
        if (content === work.saved)
            return;
        if (bytes + content.length > MAX_BYTES)
            throw new Error(`its images have more than ${MAX_BYTES / 1024 / 1024} MB`);
        fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
        for (const writeImage of pending)
            writeImage();
        fs.writeFileSync(path.join(folder, "work.json.tmp"), content, { mode: 0o600 });
        fs.renameSync(path.join(folder, "work.json.tmp"), path.join(folder, "work.json"));
        for (const [data, name] of work.images)
            if (!images.has(data))
                fs.rmSync(path.join(folder, name), { force: true });
        work.images = images;
        work.saved = content;
    }
    /** Work left by a server that ended: of this very sprite, or of its file when the editor was restarted too. */
    restore(documentId, filename) {
        if (this.folder === null)
            return { found: null, ownersRunning: false };
        const { folders, ownersRunning } = this.abandoned();
        for (const folder of folders) {
            try {
                const content = fs.readFileSync(path.join(folder, "work.json"), "utf8");
                const data = JSON.parse(content);
                const same = data.documentId === documentId;
                const reopened = path.isAbsolute(filename) && data.filename === filename && !this.state.getOpenDocuments().includes(data.documentId);
                if (data.format !== FORMAT || !(same || reopened))
                    continue;
                const work = this.create(documentId, filename);
                const { parts, images } = read(content, folder);
                for (const part of PARTS)
                    work[part].restore(parts[part]);
                // Taking it is one step, so that two servers never get the same one.
                fs.renameSync(folder, this.folderOf(documentId));
                work.images = images;
                work.saved = "";
                if (!same) {
                    work.livePainting.documentReopened();
                    work.workflow.documentReopened();
                    work.reviews.documentReopened();
                }
                this.keep(work);
                logger.info(`Went on with the work in progress of '${path.basename(filename)}'.`);
                return { found: work, ownersRunning: false };
            }
            catch (error) {
                logger.warn(`Ignored work in progress that cannot be read: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        return { found: null, ownersRunning };
    }
    /** The newest first. Deletes the ones that nobody came back for. */
    abandoned() {
        let names;
        try {
            names = fs.readdirSync(this.folder);
        }
        catch {
            return { folders: [], ownersRunning: false };
        }
        let ownersRunning = false;
        const kept = names.flatMap((name) => {
            const owner = /^([\w-]+)(\.(\d+)-[0-9a-f]{8})$/.exec(name);
            if (!owner || (owner[2] === this.suffix && this.works.has(owner[1])))
                return [];
            const folder = path.join(this.folder, name);
            let time = 0;
            try {
                time = fs.statSync(path.join(folder, "work.json")).mtimeMs;
            }
            catch { /* It was never finished. */ }
            const age = Date.now() - (time || fs.statSync(folder, { throwIfNoEntry: false })?.mtimeMs || Date.now());
            if (owner[2] !== this.suffix && age < LOST_MS && isRunning(Number(owner[3]))) {
                ownersRunning = true;
                return [];
            }
            return [{ folder, time, age }];
        }).sort((left, right) => right.time - left.time);
        const folders = kept.filter(({ folder, time, age }, index) => {
            const keep = index < MAX_KEPT && age < MAX_AGE_MS;
            if (!keep || time === 0)
                fs.rmSync(folder, { recursive: true, force: true });
            return keep && time > 0;
        });
        return { folders: folders.map(({ folder }) => folder), ownersRunning };
    }
}
function isEmpty(work) {
    return PARTS.every((part) => work[part].isEmpty());
}
/** The number may be of another program by now. This very process has folders with another suffix only when a former one had the same number. */
function isRunning(pid) {
    if (pid === process.pid)
        return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === "EPERM";
    }
}
/** An object that passes everything to the one that `pick` finds at that moment. */
function ofActive(pick) {
    return new Proxy({}, {
        get: (_target, property) => {
            const target = pick();
            const value = Reflect.get(target, property, target);
            return typeof value === "function" ? value.bind(target) : value;
        },
    });
}
function read(content, folder) {
    const images = new Map();
    const parts = JSON.parse(content, (_key, item) => {
        if (Array.isArray(item?.$map))
            return new Map(item.$map);
        if (typeof item?.$png !== "string")
            return item;
        if (!/^[0-9a-f]{16}\.png$/.test(item.$png))
            throw new Error("it names a file outside its folder");
        const { width, height, data: pixels } = decodePngBase64Sync(fs.readFileSync(path.join(folder, item.$png)).toString("base64"));
        const image = { width, height, data: new Uint8Array(pixels) };
        images.set(image.data, item.$png);
        return image;
    });
    return { parts, images };
}
//# sourceMappingURL=documentWork.js.map