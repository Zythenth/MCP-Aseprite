import { createHash } from "node:crypto";
import { z } from "zod";
import type { ImageBuffer } from "../image/png.js";
import { visiblePixels } from "../image/pixelHash.js";
import type { Point } from "./anchors.js";
import { regionOf, type SheetLayout } from "./sheetLayout.js";

export const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export const ATLAS_FORMAT = "aseprite-mcp-atlas";
/** Changes when a program that reads the file would have to change. */
export const ATLAS_VERSION = 2;

const point = z.object({ x: z.number(), y: z.number() }).strict();
const whole = z.number().int().nonnegative(), size = z.number().int().positive();

/** Everything that a game needs to cut and play the sheet. Every position is in pixels of the image. */
export const atlasSchema = z.object({
  format: z.literal(ATLAS_FORMAT),
  formatVersion: z.literal(ATLAS_VERSION),
  id: z.string().min(1),
  delivery: z.enum(["draft", "final"]),
  humanApproval: z.object({ approvalId: z.string(), decision: z.literal("approved"), decidedAt: z.string(), contentHash: z.string() }).strict().optional(),
  image: z.object({ file: z.string().regex(/^[^/\\]+$/, "must be the name of a file in the same folder"), width: size, height: size, /** SHA-256 of the size and the visible pixels. */ pixels: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  scale: size,
  anchors: z.array(z.string().min(1)),
  frames: z.array(z.object({
    x: whole, y: whole, width: size, height: size,
    durationMs: size,
    /** One entry for each name in `anchors`, and null where that point is not in the art. It is relative to the frame. */
    anchors: z.record(z.string(), point.nullable()),
    events: z.array(z.object({ name: z.string().min(1), payload: z.string().optional() }).strict()),
  }).strict()).min(1),
  animations: z.array(z.object({
    name: z.string().min(1),
    /** The name without the direction. */
    action: z.string().min(1),
    direction: z.enum(DIRECTIONS).nullable(),
    loop: z.boolean(),
    /** Positions in `frames`, from 0, in the order to play them. The same one may appear more than once. */
    frames: z.array(whole).min(1),
  }).strict()).min(1),
}).strict();
export type Atlas = z.infer<typeof atlasSchema>;

const DIRECTION = /^(.+?)[_-](NE|SE|SW|NW|N|E|S|W)$/i;
export function splitDirection(name: string): Pick<Atlas["animations"][number], "action" | "direction"> {
  const found = DIRECTION.exec(name);
  return found ? { action: found[1], direction: found[2].toUpperCase() as Atlas["animations"][number]["direction"] } : { action: name, direction: null };
}

export function hashImage(image: ImageBuffer): string {
  return createHash("sha256").update(`${image.width}x${image.height}:`).update(visiblePixels(image)).digest("hex");
}

export function buildAtlas(source: {
  id: string;
  delivery: Pick<Atlas, "delivery" | "humanApproval">;
  file: string;
  image: ImageBuffer;
  scale: number;
  layout: SheetLayout;
  durationsMs: readonly number[];
  anchors: ReadonlyArray<{ name: string; positions: ReadonlyArray<Point | null> }>;
  events: ReadonlyArray<{ frameNumber: number; name: string; payload?: string }>;
  animations: ReadonlyArray<{ name: string; loop: boolean; frameNumbers: readonly number[] }>;
  /** How the project names its tags. */
  readName?: (name: string) => ReturnType<typeof splitDirection>;
}): Atlas {
  const { scale } = source;
  return {
    format: ATLAS_FORMAT, formatVersion: ATLAS_VERSION, id: source.id, ...source.delivery,
    image: { file: source.file, width: source.image.width, height: source.image.height, pixels: hashImage(source.image) },
    scale,
    anchors: source.anchors.map(({ name }) => name),
    frames: source.durationsMs.map((durationMs, index) => ({
      ...regionOf(index, source.layout), durationMs,
      anchors: Object.fromEntries(source.anchors.map(({ name, positions }) => { const at = positions[index]; return [name, at && { x: at.x * scale, y: at.y * scale }]; })),
      events: source.events.filter(({ frameNumber }) => frameNumber === index + 1).map(({ name, payload }) => ({ name, ...(payload === undefined ? {} : { payload }) })),
    })),
    animations: source.animations.map(({ name, loop, frameNumbers }) => ({ name, ...(source.readName ?? splitDirection)(name), loop, frames: frameNumbers.map((frame) => frame - 1) })),
  };
}

/** One line for each frame and each animation, so that a person can read it and a change shows up small. */
export function writeAtlas({ frames, animations, ...head }: Atlas): string {
  const list = (items: readonly unknown[]): string => `[\n    ${items.map((item) => JSON.stringify(item)).join(",\n    ")}\n  ]`;
  return `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "frames": ${list(frames)},\n  "animations": ${list(animations)}\n}\n`;
}

/** What is wrong with an atlas, each with the place in the file. With the image, it is also compared with the pixels. */
export function atlasProblems(value: unknown, image?: ImageBuffer): string[] {
  const parsed = atlasSchema.safeParse(value);
  if (!parsed.success) {
    return parsed.error.issues.map(({ path: where, message }) => {
      const place = where.reduce<string>((text, part) => typeof part === "number" ? `${text}[${part}]` : text ? `${text}.${String(part)}` : String(part), "") || "the file";
      const missing = where.length > 0 && where.reduce<any>((level, part) => level?.[part], value) === undefined;
      return missing ? `${place} is missing.` : `${place}: ${message}`;
    });
  }
  const atlas = parsed.data, problems: string[] = [];
  const repeated = (names: string[], what: string): void => { for (const name of new Set(names.filter((name, index) => names.indexOf(name) !== index))) problems.push(`${what} has '${name}' more than once.`); };
  repeated(atlas.anchors, "anchors");
  repeated(atlas.animations.map(({ name }) => name), "animations");
  const places = new Map<string, number>();
  atlas.frames.forEach((frame, index) => {
    if (frame.x + frame.width > atlas.image.width || frame.y + frame.height > atlas.image.height) problems.push(`frames[${index}] goes out of the image.`);
    const other = places.get(`${frame.x},${frame.y}`);
    if (other !== undefined) problems.push(`frames[${index}] is in the place of frames[${other}].`);
    places.set(`${frame.x},${frame.y}`, index);
    for (const name of atlas.anchors) if (!(name in frame.anchors)) problems.push(`frames[${index}].anchors.${name} is missing.`);
    for (const name of Object.keys(frame.anchors)) if (!atlas.anchors.includes(name)) problems.push(`frames[${index}].anchors.${name} is not in the list of anchors.`);
  });
  atlas.animations.forEach(({ name, frames }) => {
    const missing = frames.find((frame) => frame >= atlas.frames.length);
    if (missing !== undefined) problems.push(`animations '${name}' plays the frame ${missing}, and there are ${atlas.frames.length}.`);
  });
  if (atlas.delivery === "final" && !atlas.humanApproval) problems.push("humanApproval is missing, and the art is said to be final.");
  if (image) {
    if (image.width !== atlas.image.width || image.height !== atlas.image.height) problems.push(`The image has ${image.width}x${image.height} pixels, and the atlas describes ${atlas.image.width}x${atlas.image.height}.`);
    else if (hashImage(image) !== atlas.image.pixels) problems.push("The image is not the one that the atlas was made for.");
  }
  return problems;
}
