import { z } from "zod";
import { POSITIONS } from "../export/anchors.js";
import { LIBRARY_FORMAT, nameSchema } from "./libraryConfig.js";

const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const dateSchema = z.string().datetime();
const versionSchema = z.number().int().min(1).max(9999);
const fileNameSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,60}\.[a-z0-9]{2,9}$/);

/** What a drawing is about. Every field is optional except where the operation asks for it. */
export const subjectSchema = z.object({
  project: nameSchema.optional(),
  faction: nameSchema.optional(),
  type: nameSchema.optional(),
  group: nameSchema.optional(),
  entity: nameSchema.optional(),
  animation: nameSchema.optional(),
  category: nameSchema.optional(),
}).strict();
export type Subject = z.infer<typeof subjectSchema>;

/** An image that came from outside. It never becomes an original or an approved one. */
export const referenceCardSchema = z.object({
  format: z.literal(LIBRARY_FORMAT),
  kind: z.literal("external_reference"),
  id: nameSchema,
  title: z.string().min(1).max(160),
  author: z.string().max(160).optional(),
  sourceUrl: z.string().max(500).optional(),
  license: z.string().max(160).optional(),
  /** Only a person confirms a license, by editing this file. Tools always write false. */
  licenseConfirmed: z.boolean(),
  allowedUse: z.enum(["consult", "palette", "none"]),
  subject: subjectSchema,
  tags: z.array(nameSchema).max(24),
  note: z.string().max(600).optional(),
  file: z.object({
    name: fileNameSchema, sha256: hashSchema,
    width: z.number().int().positive().optional(), height: z.number().int().positive().optional(),
  }).strict(),
  /** Smaller PNG made when the image was filed. JPEG and WebP can only be shown through it. */
  preview: z.object({ name: z.literal("preview.png"), sha256: hashSchema }).strict().optional(),
  addedAt: dateSchema,
}).strict();
export type ReferenceCard = z.infer<typeof referenceCardSchema>;

export const frameTagSchema = z.object({
  name: z.string().min(1).max(128),
  from: z.number().int().positive(),
  to: z.number().int().positive(),
  direction: z.enum(["forward", "reverse", "pingpong", "pingpong_reverse"]),
  repeats: z.number().int().min(0),
}).strict();
export type FrameTag = z.infer<typeof frameTagSchema>;

export const consultedSchema = z.object({ id: nameSchema, version: versionSchema.optional() }).strict();

export const markersSchema = z.object({
  anchors: z.array(z.object({ name: z.string().min(1).max(128), positions: z.string().max(16_384).regex(POSITIONS) }).strict()).max(64),
  events: z.array(z.object({ name: z.string().min(1).max(128), frameNumber: z.number().int().positive(), payload: z.string().max(1024).optional() }).strict()).max(256),
}).strict();
export type Markers = z.infer<typeof markersSchema>;

const seenInReview = { frame: z.number().int().positive(), aspect: z.string().max(40), /** Which one, when the aspect is a lesson. */ lesson: nameSchema.optional(), /** The pixel, when it is something that the artist saw and no question asked. */ place: z.string().max(12).optional(), seen: z.string().max(600) };
const seenOutside = { aspect: z.string().max(40), severity: z.string().max(12), seen: z.string().max(600) };

/** A frozen version. It says what was submitted and never whether it was approved. */
export const candidateCardSchema = z.object({
  format: z.literal(LIBRARY_FORMAT),
  kind: z.literal("candidate"),
  assetId: nameSchema,
  version: versionSchema,
  basedOn: versionSchema.nullable(),
  origin: z.literal("original"),
  /** Trial pieces are never sent to the official folder. */
  trial: z.boolean(),
  subject: subjectSchema,
  artHash: hashSchema,
  frames: z.object({
    count: z.number().int().min(1).max(1024), width: z.number().int().positive(), height: z.number().int().positive(),
    durationsMs: z.array(z.number().int().positive()), tags: z.array(frameTagSchema).max(256),
  }).strict(),
  sheet: z.object({ file: fileNameSchema, sha256: hashSchema, columns: z.number().int().positive(), rows: z.number().int().positive() }).strict(),
  art: z.object({ file: fileNameSchema, sha256: hashSchema }).strict(),
  /** What the game reads besides the pixels. The decision of the person is about this too. */
  markers: markersSchema.optional(),
  consulted: z.array(consultedSchema).max(64),
  /** Measured by the server. */
  measured: z.record(z.string(), z.unknown()),
  /** Written by the agent. It is an opinion and never changes the state of the version. */
  agentOpinion: z.object({ author: z.literal("agent"), text: z.string().max(4000) }).strict().nullable(),
  /** What the agent saw when it looked at its own art aspect by aspect. Also an opinion. Missing in older cards. */
  selfReview: z.object({
    frames: z.number().int().min(1), reviewed: z.number().int().min(0),
    toFix: z.array(z.object(seenInReview).strict()).max(64),
    /** Said to be fixed and later to be right, with the same pixels. */
    takenBack: z.array(z.object(seenInReview).strict()).max(64),
    /** Frames that had something to fix, were changed, and were not looked at again. Missing in older cards. */
    notLookedAgain: z.array(z.number().int().positive()).max(1024).optional(),
    /** Weak, and tried without getting better. Missing in older cards. */
    limits: z.array(z.object({ ...seenInReview, tried: z.string().max(600) }).strict()).max(64).optional(),
    /** Doubts that the server measured and the agent answered that are right or on purpose. */
    doubtsSetAside: z.array(z.object({ ...seenInReview, verdict: z.enum(["right", "intended"]) }).strict()).max(64),
    /** Aspects that the server doubted, whatever the agent answered. */
    doubts: z.number().int().min(0),
  }).strict().optional(),
  /** What the agent left as it is where the person had criticized an earlier version of this drawing. Missing in older cards. */
  pointedOut: z.array(z.object({ aspect: z.string().max(40), seen: z.string().max(600), lesson: nameSchema, quoted: z.string().max(600) }).strict()).min(1).max(24).optional(),
  /** The look of somebody who did not make it, as it was when this was submitted. Null when nobody looked. Who it was is a report. */
  outsideReview: z.object({
    id: z.string().max(40), frames: z.number().int().positive(), framesLooked: z.number().int().min(0), reviewer: z.object({ role: z.string().max(20), knew: z.array(z.string().max(30)).max(8) }).strict().nullable(), blind: z.boolean(), /** With questions that came from what earlier looks did not see. */ guided: z.boolean(), satisfactory: z.boolean(), missing: z.array(z.string().max(300)).max(8), back: z.array(nameSchema).max(12), notMet: z.array(z.string().max(400)).max(12), missedSmall: z.number().int().min(0),
    /** What the artist saw, that matters, and that this look did not find. */
    missed: z.number().int().min(0),
    /** Reviews that were gone or changed. */
    lost: z.number().int().min(0),
    /** What the artist saw and is no defect for the reviewer. Null while the artist did not accept that. */
    disputed: z.array(z.object({ aspect: z.string().max(40), seen: z.string().max(600), why: z.string().max(600), accepted: z.literal(true).nullable() }).strict()).max(24),
    /** Left open by a look at another drawing of this, from before. */
    earlier: z.array(z.object(seenOutside).strict()).max(64),
    /** Found in that other drawing, and left as it was by the artist, who said why. */
    earlierAside: z.array(z.object(seenOutside).strict()).max(64), open: z.array(z.object(seenOutside).strict()).max(64),
    toFix: z.array(z.object(seenOutside).strict()).max(64), limits: z.array(z.object({ ...seenOutside, why: z.string().max(600), tried: z.string().max(600).optional(), notTried: z.string().max(400).optional() }).strict()).max(64), disagreed: z.array(z.object({ ...seenOutside, why: z.string().max(600) }).strict()).max(64),
  }).strict().nullable().optional(),
  createdAt: dateSchema,
}).strict();
export type CandidateCard = z.infer<typeof candidateCardSchema>;

/** Written once, from a click of the person in the editor window. */
export const decisionCardSchema = z.object({
  format: z.literal(LIBRARY_FORMAT),
  kind: z.literal("decision"),
  assetId: nameSchema,
  version: versionSchema,
  artHash: hashSchema,
  /** Hash of candidate.json as it was shown, so the decision also covers the files that card names. */
  candidateHash: hashSchema,
  decision: z.enum(["approved", "rejected", "changes_requested"]),
  reason: z.object({ category: nameSchema, text: z.string().min(1).max(2000) }).strict().nullable(),
  comment: z.string().max(2000).nullable(),
  shown: z.object({ tags: z.array(z.string().max(128)), frames: z.number().int().positive(), scale: z.number().positive() }).strict(),
  decidedAt: dateSchema,
  /** Kept for a signed decision, which is not in use. */
  signature: z.string().max(1000).nullable(),
}).strict().superRefine((card, context) => {
  if (card.decision !== "approved" && !card.reason) context.addIssue({ code: "custom", path: ["reason"], message: "A refusal needs a category and a text." });
});
export type DecisionCard = z.infer<typeof decisionCardSchema>;

export const MEASURES = ["canvasWidth", "canvasHeight", "figureWidth", "figureHeight", "colors", "frames"] as const;
export type Measure = (typeof MEASURES)[number];
export const limitSchema = z.object({
  measure: z.enum(MEASURES), min: z.number().int().min(0).optional(), max: z.number().int().min(0).optional(),
}).strict().superRefine(({ min, max }, context) => {
  if (min === undefined && max === undefined) context.addIssue({ code: "custom", message: "A limit needs min, max or both." });
  else if (min !== undefined && max !== undefined && min > max) context.addIssue({ code: "custom", message: "min is larger than max." });
});
export type Limit = z.infer<typeof limitSchema>;

/** A rule or a preference that somebody proposed. It says nothing about being accepted: that is in the answer of a person. */
export const standardCardSchema = z.object({
  format: z.literal(LIBRARY_FORMAT),
  kind: z.literal("standard"),
  id: nameSchema,
  rule: z.string().min(1).max(300),
  /** What it applies to. An empty subject is the whole project. */
  subject: subjectSchema,
  source: z.object({ kind: z.enum(["document", "person", "approved_art"]), text: z.string().min(1).max(300) }).strict(),
  limit: limitSchema.optional(),
  /** The rule that this one takes the place of, once it is confirmed. */
  replaces: nameSchema.optional(),
  proposedAt: dateSchema,
}).strict();
export type StandardCard = z.infer<typeof standardCardSchema>;

/** Written once, from a click of the person, like a decision. */
export const standardAnswerSchema = z.object({
  format: z.literal(LIBRARY_FORMAT),
  kind: z.literal("standard_answer"),
  id: nameSchema,
  /** Hash of the proposal as it was shown. */
  proposalHash: hashSchema,
  answer: z.enum(["confirmed", "refused"]),
  /** Copied from the proposal, so that the old rule stays replaced whatever happens to the new one. */
  replaces: nameSchema.optional(),
  comment: z.string().max(2000).nullable(),
  answeredAt: dateSchema,
  signature: z.string().max(1000).nullable(),
}).strict();
export type StandardAnswer = z.infer<typeof standardAnswerSchema>;

export const VERDICTS = ["approved", "refused", "changes", "better", "withdrawn"] as const;
export type Verdict = (typeof VERDICTS)[number];
export const FEEDBACK_ASPECTS = ["contact", "anatomy", "proportion", "silhouette", "light", "shade", "volume", "palette", "outline", "detail", "coherence", "motion", "process", "other"] as const;

/**
 * What a person said about art, or about the way of painting it, outside of the decision window. The agent wrote it down,
 * so it proves nothing: `target` keeps a method that pleased apart from art that did not. Art is approved by a press or,
 * where the owner of the library lets a chat count, by a "verdict" about one version, with where they said it.
 * A `style` is what they like in outside references, as a set: a direction to follow, and no approval of any picture in it.
 * A `lesson` is what they said of a correction that a lesson shows.
 */
export const feedbackCardSchema = z.object({
  format: z.literal(LIBRARY_FORMAT),
  kind: z.literal("feedback"),
  id: nameSchema,
  target: z.enum(["method", "art", "style", "lesson"]),
  /** Whether they want to go on with the way of painting. Art has no such field. */
  keepMethod: z.boolean().optional(),
  /** Only for a style: the tags of the references that show it. */
  referenceTags: z.array(nameSchema).min(1).max(8).optional(),
  /** Only for a lesson. The hash is of the correction that they saw, written by the server. */
  lesson: z.object({ id: nameSchema, correction: z.number().int().min(1).max(999).optional(), hash: hashSchema.optional() }).strict().optional(),
  /** `changes`: they did not take it as it is, and said what is missing. `better` is praise that approves nothing. `withdrawn`: the criticism itself is no longer worth. */
  verdict: z.enum(VERDICTS).optional(),
  /** Where they said it, so that somebody else can read it there: the link or the number of a message. */
  saidIn: z.string().min(1).max(300).optional(),
  subject: subjectSchema,
  /** The hash is of the version that they saw, written by the server when there is a verdict about it. */
  item: z.object({ assetId: nameSchema, version: versionSchema.optional(), hash: hashSchema.optional() }).strict().optional(),
  /** When and where they saw that version, if that was before it was in the library. */
  shown: z.object({ at: dateSchema, in: z.string().min(1).max(300) }).strict().optional(),
  points: z.array(z.object({ aspect: z.enum(FEEDBACK_ASPECTS), text: z.string().min(1).max(300) }).strict()).min(1).max(12),
  /** Their words, as they were written. */
  quote: z.string().min(1).max(2000),
  saidAt: dateSchema,
  reportedBy: z.literal("agent"),
  addedAt: dateSchema,
}).strict().superRefine(({ target, keepMethod, referenceTags, lesson, verdict, saidIn, item, shown }, context) => {
  const wrong = (field: string, message: string): void => context.addIssue({ code: "custom", path: [field], message });
  if (target !== "lesson" && lesson) wrong("lesson", "Only for target 'lesson'.");
  if (verdict && target !== "lesson" && target !== "art") wrong("verdict", "Only for target 'art' or 'lesson'.");
  if (shown && !(target === "art" && verdict)) wrong("shown", "Only for a verdict about a version.");
  if (target === "art" && verdict) {
    if (verdict === "withdrawn") wrong("verdict", "Of a version, say 'refused' or 'changes'. Only a criticism is withdrawn.");
    if (item?.version === undefined) wrong("item", "Say which version they saw. Submit the art first, if it is not in the library.");
    if (verdict === "approved" && !saidIn) wrong("saidIn", "An approval needs the place where they said it, so that it can be read there.");
  }
  if (target === "lesson") {
    if (keepMethod !== undefined) wrong("keepMethod", "Only for target 'method'.");
    if (!lesson) wrong("lesson", "Say which lesson it is about.");
    else if (!verdict) wrong("verdict", "Say what they decided about it.");
    else if (verdict === "withdrawn" ? lesson.correction !== undefined : lesson.correction === undefined) wrong("lesson", verdict === "withdrawn" ? "What is withdrawn is the lesson, not one correction." : "Say which correction they saw.");
    if ((verdict === "approved" || verdict === "withdrawn") && !saidIn) wrong("saidIn", `${verdict === "approved" ? "An approval" : "Taking a criticism back"} needs the place where they said it, so that it can be read there.`);
  }
  if (target !== "style" && referenceTags) context.addIssue({ code: "custom", path: ["referenceTags"], message: "Only a style is about references. Use target 'style'." });
  if (target === "style" && keepMethod !== undefined) context.addIssue({ code: "custom", path: ["keepMethod"], message: "Only for target 'method'." });
  if (target === "art" && keepMethod !== undefined) context.addIssue({ code: "custom", path: ["keepMethod"], message: "This is about art. What they decided of one version goes in 'verdict'." });
});
export type FeedbackCard = z.infer<typeof feedbackCardSchema>;

const coordinate = z.number().int().min(0).max(65535);
export const lessonRegionSchema = z.object({ x: coordinate, y: coordinate, width: coordinate.min(1), height: coordinate.min(1) }).strict();
const lessonPictureSchema = z.object({
  file: fileNameSchema, sha256: hashSchema, width: z.number().int().positive(), height: z.number().int().positive(),
  /** Where the problem is, or was. */
  region: lessonRegionSchema.optional(),
}).strict();
export type LessonPicture = z.infer<typeof lessonPictureSchema>;

/**
 * What an agent learned from art that a person criticized. Their words stay in the feedback cards of `from`. Everything
 * else here was written by the agent: it is a question to ask of the next drawings, never a rule or a shape to repeat.
 */
export const lessonCardSchema = z.object({
  format: z.literal(LIBRARY_FORMAT),
  kind: z.literal("lesson"),
  id: nameSchema,
  from: z.array(nameSchema).min(1).max(4),
  /** The part of the first one that is about this, copied from it. One message often points out several things. */
  excerpt: z.string().min(1).max(600).optional(),
  /** Of what the criticized art is. It ranks the search and hides nothing from other subjects. */
  subject: subjectSchema,
  aspects: z.array(z.enum(FEEDBACK_ASPECTS)).min(1).max(4),
  /** What the problem is about, in words that other kinds of drawing share, such as joint or grip. */
  traits: z.array(nameSchema).min(1).max(12),
  /** It can happen in any drawing, whatever it is of. */
  anyDrawing: z.boolean(),
  diagnosis: z.string().min(1).max(600),
  principle: z.string().min(1).max(300),
  lookFor: z.string().min(1).max(300),
  picture: lessonPictureSchema,
  /** Color behind the pictures, for a problem that only shows over it. */
  over: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  replaces: nameSchema.optional(),
  writtenBy: z.literal("agent"),
  addedAt: dateSchema,
}).strict();
export type LessonCard = z.infer<typeof lessonCardSchema>;

/** One try at solving it. It says what changed and never whether it was approved. */
export const correctionCardSchema = z.object({
  format: z.literal(LIBRARY_FORMAT),
  kind: z.literal("correction"),
  lesson: nameSchema,
  lessonHash: hashSchema,
  number: z.number().int().min(1).max(999),
  change: z.string().min(1).max(600),
  picture: lessonPictureSchema,
  /** When and where the person saw it, if that was before it was filed. */
  shown: z.object({ at: dateSchema, in: z.string().min(1).max(300) }).strict().optional(),
  writtenBy: z.literal("agent"),
  addedAt: dateSchema,
}).strict();
export type CorrectionCard = z.infer<typeof correctionCardSchema>;

/** Written once, from a press of the person, like a decision. */
export const correctionAnswerSchema = z.object({
  format: z.literal(LIBRARY_FORMAT),
  kind: z.literal("correction_answer"),
  lesson: nameSchema,
  number: z.number().int().min(1).max(999),
  correctionHash: hashSchema,
  answer: z.enum(["approved", "refused"]),
  comment: z.string().max(2000).nullable(),
  answeredAt: dateSchema,
  signature: z.string().max(1000).nullable(),
}).strict();
export type CorrectionAnswer = z.infer<typeof correctionAnswerSchema>;
