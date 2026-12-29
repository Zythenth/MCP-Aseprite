import { decodePngBufferSync, encodeRgbaToPngBuffer } from "../image/png.js";
import { correctionAnswerSchema, correctionCardSchema, lessonCardSchema, } from "./cards.js";
import { LIBRARY_FORMAT, LibraryError } from "./libraryConfig.js";
import { cardText, sha256 } from "./storage.js";
const LESSON = "lesson.json";
const CORRECTION = "correction.json";
/** A refusal said later ends a press, and the next one goes to its own file. */
const answerFile = (number) => number === 1 ? "answer.json" : `answer-${number}.json`;
const CORRECTION_FOLDER = /^c(\d{3})$/;
/** Of the real art. An enlarged picture hides how it reads at its size. */
export const LARGEST_PICTURE = 512;
export const isGoodExample = (state) => state === "approved" || state === "approved_in_chat";
const correctionFolder = (lesson, number) => `${lesson}/corrections/c${String(number).padStart(3, "0")}`;
/** They did not take it, for good or as it is. */
export const isNo = (said) => said === "refused" || said === "changes";
/**
 * Goes through what they pressed and were reported to say, in the order of time. A refusal always counts, and at the same
 * instant it goes last. After it, only an approval brings the correction back: praise does not, and neither does the press
 * that came before. What they refused by a press is not changed by any report. It is the same for a version and a correction.
 */
export function settle(answers, reports, chatApprovals) {
    const events = [
        ...answers.map((press) => ({ at: Date.parse(press.answeredAt), no: press.answer === "refused", press, said: null })),
        // Never later than when it was filed, so that a clock ahead gives nobody the last word.
        ...reports.map((said) => ({ at: Math.min(Date.parse(said.card.saidAt), Date.parse(said.card.addedAt)), no: isNo(said.card.verdict), press: null, said })),
    ].sort((left, right) => left.at - right.at || Number(left.no) - Number(right.no));
    let now = { state: "waiting", answer: null, said: null };
    for (const { press, said } of events) {
        if (press)
            now = { state: press.answer, answer: press, said: null };
        else if (now.answer?.answer === "refused")
            break;
        else if (isNo(said.card.verdict))
            now = { state: said.card.verdict, answer: null, said };
        else if (now.answer)
            continue;
        else if (said.card.verdict === "approved")
            now = { state: chatApprovals ? "approved_in_chat" : "said_approved", answer: null, said };
        // Praise takes nothing away from an approval either.
        else if (now.state === "waiting")
            now = { state: "better", answer: null, said };
    }
    return now;
}
/** Every lesson with its corrections. What cannot be read is told in `problems` and stays out. */
export function readLessons(library, read, feedback, problems) {
    const { storage, config } = library, found = [], replaced = new Set();
    const tell = (error, path) => { problems.push({ code: error instanceof LibraryError ? error.code.toLowerCase() : "unreadable", path, detail: error instanceof Error ? error.message : String(error) }); };
    for (const id of storage.folders(config.paths.lessons)) {
        const folder = `${config.paths.lessons}/${id}`;
        try {
            const lesson = read(lessonCardSchema, `${folder}/${LESSON}`);
            if (lesson?.value.id !== id) {
                problems.push({ code: "misplaced_card", path: folder, detail: lesson ? `The card is about '${lesson.value.id}'.` : `There is no ${LESSON}.` });
                continue;
            }
            const about = feedback.filter(({ card }) => card.lesson?.id === id).sort((left, right) => Date.parse(left.card.saidAt) - Date.parse(right.card.saidAt) || Date.parse(left.card.addedAt) - Date.parse(right.card.addedAt));
            const corrections = storage.folders(`${folder}/corrections`).flatMap((name) => {
                const where = `${folder}/corrections/${name}`, number = Number(CORRECTION_FOLDER.exec(name)?.[1] ?? 0);
                try {
                    const correction = number ? read(correctionCardSchema, `${where}/${CORRECTION}`) : null;
                    if (!correction || correction.value.lesson !== id || correction.value.number !== number) {
                        problems.push({ code: "misplaced_card", path: where, detail: "This is not a correction of this lesson, and is ignored." });
                        return [];
                    }
                    const answers = [];
                    for (let press; (press = read(correctionAnswerSchema, `${where}/${answerFile(answers.length + 1)}`)) !== null;)
                        answers.push(press.value);
                    const mine = about.filter(({ card }) => card.lesson.correction === number);
                    const wrong = correction.value.lessonHash !== lesson.hash ? "The lesson was changed after this correction was filed."
                        : answers.some((answer) => answer.lesson !== id || answer.number !== number || answer.correctionHash !== correction.hash) || mine.some(({ card }) => card.lesson.hash !== correction.hash) ? "The correction was changed after a person saw it." : undefined;
                    if (wrong)
                        problems.push({ code: "altered_correction", path: where, detail: wrong });
                    return [{ number, folder: where, ...settle(answers, mine, config.chatApprovals), ...(wrong ? { state: "altered" } : {}), card: correction.value, hash: correction.hash, reports: mine, presses: answers.length, detail: wrong }];
                }
                catch (error) {
                    tell(error, where);
                    return [];
                }
            });
            const state = about.some(({ card }) => card.verdict === "withdrawn") ? "withdrawn" : "open";
            if (lesson.value.replaces)
                replaced.add(lesson.value.replaces);
            found.push({ id, folder, state, card: lesson.value, hash: lesson.hash, corrections });
        }
        catch (error) {
            tell(error, folder);
        }
    }
    for (const entry of found)
        if (entry.state === "open" && replaced.has(entry.id))
            entry.state = "replaced";
    return found;
}
/** The correction to show: the last one that they took as good, or the last one tried. */
export const bestCorrection = ({ corrections }) => corrections.filter(({ state }) => isGoodExample(state)).at(-1) ?? corrections.filter(({ state }) => state !== "altered").at(-1) ?? null;
/** What was learned from art that a person criticized. It adds files and never changes the ones that are there. */
export class ArtLessons {
    library;
    now;
    constructor(library, now = () => new Date()) {
        this.library = library;
        this.now = now;
    }
    /** Files what the agent understood of a criticism that is already in the library. */
    async add({ picture, anyDrawing = false, subject = {}, ...input }) {
        const { feedback, lessons, items, references } = this.library.scan(), before = this.frozen("before.png", picture);
        const card = this.library.parseCard(lessonCardSchema, {
            format: LIBRARY_FORMAT, kind: "lesson", ...input, anyDrawing, subject: this.library.checkSubject(subject), picture: before.card, writtenBy: "agent", addedAt: this.now().toISOString(),
        });
        for (const id of card.from) {
            const said = feedback.find((entry) => entry.id === id);
            if (!said)
                throw new LibraryError("NOT_FOUND", `There is no feedback '${id}'. A lesson comes from what a person said: file their words with library_record_feedback first.`);
            if (said.card.target === "lesson")
                throw new LibraryError("BAD_CARD", `'${id}' is what they said of a correction. A lesson comes from the criticism.`);
        }
        if (card.excerpt && !oneSpaced(feedback.find(({ id }) => id === card.from[0]).card.quote).includes(oneSpaced(card.excerpt)))
            throw new LibraryError("BAD_CARD", `The excerpt is not in the words of '${card.from[0]}'. Copy a part of them as it is.`);
        // One name for one thing, because library_query enlarges any of them by its name.
        if ([...items.map(({ assetId }) => assetId), ...references.map(({ id }) => id)].some((name) => sameWord(name, card.id)))
            throw new LibraryError("NAME_TAKEN", `'${card.id}' is already the name of something else in the library.`);
        if (card.replaces)
            this.checkReplaced(card, lessons);
        const folder = `${this.library.config.paths.lessons}/${card.id}`;
        if (lessons.some(({ id }) => id.toLowerCase() === card.id.toLowerCase()) || !await this.library.storage.createFolder(folder, [{ name: before.card.file, bytes: before.bytes }, { name: LESSON, bytes: cardText(card) }], { readOnly: true })) {
            throw new LibraryError("NAME_TAKEN", `There is already a lesson called '${card.id}'. It does not change: file the new one under another id, with 'replaces'.`);
        }
        await this.library.refreshIndex();
        return this.require(card.id);
    }
    /** Files one try at solving the problem. It waits for the person, whatever the agent thinks of it. */
    async addCorrection({ lesson: id, change, picture, shown }) {
        const after = this.frozen("after.png", picture);
        if (shown && Date.parse(shown.at) > this.now().getTime())
            throw new LibraryError("BAD_CARD", "shown.at is in the future.");
        for (let attempt = 0; attempt < 50; attempt++) {
            const lesson = this.require(id);
            if (lesson.state === "withdrawn" || lesson.state === "replaced")
                throw new LibraryError("NOT_IN_USE", `The lesson '${id}' was ${lesson.state}.`);
            if (after.card.sha256 === lesson.card.picture.sha256)
                throw new LibraryError("SAME_ART", "This is the same picture that was criticized.");
            const before = this.replacedBy(lesson);
            if (before.some(({ card }) => card.picture.sha256 === after.card.sha256))
                throw new LibraryError("SAME_ART", "This is the same picture that was criticized.");
            const refused = before.flatMap(({ id: old, corrections }) => corrections.filter(({ state, card }) => isNo(state) && card.picture.sha256 === after.card.sha256).map(() => old))[0];
            if (refused)
                throw new LibraryError("SAME_ART", `The person already did not take this picture as a correction of '${refused}', which this lesson replaces.`);
            const same = lesson.corrections.find(({ card }) => card.picture.sha256 === after.card.sha256);
            if (same)
                throw new LibraryError("SAME_ART", `This picture is already there as correction ${same.number}, which is ${same.state}.`);
            const number = Math.max(0, ...lesson.corrections.map((entry) => entry.number)) + 1 + attempt;
            const card = this.library.parseCard(correctionCardSchema, { format: LIBRARY_FORMAT, kind: "correction", lesson: id, lessonHash: lesson.hash, number, change, picture: after.card, shown, writtenBy: "agent", addedAt: this.now().toISOString() });
            if (await this.library.storage.createFolder(correctionFolder(lesson.folder, number), [{ name: after.card.file, bytes: after.bytes }, { name: CORRECTION, bytes: cardText(card) }], { readOnly: true })) {
                await this.library.refreshIndex();
                return this.require(id).corrections.find((entry) => entry.number === number);
            }
        }
        throw new LibraryError("BUSY", "Others kept filing corrections of this lesson. Try again.");
    }
    /** Writes what a person pressed. As with decisions, no tool leads here. */
    async recordPersonAnswer(id, number, choice) {
        const entry = this.require(id).corrections.find((one) => one.number === number);
        if (!entry)
            throw new LibraryError("NOT_FOUND", `The lesson '${id}' has no correction ${number}.`);
        if (entry.answer)
            throw new LibraryError("ALREADY_DECIDED", `Correction ${number} of '${id}' was already answered.`);
        if (entry.state === "altered" || this.inspect(entry))
            throw new LibraryError("ALTERED", `Correction ${number} of '${id}' changed after it was filed. File it again.`);
        if (entry.hash !== choice.correctionHash)
            throw new LibraryError("NOT_WHAT_WAS_SHOWN", "The correction in the library is not the one that was shown. Nothing was decided.");
        const answer = this.library.parseCard(correctionAnswerSchema, { format: LIBRARY_FORMAT, kind: "correction_answer", lesson: id, number, correctionHash: entry.hash, answer: choice.answer, comment: choice.comment ?? null, answeredAt: this.now().toISOString(), signature: null });
        if (!this.library.storage.createFile(`${entry.folder}/${answerFile(entry.presses + 1)}`, cardText(answer)))
            throw new LibraryError("ALREADY_DECIDED", `Correction ${number} of '${id}' was answered meanwhile.`);
        await this.library.refreshIndex();
        return this.require(id).corrections.find((one) => one.number === number);
    }
    /** The picture of a lesson or of a correction, or why it cannot be shown. */
    inspect({ card, folder }) {
        const { file, sha256: expected } = card.picture;
        try {
            return sha256(this.library.storage.read(folder, file)) === expected ? null : `${file} was changed.`;
        }
        catch {
            return `${file} is missing.`;
        }
    }
    picture({ card, folder }) { return decodePngBufferSync(this.library.storage.read(folder, card.picture.file)); }
    /** A better reading of the same criticism, and not a way to put another one in its place. */
    checkReplaced(card, lessons) {
        const old = lessons.find(({ id }) => id === card.replaces);
        if (!old)
            throw new LibraryError("NOT_FOUND", `There is no lesson '${card.replaces}' to replace.`);
        if (old.state === "withdrawn" || old.state === "altered")
            throw new LibraryError("NOT_IN_USE", `The lesson '${old.id}' was ${old.state}, so nothing can replace it.`);
        const kept = old.card.excerpt, sameWords = kept === undefined || card.from[0] === old.card.from[0] && (card.excerpt === undefined || oneSpaced(card.excerpt).includes(oneSpaced(kept)));
        if (!old.card.from.every((id) => card.from.includes(id)) || !sameWords) {
            throw new LibraryError("OTHER_CRITICISM", `'${old.id}' comes from ${old.card.from.join(", ")}${kept ? `: "${oneSpaced(kept)}"` : ""}. Only a lesson of those same words can replace it. File this one without 'replaces'.`);
        }
    }
    /** The lessons that this one took the place of, one after the other. A better reading keeps the criticism, and does not end what the earlier ones pointed at. */
    replacedBy(lesson) {
        const { lessons } = this.library.scan(), chain = [];
        for (let next = lesson.card.replaces; next && !chain.some(({ id }) => id === next);) {
            const old = lessons.find(({ id }) => id === next);
            if (!old)
                break;
            chain.push(old);
            next = old.card.replaces;
        }
        return chain;
    }
    require(id) {
        const lesson = this.library.scan().lessons.find((entry) => entry.id === id);
        if (!lesson)
            throw new LibraryError("NOT_FOUND", `There is no lesson '${id}'.`);
        return lesson;
    }
    frozen(file, { image, region }) {
        if (Math.max(image.width, image.height) > LARGEST_PICTURE)
            throw new LibraryError("TOO_LARGE", `The picture has ${image.width}x${image.height} pixels, and the limit is ${LARGEST_PICTURE} on each side. Give the art at its real size, not enlarged, or the part of it with the problem.`);
        if (region && (region.x + region.width > image.width || region.y + region.height > image.height))
            throw new LibraryError("BAD_CARD", `The region goes outside the picture, which has ${image.width}x${image.height} pixels.`);
        const bytes = encodeRgbaToPngBuffer(image.data, image.width, image.height);
        return { bytes, card: { file, sha256: sha256(bytes), width: image.width, height: image.height, ...(region ? { region } : {}) } };
    }
}
const oneSpaced = (text) => text.replace(/\s+/g, " ").trim();
/** Clocks differ by this much. Later than that, an approval could go ahead of a refusal that is still to come. */
export const CLOCK_SLACK_MS = 5 * 60_000;
/** What has to be true before the words of a person about a correction are filed. Gives back the hash of what they saw. */
export function checkSaidOfLesson(lessons, { lesson, verdict, saidAt }, inspect) {
    const entry = lessons.find(({ id }) => id === lesson.id);
    if (!entry)
        throw new LibraryError("NOT_FOUND", `There is no lesson '${lesson.id}'.`);
    if (verdict === "withdrawn") {
        if (Date.parse(saidAt) < Date.parse(entry.card.addedAt))
            throw new LibraryError("SAID_BEFORE", `They said this before the lesson '${entry.id}' was there (${entry.card.addedAt}), so it is not about it. Tell them what it says and hear if they take the criticism back.`);
        return undefined;
    }
    const correction = entry.corrections.find(({ number }) => number === lesson.correction);
    if (!correction)
        throw new LibraryError("NOT_FOUND", `The lesson '${entry.id}' has no correction ${lesson.correction}.`);
    const damage = correction.state === "altered" ? correction.detail : inspect(correction);
    if (damage)
        throw new LibraryError("ALTERED", `Correction ${correction.number} of '${entry.id}' is no longer the one that they saw. ${damage}`);
    // Older words were about something else, or have the wrong time. Without this, any praise could be brought in later as an
    // approval, and a refusal with only its day written down would be filed and change nothing.
    if (Date.parse(saidAt) < Date.parse(correction.card.shown?.at ?? correction.card.addedAt))
        throw new LibraryError("SAID_BEFORE", `They said this before they could see correction ${correction.number} (${correction.card.shown?.at ?? correction.card.addedAt}), so it is not about it. Show it to them and hear what they say, or give the exact time of their message.`);
    return correction.hash;
}
/** The same for one version of a piece. Gives back the hash of what they saw. */
export function checkSaidOfVersion(item, { item: about, saidAt, shown }, inspect, now) {
    const name = `${about.assetId} v${about.version}`, entry = item?.versions.find(({ version }) => version === about.version);
    if (!entry?.candidateHash || !entry.card)
        throw new LibraryError("NOT_FOUND", `The library has no ${name} that can be decided. Submit the art first. A test piece takes no verdict.`);
    const damage = ["altered", "conflict"].includes(entry.state) ? entry.detail ?? "It was changed." : inspect(entry);
    if (damage)
        throw new LibraryError("ALTERED", `${name} is no longer the one that they saw. ${damage}`);
    if (entry.decision && entry.decision.decision !== "approved")
        throw new LibraryError("ALREADY_DECIDED", `They pressed '${entry.decision.decision}' for ${name}, and no report changes that. Submit the corrected art as a new version.`);
    if (shown && Date.parse(shown.at) > now.getTime())
        throw new LibraryError("BAD_CARD", "shown.at is in the future.");
    const seen = shown?.at ?? entry.card.createdAt;
    if (Date.parse(saidAt) < Date.parse(seen))
        throw new LibraryError("SAID_BEFORE", `They said this before they could see ${name} (${seen}), so it is not about it. Show it to them and hear what they say, or tell in 'shown' when and where they saw this very art.`);
    return entry.candidateHash;
}
export const sameWord = (left, right) => left.toLowerCase() === right.toLowerCase();
/** How much each thing in common says. A shared trait crosses kinds of drawing: the joint of a claw is one for a leg. */
const WEIGHTS = { entity: 5, group: 3, category: 2, type: 1 };
const TRAIT = 3;
/** They say what kind of drawing it is. A group does not: it has drawings of every kind. */
const KIND = ["entity", "category", "type"];
/** In a drawing that is not of its kind, less than this of what the lesson is about may be a coincidence: a small part of an icon is no hand. */
const ENOUGH_IN_COMMON = 1 / 3;
/** The lessons for what will be drawn, the closest first, and the newest criticism first among equals. */
export function findLessons({ lessons, feedback }, topic) {
    const said = (entry) => entry.card.from.map((id) => feedback.find((one) => one.id === id)?.card.saidAt ?? "").sort().at(-1) ?? "";
    const ranked = lessons.filter(({ state }) => state === "open").map((entry) => {
        const { subject, traits, anyDrawing } = entry.card, alike = traits.filter((trait) => topic.traits?.some((word) => sameWord(word, trait)));
        const same = Object.keys(WEIGHTS).filter((field) => topic[field] !== undefined && topic[field] === subject[field]);
        // When the search does not say the kind of drawing, the traits are all that was asked.
        const named = KIND.some((field) => topic[field] !== undefined);
        const shared = same.length || !named || alike.length >= traits.length * ENOUGH_IN_COMMON ? alike : [];
        const score = shared.length * TRAIT + same.reduce((total, field) => total + WEIGHTS[field], 0);
        return { entry, alike, score: score || (anyDrawing ? 0.5 : 0), why: [...same.map((field) => `same ${field}`), ...(shared.length ? [`shares ${shared.join(", ")}`] : []), ...(!score && anyDrawing ? ["can happen in any drawing"] : [])].join("; ") };
    });
    const order = (by) => (left, right) => by(right) - by(left) || said(right.entry).localeCompare(said(left.entry)) || left.entry.id.localeCompare(right.entry.id, "en");
    const left = ranked.filter(({ score }) => score === 0);
    return {
        found: ranked.filter(({ score }) => score > 0).sort(order(({ score }) => score)).map(({ entry, why }) => ({ entry, why })),
        held: left.filter(({ alike }) => alike.length > 0).sort(order(({ alike, entry }) => alike.length / entry.card.traits.length)).map(({ entry, alike }) => ({ entry, shares: alike })),
        others: left.filter(({ alike }) => alike.length === 0).map(({ entry }) => entry),
    };
}
/** The other lessons that criticize this very picture: the correction of one problem can be where the next one shows. */
export const criticizedIn = (lessons, correction) => lessons.filter(({ id, state, card }) => id !== correction.card.lesson && state === "open" && card.picture.sha256 === correction.card.picture.sha256).map(({ id }) => id);
const overlap = (one, other) => Boolean(one && other)
    && one.x < other.x + other.width && other.x < one.x + one.width && one.y < other.y + other.height && other.y < one.y + one.height;
/**
 * Whether a newer one of these lessons starts from the correction of this one, in the same place: the same part of the same
 * drawing, criticized again. Another problem of that drawing, or one of all of it, is a story of its own.
 */
export function goesOn(lessons, entry, among) {
    const correction = bestCorrection(entry), next = correction ? criticizedIn(lessons, correction) : [];
    const where = correction?.card.picture.region ?? entry.card.picture.region;
    return lessons.some(({ id, card }) => next.includes(id) && among.includes(id) && card.over === entry.card.over && overlap(where, card.picture.region) && Date.parse(card.addedAt) > Date.parse(entry.card.addedAt));
}
/** Said the same everywhere, so that a report is never read as a press. */
export function describeCorrection({ state, said, answer }) {
    const when = said ? ` on ${said.card.saidAt.slice(0, 10)}` : "";
    switch (state) {
        case "approved": return `good example: the person pressed Approve on ${answer.answeredAt.slice(0, 10)}`;
        case "approved_in_chat": return `good example: an agent reports that the person approved it in a chat${when} (${said.card.saidIn}). It was not pressed`;
        case "said_approved": return `not a good example yet: an agent reports that the person approved it in a chat${when}, and this library asks for their press`;
        case "better": return `not approved: an agent reports that the person found it better${when}`;
        case "refused": return "refused: do not follow it";
        case "changes": return `not approved: an agent reports that the person asked for more changes${when}`;
        case "altered": return "changed after it was filed: not to be used";
        default: return "not approved: it waits for the person";
    }
}
//# sourceMappingURL=lessons.js.map