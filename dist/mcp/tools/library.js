import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { shownAnyway } from "../../approval/labels.js";
import { decodePngBase64Sync, decodePngBufferSync, encodeRgbaToPngBase64 } from "../../image/png.js";
import { captureActiveSprite, measureCapture } from "../../library/capture.js";
import { decideWaiting, listWaiting, nameWaiting, tryToDeliver } from "../../library/decisions.js";
import { ProjectDelivery } from "../../library/delivery.js";
import { ArtLibrary, describeApproval } from "../../library/library.js";
import { ArtProduction, countProduction, PRODUCTION_STATES } from "../../library/production.js";
import { ArtLessons, bestCorrection, describeCorrection, goesOn, isGoodExample, isNo } from "../../library/lessons.js";
import { addReviewGap, questionsOfGaps } from "../../library/reviewGaps.js";
import { missingLook, openPoints, openWhenApproved } from "../../library/openPoints.js";
import { LibraryError, loadLibraryConfig, nameSchema, resolveLibraryRoot } from "../../library/libraryConfig.js";
import { FEEDBACK_ASPECTS, limitSchema, VERDICTS } from "../../library/cards.js";
import { LibraryQuery, quote as inOneLine } from "../../library/query.js";
import { getAllowedRoots, isPathWithinRoots, resolveProjectRoot, validateReferencePath } from "../../security/fileAccess.js";
import { checkAgainstProfile, describeDeviation } from "../../project-profile/check.js";
import { loadProfile } from "../../project-profile/profile.js";
import { readPositions, writePositions } from "../../export/anchors.js";
import { checkSprite } from "../projectProfile.js";
import { eventsOf } from "../animationSelection.js";
import { frameEvent } from "../parameters.js";
import { summarizeReviews } from "../artReviews.js";
import { isPlaceIn, isVersionOf, paintedRegion, pixelsAt } from "../pointedOut.js";
import { MOST_ROUNDS, notLookedAgain, outsideReviewOf, shownFrames, stillThere, tellOutside } from "../refinement.js";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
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
const seenBefore = z.object({ at: z.string().datetime().describe("As 2026-01-31T12:00:00Z"), in: z.string().min(1).max(300).describe("Link or number of the message") }).strict().optional();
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
            ...(state === "none" || state === "ok" ? [] : [{ code: `project_${state}`, path: where, detail: detail ?? details[state] ?? "" }]),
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
/** Why a version does not go to the person yet, or null. The rounds count from the last thing that they said about it. */
function notReady(library, what, feedback) {
    if (what.kind !== "version" || what.item.trial)
        return null;
    const { item, entry } = what, card = entry.card, { outsideReview: look } = card, name = nameWaiting(what), { type, entity } = card.subject;
    const heard = Math.max(0, ...item.versions.flatMap(({ decision }) => decision ? [Date.parse(decision.decidedAt)] : []), ...feedback.filter((one) => one.target !== "method" && one.target !== "style" && (one.item ? one.item.assetId === item.assetId : one.subject.entity !== undefined && one.subject.entity === entity && one.subject.type === type)).map(({ addedAt }) => Date.parse(addedAt)));
    const leaves = ({ selfReview, outsideReview }) => (selfReview?.toFix.length ?? 0) + (selfReview?.takenBack.length ?? 0) + (outsideReview?.toFix.length ?? 0);
    const enough = item.versions.filter(({ card }) => card && Date.parse(card.createdAt) > heard && leaves(card) > 0).length >= MOST_ROUNDS;
    // After enough rounds, what is still to fix is told. That somebody else looked is still asked for.
    const held = [...(enough ? [] : openPoints(card)), ...(library.config.outsideReview === "required" && !(look?.satisfactory && (enough || look.missing.length === 0)) ? [missingLook(card)] : [])];
    if (held.length === 0)
        return null;
    return { causes: held.map(({ cause }) => cause), why: new LibraryError(held.every(({ cause }) => cause === "no_outside_look") ? "NEEDS_OUTSIDE_REVIEW" : "STILL_TO_FIX", `${name}: ${held.map(({ what: open, todo }) => `${open} ${todo}`.trim()).join(" Also, ")} Then submit it again. If the user asked to see it as it is, say so in asIs.`) };
}
function describeDecision({ what, answer: { decision, feedback, reason }, publication, projectCopy }) {
    return {
        item: nameWaiting(what), decision: what.kind === "version" ? decision : decision !== "approved" ? "refused" : what.kind === "standard" ? "confirmed" : "approved",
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
export function registerLibraryTools(server, dispatcher, window, reviews, inUse, configuredRoot = process.env.ASEPRITE_LIBRARY_ROOT) {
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
    if (inUse)
        inUse.source = {
            count: () => open().scan().lessons.filter(({ state }) => state === "open").length,
            compare: (id, asked) => {
                try {
                    const library = open(), { lessons } = library.scan(), entry = lessons.find((lesson) => lesson.id === id && lesson.state === "open");
                    return entry && !goesOn(lessons, entry, asked) ? new LibraryQuery(library).compare(entry) : null;
                }
                catch {
                    return null;
                }
            },
            pointedOut: (image) => {
                try {
                    const library = open(), { lessons, feedback, items } = library.scan(), art = new ArtLessons(library), painted = paintedRegion([image]);
                    /** They saw this place as it is, in a version of this drawing that they approved after criticizing it. */
                    const accepted = (region, saidAt) => items.some(({ trial, current }) => !trial && current?.card && Date.parse(current.approval.at) > Date.parse(saidAt)
                        && current.card.frames.width === image.width && current.card.frames.height === image.height && !library.inspectVersion(current) && library.readFrames(current).some((frame) => isVersionOf(image, frame) && pixelsAt(frame, region) === pixelsAt(image, region)));
                    return lessons.filter(({ state }) => state === "open").flatMap((entry) => {
                        // The agent may read a criticism again and mark another place. Only the person ends the one before.
                        const chain = [entry, ...art.replacedBy(entry)], best = bestCorrection(entry);
                        if (best && isGoodExample(best.state))
                            return [];
                        return chain.flatMap((one) => {
                            const { region } = one.card.picture;
                            if (!region || !painted || !isPlaceIn(region, painted) || art.inspect(one) || !isVersionOf(image, art.picture(one)))
                                return [];
                            if (accepted(region, one.card.from.map((id) => feedback.find((said) => said.id === id)?.card.saidAt ?? one.card.addedAt).sort().at(-1)))
                                return [];
                            return [{ lesson: entry.id, quoted: inOneLine(one.card.excerpt ?? feedback.find(({ id }) => id === one.card.from[0])?.card.quote ?? "", 300) ?? "", region }];
                        });
                    });
                }
                catch {
                    return [];
                }
            },
            questions: () => { try {
                return questionsOfGaps(open());
            }
            catch {
                return [];
            } },
            missed: async (gap) => { try {
                return await addReviewGap(open(), gap);
            }
            catch {
                return false;
            } },
        };
    /** The art of a lesson: a file, or a frame of the sprite that is open. Always at its real size. */
    const lessonPicture = async ({ filePath, frameNumber, region }) => {
        const [x, y, width, height] = region ?? [], where = region ? { region: { x, y, width, height } } : {};
        if (!filePath)
            return { image: decodeBridgeCanvas(await dispatcher.send("get_canvas", { frameNumber })), ...where };
        if (frameNumber !== undefined)
            throw new LibraryError("BAD_IMAGE", "frameNumber is of the open sprite. Leave it out with filePath.");
        const roots = getAllowedRoots(), file = validateReferencePath(filePath, roots, true, resolveProjectRoot(undefined, roots));
        if (path.extname(file).toLowerCase() !== ".png")
            throw new LibraryError("BAD_IMAGE", "Give a PNG, which keeps every pixel as it was.");
        if (fs.statSync(file).size > MAX_REFERENCE_BYTES)
            throw new LibraryError("TOO_LARGE", `The file is larger than ${MAX_REFERENCE_BYTES / 1024 / 1024} MB.`);
        const bytes = fs.readFileSync(file), size = pngSize(bytes);
        if (size.width * size.height > MAX_REFERENCE_PIXELS)
            throw new LibraryError("TOO_LARGE", `The image has ${size.width}x${size.height} pixels.`);
        return { image: decodePngBufferSync(bytes), ...where };
    };
    server.tool("library_query", "Look here before drawing. Approved art comes first, on a numbered sheet: what is close to your drawing, and a little of other kinds, for its look and not its shape. Then why versions were refused, the rules a person confirmed, and problems they pointed out in earlier drawings. habitsNotRules is only what approved art has in common. mode 'detail' enlarges one or two entries, and 'history' tells every version of an item. Outside references come with includeExternal, always apart.", {
        mode: z.enum(["browse", "detail", "history"]).optional().default("browse"),
        assetId: nameSchema.optional().describe("Item to draw, or the one whose history you want"),
        ...subject,
        tags: z.array(nameSchema).max(8).optional().describe("Tags of outside references"),
        traits: z.array(nameSchema).max(12).optional().describe("What your drawing has, such as joint, grip or dark-background, to find problems of other drawings"),
        ids: z.array(nameSchema).min(1).max(2).optional().describe("Entries to enlarge in mode 'detail'"),
        version: z.number().int().positive().optional().describe("Version for mode 'detail'. Default: the one in force"),
        includeExternal: z.boolean().optional().default(false),
        limit: z.number().int().min(1).max(12).optional().default(12),
    }, async ({ mode, ids, version, includeExternal, limit, assetId, tags, traits, ...about }) => {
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
            const found = query.browse({ assetId, tags, traits, ...about }, { limit, external: includeExternal }), quotes = found.body.lessons;
            // A search for outside pictures alone is not about a drawing that will be made.
            if (traits || assetId || Object.values(about).some((value) => value !== undefined))
                inUse?.found((found.lessons ?? []).map(({ id, card }) => ({ id, aspects: card.aspects, quoted: quotes?.find((one) => one.id === id)?.quoted ?? "", lookFor: inOneLine(card.lookFor, 300) })), { assetId, ...about });
            return answer(found);
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_add_reference", "Files an image from outside as a reference, with its origin and license. It starts as 'license not confirmed', only for consulting, stays apart from the originals, and never becomes approved art. Only a person confirms a license, in the card file.", {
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
    server.tool("library_submit", "Freezes the active sprite as a new version that waits for a person to decide. Stores the document, its frames, what the server measured and, apart, your opinion. It approves nothing, and the version never changes: corrections are a new version.", {
        assetId: nameSchema,
        ...subject,
        consulted: z.array(z.object({ id: nameSchema.describe("The id of a reference, or the assetId of an original"), version: z.number().int().positive().optional().describe("Only for an original, which needs it") })).max(64).optional().describe("References and versions you looked at"),
        opinion: z.string().max(4000).optional().describe("Strengths, doubts, what changed. It is shown as the opinion of the agent"),
        trial: z.boolean().optional().default(false).describe("Test piece, kept apart and never sent to the official folder"),
        events: z.array(frameEvent()).max(256).optional().describe("What the game does on a frame, such as a step, besides the ones that the tags have. They go with the art"),
    }, async ({ assetId, consulted, opinion, trial, events: added, ...about }) => {
        try {
            const library = open();
            if (!isPathWithinRoots(library.root, getAllowedRoots()))
                throw new LibraryError("LIBRARY_CONFIG", "The editor can only write in allowed folders. Add the library folder to ASEPRITE_ALLOWED_PATHS.");
            const profile = loadProfile();
            // Now, because an approved version cannot change its subject.
            if (!trial)
                openDelivery(library, profile)?.plan(assetId, about);
            const capture = await captureActiveSprite(dispatcher, library.root);
            const events = eventsOf(capture.inspection.tags, added);
            const outsideProfile = profile && await checkSprite(dispatcher, profile, { inspection: capture.inspection, frames: capture.frames, anchors: capture.anchors, events, assetId, subject: about });
            const measured = { ...await measureCapture(capture), ...(outsideProfile ? { outsideProfile: outsideProfile.map(({ rule, message, frames, count }) => ({ rule, message, ...(frames ? { frames } : {}), ...(count ? { count } : {}) })) } : {}) };
            const hashes = capture.frames.map(hashPixels), shown = hashes.map((hash, index) => ({ frameNumber: index + 1, hash })), look = reviews && outsideReviewOf(reviews, shown), again = reviews ? notLookedAgain(reviews, shown) : [];
            const selfReview = reviews && summarizeReviews(reviews.art, hashes);
            const outsideReview = look ? tellOutside(look) : null, there = reviews ? stillThere(reviews, shownFrames(capture.frames.map((image, index) => ({ frameNumber: index + 1, image })), inUse)).slice(0, 24) : [];
            const { version, card } = await library.submit({
                outsideReview, pointedOut: there.length ? there : undefined,
                selfReview: selfReview && { ...selfReview, notLookedAgain: again, toFix: selfReview.toFix.slice(0, 64), takenBack: selfReview.takenBack.slice(0, 64), limits: selfReview.limits.slice(0, 64), doubtsSetAside: selfReview.doubtsSetAside.slice(0, 64) },
                assetId, subject: about, trial, consulted, measured, markers: { anchors: capture.anchors.map(({ name, positions }) => ({ name, positions: writePositions(positions) })), events }, agentOpinion: opinion ?? null,
                frames: capture.frames, durationsMs: capture.durationsMs, tags: capture.tags, artFile: { extension: ".aseprite", bytes: capture.document },
            });
            const contents = library.scan(), frozen = library.findItem(contents, assetId, trial), unready = library.config.chatApprovals ? notReady(library, { kind: "version", item: frozen, entry: frozen.versions.find((one) => one.version === version) }, contents.feedback.map(({ card: said }) => said)) : null;
            const forgotten = trial ? [] : library.config.alwaysConsult.filter((id) => !consulted?.some((one) => one.id === id));
            return answer({ pictures: [], body: { success: true, assetId, version, state: "candidate", basedOn: card.basedOn, trial, artHash: card.artHash, measured: card.measured,
                    ...(forgotten.length ? { notConsulted: `This project asks to look at these before every drawing, and you did not name them: ${forgotten.join(", ")}.` } : {}),
                    ...(selfReview && selfReview.reviewed < selfReview.frames ? { notReviewed: `You did not look at ${selfReview.frames - selfReview.reviewed} of ${selfReview.frames} frame(s) aspect by aspect with review_artwork. ${library.config.chatApprovals ? "Tell the person." : "The person sees that."}` } : {}),
                    ...(selfReview?.toFix.length ? { stillToFix: selfReview.toFix.length } : {}), ...(unready ? { notReadyForThem: unready.why.message } : {}),
                    next: library.config.chatApprovals && !trial
                        ? `${unready ? "It is not ready for the person yet. If you show it anyway, tell them each of those things, because in a chat nothing here does. " : ""}Show them this very version, and file what they decide with library_record_feedback, 'item' and 'verdict'. Until then it is not approved and is not an example to follow.`
                        : "A person decides, in the window that library_request_decision opens. Until then this version is not approved and is not an example to follow." } });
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
        source: z.string().min(1).max(300).describe("The document and section, what the person said, or the pieces that show it"),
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
    server.tool("library_record_feedback", "Files what the person said about finished art, the way of painting it, the style of outside references or the correction of a lesson, so that it is seen before the next drawing. Keep them apart: pleasing work in progress is not approved art, nor is a style they like. Only 'verdict' decides, and a rule for the future goes to library_propose_standard.", {
        id: nameSchema.describe("Short name for it"),
        target: z.enum(["method", "art", "style", "lesson"]).describe("The way of painting, the finished art, the look of references they like, or a lesson"),
        keepMethod: z.boolean().optional().describe("Only for a method: whether they want to go on this way"),
        referenceTags: z.array(nameSchema).min(1).max(8).optional().describe("Only for a style: tags of the references that show it"),
        lesson: z.object({ id: nameSchema.describe("Its id"), correction: z.number().int().positive().optional().describe("The one that they saw") }).strict().optional().describe("Only for a lesson"),
        verdict: z.enum(VERDICTS).optional().describe("Of a lesson, or of art with its version, only in so many words. 'changes': not as it is. Praise and choosing one are 'better'. 'withdrawn': a criticism is no longer worth"),
        saidIn: z.string().min(1).max(300).optional().describe("Link or number of their message, where others can read it. Needed by 'approved' and 'withdrawn'"),
        shown: seenBefore.describe("When and where they saw this very art, if before it was submitted"),
        points: z.array(z.object({ aspect: z.enum(FEEDBACK_ASPECTS).describe("What it is about"), text: z.string().min(1).max(300).describe("In general words, useful for other drawings too") }).strict()).min(1).max(12).describe("What to keep or to do better"),
        quote: z.string().min(1).max(2000).describe("Their own words"),
        saidAt: z.string().datetime().describe("When they said it, as 2026-01-31T12:00:00Z"),
        item: z.object({ assetId: nameSchema, version: z.number().int().positive().optional().describe("The one that they saw") }).strict().optional().describe("The art in the library that it is about"),
        ...subject,
    }, async ({ id, target, keepMethod, referenceTags, lesson, verdict, saidIn, shown, points, quote, saidAt, item, ...about }) => {
        try {
            const library = open();
            // Before it is filed: a mistake in the profile of the project must not make a no look like one that was not heard.
            let delivery = null, noProfile = null;
            if (target === "art" && verdict)
                try {
                    delivery = openDelivery(library, loadProfile());
                }
                catch (error) {
                    noProfile = error instanceof Error ? error.message : String(error);
                }
            const { card, publication } = await library.addFeedback({ id, target, keepMethod, referenceTags, lesson, verdict, saidIn, shown, points, quote, saidAt, item, subject: about });
            if (target === "art" || target === "lesson")
                reviews?.personAnswered();
            if (lesson) {
                const correction = library.scan().lessons.find((entry) => entry.id === lesson.id).corrections.find(({ number }) => number === lesson.correction);
                return answer({ pictures: [], body: { success: true, id: card.id, lesson: lesson.id, ...(correction ? { correction: correction.number, now: describeCorrection(correction) } : { now: "withdrawn: library_query does not bring it any more, and marks it in their words when these say other things too" }),
                        ...(correction && isNo(verdict) && !isNo(correction.state) ? { changedNothing: "They approved it after the time of this, so the approval stands. If this came later, file it again with its exact time." } : {}),
                        next: "Tell the person what you filed, with their words, so that they can correct it. It is your report, not their press, and says nothing of the piece itself." } });
            }
            if (target === "art" && verdict) {
                const piece = library.findItem(library.scan(), item.assetId), entry = piece.versions.find(({ version }) => version === item.version), approved = entry.approval !== null && piece.current === entry;
                const others = verdict !== "approved" ? [] : library.scan().feedback.filter(({ card: said }) => said.id !== card.id && said.target === "art" && said.verdict === "approved" && said.saidIn === card.saidIn && said.item.assetId !== item.assetId).map(({ card: said }) => said.item.assetId);
                const open = verdict === "approved" ? openWhenApproved(entry.card, library.config.outsideReview === "required") : undefined;
                return answer({ pictures: [], body: { success: true, id: card.id, item: `${piece.assetId} v${entry.version}`, state: entry.state, ...(entry.approval ? { approval: describeApproval(entry), inForce: piece.current?.version } : {}),
                        ...(publication ? { officialCopy: publication.state, ...(publication.detail ? { detail: publication.detail } : {}) } : {}), ...(delivery && (approved || isNo(verdict)) ? { projectCopy: approved ? await tryToDeliver(delivery, piece.assetId) : copyState(delivery, piece) } : {}),
                        ...(noProfile && verdict !== "better" ? { projectCopy: { state: "failed", files: [], detail: `What they said is filed. The files of the project were not looked at: ${noProfile} library_repair sends what is missing later.` } } : {}),
                        ...(open ? { leftOpen: open, aboutLeftOpen: "The server did not show them any of this. Tell them now, unless you did before they answered." } : {}),
                        ...(others.length ? { sameMessage: `The same message already approved ${[...new Set(others)].join(", ")}. Take it for this one too only if their words name it.` } : {}),
                        next: `Tell the person what you filed, with their words, so that they can correct it.${verdict === "approved" && !entry.approval ? library.config.chatApprovals ? " Something that they said later stands." : ` This library asks for their press: ${entry.state === "candidate" ? "" : "submit the same art again, and then "}library_request_decision.` : ""}` } });
            }
            return answer({ pictures: [], body: { success: true, id: card.id, target: card.target, about: card.subject, next: "library_query shows it before drawings of this subject. The state of the art did not change." } });
        }
        catch (error) {
            return failure(error);
        }
    });
    const picture = z.object({
        filePath: z.string().min(1).optional().describe("PNG at its real size, inside an allowed folder. Default: the open sprite"),
        frameNumber: z.number().int().positive().optional().describe("Of the open sprite. Default: the active one"),
        region: z.array(z.number().int().min(0)).length(4).optional().describe("Where the problem is: [x, y, width, height]"),
    }).strict();
    server.tool("library_record_lesson", "Files what you learned from art that the person criticized: the picture, where the problem is, your diagnosis and a principle for other drawings. First file their words with library_record_feedback. library_query brings it before drawings that have something in common, and review_artwork asks about it. It guides and never blocks: say what has to convince, not which shape to use.", {
        id: nameSchema.describe("Short name for it"),
        from: z.array(nameSchema).min(1).max(4).describe("The feedback with their words"),
        excerpt: z.string().min(1).max(600).optional().describe("The part of the first one that is about this, copied as it is"),
        aspects: z.array(z.enum(FEEDBACK_ASPECTS)).min(1).max(4).describe("What it is about"),
        traits: z.array(nameSchema).min(1).max(12).describe("What the problem is about, in words that other drawings share, such as joint or dark-background"),
        anyDrawing: z.boolean().optional().default(false).describe("It can happen in any drawing"),
        diagnosis: z.string().min(1).max(600).describe("Why it does not convince, in what the picture shows"),
        principle: z.string().min(1).max(300).describe("What has to convince in other drawings, without a fixed shape, color or size"),
        lookFor: z.string().min(1).max(300).describe("A question that shows whether the problem is back"),
        picture: picture.describe("The art that was criticized"),
        over: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().describe("Color to put behind, when the problem only shows over it"),
        replaces: nameSchema.optional().describe("An earlier lesson that read the same criticism worse"),
        ...subject,
    }, async ({ id, from, excerpt, aspects, traits, anyDrawing, diagnosis, principle, lookFor, picture: shown, over, replaces, ...about }) => {
        try {
            const { card } = await new ArtLessons(open()).add({ id, from, excerpt, aspects, traits, anyDrawing, diagnosis, principle, lookFor, over, replaces, subject: about, picture: await lessonPicture(shown) });
            return answer({ pictures: [], body: { success: true, id: card.id, about: card.subject, traits: card.traits, next: `After you correct it, file the result with library_record_correction. Nothing here is approved.${card.picture.region ? "" : " You did not mark where the problem is, so nothing will ask about that place in the next versions of this drawing: file it again under another id, with 'region' and 'replaces'."}` } });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_record_correction", "Files a corrected drawing beside the criticized one of a lesson. It waits for the person: only what they say or press makes it a good example, never your opinion. Then show it to them and ask.", {
        lesson: nameSchema.describe("Its id"),
        change: z.string().min(1).max(600).describe("What you changed, and what it solves"),
        picture: picture.describe("The corrected art"),
        shown: seenBefore.describe("Only when the person already saw this picture: when, and where"),
    }, async ({ lesson, change, picture: corrected, shown }) => {
        try {
            const library = open(), entry = await new ArtLessons(library).addCorrection({ lesson, change, shown, picture: await lessonPicture(corrected) }), compared = new LibraryQuery(library).compare(library.scan().lessons.find(({ id }) => id === lesson));
            return answer({
                pictures: compared ? [{ type: "image", data: encodeRgbaToPngBase64(compared.image.data, compared.image.width, compared.image.height).base64, mimeType: "image/png" }] : [],
                body: { success: true, lesson, correction: entry.number, now: describeCorrection(entry), ...(compared ? { panels: compared.panels } : {}),
                    next: `Show it to the person. library_request_decision opens it in Aseprite for them to press.${library.config.chatApprovals ? " When they answer in a chat, file their words with library_record_feedback, target 'lesson'." : ""}` },
            });
        }
        catch (error) {
            return failure(error);
        }
    });
    server.tool("library_request_decision", "Shows the user in Aseprite what waits for them in the library, one after the other: new versions, moving beside the one in force, proposed rules and corrections of lessons. Only their press decides. Without fields it goes through everything that waits. Call it again while 'waiting' is not zero, unless they closed a window: then wait until they ask.", {
        assetId: nameSchema.optional(),
        version: z.number().int().positive().optional().describe("With assetId. Default: the newest one that waits"),
        standardId: nameSchema.optional().describe("A proposed rule"),
        lessonId: nameSchema.optional().describe("A lesson, for its last correction"),
        ...subject,
        trial: z.boolean().optional().default(false).describe("Test pieces instead of the real ones"),
        asIs: z.string().min(10).max(300).optional().describe("Why a held version goes anyway, such as that the user asked to see it. They read this, and what held it"),
    }, async ({ asIs, ...filter }) => {
        const deadline = window.deadline();
        try {
            const library = open(), all = listWaiting(library, filter), feedback = library.scan().feedback.flatMap(({ card }) => card ?? []);
            const held = new Map(all.flatMap((what) => { const why = notReady(library, what, feedback); return why ? [[what, why]] : []; })), waiting = asIs ? all : all.filter((what) => !held.has(what));
            if (waiting.length === 0 && held.size)
                throw [...held.values()][0].why;
            if (waiting.length === 0)
                return answer({ pictures: [], body: { success: true, decided: [], waiting: 0, next: "Nothing here waits for a decision." } });
            const { decided, skipped, stopped, at } = await decideWaiting(library, window, waiting, deadline, openDelivery(library, loadProfile()), (what) => { const why = held.get(what); return why && asIs ? shownAnyway(why.causes, asIs) : null; });
            if (!asIs)
                skipped.push(...[...held].map(([what, { why }]) => ({ what, why })));
            if (decided.some(({ what }) => what.kind === "version"))
                reviews?.personAnswered();
            if (decided.length === 0 && at === null)
                throw skipped[0].why;
            const left = all.length - decided.length - skipped.length;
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
    server.tool("library_expect", "Files the pieces that the project needs, so that several agents can share the work and go on after a cut. Each one is only a name and a subject. Sending the same list again adds what is missing and changes nothing else.", { pieces: z.array(z.object({ assetId: nameSchema, ...subject, note: z.string().max(600).optional().describe("What to know before it") }).strict()).min(1).max(500) }, async ({ pieces }) => {
        try {
            const profile = loadProfile();
            // Before drawing there are only names to compare.
            const names = profile && { ...profile, types: profile.types && Object.fromEntries(Object.keys(profile.types).map((type) => [type, { directions: [], anchors: [], tiles: false }])) };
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
    server.tool("library_take_next", "Gives you the next piece to draw and marks it as yours. If you had taken one and did not submit it, gives that one again: after a cut, call this first. The piece leaves your hands when library_submit freezes its version. One that was refused comes back with the reason.", {
        worker: nameSchema.describe("Your name, the same after a restart and unlike that of any other agent"),
        assetId: nameSchema.optional().describe("This piece, instead of the next one"),
        ...subject,
        setAside: z.object({ assetId: nameSchema, why: z.string().min(1).max(600) }).strict().optional().describe("A piece that cannot be made now. It stops coming until asked for by name"),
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
    server.tool("library_verify", "Compares every file of the library with its card and lists what was edited, is missing or clashes. Also compares the versions in force and the ones that wait with the project profile. Changes nothing.", {}, async () => {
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
    server.tool("library_repair", "Rebuilds the index, makes missing official copies again from the approved versions, also in the project folder, and clears writes that were cut more than ten minutes ago. Never deletes a version or writes over a copy that somebody edited.", {}, async () => {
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