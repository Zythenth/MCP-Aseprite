import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { describeIssues, LibraryError, nameSchema, SUBJECT_FIELDS } from "../library/libraryConfig.js";
import { DIRECTIONS } from "../export/atlas.js";

export const PROFILE_FORMAT = 1;

const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Write the color as #RRGGBB.").transform((value) => value.toUpperCase());
const expression = z.string().max(300).superRefine((value, context) => {
  try { new RegExp(value); } catch { context.addIssue({ code: "custom", message: "This is not a valid regular expression." }); }
});
const range = z.tuple([z.number().int().min(1).max(1024), z.number().int().min(1).max(1024)]).refine(([from, to]) => from <= to, "The first number is the smallest one.");
const names = z.array(z.string().min(1).max(128)).max(64);

const directions = z.array(z.enum(DIRECTIONS)).max(8);

const actionSchema = z.object({
  /** How many frames each direction may have. */
  frames: range,
  /** Instead of the ones of the type. Empty: this action is the same seen from every side, and its tag is its name. */
  directions: directions.optional(),
  /** Whether it goes on repeating. Without it, both are fine. */
  loop: z.boolean().optional(),
  /** Events that some frame of every direction must have. */
  events: names.default([]),
}).strict();

const typeSchema = z.object({
  /** Sizes of the canvas, as [width, height]. */
  sizes: z.array(z.tuple([z.number().int().positive(), z.number().int().positive()])).min(1).max(64).optional(),
  /** Every action has a tag for each one of these. Empty: the tag is the name of the action. */
  directions: directions.default([]),
  /** How many frames the whole sprite may have, such as the states of a building. */
  frames: range.optional(),
  /** Every frame is a tile that may stay beside itself and beside any other one. */
  tiles: z.boolean().default(false),
  /** Instead of the one of the project. */
  noPartialAlpha: z.boolean().optional(),
  /** Tags of other actions are pointed out. Without this list, any action is fine. */
  actions: z.record(nameSchema, actionSchema).optional(),
  /** Anchors that every frame must have. */
  anchors: names.default([]),
}).strict();

/**
 * What the art of one project has to follow. It is a file of the project, outside this program: the server only reads
 * it and tells what differs, and every rule in it is a choice of the project.
 */
const DELIVERY_FIELDS: readonly string[] = [...SUBJECT_FIELDS, "assetId"];
/** A file of the project, such as "art/{faction}/{type}/{assetId}.png". */
const placeOf = (extension: string) => z.string().min(1).max(300).superRefine((value, context) => {
  const problem = (message: string): void => context.addIssue({ code: "custom", message });
  const unknown = [...value.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]).find((field) => !DELIVERY_FIELDS.includes(field));
  if (unknown !== undefined) return problem(`Unknown field {${unknown}}. Known fields: ${DELIVERY_FIELDS.join(", ")}.`);
  const parts = value.split("/"), file = parts.pop()!;
  if (!file.endsWith(extension) || !file.includes("{assetId}")) problem(`The name of the file has {assetId} and ends in ${extension}.`);
  const bad = [...parts, file.slice(0, -extension.length)].find((part) => !nameSchema.safeParse(part.replace(/\{[^{}]*\}/g, "x")).success);
  if (bad !== undefined) problem(`'${bad}' is not a valid name. Use '/' between folders, from the folder of the project, and no '..'.`);
});
const folderOf = (place: string): string => place.slice(0, place.lastIndexOf("/") + 1);

export const profileSchema = z.object({
  format: z.literal(PROFILE_FORMAT),
  project: nameSchema,
  assetIdPattern: expression.optional(),
  /** How a tag is named. Fields: {action} and {direction}. */
  tagName: z.string().regex(/^[A-Za-z0-9_-]*\{action\}[A-Za-z0-9_-]*\{direction\}[A-Za-z0-9_-]*$/, "It has {action} and then {direction}, with letters, digits, '-' and '_' around them.").default("{action}_{direction}"),
  /** Other names for the directions, such as { "N": "north" }. */
  directionNames: z.partialRecord(z.enum(DIRECTIONS), nameSchema).default({}),
  /** With this, a pixel is either opaque or not there. A type may say otherwise. */
  noPartialAlpha: z.boolean().default(false),
  /** Colors that any piece may use. */
  sharedColors: z.array(color).max(256).default([]),
  /** Without colors, the pieces of the faction may use any color. */
  factions: z.record(nameSchema, z.object({ colors: z.array(color).max(256).optional() }).strict()).optional(),
  types: z.record(nameSchema, typeSchema).optional(),
  categories: z.array(nameSchema).max(200).optional(),
  /** Every anchor and event that may exist. Others are pointed out. */
  anchorNames: names.optional(),
  eventNames: names.optional(),
  /** Where the approved art goes, in the folder of the project. Without it, it stays in the library. */
  delivery: z.object({ image: placeOf(".png"), atlas: placeOf(".json"), source: placeOf(".aseprite").optional() }).strict()
    .refine(({ image, atlas }) => folderOf(image) === folderOf(atlas), "The image and the atlas stay in the same folder.").optional(),
}).strict().superRefine((profile, context) => {
  const listed = (list: readonly string[] | undefined, used: readonly string[], where: Array<string | number>, what: string): void => {
    const unknown = list && used.find((name) => !list.includes(name));
    if (unknown !== undefined) context.addIssue({ code: "custom", path: where, message: `'${unknown}' is not in ${what}.` });
  };
  for (const [type, { anchors, actions = {} }] of Object.entries(profile.types ?? {})) {
    listed(profile.anchorNames, anchors, ["types", type, "anchors"], "anchorNames");
    for (const [action, { events }] of Object.entries(actions)) listed(profile.eventNames, events, ["types", type, "actions", action, "events"], "eventNames");
  }
  const spoken = DIRECTIONS.map((direction) => (profile.directionNames[direction] ?? direction).toLowerCase());
  if (new Set(spoken).size < spoken.length) context.addIssue({ code: "custom", path: ["directionNames"], message: "Two directions have the same name." });
});
export type ProjectProfile = z.infer<typeof profileSchema>;

/** The file comes only from the environment, so no tool call can choose the rules that the art is compared with. */
export function loadProfile(raw: string | undefined = process.env.ASEPRITE_PROJECT_PROFILE): ProjectProfile | null {
  const file = raw?.trim();
  if (!file) return null;
  const bad = (message: string): never => { throw new LibraryError("PROJECT_PROFILE", message); };
  if (!path.isAbsolute(file)) bad("ASEPRITE_PROJECT_PROFILE must be an absolute path.");
  let text = "", value: unknown;
  try { text = fs.readFileSync(file, "utf8"); } catch { bad("The file in ASEPRITE_PROJECT_PROFILE cannot be read."); }
  try { value = JSON.parse(text); } catch { bad("The project profile is not valid JSON."); }
  const parsed = profileSchema.safeParse(value);
  return parsed.success ? parsed.data : bad(`The project profile has a problem. ${describeIssues(parsed.error)}`);
}

/** The action and the direction in the name of a tag, or null when it does not follow the profile. */
export function readTagName({ tagName, directionNames }: Pick<ProjectProfile, "tagName" | "directionNames">, name: string): { action: string; direction: (typeof DIRECTIONS)[number] } | null {
  const [before, middle, after] = tagName.split(/\{action\}|\{direction\}/);
  // The longest name first, so that NE is not read as E.
  const spoken = DIRECTIONS.map((direction) => ({ direction, text: directionNames[direction] ?? direction })).sort((left, right) => right.text.length - left.text.length);
  for (const { direction, text } of spoken) {
    const end = `${middle}${text}${after}`;
    if (name.startsWith(before) && name.endsWith(end) && name.length > before.length + end.length) return { action: name.slice(before.length, name.length - end.length), direction };
  }
  return null;
}
