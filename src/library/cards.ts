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
  anchors: z.array(z.object({ name: z.string().min(1).max(128), positions: z.string().max(8000).regex(POSITIONS) }).strict()).max(64),
  events: z.array(z.object({ name: z.string().min(1).max(128), frameNumber: z.number().int().positive(), payload: z.string().max(1024).optional() }).strict()).max(256),
}).strict();
export type Markers = z.infer<typeof markersSchema>;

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
  measured: z.record(z.unknown()),
  /** Written by the agent. It is an opinion and never changes the state of the version. */
  agentOpinion: z.object({ author: z.literal("agent"), text: z.string().max(4000) }).strict().nullable(),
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
  if (card.decision !== "approved" && !card.reason) context.addIssue({ code: z.ZodIssueCode.custom, path: ["reason"], message: "A refusal needs a category and a text." });
});
export type DecisionCard = z.infer<typeof decisionCardSchema>;

export const MEASURES = ["canvasWidth", "canvasHeight", "figureWidth", "figureHeight", "colors", "frames"] as const;
export type Measure = (typeof MEASURES)[number];
export const limitSchema = z.object({
  measure: z.enum(MEASURES), min: z.number().int().min(0).optional(), max: z.number().int().min(0).optional(),
}).strict().superRefine(({ min, max }, context) => {
  if (min === undefined && max === undefined) context.addIssue({ code: z.ZodIssueCode.custom, message: "A limit needs min, max or both." });
  else if (min !== undefined && max !== undefined && min > max) context.addIssue({ code: z.ZodIssueCode.custom, message: "min is larger than max." });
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
