import { randomBytes, randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { withLabel } from "../image/pictureLabel.js";
import { encodeRgbaToPngBuffer } from "../image/png.js";
import type { ReviewView } from "../image/reviewPictures.js";
import { cardText, sha256 } from "../library/storage.js";
import { plainIssues, issueText } from "../schemaIssues.js";
import type { LessonNote } from "./reviewState.js";

/**
 * A look at finished art by somebody who did not make it. It lives in a folder, because that somebody may be another agent,
 * in another program. The order is what matters, and each step is a file that is written once: what the artist sees as weak
 * is sealed before anybody else looks; the first look is written before the reviewer is told anything; then comes what was
 * asked for, item by item; and only then the earlier criticisms and what the artist saw, to be compared. The server cannot know who writes. It keeps the order, that
 * each picture was opened, that each criticism points to a place, and says the rest as a report. A step that is changed
 * after the next one was written is found out. Whoever writes all of them again, or changes the last one, is not.
 */
const FORMAT = 1;
export const PICTURES = "pictures";
const PACKET = "review.json", ARTIST = "artist.json", FIRST = "first-look.json", ASKED = "asked.json", COMPARED = "compared.json", ANSWERS = "answers.json";
const SHORTEST = 25;

/** What a drawing of any kind is looked at for. */
export const LOOKED_AT = {
  reading: "At real size, before you open anything enlarged: what is it, what is it doing, and in which order do you read its parts? Write what you see, and not what it may be meant to be.",
  parts: "Still at real size: name each main part and say where it is. One that you cannot tell there, or took for something else at first, is a finding, even if it is clear when enlarged.",
  anatomy: "Follow each limb or piece from where it starts to its tip. How does each joint bend, and which piece shows it? Can it work?",
  proportion: "Beside the others, is each part of the right size, length and thickness?",
  posture: "Where does each part of a limb point, up to the tip, and what gesture do they make together? A change of direction may be meant, but tell it. What is it ready to do, by its pose alone?",
  overlap: "Where one part passes in front of another, is it clear which one is in front, and where each of them ends?",
  readability: "At real size and as a shape, what cannot be recognized, or is taken for something else? Does it get lost on one of the grounds?",
  coherence: "Does every part belong to the same thing: material, joints, line, detail and light? Is there a piece that nothing explains?",
  how_much_it_harms: "Weigh a finding by what it does to how the drawing reads, not by how large the place is. High: at real size or in the shape alone, a main part or the whole reads as something else, or as nothing, also when that is on only one of the grounds. Medium: the part is recognized, but looks loose, broken, without a use, or unlike the rest. Low: it is seen only when enlarged, and nothing is understood differently. One cause is one finding, with the weight of all that it does. A few pixels can harm a whole part, as where two parts join, unless being thin is the idea there.",
  before_you_write: "What is good only when enlarged is not yet good at real size: say in which picture you see it. See that each doubt of your first impression became a finding or got an answer. When a big problem is found, look for the smaller ones in the same place too.",
} as const;
export const REVIEW_ASPECTS = ["anatomy", "proportion", "posture", "overlap", "readability", "coherence"] as const satisfies ReadonlyArray<keyof typeof LOOKED_AT>;
export const KNEW = ["nothing", "another_version", "the_request", "earlier_criticism", "artist_reasons"] as const;
export const SEVERITIES = ["high", "medium", "low"] as const;

const text = (most: number) => z.string().trim().min(SHORTEST, `Say what is seen, in ${SHORTEST} characters or more.`).max(most);
const region = z.array(z.number().int().min(0)).length(4), pixel = z.array(z.number().int().min(0)).length(2), hash = z.string().regex(/^[0-9a-f]{64}$/);
const lessonNote = z.object({ id: z.string(), aspects: z.array(z.string()), quoted: z.string(), lookFor: z.string() }).strict();
const defect = z.object({ id: z.string(), aspect: z.string(), at: pixel.optional(), seen: z.string(), verdict: z.enum(["fix", "limit", "intended"]), tried: z.string().optional() }).strict();
export type ArtistDefect = z.infer<typeof defect>;

const packetSchema = z.object({
  format: z.literal(FORMAT), kind: z.literal("art_review"), id: z.string(), createdAt: z.string(), width: z.number(), height: z.number(), /** Where there is something drawn. */ painted: region, frames: z.array(z.number()).min(1), imageHashes: z.array(hash).min(1),
  pictures: z.array(z.object({ file: z.string(), shows: z.string(), sha256: hash, check: hash }).strict()).min(1), questions: z.record(z.string(), z.string()), alsoLookFor: z.array(z.string()), artistSealed: hash,
}).strict();
export type ReviewPacket = z.infer<typeof packetSchema>;
const artistSchema = z.object({ format: z.literal(FORMAT), kind: z.literal("artist_view"), id: z.string(), drawing: z.string(), parts: z.array(region), asked: z.array(z.string()).min(1), defects: z.array(defect), lessons: z.array(lessonNote), round: z.number().int().min(1) }).strict();
export type ArtistView = z.infer<typeof artistSchema>;
/** Not a secret: it only keeps whoever lists the folder from reading it by accident. */
const sealedSchema = z.object({ format: z.literal(FORMAT), kind: z.literal("sealed"), id: z.string(), note: z.string(), sealed: z.string() }).strict();
const SEAL_NOTE = "What the artist thinks of this drawing. The reviewer gets it from record_art_review, after the first look. Read before, it spoils the review.";

export const findingInput = z.object({
  aspect: z.enum(REVIEW_ASPECTS).describe("What it is about"), severity: z.enum(SEVERITIES).describe("How much it harms the drawing"), picture: z.string().max(80).describe("The file where it is seen best"),
  region: region.describe("[x, y, width, height] in the drawing"), seen: text(600).describe("What is there"), problem: text(600).describe("Why it does not convince"),
}).strict();
const firstInput = z.object({
  reviewer: z.object({ role: z.enum(["other_agent", "person", "artist"]), knew: z.array(z.enum(KNEW)).min(1) }).strict(), opened: z.array(z.string().regex(/^\d{5}$/, "Each number has five digits.")).min(1).max(60),
  reading: text(1000), parts: z.array(z.object({ part: z.string().trim().min(2).max(80), region, told: z.boolean(), finding: z.string().optional() }).strict()).min(1).max(20), aspects: z.partialRecord(z.enum(REVIEW_ASPECTS), text(600)), findings: z.array(findingInput).max(24),
}).strict();
const firstSchema = firstInput.extend({ format: z.literal(FORMAT), kind: z.literal("first_look"), id: z.string(), packet: hash, findings: z.array(findingInput.extend({ id: z.string() })), recordedAt: z.string() }).strict();
export type FirstLook = z.infer<typeof firstSchema>;
export type Finding = FirstLook["findings"][number];
const laterFindings = z.array(findingInput).max(12);
const askedInput = z.object({
  asked: z.array(z.object({ item: z.number().int().min(1), met: z.enum(["yes", "partly", "no"]), finding: z.string().optional(), seen: text(600) }).strict()).max(12), findings: laterFindings,
}).strict();
const askedSchema = askedInput.extend({ format: z.literal(FORMAT), kind: z.literal("asked"), id: z.string(), firstLook: hash, findings: z.array(findingInput.extend({ id: z.string() })), recordedAt: z.string() }).strict();
export type Asked = z.infer<typeof askedSchema>;
const comparedInput = z.object({
  findings: laterFindings,
  lessons: z.array(z.object({ lesson: z.string(), back: z.boolean(), finding: z.string().optional(), seen: text(600) }).strict()).max(12),
  artist: z.array(z.object({ defect: z.string(), result: z.enum(["same", "missed", "disagree"]), finding: z.string().optional(), seen: text(600), severity: z.enum(SEVERITIES).optional(), why: z.string().max(600).optional(), askNextTime: z.string().max(300).optional(), notTried: z.string().max(400).optional() }).strict()).max(24),
}).strict();
const comparedSchema = comparedInput.extend({ format: z.literal(FORMAT), kind: z.literal("compared"), id: z.string(), after: hash, findings: z.array(findingInput.extend({ id: z.string() })), recordedAt: z.string() }).strict();
export type Compared = z.infer<typeof comparedSchema>;
const answersInput = z.object({
  /** Of the artist, and not seen by the reviewer or only small to them, that the artist says do matter. */
  matters: z.array(z.string()).max(24),
  answers: z.array(z.object({ finding: z.string(), verdict: z.enum(["fix", "limit", "disagree"]), why: text(600), tried: z.string().max(600).optional() }).strict()).max(24),
}).strict();
const answersSchema = answersInput.extend({ format: z.literal(FORMAT), kind: z.literal("answers"), id: z.string(), compared: hash, recordedAt: z.string() }).strict();
export type ArtistAnswers = z.infer<typeof answersSchema>;

function take<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`${what}: ${plainIssues(parsed.error.issues).slice(0, 5).map((issue) => `${issue.path.join(".")}: ${issueText(issue)}`).join("; ")}`);
  return parsed.data;
}
const checkOf = (id: string, number: string): string => sha256(`${id} ${number}`);
/** Never over what is there: a step that was written stays as it was. */
function writeOnce(file: string, value: unknown): void {
  try { fs.writeFileSync(file, cardText(value), { flag: "wx" }); } catch (error: any) {
    throw error?.code === "EEXIST" ? new Error(`${path.basename(file)} is already there, and a step of a review does not change. Prepare a new review for another look.`) : error;
  }
}
const distance = ([x, y]: readonly number[], [left, top, width, height]: readonly number[]): number =>
  Math.max(left - x, x - (left + width - 1), top - y, y - (top + height - 1), 0);
/** Answers each thing once, and nothing else. */
function each(what: string, wanted: ReadonlyArray<string | number>, given: ReadonlyArray<string | number>): void {
  const missing = wanted.filter((one) => !given.includes(one)), unknown = given.filter((one) => !wanted.includes(one));
  if (missing.length || unknown.length || new Set(given).size !== given.length) throw new Error(`Answer each ${what} once.${missing.length ? ` Missing: ${missing.join(", ")}.` : ""}${unknown.length ? ` Not here: ${unknown.join(", ")}.` : ""}`);
}
/** A defect and a finding are of the same place when the pixel is in the region, or nearly. */
const NEAR = 4;

interface Step<T> { value: T; hash: string }

export interface ReviewStatus {
  id: string;
  /** Everything that is drawn: [x, y, width, height]. */
  painted: readonly number[];
  reviewer: FirstLook["reviewer"] | null;
  /** Whoever looked made the drawing, or knew the reasons of who did. */
  own: boolean;
  /** Nobody told the reviewer anything about this drawing. */
  blind: boolean;
  /** The packet had questions that came from what earlier looks did not see. */
  guided: boolean;
  /** Somebody else looked, saw what the artist saw, and there is nothing left to investigate. */
  satisfactory: boolean;
  /** What is missing before it is shown to the person who approves. Empty when it is ready. */
  missing: string[];
  /** What makes this look not worth: the reviewer did not find it, and it harms the drawing. */
  missed: Array<{ defect: ArtistDefect; why: string }>;
  /** Not found either, and small, for the reviewer and for the artist. */
  missedSmall: Array<{ defect: ArtistDefect; why: string }>;
  /** For the reviewer they are no defects. The artist accepts that, or says that they matter, which makes them missed. Null while they did not say. */
  disputed: Array<{ defect: ArtistDefect; why: string; accepted: true | null }>;
  /** What was asked for, and is not all there. */
  notMet: string[];
  back: string[];
  open: Finding[];
  toFix: Finding[];
  limits: Array<{ finding: Finding; why: string; tried?: string; /** What the reviewer said that was left to try, before the artist answered. */ notTried?: string; /** Of the library, when the reviewer says that this is it again. */ lesson?: string }>;
  disagreed: Array<{ finding: Finding; why: string; lesson?: string }>;
}

export class ArtReviewFolder {
  private constructor(public readonly folder: string, public readonly packet: ReviewPacket, private readonly packetHash: string) {}

  public static create(folder: string, { drawing, width, height, frames, painted, imageHashes, views, parts, asked, defects, lessons, alsoLookFor, round, now = new Date() }: {
    drawing: string; width: number; height: number; frames: number[]; painted: number[]; imageHashes: string[]; views: readonly ReviewView[]; parts: number[][]; asked: string[]; defects: ArtistDefect[]; lessons: LessonNote[]; alsoLookFor: string[]; round: number; now?: Date;
  }): ArtReviewFolder {
    const id = randomBytes(5).toString("hex"), view = take(artistSchema, { format: FORMAT, kind: "artist_view", id, drawing, parts, asked, defects, lessons, round }, "The view of the artist");
    const artist = cardText({ format: FORMAT, kind: "sealed", id, note: SEAL_NOTE, sealed: Buffer.from(JSON.stringify(view)).toString("base64") });
    if (fs.existsSync(folder)) throw new Error("This folder is already there. Each review has a new one.");
    fs.mkdirSync(path.join(folder, PICTURES), { recursive: true });
    const used = new Set<string>();
    const pictures = views.map(({ name, shows, image }) => {
      let number: string;
      do number = String(randomInt(10_000, 100_000)); while (used.has(number));
      used.add(number);
      const { data, width: across, height: down } = withLabel(image, number), bytes = encodeRgbaToPngBuffer(data, across, down), file = `${name}.png`;
      fs.writeFileSync(path.join(folder, PICTURES, file), bytes, { flag: "wx" });
      return { file, shows, sha256: sha256(bytes), check: checkOf(id, number) };
    });
    const packet = take(packetSchema, { format: FORMAT, kind: "art_review", id, createdAt: now.toISOString(), width, height, painted, frames, imageHashes, pictures, questions: LOOKED_AT, alsoLookFor, artistSealed: sha256(artist) }, "The review");
    fs.writeFileSync(path.join(folder, ARTIST), artist, { flag: "wx" });
    writeOnce(path.join(folder, PICTURES, PACKET), packet);
    return new ArtReviewFolder(folder, packet, sha256(cardText(packet)));
  }

  public static open(folder: string): ArtReviewFolder {
    let bytes: string;
    try { bytes = fs.readFileSync(path.join(folder, PICTURES, PACKET), "utf8"); } catch { throw new Error(`This is not the folder of a review: ${PICTURES}/${PACKET} is not there.`); }
    return new ArtReviewFolder(folder, take(packetSchema, JSON.parse(bytes), PACKET), sha256(bytes));
  }

  private read<T>(schema: z.ZodType<T>, name: string): { value: T; hash: string } | null {
    let bytes: string;
    try { bytes = fs.readFileSync(path.join(this.folder, name), "utf8"); } catch { return null; }
    const value: any = take(schema, JSON.parse(bytes), name);
    if (value.id !== this.packet.id) throw new Error(`${name} is of another review.`);
    return { value, hash: sha256(bytes) };
  }

  /** Sealed when the review was prepared, so that nobody writes in it what the reviewer found. */
  public artist(): ArtistView {
    const artist = this.read(sealedSchema, ARTIST);
    if (!artist || artist.hash !== this.packet.artistSealed) throw new Error(`${ARTIST} is not the one that was sealed before the review. This review is not worth anything: prepare a new one.`);
    return take(artistSchema, JSON.parse(Buffer.from(artist.value.sealed, "base64").toString("utf8")), ARTIST);
  }
  /** The steps so far. Each one holds the hash of the one before it, so what was changed after the next one was written is found out here. */
  private steps(): { first: Step<FirstLook> | null; asked: Step<Asked> | null; compared: Step<Compared> | null; answers: Step<ArtistAnswers> | null } {
    const first = this.read(firstSchema, FIRST), asked = this.read(askedSchema, ASKED), compared = this.read(comparedSchema, COMPARED), answers = this.read(answersSchema, ANSWERS);
    if (first && first.value.packet !== this.packetHash) throw new Error(`${PICTURES}/${PACKET} was changed after the first look. Prepare a new review.`);
    for (const [next, before, hashOfBefore, name] of [[asked, first, asked?.value.firstLook, FIRST], [compared, asked, compared?.value.after, ASKED], [answers, compared, answers?.value.compared, COMPARED]] as const) {
      if (next && before?.hash !== hashOfBefore) throw new Error(`${name} was changed after the next step was written. This review is not worth anything: prepare a new one.`);
    }
    return { first, asked, compared, answers };
  }
  public firstLook(): FirstLook | null { return this.steps().first?.value ?? null; }

  /** A criticism points to a picture and to a place in the drawing. */
  private checkEvidence(findings: ReadonlyArray<z.infer<typeof findingInput>>): void {
    const { pictures } = this.packet, unknown = findings.find(({ picture }) => !pictures.some(({ file }) => file === picture));
    if (unknown) throw new Error(`There is no picture '${unknown.picture}'. They are: ${pictures.map(({ file }) => file).join(", ")}.`);
    this.checkRegions(findings);
  }
  private checkRegions(places: ReadonlyArray<{ region: number[]; seen: string }>): void {
    const { width, height } = this.packet;
    for (const { region: [x, y, across, down], seen } of places) {
      if (across < 1 || down < 1 || x + across > width || y + down > height) throw new Error(`The region ${[x, y, across, down].join(",")} is outside the drawing, which has ${width}x${height} pixels: "${seen.slice(0, 60)}"`);
    }
  }
  /** What covers most of the drawing says that something is wrong, and not that this very thing was seen. */
  private coversMost([x, y, across, down]: readonly number[]): boolean {
    const [left, top, width, height] = this.packet.painted, shared = Math.max(0, Math.min(x + across, left + width) - Math.max(x, left)) * Math.max(0, Math.min(y + down, top + height) - Math.max(y, top));
    return shared * 2 > width * height;
  }

  /** Every finding, from the step that it came in. The number goes on from one step to the next. */
  public findings(): Finding[] { const { first, asked, compared } = this.steps(); return [first, asked, compared].flatMap((step) => step?.value.findings ?? []); }
  private numbered(findings: ReadonlyArray<z.infer<typeof findingInput>>): Finding[] {
    this.checkEvidence(findings);
    const before = this.findings().length;
    return findings.map((finding, index) => ({ id: `finding-${before + index + 1}`, ...finding }));
  }

  public recordFirstLook(input: unknown, now = new Date()): FirstLook {
    const look = take(firstInput, input, "The first look"), { id, pictures } = this.packet;
    const unseen = pictures.filter(({ check }) => !look.opened.some((number) => checkOf(id, number) === check)).map(({ file }) => file);
    if (unseen.length) throw new Error(`Open every picture and give the number written under each one. Without the right number: ${unseen.join(", ")}.`);
    const silent = REVIEW_ASPECTS.filter((aspect) => !look.aspects[aspect]);
    if (silent.length) throw new Error(`Say what you see for each thing, also when it is good. Missing: ${silent.join(", ")}.`);
    const said = [look.reading, ...Object.values(look.aspects), ...look.findings.map(({ seen }) => seen)];
    if (new Set(said).size !== said.length) throw new Error("The same text is there twice. Say what is seen in each case.");
    this.checkEvidence(look.findings);
    const lost = look.parts.find(({ told, finding }) => !told && !look.findings.some((_, index) => finding === `finding-${index + 1}`));
    if (lost) throw new Error(`'${lost.part}' cannot be told at real size: say in 'finding' which one it is. They are counted in the order of the list, from finding-1.`);
    this.checkRegions(look.parts.map(({ part, region: place }) => ({ region: place, seen: part })));
    // The same words in the mouth of both would be one look, and not two.
    const artist = this.artist(), copied = look.findings.find(({ seen, problem }) => artist.defects.some((one) => [seen, problem].includes(one.seen)));
    if (copied) throw new Error("A criticism has the very words of the artist. The first look is only of the pictures.");
    const value = { format: FORMAT, kind: "first_look" as const, id, packet: this.packetHash, ...look, findings: look.findings.map((finding, index) => ({ id: `finding-${index + 1}`, ...finding })), recordedAt: now.toISOString() };
    writeOnce(path.join(this.folder, FIRST), value);
    return this.firstLook()!;
  }

  /** What was asked for says what the drawing is for, and some defects are only seen by who knows it. It comes after the first look, and before what the artist thinks. */
  public recordAsked(input: unknown, now = new Date()): Asked {
    const { first } = this.steps();
    if (!first) throw new Error("The first look comes before. Until then, nothing about this drawing is told.");
    const { asked, findings } = take(askedInput, input, "What was asked"), more = this.numbered(findings), known = [...this.firstLook()!.findings, ...more];
    each("item that was asked for", this.artist().asked.map((_, index) => index + 1), asked.map(({ item }) => item));
    for (const { item, met, finding } of asked) if (met !== "yes" && !known.some(({ id }) => id === finding)) throw new Error(`Item ${item} is not met: say in 'finding' which one shows it. A new one goes in 'findings', and is finding-${this.findings().length + 1} and on.`);
    writeOnce(path.join(this.folder, ASKED), { format: FORMAT, kind: "asked", id: this.packet.id, firstLook: first.hash, asked, findings: more, recordedAt: now.toISOString() });
    return this.read(askedSchema, ASKED)!.value;
  }

  public recordComparison(input: unknown, now = new Date()): Compared {
    const before = this.steps().asked;
    if (!before) throw new Error("The first look comes before, and then what was asked for. Until then, nothing else about this drawing is told.");
    const compared = take(comparedInput, input, "The comparison"), { defects, lessons } = this.artist(), findings = this.findings(), more = this.numbered(compared.findings);
    each("lesson", lessons.map(({ id }) => id), compared.lessons.map(({ lesson }) => lesson));
    each("defect that the artist saw", defects.map(({ id }) => id), compared.artist.map(({ defect: one }) => one));
    for (const { lesson, back, finding } of compared.lessons) if (back && ![...findings, ...more].some(({ id }) => id === finding)) throw new Error(`${lesson} is back: say in 'finding' which one shows it. A new one goes in 'findings', and is finding-${findings.length + 1} and on.`);
    for (const { finding } of compared.artist) if (finding !== undefined && !findings.some(({ id }) => id === finding)) throw new Error(`There is no '${finding}' from before the words of the artist were known.`);
    for (const { defect: name, result, finding, why, severity } of compared.artist) {
      const { at } = defects.find(({ id }) => id === name)!, same = findings.find(({ id }) => id === finding);
      if (result === "same" && !same) throw new Error(`${name}: say in 'finding' which one of yours it is.`);
      if (result === "same" && at && distance(at, same!.region) > NEAR) throw new Error(`${name} is at ${at.join(",")}, and ${finding} is about ${same!.region.join(",")}, which is another place. If you did not have it, it was missed.`);
      if (result === "same" && at && this.coversMost(same!.region)) throw new Error(`${finding} is about ${same!.region.join(",")}, which is most of the drawing, so it does not show that you had seen ${name}, at ${at.join(",")}. Point to another one, or answer 'missed'.`);
      if (result === "missed" && (why ?? "").trim().length < SHORTEST) throw new Error(`${name}: say in 'why' how the first look could miss it: it was not in the pictures, it was too small, no question led to it, or it was seen and not told.`);
      if (result === "missed" && !severity) throw new Error(`${name}: say in 'severity' how much it harms the drawing, now that you see it. A small one is told, and does not undo your look. The artist may say that it matters.`);
    }
    writeOnce(path.join(this.folder, COMPARED), { format: FORMAT, kind: "compared", id: this.packet.id, after: before.hash, ...compared, findings: more, recordedAt: now.toISOString() });
    return this.read(comparedSchema, COMPARED)!.value;
  }

  public recordAnswers(input: unknown, now = new Date()): ArtistAnswers {
    const { compared } = this.steps();
    if (!compared) throw new Error("The artist answers after the comparison.");
    const { answers, matters } = take(answersInput, input, "The answers"), findings = this.findings(), given = answers.map(({ finding }) => finding);
    each("finding", findings.map(({ id }) => id), given);
    const notMissed = matters.find((one) => !compared.value.artist.some(({ defect: id, result }) => id === one && result !== "same"));
    if (notMissed) throw new Error(`${notMissed} is not among the defects that were missed, or that the reviewer does not take for one.`);
    for (const { finding, verdict, tried } of answers) if (verdict === "limit" && (tried ?? "").trim().length < SHORTEST) throw new Error(`${finding}: a limit is known by trying. Say in 'tried' what was tried and what it cost, or that the user asked to keep this part as it is. Otherwise answer 'fix'.`);
    writeOnce(path.join(this.folder, ANSWERS), { format: FORMAT, kind: "answers", id: this.packet.id, compared: compared.hash, answers, matters, recordedAt: now.toISOString() });
    return this.read(answersSchema, ANSWERS)!.value;
  }

  public status(): ReviewStatus {
    const artist = this.artist(), steps = this.steps(), first = steps.first?.value, asked = steps.asked?.value, compared = steps.compared?.value, answered = steps.answers?.value, answers = answered?.answers ?? null;
    const findings = this.findings(), of = (verdict: string) => (answers ?? []).filter((one) => one.verdict === verdict).map(({ finding, why, tried }) => { const lesson = compared?.lessons.find((other) => other.back && other.finding === finding)?.lesson; return { finding: findings.find(({ id }) => id === finding)!, why, tried, ...(lesson ? { lesson } : {}) }; });
    const said = (compared?.artist ?? []).map((one) => ({ ...one, matters: Boolean(answered?.matters.includes(one.defect)), defect: artist.defects.find(({ id }) => id === one.defect)! }));
    // What the artist sees and the reviewer does not is never settled by the reviewer alone.
    const missed = said.filter(({ result, severity, matters }) => result !== "same" && (matters || (result === "missed" && severity !== "low"))).map(({ defect, why, seen }) => ({ defect, why: why ?? seen }));
    const missedSmall = said.filter(({ result, severity, matters }) => result === "missed" && severity === "low" && !matters).map(({ defect, why }) => ({ defect, why: why! }));
    const disputed = said.filter(({ result, matters }) => result === "disagree" && !matters).map(({ defect, seen }) => ({ defect, why: seen, accepted: answered ? true as const : null }));
    const own = first?.reviewer.role === "artist" || Boolean(first?.reviewer.knew.includes("artist_reasons")), waits = !answers && (findings.length > 0 || disputed.length > 0), toFix = of("fix").map(({ finding }) => finding);
    const missing = [
      ...(!first ? ["the first look of somebody who did not make it"] : own ? ["a look by somebody who did not make it and was not told the reasons of the artist"] : []),
      ...(first && !asked ? ["what was asked for, item by item"] : []),
      ...(first && !compared ? ["the comparison with the earlier criticisms and with what the artist saw"] : []),
      ...(missed.length ? [`another look: this one missed ${missed.length} defect(s) that the artist saw`] : []),
      ...(compared && waits ? [`the answer of the artist to each finding${disputed.length ? `, and to ${disputed.length} defect(s) of theirs that the reviewer does not take for one` : ""}`] : []),
      ...(toFix.length ? [`${toFix.length} finding(s) to fix, and then a new review`] : []),
    ];
    return {
      id: this.packet.id, painted: this.packet.painted, reviewer: first?.reviewer ?? null, own, blind: Boolean(first && !own && first.reviewer.knew.every((one) => one === "nothing")), guided: this.packet.alsoLookFor.length > 0,
      satisfactory: Boolean(first && compared && !own && missed.length === 0 && (answered || disputed.length === 0)), missing, missed, missedSmall, disputed,
      notMet: (asked?.asked ?? []).filter(({ met }) => met !== "yes").map(({ item }) => artist.asked[item - 1]), back: (compared?.lessons ?? []).filter(({ back }) => back).map(({ lesson }) => lesson),
      open: answers ? [] : findings, toFix,
      limits: of("limit").map((one) => { const left = said.find(({ finding, notTried }) => notTried && finding === one.finding.id)?.notTried; return left ? { ...one, notTried: left } : one; }), disagreed: of("disagree"),
    };
  }
}
