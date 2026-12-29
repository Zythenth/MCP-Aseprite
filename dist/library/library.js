import fs from "node:fs";
import path from "node:path";
import { decodePngBufferSync, encodeRgbaToPngBuffer } from "../image/png.js";
import { buildFrameSheet, cutFrameSheet, hashArtwork } from "./artHash.js";
import { candidateCardSchema, decisionCardSchema, feedbackCardSchema, referenceCardSchema, standardAnswerSchema, standardCardSchema, markersSchema, } from "./cards.js";
import { describeIssues, LIBRARY_FORMAT, LibraryError, loadLibraryConfig, nameSchema, SUBJECT_FIELDS, } from "./libraryConfig.js";
import { shrink } from "../image/scaling.js";
import { ArtLessons, checkSaidOfLesson, checkSaidOfVersion, CLOCK_SLACK_MS, isNo, readLessons, settle } from "./lessons.js";
import { ArtProduction } from "./production.js";
import { compareWithStandards } from "./standards.js";
import { cardText, LibraryStorage, sha256, syncClashes } from "./storage.js";
const NOBODY = { decision: null, approval: null, said: null, reports: [] };
/** Why they did not take a version, with their words, whichever way they said it. */
export function whyNot({ decision, said }) {
    if (said && isNo(said.card.verdict))
        return { at: said.card.saidAt, category: said.card.points[0].aspect, text: said.card.quote };
    return decision?.reason ? { at: decision.decidedAt, ...decision.reason } : null;
}
/** The anchors and events of two versions are the same. With the same art, nothing was corrected from one to the other. */
const sameMarkers = (one, other) => JSON.stringify(one.markers) === JSON.stringify(other.markers);
export const isApproved = ({ state }) => state === "approved" || state === "approved_in_chat";
/** Said the same everywhere, so that a report is never read as a press. */
export function describeApproval({ approval }) {
    if (!approval)
        return undefined;
    return approval.by === "press" ? `the person pressed Approve on ${approval.at.slice(0, 10)}` : `an agent reports that the person approved it in a chat on ${approval.at.slice(0, 10)} (${approval.in}). It was not pressed`;
}
const CANDIDATE = "candidate.json";
const DECISION = "decision.json";
const STANDARD = "standard.json";
const ANSWER = "answer.json";
const FEEDBACK = "feedback.json";
const VERSION_FOLDER = /^v(\d{3,4})$/;
const MAX_DEPTH = 16;
const PREVIEW_SIDE = 256;
const versionFolder = (version) => `v${String(version).padStart(3, "0")}`;
const sameText = (left, right) => left.toLowerCase() === right.toLowerCase();
export class ArtLibrary {
    root;
    config;
    now;
    storage;
    cache = new Map();
    constructor(root, config = loadLibraryConfig(root), now = () => new Date()) {
        this.root = root;
        this.config = config;
        this.now = now;
        this.storage = new LibraryStorage(root);
    }
    // Reading
    /** Reads every card. Works from the files each time, so what another program or machine wrote is seen at once. */
    scan() {
        const problems = [];
        const references = [];
        for (const id of this.storage.folders(this.config.paths.references)) {
            const folder = `${this.config.paths.references}/${id}`;
            try {
                const read = this.card(referenceCardSchema, `${folder}/card.json`);
                if (!read)
                    problems.push({ code: "incomplete_reference", path: folder, detail: "There is no card.json." });
                else if (read.value.id !== id)
                    problems.push({ code: "misplaced_card", path: folder, detail: `The card is about '${read.value.id}'.` });
                else
                    references.push({ id, folder, card: read.value });
            }
            catch (error) {
                problems.push(this.problem(error, folder));
            }
        }
        const feedback = this.readFeedback(problems), verdicts = feedback.filter(({ card }) => card.target === "art" && card.verdict);
        const items = [...this.itemFolders(problems)].map(([folder, trial]) => this.readItem(folder, trial, trial ? [] : verdicts, problems)).filter((item) => item !== null);
        items.sort((left, right) => left.assetId.localeCompare(right.assetId, "en") || left.folder.localeCompare(right.folder, "en"));
        for (const [index, item] of items.entries()) {
            const twin = items.slice(0, index).find((other) => other.trial === item.trial && sameText(other.assetId, item.assetId));
            if (twin)
                problems.push({ code: "duplicate_item", path: item.folder, detail: `'${item.assetId}' also exists in ${twin.folder}.` });
        }
        const standards = this.readStandards(problems);
        return { items, references, standards, feedback, lessons: readLessons(this, (schema, file) => this.card(schema, file), feedback, problems), problems };
    }
    /** Compares the files of a version with its card, pixel by pixel. Returns null when everything matches. */
    inspectVersion(entry) {
        const { card, folder } = entry;
        if (!card)
            return entry.detail ?? "The card cannot be read.";
        try {
            if (sha256(this.storage.read(folder, card.art.file)) !== card.art.sha256)
                return `${card.art.file} was changed.`;
            const sheet = this.storage.read(folder, card.sheet.file);
            if (sha256(sheet) !== card.sheet.sha256)
                return `${card.sheet.file} was changed.`;
            const { count, width, height, durationsMs, tags } = card.frames;
            const frames = cutFrameSheet(decodePngBufferSync(sheet), count, card.sheet.columns, width, height);
            return hashArtwork({ frames, durationsMs, tags }) === card.artHash ? null : "The card does not describe the art beside it.";
        }
        catch (error) {
            return error?.code === "ENOENT" ? "A file of the version is missing." : error?.message ?? String(error);
        }
    }
    /** Frames of an intact version, read from its sheet. */
    readFrames({ card, folder }) {
        if (!card)
            throw new LibraryError("BAD_CARD", "The card cannot be read.");
        return cutFrameSheet(decodePngBufferSync(this.storage.read(folder, card.sheet.file)), card.frames.count, card.sheet.columns, card.frames.width, card.frames.height);
    }
    readReferencePreview({ card, folder }) {
        return card.preview ? decodePngBufferSync(this.storage.read(folder, card.preview.name)) : null;
    }
    inspectReference({ card, folder }) {
        for (const file of [card.file, card.preview])
            if (file) {
                try {
                    if (sha256(this.storage.read(folder, file.name)) !== file.sha256)
                        return `${file.name} was changed.`;
                }
                catch {
                    return `${file.name} is missing.`;
                }
            }
        return null;
    }
    /** Whether the official copy is the version in force. */
    inspectOfficial(item) {
        if (!item.current?.card || item.trial)
            return "none";
        const expected = this.officialFiles(item, item.current);
        if (!expected)
            return "missing";
        let state = "ok";
        for (const { path: file, hash } of expected) {
            if (!this.storage.isFile(file)) {
                if (state === "ok")
                    state = "missing";
                continue;
            }
            const found = sha256(this.storage.read(file));
            if (found === hash)
                continue;
            if (!this.belongsToAnOlderVersion(item, file, found))
                return "altered";
            state = "outdated";
        }
        return state;
    }
    // Writing
    /** Files an outside image. It is always "license not confirmed": only a person changes that, by editing the card. */
    async addReference(input) {
        const subject = this.checkSubject(input.subject ?? {});
        const extension = input.extension.replace(/^\./, "").toLowerCase();
        const small = input.image && shrink(input.image, PREVIEW_SIDE);
        const preview = small && encodeRgbaToPngBuffer(small.data, small.width, small.height);
        const card = this.parseCard(referenceCardSchema, {
            format: LIBRARY_FORMAT, kind: "external_reference", id: input.id, title: input.title, author: input.author, sourceUrl: input.sourceUrl,
            license: input.license, licenseConfirmed: false, allowedUse: input.allowedUse ?? "consult", subject, tags: input.tags ?? [], note: input.note,
            file: { name: `original.${extension}`, sha256: sha256(input.bytes), width: input.width ?? input.image?.width, height: input.height ?? input.image?.height },
            preview: preview && { name: "preview.png", sha256: sha256(preview) }, addedAt: this.now().toISOString(),
        });
        const { references, items } = this.scan();
        // One name for both would let an outside image pass for an original.
        if (items.some((item) => sameText(item.assetId, card.id)))
            throw new LibraryError("NAME_TAKEN", `'${card.id}' is already the name of an original item. Choose another id for the reference.`);
        const twin = references.find((entry) => entry.card.file.sha256 === card.file.sha256);
        if (twin)
            throw new LibraryError("ALREADY_THERE", `This image is already in the library as '${twin.id}'.`);
        const folder = `${this.config.paths.references}/${card.id}`;
        if (references.some((entry) => sameText(entry.id, card.id)) || !await this.storage.createFolder(folder, [{ name: card.file.name, bytes: input.bytes }, ...(preview ? [{ name: "preview.png", bytes: preview }] : []), { name: "card.json", bytes: cardText(card) }])) {
            throw new LibraryError("NAME_TAKEN", `There is already a reference called '${card.id}'.`);
        }
        await this.refreshIndex();
        return { id: card.id, folder, card };
    }
    /** Freezes the art as a new version, waiting for a person. Two agents at once get two different numbers. */
    async submit(input) {
        const trial = input.trial ?? false;
        const assetId = this.checkAssetId(input.assetId);
        const subject = this.checkSubject(input.subject);
        const artHash = hashArtwork(input);
        const markers = input.markers?.anchors.length || input.markers?.events.length ? this.parseCard(markersSchema, input.markers) : undefined;
        const lost = markers?.events.find(({ frameNumber }) => frameNumber > input.frames.length);
        if (lost)
            throw new LibraryError("BAD_CARD", `The event '${lost.name}' is on frame ${lost.frameNumber}, and there are ${input.frames.length}.`);
        const sheet = buildFrameSheet(input.frames);
        const extension = input.artFile.extension.replace(/^\./, "").toLowerCase();
        const { frames: [{ width, height }], durationsMs, tags } = input;
        for (let attempt = 0; attempt < 200; attempt++) {
            const contents = this.scan();
            this.checkConsulted(contents, input.consulted ?? []);
            const item = this.findItem(contents, assetId, trial);
            if (!item && contents.references.some((entry) => sameText(entry.id, assetId)))
                throw new LibraryError("NAME_TAKEN", `'${assetId}' is already the name of an outside reference. Choose another assetId.`);
            const same = item?.versions.find((entry) => entry.card?.artHash === artHash && entry.state !== "altered" && !(entry.decision?.decision === "approved" && !entry.approval) && sameMarkers(entry.card, { markers }));
            if (same)
                throw new LibraryError("SAME_ART", this.describeSameArt(assetId, same));
            const folder = item?.folder ?? this.itemFolder(assetId, subject, trial);
            const version = Math.max(0, ...this.versionNumbers(folder)) + 1;
            const framesCard = { count: input.frames.length, width, height, durationsMs: [...durationsMs], tags: [...tags] };
            const standards = compareWithStandards(contents.standards, { project: this.config.project, ...subject }, framesCard, input.measured ?? {});
            const card = this.parseCard(candidateCardSchema, {
                format: LIBRARY_FORMAT, kind: "candidate", assetId, version, basedOn: item?.current?.version ?? null, origin: "original", trial, subject, artHash,
                frames: framesCard,
                sheet: { file: "sheet.png", sha256: sha256(sheet.png), columns: sheet.columns, rows: sheet.rows },
                art: { file: `art.${extension}`, sha256: sha256(input.artFile.bytes) }, ...(markers ? { markers } : {}),
                consulted: input.consulted ?? [], measured: { ...input.measured, ...(standards ? { standards } : {}) },
                agentOpinion: input.agentOpinion ? { author: "agent", text: input.agentOpinion } : null, selfReview: input.selfReview, pointedOut: input.pointedOut, outsideReview: input.outsideReview, createdAt: this.now().toISOString(),
            });
            const text = cardText(card);
            const target = `${folder}/versions/${versionFolder(version)}`;
            if (await this.storage.createFolder(target, [{ name: card.art.file, bytes: input.artFile.bytes }, { name: card.sheet.file, bytes: sheet.png }, { name: CANDIDATE, bytes: text }], { readOnly: true })) {
                await this.refreshIndex();
                return { version, folder: target, state: "candidate", card, candidateHash: sha256(text), ...NOBODY };
            }
        }
        throw new LibraryError("BUSY", "Other submissions of this item kept taking the next number. Try again.");
    }
    /**
     * Writes what a person chose in the approval window. No tool gives this a decision: the only caller is the code
     * that receives the click.
     */
    async recordPersonDecision(assetId, version, choice, trial = false) {
        const item = this.requireItem(assetId, trial);
        const entry = item.versions.find((candidate) => candidate.version === version);
        if (!entry?.card || !entry.candidateHash)
            throw new LibraryError("NOT_FOUND", `There is no version ${version} of '${assetId}' that can be decided.`);
        if (entry.state !== "candidate")
            throw new LibraryError("ALREADY_DECIDED", `Version ${version} of '${assetId}' is ${entry.state}, not waiting for a decision.`);
        const damage = this.inspectVersion(entry);
        if (damage)
            throw new LibraryError("ALTERED", `Version ${version} of '${assetId}' changed after it was submitted. ${damage} Submit it again.`);
        if (choice.artHash !== entry.card.artHash || choice.candidateHash !== entry.candidateHash)
            throw new LibraryError("NOT_WHAT_WAS_SHOWN", "The art in the library is not the one that was shown. Nothing was decided.");
        const reason = choice.reason ?? null;
        if (reason && !this.config.rejectionReasons.includes(reason.category))
            throw new LibraryError("BAD_CARD", `'${reason.category}' is not one of the reasons in library.json.`);
        const decision = this.parseCard(decisionCardSchema, {
            format: LIBRARY_FORMAT, kind: "decision", assetId: item.assetId, version, artHash: entry.card.artHash, candidateHash: entry.candidateHash,
            decision: choice.decision, reason, comment: choice.comment ?? null, shown: choice.shown, decidedAt: this.now().toISOString(), signature: null,
        });
        if (!this.storage.createFile(`${entry.folder}/${DECISION}`, cardText(decision)))
            throw new LibraryError("ALREADY_DECIDED", `Version ${version} of '${assetId}' was decided meanwhile.`);
        const publication = decision.decision === "approved" ? await this.tryToPublish(assetId, trial) : { state: this.inspectOfficial(this.requireItem(assetId, trial)), files: [] };
        await this.refreshIndex();
        return { entry: this.requireItem(assetId, trial).versions.find((candidate) => candidate.version === version), publication };
    }
    /** Files a rule or a preference that waits for a person. It is not followed until then. */
    async proposeStandard(input) {
        const card = this.parseCard(standardCardSchema, {
            format: LIBRARY_FORMAT, kind: "standard", id: input.id, rule: input.rule, subject: this.checkSubject(input.subject ?? {}), source: input.source,
            limit: input.limit, replaces: input.replaces, proposedAt: this.now().toISOString(),
        });
        const { standards } = this.scan();
        if (card.replaces && !standards.some(({ id, state }) => id === card.replaces && state === "confirmed"))
            throw new LibraryError("NOT_FOUND", `There is no confirmed rule '${card.replaces}' to replace.`);
        const twin = standards.find((entry) => entry.state !== "superseded" && entry.state !== "altered" && entry.card.rule === card.rule && JSON.stringify([entry.card.subject, entry.card.limit]) === JSON.stringify([card.subject, card.limit]));
        if (twin)
            throw new LibraryError("ALREADY_THERE", `The same rule is there as '${twin.id}', which is ${twin.state}.`);
        const folder = `${this.config.paths.standards}/${card.id}`, text = cardText(card);
        if (standards.some((entry) => sameText(entry.id, card.id)) || !await this.storage.createFolder(folder, [{ name: STANDARD, bytes: text }]))
            throw new LibraryError("NAME_TAKEN", `There is already a rule called '${card.id}'.`);
        await this.refreshIndex();
        return { id: card.id, folder, state: "proposed", card, proposalHash: sha256(text), answer: null };
    }
    /**
     * Files what a person said about art or about the way of making it, as the agent heard it. It is a record to look at
     * before the next drawing. What they decided of one version, or of the correction of a lesson, is kept as a report too,
     * and is told apart from a press everywhere: an approval only counts where library.json lets it, and a refusal always does.
     */
    async addFeedback(input) {
        const contents = this.scan(), lessons = new ArtLessons(this);
        const hash = input.target === "lesson" && input.lesson && input.verdict ? checkSaidOfLesson(contents.lessons, input, (entry) => lessons.inspect(entry)) : undefined;
        const seen = input.target === "art" && input.verdict && input.item?.version !== undefined ? checkSaidOfVersion(this.findItem(contents, input.item.assetId), input, (entry) => this.inspectVersion(entry), this.now()) : undefined;
        const card = this.parseCard(feedbackCardSchema, {
            format: LIBRARY_FORMAT, kind: "feedback", ...input, ...(hash ? { lesson: { ...input.lesson, hash } } : {}), ...(seen ? { item: { ...input.item, hash: seen } } : {}), subject: this.checkSubject(input.subject ?? {}), reportedBy: "agent", addedAt: this.now().toISOString(),
        });
        if (seen && card.verdict === "approved") {
            const told = contents.items.find((one) => !one.trial && one.assetId === card.item.assetId).versions.find((one) => one.version === card.item.version).card;
            const pressed = contents.items.filter(({ trial }) => !trial).flatMap((one) => one.versions.map((entry) => ({ one, entry }))).find(({ one, entry }) => entry.card?.artHash === told.artHash && entry.decision && entry.decision.decision !== "approved" && (one.assetId === card.item.assetId && sameMarkers(entry.card, told) || Date.parse(entry.decision.decidedAt) >= Date.parse(card.saidAt)));
            if (pressed)
                throw new LibraryError("REFUSED_LATER", `They pressed '${pressed.entry.decision.decision}' for this very art, as ${pressed.one.assetId} v${pressed.entry.version}, on ${pressed.entry.decision.decidedAt}. No report changes that. Correct it and submit it as a new version.`);
            const drawn = (assetId, version) => contents.items.find((one) => !one.trial && one.assetId === assetId)?.versions.find((one) => one.version === version)?.card?.artHash;
            const later = contents.feedback.find((one) => one.card.target === "art" && isNo(one.card.verdict) && one.card.item?.version !== undefined && one.card.item.version !== card.item.version && Date.parse(one.card.saidAt) >= Date.parse(card.saidAt) && drawn(one.card.item.assetId, one.card.item.version) === drawn(card.item.assetId, card.item.version));
            if (later)
                throw new LibraryError("REFUSED_LATER", `After this, on ${later.card.saidAt}, they did not take this very art, as ${later.card.item.assetId} v${later.card.item.version}: ${JSON.stringify(later.card.quote.slice(0, 200))}. Ask them again.`);
        }
        if (Date.parse(card.saidAt) > this.now().getTime() + (card.verdict ? CLOCK_SLACK_MS : 86_400_000))
            throw new LibraryError("BAD_CARD", "saidAt is in the future.");
        if (card.item) {
            const item = this.findItem(contents, card.item.assetId) ?? this.findItem(contents, card.item.assetId, true);
            if (!item || card.item.version !== undefined && !item.versions.some(({ version }) => version === card.item.version))
                throw new LibraryError("NOT_FOUND", `The library has no '${card.item.assetId}'${card.item.version === undefined ? "" : ` version ${card.item.version}`}. Leave 'item' out, or submit the art first.`);
        }
        const folder = `${this.config.paths.feedback}/${card.id}`;
        if (contents.feedback.some((entry) => sameText(entry.id, card.id)) || !await this.storage.createFolder(folder, [{ name: FEEDBACK, bytes: cardText(card) }]))
            throw new LibraryError("NAME_TAKEN", `There is already feedback called '${card.id}'. What was said does not change: file the new words under another id.`);
        const publication = seen && card.verdict === "approved" && this.config.chatApprovals ? await this.tryToPublish(card.item.assetId, false) : undefined;
        await this.refreshIndex();
        return { id: card.id, folder, card, ...(publication ? { publication } : {}) };
    }
    /** Writes what a person answered to a proposed rule. As with decisions, no tool leads here. */
    async recordPersonStandard(id, choice) {
        const entry = this.scan().standards.find((standard) => standard.id === id);
        if (!entry)
            throw new LibraryError("NOT_FOUND", `There is no rule '${id}'.`);
        if (entry.state !== "proposed")
            throw new LibraryError("ALREADY_DECIDED", `The rule '${id}' is ${entry.state}, not waiting for an answer.`);
        if (entry.proposalHash !== choice.proposalHash)
            throw new LibraryError("NOT_WHAT_WAS_SHOWN", "The rule in the library is not the one that was shown. Nothing was decided.");
        const answer = this.parseCard(standardAnswerSchema, {
            format: LIBRARY_FORMAT, kind: "standard_answer", id, proposalHash: entry.proposalHash, answer: choice.answer, replaces: entry.card.replaces, comment: choice.comment ?? null, answeredAt: this.now().toISOString(), signature: null,
        });
        if (!this.storage.createFile(`${entry.folder}/${ANSWER}`, cardText(answer)))
            throw new LibraryError("ALREADY_DECIDED", `The rule '${id}' was answered meanwhile.`);
        await this.refreshIndex();
        return this.scan().standards.find((standard) => standard.id === id);
    }
    /** The decision is already on disk, so a copy that fails must not look like a decision that failed. */
    async tryToPublish(assetId, trial) {
        try {
            return await this.publish(assetId, trial);
        }
        catch (error) {
            return { state: "failed", files: [], detail: `The decision is registered, but the official copy was not made: ${error instanceof Error ? error.message : String(error)} library_repair makes it later.` };
        }
    }
    /**
     * Copies the version in force to the official place. It can be repeated. A copy that somebody edited is never
     * written over, because those changes exist nowhere else.
     */
    async publish(assetId, trial = false) {
        if (trial)
            return { state: "trial", files: [] };
        for (;;) {
            const item = this.requireItem(assetId, false);
            if (!item.current?.card)
                throw new LibraryError("NOT_APPROVED", `No version of '${assetId}' is approved.`);
            const damage = this.inspectVersion(item.current);
            if (damage)
                throw new LibraryError("ALTERED", `The approved version of '${assetId}' was changed. ${damage}`);
            if (this.inspectOfficial(item) === "altered") {
                return { state: "altered", files: [], detail: "The official copy has changes that belong to no version. Move it away or submit it as a new version, then publish again." };
            }
            const files = this.officialFiles(item, item.current);
            await this.storage.replaceFiles(files.map((file) => ({ path: file.path, bytes: file.bytes() })));
            const after = this.requireItem(assetId, false);
            // A newer approval may have come from another program while the files were being written.
            if (after.current?.version === item.current.version)
                return { state: this.inspectOfficial(after), files: files.map((file) => file.path) };
        }
    }
    // Checking
    /** Reads everything and compares it with the cards. With repair, rebuilds the index and the official copies and clears cut writes. */
    async verify({ repair = false } = {}) {
        const repaired = [];
        let contents = this.scan();
        const problems = [...contents.problems];
        for (const reference of contents.references) {
            const damage = this.inspectReference(reference);
            if (damage)
                problems.push({ code: "altered_reference", path: reference.folder, detail: damage });
        }
        const pictures = new ArtLessons(this);
        for (const entry of contents.lessons.flatMap((lesson) => [lesson, ...lesson.corrections])) {
            const damage = pictures.inspect(entry);
            if (damage)
                problems.push({ code: "altered_lesson", path: entry.folder, detail: damage });
        }
        for (const item of contents.items) {
            for (const entry of item.versions) {
                const damage = entry.state === "conflict" || entry.state === "altered" ? null : this.inspectVersion(entry);
                if (damage)
                    problems.push({ code: "altered_version", path: entry.folder, detail: damage });
            }
            for (const { path: file } of (item.current && !item.trial && this.officialFiles(item, item.current)) || []) {
                for (const name of syncClashes(this.storage.resolve(file)))
                    problems.push({ code: "clashing_copy", path: `${item.folder}/${name}`, detail: `Another program seems to have kept both sides of a clash about ${path.posix.basename(file)}. The one that counts is ${path.posix.basename(file)}.` });
            }
            const official = this.inspectOfficial(item), lost = this.undecidedOfficial(item);
            if (lost)
                problems.push(whyNot(lost) ? { code: "official_not_approved", path: item.folder, detail: `The official copy is of version ${lost.version}, which the person no longer approves. Move it away.` }
                    : { code: "missing_decision", path: lost.folder, detail: `The official copy is of version ${lost.version}, which has no ${DECISION}. The file may still be arriving from another computer.` });
            if (repair && (official === "missing" || official === "outdated") && !this.inspectVersion(item.current)) {
                await this.publish(item.assetId);
                repaired.push(`official copy of ${item.assetId}`);
            }
            else if (official !== "ok" && official !== "none") {
                problems.push({ code: `official_${official}`, path: item.folder, detail: official === "altered" ? "The official copy has changes that belong to no version." : "The official copy can be made again from the approved version." });
            }
        }
        // A write of another program may still be running, so only old leftovers are cleared.
        for (const leftover of this.storage.leftovers()) {
            const name = this.storage.relative(leftover);
            if (repair && Date.now() - fs.lstatSync(leftover).mtimeMs > 10 * 60_000) {
                fs.rmSync(leftover, { recursive: true, force: true });
                repaired.push(name);
            }
            else
                problems.push({ code: "cut_write", path: name, detail: "Left by a write that did not finish. It is ignored." });
        }
        new ArtProduction(this).list(problems);
        contents = this.scan();
        if (this.readIndex() !== this.indexText(contents)) {
            if (repair) {
                await this.refreshIndex();
                repaired.push(this.config.paths.index);
            }
            else
                problems.push({ code: "stale_index", path: this.config.paths.index, detail: "The index is missing or differs from the cards." });
        }
        return { checked: { versions: contents.items.reduce((total, item) => total + item.versions.length, 0), references: contents.references.length }, problems, repaired };
    }
    /** Summary that depends only on the cards: the same library always gives the same text. */
    indexText({ items, references, standards, feedback, lessons }) {
        return cardText({
            format: LIBRARY_FORMAT, kind: "index", project: this.config.project,
            items: items.map((item) => ({
                assetId: item.assetId, folder: item.folder, trial: item.trial, current: item.current?.version ?? null,
                versions: item.versions.map(({ version, state, card, decision, said }) => ({ version, state, artHash: card?.artHash ?? null, decidedAt: (state === "candidate" ? null : said?.card.saidAt) ?? decision?.decidedAt ?? null })),
            })),
            standards: standards.map(({ id, state, card }) => ({ id, state, subject: card.subject, rule: card.rule, limit: card.limit })),
            ...(feedback.length ? { feedback: feedback.map(({ id, card }) => ({ id, target: card.target, keepMethod: card.keepMethod, subject: card.subject, item: card.item, aspects: [...new Set(card.points.map(({ aspect }) => aspect))] })) } : {}),
            ...(lessons.length ? { lessons: lessons.map(({ id, state, card, corrections }) => ({ id, state, subject: card.subject, aspects: card.aspects, traits: card.traits, anyDrawing: card.anyDrawing, corrections: corrections.map(({ number, state: its }) => ({ number, state: its })) })) } : {}),
            references: references.map(({ id, folder, card }) => ({ id, folder, title: card.title, licenseConfirmed: card.licenseConfirmed, allowedUse: card.allowedUse })),
        });
    }
    findItem({ items }, assetId, trial = false) {
        const found = items.filter((item) => item.trial === trial && sameText(item.assetId, assetId));
        if (found.length > 1)
            throw new LibraryError("DUPLICATE_ITEM", `'${assetId}' exists in more than one folder: ${found.map((item) => item.folder).join(", ")}. Keep one.`);
        if (found[0] && found[0].assetId !== assetId)
            throw new LibraryError("NAME_TAKEN", `The library already has '${found[0].assetId}'. Use the same capital letters.`);
        return found[0] ?? null;
    }
    // Inside
    requireItem(assetId, trial) {
        const item = this.findItem(this.scan(), assetId, trial);
        if (!item)
            throw new LibraryError("NOT_FOUND", `The library has no item '${assetId}'.`);
        return item;
    }
    problem(error, where) {
        return { code: error instanceof LibraryError ? error.code.toLowerCase() : "unreadable", path: where, detail: error instanceof Error ? error.message : String(error) };
    }
    parseCard(schema, value) {
        const parsed = schema.safeParse(value);
        if (!parsed.success)
            throw new LibraryError("BAD_CARD", describeIssues(parsed.error));
        return parsed.data;
    }
    /** Reads a card, or takes the last reading when the file is still the same one. */
    card(schema, file) {
        const stat = fs.lstatSync(this.storage.resolve(file), { throwIfNoEntry: false });
        if (!stat)
            return null;
        const stamp = `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
        let cached = this.cache.get(file);
        if (cached?.stamp !== stamp) {
            cached = { stamp, hash: "", value: null, error: null };
            try {
                cached.value = this.storage.readCard(schema, file);
                cached.hash = sha256(this.storage.read(file));
            }
            catch (error) {
                if (!(error instanceof LibraryError))
                    throw error;
                cached.error = error;
            }
            this.cache.set(file, cached);
        }
        if (cached.error)
            throw cached.error;
        return { value: cached.value, hash: cached.hash };
    }
    /** Every folder that holds versions, and whether it is a trial one. */
    itemFolders(problems) {
        const found = new Map();
        const { references, standards, trials, production, feedback, lessons, reviewGaps } = this.config.paths;
        const visit = (folder, trial, depth) => {
            let names;
            try {
                names = this.storage.folders(folder);
            }
            catch (error) {
                problems.push(this.problem(error, folder));
                return;
            }
            if (names.includes("versions")) {
                found.set(folder, trial);
                return;
            }
            if (depth >= MAX_DEPTH)
                return;
            for (const name of names) {
                const child = folder ? `${folder}/${name}` : name;
                if (!trial && [references, standards, trials, production, feedback, lessons, reviewGaps].includes(child))
                    continue;
                visit(child, trial, depth + 1);
            }
        };
        visit("", false, 0);
        visit(trials, true, 0);
        return found;
    }
    readFeedback(problems) {
        return this.storage.folders(this.config.paths.feedback).flatMap((id) => {
            const folder = `${this.config.paths.feedback}/${id}`;
            try {
                const read = this.card(feedbackCardSchema, `${folder}/${FEEDBACK}`);
                if (read?.value.id === id)
                    return [{ id, folder, card: read.value }];
                problems.push({ code: "misplaced_card", path: folder, detail: read ? `The card is about '${read.value.id}'.` : `There is no ${FEEDBACK}.` });
            }
            catch (error) {
                problems.push(this.problem(error, folder));
            }
            return [];
        });
    }
    readStandards(problems) {
        const found = [], replaced = new Set();
        for (const id of this.storage.folders(this.config.paths.standards)) {
            const folder = `${this.config.paths.standards}/${id}`;
            try {
                // Read first: a person let the old rule go, and damage to the new one does not bring it back.
                const answer = this.card(standardAnswerSchema, `${folder}/${ANSWER}`)?.value ?? null;
                if (answer?.id === id && answer.answer === "confirmed" && answer.replaces)
                    replaced.add(answer.replaces);
                const read = this.card(standardCardSchema, `${folder}/${STANDARD}`);
                if (!read || read.value.id !== id) {
                    problems.push({ code: "misplaced_card", path: folder, detail: read ? `The card is about '${read.value.id}'.` : `There is no ${STANDARD}.` });
                    continue;
                }
                const copies = fs.readdirSync(this.storage.resolve(folder)).filter((name) => /^(standard|answer)/i.test(name) && name !== STANDARD && name !== ANSWER);
                const wrong = copies.length ? `There is more than one card: ${copies.join(", ")}. Keep only the right one.`
                    : answer && (answer.id !== id || answer.proposalHash !== read.hash) ? "The rule was changed after a person answered it." : null;
                if (wrong)
                    problems.push({ code: "altered_standard", path: folder, detail: wrong });
                found.push({ id, folder, state: wrong ? "altered" : answer?.answer ?? "proposed", card: read.value, proposalHash: read.hash, answer });
            }
            catch (error) {
                problems.push(this.problem(error, folder));
            }
        }
        for (const entry of found)
            if (entry.state === "confirmed" && replaced.has(entry.id))
                entry.state = "superseded";
        return found;
    }
    versionNumbers(folder) {
        return this.storage.folders(`${folder}/versions`).map((name) => Number(VERSION_FOLDER.exec(name)?.[1] ?? 0)).filter(Boolean).sort((left, right) => left - right);
    }
    readItem(folder, trial, verdicts, problems) {
        // A program that syncs folders keeps both sides of a clash, as "v002 (1)", and one of them would vanish without a word.
        for (const name of this.storage.names(`${folder}/versions`))
            if (!VERSION_FOLDER.test(name))
                problems.push({ code: "unexpected_name", path: `${folder}/versions/${name}`, detail: "This is not a version and is ignored. If a sync program made it, compare it with the version of the same number and submit it again." });
        const numbers = this.versionNumbers(folder), of = (schema, version, name) => { try {
            return this.card(schema, `${folder}/versions/${versionFolder(version)}/${name}`)?.value ?? null;
        }
        catch {
            return null;
        } };
        const cards = new Map(numbers.map((version) => [version, of(candidateCardSchema, version, CANDIDATE)]));
        const versions = numbers.map((version) => {
            const same = numbers.filter((other) => other !== version && cards.get(version) && cards.get(other)?.artHash === cards.get(version).artHash);
            return this.readVersion(`${folder}/versions/${versionFolder(version)}`, version, trial, verdicts, { versions: same, pressedNo: same.flatMap((other) => { const pressed = of(decisionCardSchema, other, DECISION); return pressed && pressed.decision !== "approved" ? [sameMarkers(cards.get(other), cards.get(version)) ? Infinity : Date.parse(pressed.decidedAt)] : []; }) });
        });
        const owner = versions.find((entry) => entry.card)?.card?.assetId;
        if (!owner) {
            if (versions.length)
                problems.push({ code: "unreadable_item", path: folder, detail: "No version has a card that can be read." });
            return null;
        }
        for (const entry of versions) {
            if (entry.card && entry.card.assetId !== owner)
                Object.assign(entry, { state: "altered", detail: `The card is about '${entry.card.assetId}', not '${owner}'.` });
            if (entry.state === "altered" || entry.state === "conflict")
                problems.push({ code: `${entry.state}_version`, path: entry.folder, detail: entry.detail ?? "" });
        }
        // The last approval rules. If that version is damaged, or if what they decided of a newer one cannot be read, no older one comes back by itself.
        const approvals = versions.filter(({ approval }) => approval).sort((left, right) => Date.parse(left.approval.at) - Date.parse(right.approval.at) || left.version - right.version);
        const last = approvals.at(-1);
        for (const entry of approvals)
            if (entry !== last && isApproved(entry))
                entry.state = "superseded";
        const unsure = last && isApproved(last) ? this.lostApproval(owner, folder, versions, verdicts, last.version) : null;
        if (unsure)
            problems.push({ code: "lost_decision", path: unsure.folder, detail: `The person decided something of version ${unsure.version}, and it cannot be read. Version ${last.version}, from before it, is not put in force by itself: bring the file back, or ask them.` });
        return { assetId: owner, folder, trial, versions, current: last && isApproved(last) && !unsure ? last : null };
    }
    /** A version newer than the one that would rule, that may have been approved: its files are there and say nothing that can be read. */
    lostApproval(assetId, folder, versions, verdicts, after) {
        const named = this.officialVersion({ assetId, folder });
        return versions.filter(({ version }) => version > after).find((entry) => {
            const about = verdicts.filter(({ card: { item } }) => item.assetId === assetId && item.version === entry.version), said = about.sort((left, right) => Date.parse(left.card.saidAt) - Date.parse(right.card.saidAt)).at(-1)?.card.verdict === "approved";
            if (entry.card === null || entry.state === "altered" || entry.state === "conflict") {
                let pressed;
                try {
                    pressed = this.card(decisionCardSchema, `${entry.folder}/${DECISION}`)?.value.decision ?? null;
                }
                catch {
                    pressed = "unreadable";
                }
                return pressed === "approved" || pressed === "unreadable" || (said && !pressed);
            }
            // It was taken to the official place, and nothing tells why any more.
            return named === entry.version && entry.state === "candidate" && !said;
        }) ?? null;
    }
    /**
     * `sameArt` has the other versions with the very same drawing: a no to one of them is a no to all. `pressedNo` says until when a pressed
     * one counts against a report that they approved this version: for ever, when the markers are the same too and so nothing was corrected.
     */
    readVersion(folder, version, trial, verdicts, sameArt) {
        const entry = { version, folder, state: "altered", card: null, candidateHash: null, ...NOBODY };
        try {
            const candidate = this.card(candidateCardSchema, `${folder}/${CANDIDATE}`);
            if (!candidate)
                return { ...entry, detail: `There is no ${CANDIDATE}.` };
            entry.card = candidate.value;
            entry.candidateHash = candidate.hash;
            if (entry.card.version !== version)
                return { ...entry, detail: `The card is of version ${entry.card.version}.` };
            if (entry.card.trial !== trial)
                return { ...entry, detail: "Trial and original pieces have separate folders, and this one is in the wrong one." };
            const decision = this.card(decisionCardSchema, `${folder}/${DECISION}`);
            entry.decision = decision?.value ?? null;
            const about = verdicts.filter(({ card: { item } }) => item.assetId === candidate.value.assetId), own = about.filter(({ card }) => card.item.version === version);
            const noes = about.filter(({ card }) => isNo(card.verdict) && sameArt.versions.includes(card.item.version));
            // Sent again after a no, it waits for a new answer. What they had said before that no is no answer to it.
            entry.reports = [...own.filter(({ card }) => card.verdict !== "approved" || ![...sameArt.pressedNo, ...noes.map((no) => Date.parse(no.card.saidAt))].some((no) => no >= Date.parse(card.saidAt))), ...noes.filter(({ card }) => Date.parse(card.saidAt) >= Date.parse(candidate.value.createdAt))];
            const press = entry.decision && { ...entry.decision, answer: entry.decision.decision === "approved" ? "approved" : "refused", answeredAt: entry.decision.decidedAt };
            const settled = settle(press ? [press] : [], entry.reports, this.config.chatApprovals), told = settled.said?.card;
            entry.said = settled.said;
            if (settled.state === "approved")
                entry.approval = { at: press.answeredAt, by: "press" };
            else if (settled.state === "approved_in_chat")
                entry.approval = { at: told.saidAt < told.addedAt ? told.saidAt : told.addedAt, by: "chat", in: told.saidIn };
            // Programs that sync folders keep both sides of a clash, as "decision (1).json".
            const copies = fs.readdirSync(this.storage.resolve(folder)).filter((name) => /^(decision|candidate)/i.test(name) && name !== DECISION && name !== CANDIDATE);
            if (copies.length)
                return { ...entry, state: "conflict", detail: `There is more than one card: ${copies.join(", ")}. Keep only the right one.` };
            if (own.some(({ card }) => card.item.hash !== entry.candidateHash))
                return { ...entry, detail: "The version was changed after a person saw it." };
            if (entry.decision && (entry.decision.assetId !== entry.card.assetId || entry.decision.version !== version || entry.decision.artHash !== entry.card.artHash || entry.decision.candidateHash !== entry.candidateHash)) {
                return { ...entry, detail: "The decision was made about other art." };
            }
            if (entry.approval)
                return { ...entry, state: entry.approval.by === "press" ? "approved" : "approved_in_chat" };
            if (told && isNo(told.verdict))
                return { ...entry, state: told.verdict === "refused" ? "rejected" : "changes_requested" };
            if (entry.decision?.decision === "approved") {
                // A no ended the press, and what they were said to approve after it does not count here. The no stands until they press again.
                const no = entry.reports.filter(({ card }) => isNo(card.verdict)).sort((left, right) => Date.parse(left.card.saidAt) - Date.parse(right.card.saidAt)).at(-1);
                return { ...entry, said: no, state: no.card.verdict === "refused" ? "rejected" : "changes_requested" };
            }
            return { ...entry, state: entry.decision?.decision ?? "candidate" };
        }
        catch (error) {
            return { ...entry, state: "altered", detail: error?.message ?? String(error) };
        }
    }
    /** What a piece needs for being submitted later, without writing anything. Gives back its subject. */
    checkNewItem(assetId, subject) {
        const checked = this.checkSubject(subject);
        this.itemFolder(this.checkAssetId(assetId), checked, false);
        return checked;
    }
    checkAssetId(assetId) {
        const parsed = nameSchema.safeParse(assetId);
        if (!parsed.success)
            throw new LibraryError("BAD_NAME", `assetId: ${parsed.error.issues[0].message}`);
        if (this.config.assetIdPattern && !new RegExp(this.config.assetIdPattern).test(assetId))
            throw new LibraryError("BAD_NAME", `'${assetId}' does not follow the assetIdPattern of library.json.`);
        return assetId;
    }
    checkSubject(subject) {
        const checked = {};
        for (const field of SUBJECT_FIELDS) {
            const value = subject[field];
            if (value === undefined)
                continue;
            const known = this.config.vocabulary[field];
            if (known && !known.includes(value))
                throw new LibraryError("UNKNOWN_WORD", `'${value}' is not a known ${field}. Known: ${known.join(", ")}.`);
            checked[field] = value;
        }
        return checked;
    }
    checkConsulted(contents, consulted) {
        for (const { id, version } of consulted) {
            const reference = contents.references.find((entry) => entry.id === id);
            if (reference && version === undefined) {
                if (reference.card.allowedUse === "none")
                    throw new LibraryError("USE_NOT_ALLOWED", `The use of '${id}' is not allowed by its card.`);
                continue;
            }
            const item = contents.items.find((entry) => !entry.trial && entry.assetId === id);
            if (!item || version === undefined || !item.versions.some((entry) => entry.version === version)) {
                throw new LibraryError("NOT_FOUND", `The library has no '${id}'${version === undefined ? "" : ` version ${version}`}. List only what was consulted, with the version of each original.`);
            }
        }
    }
    itemFolder(assetId, subject, trial) {
        const { items, trials, references, standards, production, feedback, lessons, reviewGaps } = this.config.paths;
        if (trial)
            return `${trials}/${assetId}`;
        const values = { project: this.config.project, ...subject, assetId };
        const missing = [...items.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]).filter((field) => !values[field]);
        if (missing.length)
            throw new LibraryError("SUBJECT_INCOMPLETE", `The folder of an item needs: ${[...new Set(missing)].join(", ")}.`);
        const folder = items.replace(/\{([^{}]*)\}/g, (_, field) => values[field]);
        if (folder.split("/").some((part) => !nameSchema.safeParse(part).success))
            throw new LibraryError("BAD_NAME", `'${folder}' has a folder name that is too long or not valid.`);
        if ([references, standards, trials, production, feedback, lessons, reviewGaps].some((fixed) => `${folder}/`.toLowerCase().startsWith(`${fixed}/`.toLowerCase())))
            throw new LibraryError("BAD_NAME", `'${folder}' is inside a folder that the library uses for something else.`);
        if (folder.split("/").includes("versions"))
            throw new LibraryError("BAD_NAME", "'versions' cannot be the name of a folder of an item.");
        return folder;
    }
    describeSameArt(assetId, entry) {
        const why = whyNot(entry), reason = why ? ` Reason given (${why.category}): ${JSON.stringify(why.text)}.` : "";
        return `This is the same art as version ${entry.version} of '${assetId}', which is ${entry.state}.${reason}`;
    }
    officialFiles(item, { card, folder, candidateHash }) {
        if (!card)
            return null;
        const base = `${item.folder}/${item.assetId}`;
        const summary = cardText({
            format: LIBRARY_FORMAT, kind: "official", assetId: item.assetId, version: card.version, artHash: card.artHash, candidateHash, subject: card.subject, frames: card.frames,
            sheet: { ...card.sheet, file: `${item.assetId}.png` }, art: { ...card.art, file: `${item.assetId}${path.extname(card.art.file)}` },
        });
        return [
            { path: `${base}${path.extname(card.art.file)}`, hash: card.art.sha256, bytes: () => this.storage.read(folder, card.art.file) },
            { path: `${base}.png`, hash: card.sheet.sha256, bytes: () => this.storage.read(folder, card.sheet.file) },
            { path: `${base}.json`, hash: sha256(summary), bytes: () => Buffer.from(summary) },
        ];
    }
    /** The version that the official copy names, when nothing says that a person approves it. */
    undecidedOfficial(item) {
        const named = this.officialVersion(item);
        return item.versions.find((entry) => entry.version === named && (entry.state === "candidate" || (!item.current && whyNot(entry)))) ?? null;
    }
    officialVersion({ assetId, folder }) {
        const file = `${folder}/${assetId}.json`;
        if (!this.storage.isFile(file))
            return null;
        try {
            const { kind, version } = JSON.parse(this.storage.read(file).toString("utf8"));
            return kind === "official" ? version : null;
        }
        catch {
            return null;
        }
    }
    belongsToAnOlderVersion(item, file, hash) {
        return item.versions.some((entry) => (entry.decision?.decision === "approved" || entry.reports.some(({ card }) => card.verdict === "approved")) && this.officialFiles(item, entry)?.some((other) => other.path === file && other.hash === hash));
    }
    readIndex() { return this.storage.isFile(this.config.paths.index) ? this.storage.read(this.config.paths.index).toString("utf8") : null; }
    /** The index is only a summary, so failing to write it does not undo what was registered. verify points it out. */
    async refreshIndex() {
        try {
            await this.storage.replaceFiles([{ path: this.config.paths.index, bytes: this.indexText(this.scan()) }]);
        }
        catch { /* Rebuilt on the next write or by verify. */ }
    }
}
//# sourceMappingURL=library.js.map