import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { decodePngBase64Sync, decodePngBufferSync } from "../../image/png.js";
import { captureActiveSprite, measureCapture } from "../../library/capture.js";
import { decideWaiting, listWaiting, nameWaiting } from "../../library/decisions.js";
import { ProjectDelivery } from "../../library/delivery.js";
import { ArtLibrary } from "../../library/library.js";
import { ArtProduction, countProduction, PRODUCTION_STATES } from "../../library/production.js";
import { LibraryError, loadLibraryConfig, nameSchema, resolveLibraryRoot } from "../../library/libraryConfig.js";
import { FEEDBACK_ASPECTS, limitSchema } from "../../library/cards.js";
import { LibraryQuery } from "../../library/query.js";
import { getAllowedRoots, isPathWithinRoots, resolveProjectRoot, validateReferencePath } from "../../security/fileAccess.js";
import { checkAgainstProfile, describeDeviation } from "../../project-profile/check.js";
import { loadProfile } from "../../project-profile/profile.js";
import { readPositions, writePositions } from "../../export/anchors.js";
import { checkSprite } from "../projectProfile.js";
import { summarizeReviews } from "../artReviews.js";
import { hashPixels } from "../../image/pixelHash.js";
import { bridgeToolError } from "./common.js";
const MAX_REFERENCE_BYTES = 32 * 1024 * 1024;
const MAX_REFERENCE_PIXELS = 16_777_216;
const subject = {
    faction: nameSchema.optional(),
    type: nameSchema.optional().describe("unit, structure, effect, other, or what library.json lists"),
    group: nameSchema.optional().describe("Family of entities, such as infantry"),
    entity: nameSchema.optional(),
    animation: nameSchema.optional(),
    category: nameSchema.optional(),
};
const answer = ({ pictures, body }) => ({ content: [...pictures, { type: "text", text: JSON.stringify(body) }] });
function failure(error) {
    if (!(error instanceof LibraryError))
        return bridgeToolError(error);
    return { content: [{ type: "text", text: JSON.stringify({ success: false, code: error.code, error: error.message }) }], isError: true };
}
/** The project folder comes from the environment and the places in it from the profile. No tool chooses either. */
function openDelivery(library, profile) {
    if (!profile?.delivery)
        return null;
    const roots = getAllowedRoots();
    return new ProjectDelivery(library, { ...profile, delivery: profile.delivery }, resolveProjectRoot(undefined, roots), roots);
}
function copyState(delivery, item) {
    try {
        return delivery.inspect(item);
    }
    catch (error) {
        return { state: "failed", files: [], detail: error instanceof Error ? error.message : String(error) };
    }
}
function projectProblems(library, delivery) {
    const details = { missing: "The approved version is not in the project folder. library_repair sends it.", outdated: "The project folder has an older version. library_repair sends the one in force." };
    return library.scan().items.flatMap((item) => {
        const { state, files, detail, clashes = [] } = copyState(delivery, item), where = files[0] ?? item.folder;
        return [
            ...(state === "none" || state === "ok" ? [] : [{ code: `project_${state}`, path: where, detail: detail ?? details[state] }]),
            ...clashes.map((name) => ({ code: "project_clash", path: name, detail: "Another program seems to have kept both sides of a clash. The file without the extra words is the one that was sent." })),
        ];
    });
}
/** Of each real item, the approved version and the newest one that waits, when their files are whole. */
function versionsInUse(library) {
    return library.scan().items.filter(({ trial }) => !trial).flatMap(({ current, versions }) => {
        const waiting = versions.filter(({ state, version }) => state === "candidate" && version > (current?.version ?? 0)).at(-1);
        return [current, waiting].filter((entry) => Boolean(entry?.card) && !library.inspectVersion(entry));
    });
}
function describeDecision({ what, answer: { decision, feedback, reason }, publication, projectCopy }) {
    return {
        item: nameWaiting(what), decision: what.kind === "standard" ? decision === "approved" ? "confirmed" : "refused" : decision,
        ...(reason ? { reason } : {}), ...(feedback ? { comment: feedback } : {}),
        ...(publication && decision === "approved" ? { officialCopy: publication.state, ...(publication.detail ? { detail: publication.detail } : {}) } : {}),
        ...(projectCopy ? { projectCopy } : {}),
    };
}
/** Width and height from the header, so that a huge image is refused before it is decoded. */
function pngSize(bytes) {
    if (bytes.length < 24 || bytes.toString("latin1", 1, 4) !== "PNG" || bytes.toString("latin1", 12, 16) !== "IHDR")
        throw new LibraryError("BAD_IMAGE", "The file is not a PNG image.");
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}
/** Decodes PNG here. JPEG and WebP go through the editor, when it is connected. */
async function decodeReference(dispatcher, file, bytes, extension) {
    if (extension === ".png") {
        const { width, height } = pngSize(bytes);
        if (width * height > MAX_REFERENCE_PIXELS)
            throw new LibraryError("TOO_LARGE", `The image has ${width}x${height} pixels, and the limit is ${MAX_REFERENCE_PIXELS.toLocaleString("en")}.`);
        return decodePngBufferSync(bytes);
    }
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8, isWebp = bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP";
    if (extension === ".webp" ? !isWebp : !isJpeg)
        throw new LibraryError("BAD_IMAGE", "The content of the file does not match its extension.");
    try {
        const { pngBase64 } = await dispatcher.send("load_reference_image", { filePath: file }, 15_000);
        return typeof pngBase64 === "string" ? decodePngBase64Sync(pngBase64) : null;
    }
    catch {
        return null;
    }
}
/** The folder of the library comes from ASEPRITE_LIBRARY_ROOT. Without it, these tools are not offered. */
export function registerLibraryTools(server, dispatcher, window, reviews, configuredRoot = process.env.ASEPRITE_LIBRARY_ROOT) {
    if (!configuredRoot?.trim())
        return;
    let opened = null;
    /** Opened on first use, so that a mistake in library.json is explained in the answer instead of stopping the server. */
    const open = () => {
        const root = resolveLibraryRoot(configuredRoot);
        const stamp = fs.statSync(path.join(root, "library.json"), { throwIfNoEntry: false })?.mtimeMs ?? 0;
        if (opened?.stamp !== stamp)
            opened = { library: new ArtLibrary(root, loadLibraryConfig(root)), stamp };
        return opened.library;
    };
    server.tool("library_query", "Look here before drawing. Lists approved art close to what you will draw, with a numbered sheet, why earlier versions were refused, and the rules a person confirmed. habitsNotRules is only what approved art has in common. mode 'detail' enlarges one or two entries, and 'history' tells every version of an item. Outside references come only with includeExternal, always apart from the originals.", {
        mode: z.enum(["browse", "detail", "history"]).optional().default("browse"),
        assetId: nameSchema.optional().describe("Item to draw, or the one whose history you want"),
        ...subject,
        tags: z.array(nameSchema).max(8).optional().describe("Tags of outside references"),
        ids: z.array(nameSchema).min(1).max(2).optional().describe("Entries to enlarge in mode 'detail'"),
        version: z.number().int().positive().optional().describe("Version for mode 'detail'. Default: the one in force"),
        includeExternal: z.boolean().optional().default(false),
        limit: z.number().int().min(1).max(12).optional().default(12),
    }, async ({ mode, ids, version, includeExternal, limit, assetId, tags, ...about }) => {
        try {
            const query = new LibraryQuery(open());
            if (mode === "history") {
                if (!assetId)
                    throw new LibraryError("MISSING_PARAMETER", "mode 'history' needs assetId.");
                return answer(query.history(assetId));
            }
            if (mode === "detail") {
                if (!ids)
                    throw new LibraryError("MISSING_PARAMETER", "mode 'detail' needs ids.");
                return answer(query.detail(ids, version));
            }
            return answer(query.browse({ assetId, tags, ...about }, { limit, external: includeExternal }));
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_add_reference", "Files an image that came from outside as a reference, with its origin and license. It starts as 'license not confirmed' and only for consulting, stays apart from the originals, and can never become approved art. Only a person confirms a license, in the card file.", {
        filePath: z.string().min(1).describe("PNG, JPEG or WebP inside an allowed folder"),
        id: nameSchema.describe("Short name for it, that no item has"),
        title: z.string().min(1).max(160),
        author: z.string().max(160).optional(),
        sourceUrl: z.string().max(500).optional().describe("Where the image came from"),
        license: z.string().max(160).optional().describe("License as the source states it"),
        allowedUse: z.enum(["consult", "palette", "none"]).optional().default("consult"),
        ...subject,
        tags: z.array(nameSchema).max(24).optional(),
        note: z.string().max(600).optional(),
    }, async ({ filePath, id, title, author, sourceUrl, license, allowedUse, tags, note, ...about }) => {
        try {
            const library = open(), roots = getAllowedRoots();
            const file = validateReferencePath(filePath, roots, true, resolveProjectRoot(undefined, roots));
            if (fs.statSync(file).size > MAX_REFERENCE_BYTES)
                throw new LibraryError("TOO_LARGE", `The file is larger than ${MAX_REFERENCE_BYTES / 1024 / 1024} MB.`);
            const bytes = fs.readFileSync(file), extension = path.extname(file).toLowerCase();
            const image = await decodeReference(dispatcher, file, bytes, extension);
            const { card } = await library.addReference({ id, title, author, sourceUrl, license, allowedUse, subject: about, tags, note, bytes, extension, image: image ?? undefined });
            return answer({ pictures: [], body: {
                    success: true, id: card.id, kind: card.kind, license: "not confirmed", use: card.allowedUse,
                    ...(image ? {} : { warnings: ["This image cannot be shown in searches, because it is not a PNG and the editor did not decode it. Connect Aseprite and file it again under another id, or convert it."] }),
                } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_submit", "Freezes the active sprite as a new version that waits for a person to decide. Stores the document, its frames, what the server measured and, apart from it, your opinion. It does not approve anything, and the version never changes afterwards: corrections are a new version.", {
        assetId: nameSchema,
        ...subject,
        consulted: z.array(z.object({ id: nameSchema.describe("The id of a reference, or the assetId of an original"), version: z.number().int().positive().optional().describe("Needed for an original, and left out for a reference") })).max(64).optional().describe("References and versions you looked at"),
        opinion: z.string().max(4000).optional().describe("Your opinion: strengths, doubts, what changed. It is shown as the opinion of the agent"),
        trial: z.boolean().optional().default(false).describe("Test piece, kept apart and never sent to the official folder"),
        events: z.array(z.object({ frameNumber: z.number().int().positive().describe("Frame where it happens"), name: z.string().min(1).max(128), payload: z.string().max(1024).optional() }).strict()).max(256).optional().describe("What the game does on a frame, such as a step. They go with the art, like its anchors"),
    }, async ({ assetId, consulted, opinion, trial, events = [], ...about }) => {
        try {
            const library = open();
            if (!isPathWithinRoots(library.root, getAllowedRoots()))
                throw new LibraryError("LIBRARY_CONFIG", "The editor can only write in allowed folders. Add the library folder to ASEPRITE_ALLOWED_PATHS.");
            const profile = loadProfile();
            // Now, because an approved version cannot change its subject.
            if (!trial)
                openDelivery(library, profile)?.plan(assetId, about);
            const capture = await captureActiveSprite(dispatcher, library.root);
            const outsideProfile = profile && await checkSprite(dispatcher, profile, { inspection: capture.inspection, frames: capture.frames, anchors: capture.anchors, events, assetId, subject: about });
            const measured = { ...await measureCapture(capture), ...(outsideProfile ? { outsideProfile: outsideProfile.map(({ rule, message, frames, count }) => ({ rule, message, ...(frames ? { frames } : {}), ...(count ? { count } : {}) })) } : {}) };
            const selfReview = reviews && summarizeReviews(reviews.art, capture.frames.map(hashPixels));
            const { version, card } = await library.submit({
                selfReview: selfReview && { ...selfReview, toFix: selfReview.toFix.slice(0, 64), takenBack: selfReview.takenBack.slice(0, 64), doubtsSetAside: selfReview.doubtsSetAside.slice(0, 64) },
                assetId, subject: about, trial, consulted, measured, markers: { anchors: capture.anchors.map(({ name, positions }) => ({ name, positions: writePositions(positions) })), events }, agentOpinion: opinion ?? null,
                frames: capture.frames, durationsMs: capture.durationsMs, tags: capture.tags, artFile: { extension: ".aseprite", bytes: capture.document },
            });
            return answer({ pictures: [], body: { success: true, assetId, version, state: "candidate", basedOn: card.basedOn, trial, artHash: card.artHash, measured: card.measured,
                    ...(selfReview && selfReview.reviewed < selfReview.frames ? { notReviewed: `You did not look at ${selfReview.frames - selfReview.reviewed} of ${selfReview.frames} frame(s) aspect by aspect with review_artwork. The person sees that.` } : {}),
                    ...(selfReview?.toFix.length ? { stillToFix: selfReview.toFix.length } : {}), next: "A person decides, in the window that library_request_decision opens. Until then this version is not approved and is not an example to follow." } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_propose_standard", "Files a rule or preference for the art, such as one the person just told you, one from a document of the project, or a habit seen in approved art. It waits for the person to confirm it and is not in force until then. Say truthfully where it comes from.", {
        id: nameSchema.describe("Short name for the rule"),
        rule: z.string().min(1).max(300).describe("The rule in one sentence"),
        ...subject,
        sourceKind: z.enum(["document", "person", "approved_art"]).describe("Where the rule comes from"),
        source: z.string().min(1).max(300).describe("Name of the document and section, what the person said, or the pieces that show the habit"),
        limit: limitSchema.optional().describe("Number that the server can check in new versions"),
        replaces: nameSchema.optional().describe("Confirmed rule that this one takes the place of"),
    }, async ({ id, rule, sourceKind, source, limit, replaces, ...about }) => {
        try {
            const { state, card } = await open().proposeStandard({ id, rule, limit, replaces, subject: about, source: { kind: sourceKind, text: source } });
            return answer({ pictures: [], body: { success: true, id, state, about: card.subject, next: "A person confirms or refuses it, in the window that library_request_decision opens. Until then it is not in force." } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_record_feedback", "Files what the person said about finished art, the way of painting it, or the style of outside references, so that it is seen before the next drawing. Keep them apart: pleasing work in progress is not approved art, nor is a style they like. It approves and refuses nothing, and a rule for the future goes to library_propose_standard.", {
        id: nameSchema.describe("Short name for it"),
        target: z.enum(["method", "art", "style"]).describe("The way of painting, the finished art, or the look of references they like"),
        keepMethod: z.boolean().optional().describe("Only for a method: whether they want to go on this way"),
        referenceTags: z.array(nameSchema).min(1).max(8).optional().describe("Only for a style: tags of the references that show it"),
        points: z.array(z.object({ aspect: z.enum(FEEDBACK_ASPECTS).describe("What it is about"), text: z.string().min(1).max(300).describe("In general words, useful for other drawings too") }).strict()).min(1).max(12).describe("What to keep or to do better"),
        quote: z.string().min(1).max(2000).describe("Their own words"),
        saidAt: z.string().datetime().describe("When they said it, as 2026-01-31T12:00:00Z"),
        item: z.object({ assetId: nameSchema, version: z.number().int().positive().optional().describe("The one that they saw") }).strict().optional().describe("The art in the library that it is about"),
        ...subject,
    }, async ({ id, target, keepMethod, referenceTags, points, quote, saidAt, item, ...about }) => {
        try {
            const { card } = await open().addFeedback({ id, target, keepMethod, referenceTags, points, quote, saidAt, item, subject: about });
            return answer({ pictures: [], body: { success: true, id: card.id, target: card.target, about: card.subject, next: "library_query shows it before drawings of this subject. The state of the art did not change." } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_request_decision", "Shows the user in Aseprite what waits for them in the library, one after the other: new versions, moving beside the one in force, and proposed rules. Only their press decides. Without fields it goes through everything that waits. Call it again while 'waiting' is not zero, unless they closed a window: then wait until they ask.", {
        assetId: nameSchema.optional(),
        version: z.number().int().positive().optional().describe("With assetId. Default: the newest one that waits"),
        standardId: nameSchema.optional().describe("A proposed rule"),
        ...subject,
        trial: z.boolean().optional().default(false).describe("Test pieces instead of the real ones"),
    }, async (filter) => {
        const deadline = window.deadline();
        try {
            const library = open(), waiting = listWaiting(library, filter);
            if (waiting.length === 0)
                return answer({ pictures: [], body: { success: true, decided: [], waiting: 0, next: "Nothing here waits for a decision." } });
            const { decided, skipped, stopped, at } = await decideWaiting(library, window, waiting, deadline, openDelivery(library, loadProfile()));
            if (decided.length === 0 && at === null)
                throw skipped[0].why;
            const left = waiting.length - decided.length - skipped.length;
            return answer({ pictures: [], body: {
                    success: true, decided: decided.map(describeDecision), waiting: left, ...(at ? { onScreen: nameWaiting(at) } : {}),
                    ...(skipped.length ? { skipped: skipped.map(({ what, why }) => ({ item: nameWaiting(what), code: why.code, error: why.message })) } : {}),
                    next: left === 0 ? "Nothing else waits. Look at the comments before drawing again." : stopped === "later" ? "The user closed the window without deciding. Do not open it again until they ask."
                        : stopped === "open" ? "The window is still open in Aseprite. Tell the user, and call again to hear the answer." : stopped === "waiting" ? "Another request is on the screen. Call again later." : "Call again to go on with the next one.",
                } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_expect", "Files the pieces that the project needs, so that the work can go on after a cut and be shared by several agents. Each one is only a name and a subject. Sending the same list again adds what is missing and changes nothing else.", { pieces: z.array(z.object({ assetId: nameSchema, ...subject, note: z.string().max(600).optional().describe("What to know before drawing it") }).strict()).min(1).max(500) }, async ({ pieces }) => {
        try {
            const profile = loadProfile();
            // Before drawing there are only names to compare.
            const names = profile && { ...profile, types: profile.types && Object.fromEntries(Object.keys(profile.types).map((type) => [type, { directions: [], anchors: [] }])) };
            const outside = names ? pieces.flatMap(({ assetId, note: _, ...about }) => checkAgainstProfile(names, { assetId, subject: about, width: 0, height: 0, frames: [], tags: [] }).map((one) => ({ assetId, says: describeDeviation(one) }))) : [];
            const library = open(), delivery = openDelivery(library, profile);
            for (const { assetId, note: _, ...about } of pieces)
                delivery?.plan(assetId, about);
            const result = await new ArtProduction(library).expect(pieces.map(({ assetId, note, ...about }) => ({ assetId, note, subject: about })));
            return answer({ pictures: [], body: { success: true, ...result, ...(outside.length ? { outsideProfile: outside.slice(0, 50), moreOutsideProfile: Math.max(0, outside.length - 50) || undefined } : {}) } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_take_next", "Gives you the next piece to draw and marks it as yours, so that nobody else draws it. If you had taken one and did not submit it, gives that one again: after a cut, call this first. The piece leaves your hands when library_submit freezes its version. One that was refused comes back with the reason.", {
        worker: nameSchema.describe("Your name. It is the same after a restart, and another agent at work has another one"),
        assetId: nameSchema.optional().describe("This piece, instead of the next one"),
        ...subject,
        setAside: z.object({ assetId: nameSchema, why: z.string().min(1).max(600) }).strict().optional().describe("A piece that cannot be made now. It stops coming, until somebody asks for it by name"),
    }, async ({ worker, setAside, ...filter }) => {
        try {
            const production = new ArtProduction(open());
            if (setAside)
                production.setAside(worker, setAside.assetId, setAside.why);
            const taken = production.take(worker, filter);
            return answer({ pictures: [], body: taken
                    ? { success: true, piece: taken.entry, resumed: taken.resumed, next: `Call library_query about it, draw it, and send it with library_submit under this assetId and subject.${taken.resumed ? " You had already taken it: look for a file that you were working on." : ""}` }
                    : { success: true, piece: null, next: "Nothing is free. See library_progress." } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_progress", "How far the expected pieces are: how many are expected, in progress, submitted, returned, approved or set aside, in all and by entity. With 'state' or a subject, lists them. Read from the files each time.", { state: z.enum(PRODUCTION_STATES).optional(), ...subject, offset: z.number().int().min(0).optional().default(0) }, async ({ state, offset, ...about }) => {
        try {
            const problems = [], fields = Object.entries(about).filter(([, value]) => value !== undefined);
            const some = new ArtProduction(open()).list(problems).filter((entry) => (state === undefined || entry.state === state) && fields.every(([field, value]) => entry.subject[field] === value));
            const { total, entities, finished } = countProduction(some), listed = state !== undefined || fields.length > 0;
            return answer({ pictures: [], body: {
                    pieces: some.length, total, finishedEntities: finished, ...(listed ? { list: some.slice(offset, offset + 50), more: Math.max(0, some.length - offset - 50) || undefined } : { openEntities: entities.slice(offset, offset + 50), more: Math.max(0, entities.length - offset - 50) || undefined }),
                    ...(problems.length ? { problems: problems.slice(0, 20) } : {}),
                } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_verify", "Compares every file of the library with its card and lists what was edited, is missing or clashes. With a project profile, also compares the versions in force and the ones that wait with it. Changes nothing.", {}, async () => {
        try {
            const library = open(), { checked, problems } = await library.verify(), profile = loadProfile();
            const delivery = openDelivery(library, profile);
            if (delivery)
                problems.push(...projectProblems(library, delivery));
            const outside = profile ? versionsInUse(library).flatMap((entry) => {
                const { assetId, subject, markers, frames: { width, height, tags, count } } = entry.card;
                const deviations = checkAgainstProfile(profile, { assetId, subject, width, height, frames: library.readFrames(entry), tags: tags.map(({ name, from, to, repeats }) => ({ name, from, to, loops: repeats === 0 })),
                    anchors: (markers?.anchors ?? []).map(({ name, positions }) => ({ name, positions: readPositions(positions, count) })), events: markers?.events ?? [] });
                return deviations.length ? [{ item: `${assetId} v${entry.version}`, state: entry.state, deviations: deviations.map(describeDeviation) }] : [];
            }) : null;
            return answer({ pictures: [], body: {
                    ok: problems.length === 0 && !outside?.length, checked, problems: problems.slice(0, 50), more: Math.max(0, problems.length - 50) || undefined,
                    ...(outside ? { outsideProfile: outside.slice(0, 50), moreOutsideProfile: Math.max(0, outside.length - 50) || undefined } : {}),
                } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_repair", "Rebuilds the index, makes missing official copies again from the approved versions, also in the project folder of the profile, and clears writes that were cut more than ten minutes ago. Never deletes a version and never writes over a copy that somebody edited.", {}, async () => {
        try {
            const library = open(), { checked, problems, repaired } = await library.verify({ repair: true }), delivery = openDelivery(library, loadProfile());
            if (delivery)
                for (const item of library.scan().items) {
                    if (!["missing", "outdated"].includes(copyState(delivery, item).state))
                        continue;
                    await delivery.deliver(item.assetId);
                    repaired.push(`project files of ${item.assetId}`);
                }
            if (delivery)
                problems.push(...projectProblems(library, delivery));
            return answer({ pictures: [], body: { ok: problems.length === 0, checked, repaired, problems: problems.slice(0, 50) } });
        }
        catch (error) {
            return failure(error);
        }
    });
}
//# sourceMappingURL=library.js.map