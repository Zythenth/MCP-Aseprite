import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
import { joinRegions } from "../../image/evidence.js";
import { parseHexColor } from "../../image/pixelArt.js";
import { hashPixels } from "../../image/pixelHash.js";
import { encodeRgbaToPngBase64 } from "../../image/png.js";
import { REVIEW_GROUNDS, reviewPictures } from "../../image/reviewPictures.js";
import { getAllowedRoots, resolveProjectPath, resolveProjectRoot, validateDirectoryPath } from "../../security/fileAccess.js";
import { ArtReviewFolder, findingInput, KNEW, PICTURES, REVIEW_ASPECTS } from "../independentReview.js";
import { nobodyLooked } from "../lessonsInUse.js";
import { paintedRegion, placesToShow } from "../pointedOut.js";
import { heldBack, shownFrames, StillToFix } from "../refinement.js";
import { bridgeToolError, bridgeToolResult } from "./common.js";
const MAX_FRAMES = 4;
/** The folder is made here, inside an allowed one that exists. */
function newFolder(wanted) {
    const roots = getAllowedRoots(), root = resolveProjectRoot(undefined, roots);
    if (wanted !== undefined) {
        const full = resolveProjectPath(wanted, roots, root);
        return path.join(validateDirectoryPath(path.dirname(full), roots, true, root), path.basename(full));
    }
    // The name of the file can say what was corrected, and the reviewer reads this path.
    const parent = path.join(root, "art-reviews");
    fs.mkdirSync(parent, { recursive: true });
    const inside = validateDirectoryPath(parent, roots, true, root);
    for (let number = 1;; number++) {
        const folder = path.join(inside, `look-${number}`);
        if (!fs.existsSync(folder))
            return folder;
    }
}
const oldFolder = (folder) => { const roots = getAllowedRoots(); return validateDirectoryPath(folder, roots, true, resolveProjectRoot(undefined, roots)); };
const boxOf = ([x, y, width, height]) => ({ x, y, width, height });
function paintedIn(images) {
    const painted = paintedRegion(images);
    if (!painted)
        throw new Error("There is nothing drawn to look at.");
    return painted;
}
const apart = (a, b) => a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height;
export function registerIndependentReviewTools(server, dispatcher, reviews, lessons) {
    server.tool("prepare_art_review", "Makes a folder for somebody else to look at finished art: only pictures, at real size, enlarged and as a shape, over several grounds, with no word of yours. First answer review_artwork: what you still see as weak is sealed apart, to be compared after their first look.", {
        parts: z.array(z.array(z.number().int().min(0)).length(4)).min(1).max(4).describe("[x, y, width, height] of what you made or corrected. Each is shown from close"),
        asked: z.array(z.string().trim().min(5).max(400)).min(1).max(12).describe("What the user asked for in this drawing, one thing in each, in their words. The reviewer gets it after the first look"),
        frameNumbers: z.array(z.number().int().positive()).min(1).max(MAX_FRAMES).optional().describe("Default: the active one"),
        grounds: z.array(z.string()).min(2).max(4).optional().describe("Colors that it will be seen over, as #RRGGBB, from light to dark"),
        folder: z.string().max(1000).optional().describe("New folder. Default: one in art-reviews"),
    }, async ({ parts, asked, frameNumbers, grounds, folder }) => {
        try {
            const canvases = [];
            for (const frameNumber of frameNumbers ? [...new Set(frameNumbers)] : [undefined])
                canvases.push(await dispatcher.send("get_canvas", { frameNumber }));
            if (canvases.some(({ revision }) => revision !== canvases[0].revision))
                throw new Error("The sprite changed while it was read. Try again.");
            const frames = canvases.map((canvas) => ({ frameNumber: canvas.frameNumber, image: decodeBridgeCanvas(canvas) })), [{ image: { width, height } }] = frames, hashes = frames.map(({ image }) => hashPixels(image));
            const unseen = frames.filter((_, index) => !reviews.art.of(hashes[index]));
            if (unseen.length)
                throw new Error(`Look at it yourself first: call review_artwork and answer it for frame ${unseen.map(({ frameNumber }) => frameNumber).join(", ")}, as it is now.`);
            const held = heldBack(reviews, shownFrames(frames), { alone: true }), unknown = lessons?.neverLookedUp() ?? 0;
            if (held)
                throw new StillToFix(`Nobody else is asked to find what is known. ${held.message}`);
            if (unknown)
                throw new Error(nobodyLooked(unknown));
            const outside = parts.find(([x, y, across, down]) => across < 1 || down < 1 || x + across > width || y + down > height);
            if (outside)
                throw new Error(`The part ${outside.join(",")} is outside the drawing, which has ${width}x${height} pixels.`);
            const painted = paintedIn(frames.map(({ image }) => image)), shown = parts.map(boxOf), { interventions = [] } = await dispatcher.send("get_painting_log", { limit: 500 }).catch(() => ({}));
            const elsewhere = interventions.filter((one) => one.bounds && !one.undone && frames.some(({ frameNumber }) => frameNumber === one.frameNumber) && shown.every((part) => apart(part, one.bounds))).map(({ bounds }) => bounds);
            if (elsewhere.length)
                shown.push(joinRegions(elsewhere));
            // Nobody tells the reviewer that a person had pointed there: they only see it from close, as any other part.
            const pointedOut = placesToShow(frames.flatMap(({ image }) => lessons?.pointedOut(image) ?? []), shown, painted);
            shown.push(...pointedOut);
            const colors = (grounds ?? []).map((ground) => { const color = parseHexColor(ground); if (!color)
                throw new Error(`'${ground}' is not a color as #RRGGBB.`); return [color.r, color.g, color.b]; });
            const defects = hashes.flatMap((hash) => reviews.art.defectsOf(hash)).map((defect, index) => ({ id: `artist-${index + 1}`, ...defect }));
            const drawing = path.basename(String(canvases[0].filename ?? "")).replace(/\.[^.]*$/, "") || "drawing";
            const review = ArtReviewFolder.create(newFolder(folder), {
                drawing, width, height, painted: [painted.x, painted.y, painted.width, painted.height], frames: frames.map(({ frameNumber }) => frameNumber), imageHashes: hashes, views: reviewPictures(frames, { parts: shown, grounds: colors.length ? colors : REVIEW_GROUNDS }),
                parts: shown.map(({ x, y, width: across, height: down }) => [x, y, across, down]), asked, defects, lessons: [...(lessons?.ofSprite() ?? [])], alsoLookFor: lessons?.source?.questions?.() ?? [], round: reviews.outside.length + 1,
            });
            reviews.lookedFromOutside({ folder: review.folder, frames: frames.map(({ frameNumber }) => frameNumber), imageHashes: hashes });
            return bridgeToolResult({
                success: true, documentId: canvases[0].documentId, revision: canvases[0].revision, folder: review.folder, pictures: review.packet.pictures.map(({ file, shows }) => `${file}: ${shows}`), sealedOfYours: defects.length,
                ...(elsewhere.length ? { alsoShown: "You painted outside of 'parts' too, so that place is shown from close as well." } : {}),
                ...(pointedOut.length ? { shownWithoutSaying: `The person criticized an earlier version of this drawing at ${pointedOut.map(({ x, y, width: across, height: down }) => [x, y, across, down].join(",")).join(" and ")}, so that is shown from close. Do not tell the reviewer why.` } : {}),
                giveTheReviewer: `Look at the pictures in ${path.join(review.folder, PICTURES)}, all of them, and at nothing else of this project. Read review.json there for the questions. Then call record_art_review with step 'first_look' and folder ${review.folder}.`,
                next: "Give it to somebody who did not make this and does not know why it is as it is: another agent with a new context, or a person. Say nothing about the drawing, its problems or your reasons. If you answer it yourself, it is told as yours and does not count.",
            });
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("record_art_review", "Writes down one step of a review that prepare_art_review made, each one once and in this order: first_look, by who did not make the art, from the pictures alone; asked, by the same one, with what the user asked for; compare, with the earlier criticisms and with what the artist saw; answer, by the artist, to each finding. It approves nothing.", {
        folder: z.string().min(1).max(1000).describe("The folder of the review"),
        step: z.enum(["first_look", "asked", "compare", "answer"]).describe("In this order. Each gives what the next one needs"),
        reviewer: z.object({ role: z.enum(["other_agent", "person", "artist"]).describe("Who looked, truthfully"), knew: z.array(z.enum(KNEW)).min(1).describe("Before looking") }).strict().optional().describe("In first_look"),
        opened: z.array(z.string().max(8)).max(60).optional().describe("In first_look: the number written under each picture"),
        reading: z.string().max(1000).optional().describe("In first_look: the answer to that question"),
        parts: z.array(z.object({ part: z.string().max(80).describe("What it is"), region: z.array(z.number().int().min(0)).length(4).describe("[x, y, width, height] in the drawing"), told: z.boolean().describe("At real size, at first sight"), finding: z.string().max(20).optional().describe("Needed when it is not told") }).strict()).max(20).optional().describe("In first_look: each main part, at real size"),
        aspects: z.partialRecord(z.enum(REVIEW_ASPECTS), z.string().max(600)).optional().describe("In first_look: what you see for each one, also when it is good"),
        findings: z.array(findingInput).max(24).optional().describe("What does not convince. It may be empty. In asked and in compare: only new ones, which go on with the count"),
        asked: z.array(z.object({ item: z.number().int().min(1).describe("Its number"), met: z.enum(["yes", "partly", "no"]).describe("By what the pictures show"), finding: z.string().max(20).optional().describe("Needed when it is not met"), seen: z.string().max(600).describe("What the pictures show about it") }).strict()).max(12).optional().describe("In asked: one for each item"),
        lessons: z.array(z.object({ lesson: z.string().max(80).describe("Its id"), back: z.boolean().describe("The same problem is there"), finding: z.string().max(20).optional().describe("Needed when it is back"), seen: z.string().max(600).describe("What the pictures show there") }).strict()).max(12).optional().describe("In compare: one for each lesson"),
        artist: z.array(z.object({
            defect: z.string().max(20).describe("Its id"), result: z.enum(["same", "missed", "disagree"]).describe("'same': you had found it. 'missed': it is there, and you had not. 'disagree': for you it is no defect, and the artist has to answer that"),
            finding: z.string().max(20).optional().describe("Needed by 'same'"), seen: z.string().max(600).describe("What the pictures show there"), why: z.string().max(600).optional().describe("Needed by 'missed': how it could be"), severity: z.enum(["high", "medium", "low"]).optional().describe("Needed by 'missed': how much it harms the drawing"),
            askNextTime: z.string().max(300).optional().describe("For 'missed': a question, good for any drawing, that would have led to it"),
            notTried: z.string().max(400).optional().describe("When the artist calls it a limit and something was not tried: what"),
        }).strict()).max(24).optional().describe("In compare: one for each defect that the artist saw"),
        answers: z.array(z.object({ finding: z.string().max(20).describe("Its id"), verdict: z.enum(["fix", "limit", "disagree"]).describe("'limit': trying did not help, or the user asked to keep that part"), why: z.string().max(600).describe("What decides it"), tried: z.string().max(600).optional().describe("Needed by 'limit'") }).strict()).max(24).optional().describe("In answer: one for each finding"),
        matters: z.array(z.string().max(20)).max(24).optional().describe("In answer: defects of yours that the reviewer calls small, or no defect, and that do matter to you. The ones that you leave out, you accept"),
    }, async ({ folder, step, reviewer, opened, reading, parts, aspects, findings = [], asked = [], lessons: back = [], artist = [], answers = [], matters = [] }) => {
        try {
            const review = ArtReviewFolder.open(oldFolder(folder));
            if (step === "first_look") {
                const look = review.recordFirstLook({ reviewer, opened, reading, parts, aspects, findings });
                return bridgeToolResult({
                    success: true, folder: review.folder, findings: look.findings.map(({ id, aspect, region }) => `${id}: ${aspect}, ${region.join(",")}`), asked: review.artist().asked.map((words, index) => ({ item: index + 1, words })),
                    next: "Your first look is written and does not change. Now look at the pictures again, with what the user asked for, and call with step 'asked': for each item, whether the pictures show it. What you only see now is a new finding.",
                });
            }
            if (step === "asked") {
                review.recordAsked({ asked, findings });
                const { defects, lessons: known } = review.artist();
                const pictures = known.flatMap(({ id }) => { const compared = lessons?.source?.compare(id, []); return compared ? [{ id, ...compared }] : []; });
                return { content: [
                        ...pictures.map(({ image: { data, width, height } }) => ({ type: "image", data: encodeRgbaToPngBase64(data, width, height).base64, mimeType: "image/png" })),
                        { type: "text", text: JSON.stringify({
                                success: true, folder: review.folder, findings: review.findings().map(({ id, aspect, region }) => `${id}: ${aspect}, ${region.join(",")}`),
                                lessons: known.map(({ id, quoted, lookFor }) => ({ lesson: id, pointedOut: quoted, lookFor, ...(pictures.some((one) => one.id === id) ? { picture: pictures.findIndex((one) => one.id === id) + 1 } : {}) })),
                                artist: defects.map(({ id, aspect, at, seen, verdict, tried }) => ({ defect: id, aspect, at, seen, limit: tried && `The artist tried: ${tried}`, keptOnPurpose: verdict === "intended" || undefined })),
                                next: "Now call with step 'compare': say for each lesson whether that problem is back in this drawing, and for each defect of the artist whether you had found it. Say 'missed' when you had not: that is what this step is for.",
                            }) },
                    ] };
            }
            if (step === "compare") {
                const compared = review.recordComparison({ findings, lessons: back, artist }), gaps = compared.artist.filter(({ result, askNextTime }) => result === "missed" && askNextTime);
                const kept = [];
                for (const [index, { defect, why, askNextTime }] of gaps.entries())
                    if (await lessons?.source?.missed?.({ id: `${review.packet.id}-${index + 1}`, aspect: review.artist().defects.find(({ id }) => id === defect).aspect, why: why, ask: askNextTime, review: review.packet.id }))
                        kept.push(defect);
                const { satisfactory, missing, missed, missedSmall, disputed, back: returned, open, notMet } = review.status();
                return bridgeToolResult({
                    success: true, folder: review.folder, satisfactory, missed: missed.map(({ defect: { id }, why }) => ({ defect: id, why })), missedSmall: missedSmall.length, ...(missedSmall.length ? { ofTheSmall: "If one of them matters to the artist, they say so in 'matters', with step 'answer'." } : {}), ...(kept.length ? { askedFromNowOn: kept.length } : {}), problemsThatCameBack: returned, notMet, noDefectForThem: disputed.map(({ defect: { id }, why }) => ({ defect: id, why })), findings: open.map(({ id, severity, aspect }) => `${id}: ${severity}, ${aspect}`), notTried: compared.artist.flatMap(({ defect, notTried }) => notTried ? [{ defect, notTried }] : []), missing,
                    next: missed.length ? "This look does not count, because the artist saw what it did not. Fix what can be fixed, and have somebody else look, with a new folder." : open.length || disputed.length ? "The artist answers each finding, with step 'answer': 'fix' what can be better. Of what the reviewer does not take for a defect, say in 'matters' what does matter." : missing.length ? "See what is missing." : "Nothing is left of this review. Only the user approves.",
                });
            }
            review.recordAnswers({ answers, matters });
            const { toFix, limits, disagreed, missing, satisfactory } = review.status();
            return bridgeToolResult({
                success: true, folder: review.folder, satisfactory, toFix: toFix.map(({ id, seen }) => `${id}: ${seen}`), limits: limits.length, disagreed: disagreed.length, missing,
                next: toFix.length ? "Fix these one at a time, review it yourself, and prepare a new review. It does not go to the user yet." : missing.length ? "See what is missing before it goes to the user." : "It can go to the user, with the limits and what you disagree with told in plain words. Only they approve.",
            });
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
}
//# sourceMappingURL=independentReview.js.map