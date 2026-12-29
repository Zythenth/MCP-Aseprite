import { createHash } from "node:crypto";
import { z } from "zod";
import type { ImageBuffer } from "../image/png.js";
import { visiblePixels } from "../image/pixelHash.js";
import type { Point } from "./anchors.js";
import type { RegionTrack } from "./regions.js";
import { regionOf, type SheetLayout } from "./sheetLayout.js";
import type { TrimmedFrame } from "./trim.js";

export const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export const ATLAS_FORMAT = "aseprite-mcp-atlas";
/** Changes when a program that reads the file would have to change. The second one is for frames that were cut, or with regions. */
export const ATLAS_VERSIONS = [2, 3] as const;

const point = z.object({ x: z.number(), y: z.number() }).strict();
const whole = z.number().int().nonnegative(), size = z.number().int().positive();
const NEW_IN_3 = "is only in formatVersion 3";

/** Everything that a game needs to cut and play the sheet. Every position is in pixels of the image. */
export const atlasSchema = z.object({
  format: z.literal(ATLAS_FORMAT),
  formatVersion: z.union([z.literal(ATLAS_VERSIONS[0]), z.literal(ATLAS_VERSIONS[1])]),
  id: z.string().min(1),
  delivery: z.enum(["draft", "final"]),
  humanApproval: z.object({ approvalId: z.string(), decision: z.literal("approved"), decidedAt: z.string(), contentHash: z.string() }).strict().optional(),
  image: z.object({ file: z.string().regex(/^[^/\\]+$/, "must be the name of a file in the same folder"), width: size, height: size, /** SHA-256 of the size and the visible pixels. */ pixels: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  scale: size,
  /** From formatVersion 3. The size of a whole frame, before its empty margins were cut. */
  canvas: z.object({ width: size, height: size }).strict().optional(),
  anchors: z.array(z.string().min(1)),
  frames: z.array(z.object({
    x: whole, y: whole, width: size, height: size,
    /** From formatVersion 3. Where this part goes in the canvas. */
    offset: z.object({ x: whole, y: whole }).strict().optional(),
    durationMs: size,
    /** One entry for each name in `anchors`, and null where that point is not in the art. It is relative to the whole frame. */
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
  /** From formatVersion 3. Pieces with a name, such as a button. The place is relative to the whole frame, as the one of an anchor. */
  regions: z.array(z.object({
    name: z.string().min(1),
    /** Positions in `frames` where it is in this place. One that moves has an entry for each place. */
    frames: z.array(whole).min(1),
    x: whole, y: whole, width: size, height: size,
    /** Nine slices: the four corners keep their size, and what is between them stretches. */
    margins: z.object({ left: whole, top: whole, right: whole, bottom: whole }).strict().nullable(),
  }).strict()).optional(),
}).strict().superRefine((atlas, context) => {
  const must = (there: boolean, where: Array<string | number>): void => {
    if (there !== (atlas.formatVersion === 3)) context.addIssue({ code: "custom", path: where, message: there ? NEW_IN_3 : "is missing, and formatVersion 3 has it" });
  };
  must(atlas.canvas !== undefined, ["canvas"]);
  must(atlas.regions !== undefined, ["regions"]);
  const odd = atlas.frames.findIndex(({ offset }) => (offset !== undefined) !== (atlas.formatVersion === 3));
  if (odd >= 0) must(atlas.frames[odd].offset !== undefined, ["frames", odd, "offset"]);
});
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
  regions?: readonly RegionTrack[];
  /** When the empty margins were cut. */
  trimmed?: readonly TrimmedFrame[];
  /** How the project names its tags. */
  readName?: (name: string) => ReturnType<typeof splitDirection>;
}): Atlas {
  const { scale, trimmed, regions = [], layout } = source, more = trimmed !== undefined || regions.length > 0;
  return {
    format: ATLAS_FORMAT, formatVersion: ATLAS_VERSIONS[more ? 1 : 0], id: source.id, ...source.delivery,
    image: { file: source.file, width: source.image.width, height: source.image.height, pixels: hashImage(source.image) },
    scale,
    ...(more ? { canvas: { width: layout.frameWidth, height: layout.frameHeight } } : {}),
    anchors: source.anchors.map(({ name }) => name),
    frames: source.durationsMs.map((durationMs, index) => ({
      ...(trimmed ? trimmed[index].place : regionOf(index, layout)), ...(more ? { offset: trimmed ? { x: trimmed[index].from.x, y: trimmed[index].from.y } : { x: 0, y: 0 } } : {}), durationMs,
      anchors: Object.fromEntries(source.anchors.map(({ name, positions }) => { const at = positions[index]; return [name, at && { x: at.x * scale, y: at.y * scale }]; })),
      events: source.events.filter(({ frameNumber }) => frameNumber === index + 1).map(({ name, payload }) => ({ name, ...(payload === undefined ? {} : { payload }) })),
    })),
    animations: source.animations.map(({ name, loop, frameNumbers }) => ({ name, ...(source.readName ?? splitDirection)(name), loop, frames: frameNumbers.map((frame) => frame - 1) })),
    ...(more ? { regions: regions.flatMap((region) => entriesOf(region, scale)) } : {}),
  };
}

/** One entry for each place, with the frames where the region is there. */
function entriesOf({ name, places }: RegionTrack, scale: number): NonNullable<Atlas["regions"]> {
  const entries = new Map<string, NonNullable<Atlas["regions"]>[number]>();
  places.forEach((place, frame) => {
    if (!place) return;
    const key = JSON.stringify(place), { box, margins } = place, known = entries.get(key);
    if (known) known.frames.push(frame);
    else entries.set(key, {
      name, frames: [frame], x: box.x * scale, y: box.y * scale, width: box.width * scale, height: box.height * scale,
      margins: margins && { left: margins.left * scale, top: margins.top * scale, right: margins.right * scale, bottom: margins.bottom * scale },
    });
  });
  return [...entries.values()];
}

/** One line for each frame and each animation, so that a person can read it and a change shows up small. */
export function writeAtlas({ frames, animations, regions, ...head }: Atlas): string {
  const list = (items: readonly unknown[]): string => `[\n    ${items.map((item) => JSON.stringify(item)).join(",\n    ")}\n  ]`;
  return `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "frames": ${list(frames)},\n  "animations": ${list(animations)}${regions ? `,\n  "regions": ${regions.length ? list(regions) : "[]"}` : ""}\n}\n`;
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
  const { canvas, regions = [] } = atlas;
  if (canvas) atlas.frames.forEach(({ offset, width, height }, index) => { if (offset!.x + width > canvas.width || offset!.y + height > canvas.height) problems.push(`frames[${index}] goes out of the canvas.`); });
  const placed = new Set<string>();
  regions.forEach(({ name, frames, x, y, width, height, margins }, index) => {
    const where = `regions[${index}] '${name}'`;
    if (margins && (margins.left + margins.right > width || margins.top + margins.bottom > height)) problems.push(`${where} has margins larger than itself.`);
    for (const frame of frames) {
      const cut = atlas.frames[frame];
      if (!cut) { problems.push(`${where} is in the frame ${frame}, and there are ${atlas.frames.length}.`); continue; }
      if (placed.has(`${frame} ${name}`)) problems.push(`${where} is more than once in the frame ${frame}.`);
      placed.add(`${frame} ${name}`);
      if (x < cut.offset!.x || y < cut.offset!.y || x + width > cut.offset!.x + cut.width || y + height > cut.offset!.y + cut.height) problems.push(`${where} is not whole in what the image has of the frame ${frame}.`);
    }
  });
  if (atlas.delivery === "final" && !atlas.humanApproval) problems.push("humanApproval is missing, and the art is said to be final.");
  if (image) {
    if (image.width !== atlas.image.width || image.height !== atlas.image.height) problems.push(`The image has ${image.width}x${image.height} pixels, and the atlas describes ${atlas.image.width}x${atlas.image.height}.`);
    else if (hashImage(image) !== atlas.image.pixels) problems.push("The image is not the one that the atlas was made for.");
  }
  return problems;
}
