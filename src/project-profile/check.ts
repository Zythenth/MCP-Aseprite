import type { ImageBuffer } from "../image/png.js";
import { SpriteMap } from "../image/spriteMap.js";
import { SMALLEST_TILE, tileJoiner } from "../image/tileJoins.js";
import { listNumbers } from "../image/numberRuns.js";
import type { Subject } from "../library/cards.js";
import { readTagName, type ProjectProfile } from "./profile.js";

const MAX_PIXELS_TOLD = 8, MAX_PAIRS_TOLD = 12;

export interface PieceToCheck {
  assetId?: string;
  subject: Subject;
  width: number;
  height: number;
  frames: readonly ImageBuffer[];
  tags: ReadonlyArray<{ name: string; from: number; to: number; loops: boolean }>;
  /** What is known of anchors and events. Without it, they are not checked. */
  anchors?: ReadonlyArray<{ name: string; positions: ReadonlyArray<unknown | null> }>;
  events?: ReadonlyArray<{ name: string; frameNumber: number }>;
}

export interface Deviation {
  rule: "asset_id" | "faction" | "type" | "category" | "size" | "color" | "partial_alpha" | "tag_name" | "action" | "direction" | "frame_count" | "loop" | "anchor" | "event" | "tile_seam";
  message: string;
  /** Frames with the problem, from 1. */
  frames?: number[];
  /** The first pixels with the problem, in each color. */
  pixels?: Array<{ frame: number; x: number; y: number; color: string }>;
  count?: number;
}

/** Where a piece differs from the profile. The rules are the ones of the project, and nothing is refused here. */
export function checkAgainstProfile(profile: ProjectProfile, piece: PieceToCheck): Deviation[] {
  const { subject, frames, tags } = piece, found: Deviation[] = [];
  const add = (rule: Deviation["rule"], message: string, more: Omit<Deviation, "rule" | "message"> = {}): void => { found.push({ rule, message, ...more }); };
  const known = (rule: "faction" | "type" | "category", list: readonly string[] | undefined): void => {
    const value = subject[rule];
    if (list && value === undefined) add(rule, `The ${rule} was not given. The profile has: ${list.join(", ")}.`);
    else if (list && !list.includes(value!)) add(rule, `'${value}' is not one of these: ${list.join(", ")}.`);
  };
  if (piece.assetId !== undefined && profile.assetIdPattern && !new RegExp(profile.assetIdPattern).test(piece.assetId)) add("asset_id", `'${piece.assetId}' does not follow ${profile.assetIdPattern}.`);
  known("faction", profile.factions && Object.keys(profile.factions));
  known("type", profile.types && Object.keys(profile.types));
  known("category", profile.categories);

  const faction = own(profile.factions, subject.faction), type = own(profile.types, subject.type);
  if (type?.sizes && !type.sizes.some(([width, height]) => width === piece.width && height === piece.height)) {
    add("size", `The canvas has ${piece.width}x${piece.height}. The profile has: ${type.sizes.map((size) => size.join("x")).join(", ")}.`);
  }
  if (type?.frames && (frames.length < type.frames[0] || frames.length > type.frames[1])) add("frame_count", `The sprite has ${frames.length} frame(s), and the profile asks for ${spoken(type.frames)}.`);
  checkPixels({ sharedColors: profile.sharedColors, noPartialAlpha: type?.noPartialAlpha ?? profile.noPartialAlpha }, faction?.colors, frames, add);
  if (type?.tiles) checkTiles(frames, add);

  const all = Array.from({ length: frames.length }, (_, index) => index + 1);
  for (const name of type?.anchors ?? []) {
    if (!piece.anchors) break;
    const anchor = piece.anchors.find((one) => one.name === name), without = anchor ? all.filter((frame) => !anchor.positions[frame - 1]) : all;
    if (without.length) add("anchor", `The anchor '${name}' is missing.`, { frames: without });
  }
  for (const { name } of piece.anchors ?? []) if (profile.anchorNames && !profile.anchorNames.includes(name)) add("anchor", `'${name}' is not an anchor of the profile: ${profile.anchorNames.join(", ")}.`);
  for (const { name, frameNumber } of piece.events ?? []) if (profile.eventNames && !profile.eventNames.includes(name)) add("event", `'${name}' is not an event of the profile: ${profile.eventNames.join(", ")}.`, { frames: [frameNumber] });

  if (type?.actions) checkActions(profile, type.actions, type.directions, piece, tags, add);
  return found;
}

/** Only what the file has, and not what every object of the language has. */
function own<T>(record: Partial<Record<string, T>> | undefined, name: string | undefined): T | undefined {
  return record && name !== undefined && Object.hasOwn(record, name) ? record[name] : undefined;
}

type Add = (rule: Deviation["rule"], message: string, more?: Omit<Deviation, "rule" | "message">) => void;

function checkPixels({ sharedColors, noPartialAlpha }: Pick<ProjectProfile, "sharedColors" | "noPartialAlpha">, colors: readonly string[] | undefined, frames: readonly ImageBuffer[], add: Add): void {
  const allowed = colors && new Set([...colors, ...sharedColors].map((text) => Number.parseInt(text.slice(1), 16)));
  const outside = new Map<number, { count: number; frames: Set<number>; pixels: NonNullable<Deviation["pixels"]> }>();
  const partial = { count: 0, frames: new Set<number>(), pixels: [] as NonNullable<Deviation["pixels"]> };
  const note = (place: typeof partial, frame: number, image: ImageBuffer, at: number, color: string): void => {
    place.count++;
    place.frames.add(frame);
    if (place.pixels.length < MAX_PIXELS_TOLD) place.pixels.push({ frame, x: (at / 4) % image.width, y: Math.floor(at / 4 / image.width), color });
  };
  frames.forEach((image, index) => {
    const { data } = image;
    for (let at = 0; at < data.length; at += 4) {
      const alpha = data[at + 3];
      if (alpha === 0) continue;
      const value = data[at] << 16 | data[at + 1] << 8 | data[at + 2];
      if (noPartialAlpha && alpha < 255) note(partial, index + 1, image, at, `${hex(value)}${alpha.toString(16).padStart(2, "0").toUpperCase()}`);
      if (!allowed || allowed.has(value)) continue;
      let place = outside.get(value);
      if (!place) outside.set(value, place = { count: 0, frames: new Set(), pixels: [] });
      note(place, index + 1, image, at, hex(value));
    }
  });
  const worst = [...outside].sort(([, left], [, right]) => right.count - left.count);
  for (const [value, { count, frames: where, pixels }] of worst.slice(0, MAX_PIXELS_TOLD)) add("color", `${hex(value)} is not in the colors of the faction.`, { count, frames: [...where], pixels });
  if (worst.length > MAX_PIXELS_TOLD) add("color", `${worst.length - MAX_PIXELS_TOLD} more colors are not in the ones of the faction.`, { count: worst.slice(MAX_PIXELS_TOLD).reduce((total, [, { count }]) => total + count, 0) });
  if (partial.count) add("partial_alpha", "These pixels are partly transparent.", { count: partial.count, frames: [...partial.frames], pixels: partial.pixels });
}
/** Each frame beside itself and beside every other one. */
function checkTiles(frames: readonly ImageBuffer[], add: Add): void {
  if (frames.some(({ width, height }) => width < SMALLEST_TILE || height < SMALLEST_TILE)) return add("tile_seam", `A tile has at least ${SMALLEST_TILE}x${SMALLEST_TILE} pixels to be compared.`);
  const join = tileJoiner(frames.map((frame) => new SpriteMap(frame)));
  const empty = new Set<number>(frames.flatMap((_, index) => join(index, index, false).joins === null || join(index, index, true).joins === null ? [index + 1] : []));
  for (const [vertical, sides] of [[false, "the right edge of the first does not join the left edge of the second"], [true, "the bottom edge of the first does not join the top edge of the second"]] as const) {
    const alone: number[] = [], pairs: Array<[number, number]> = [];
    frames.forEach((_, first) => { if (join(first, first, vertical).joins === false) alone.push(first + 1); });
    if (alone.length) add("tile_seam", vertical ? "The bottom and top edges do not join when the tile repeats." : "The right and left edges do not join when the tile repeats.", { frames: alone });
    frames.forEach((_, first) => frames.forEach((_, second) => { if (first === second) return; const { joins } = join(first, second, vertical); if (joins === null) empty.add(first + 1).add(second + 1); else if (!joins) pairs.push([first + 1, second + 1]); }));
    if (pairs.length) add("tile_seam", `In ${pairs.length} pair(s) of frames, ${sides}: ${pairs.slice(0, MAX_PAIRS_TOLD).map((pair) => pair.join(" and ")).join(", ")}${pairs.length > MAX_PAIRS_TOLD ? ", ..." : ""}.`, { frames: [...new Set(pairs.flat())] });
  }
  if (empty.size) add("tile_seam", "Some edges are mostly empty, so nothing says how these tiles join.", { frames: [...empty] });
}
const spoken = ([from, to]: readonly [number, number]): string => from === to ? String(from) : `${from} to ${to}`;
const hex = (value: number): string => `#${value.toString(16).padStart(6, "0").toUpperCase()}`;

function checkActions(profile: ProjectProfile, actions: NonNullable<NonNullable<ProjectProfile["types"]>[string]["actions"]>, directions: readonly string[], piece: PieceToCheck, tags: PieceToCheck["tags"], add: Add): void {
  const seen = new Map<string, Set<string>>(), sidesOf = (action: string): readonly string[] => own(actions, action)?.directions ?? directions;
  const anySide = directions.length > 0 || Object.keys(actions).some((action) => sidesOf(action).length > 0);
  for (const tag of tags) {
    const whole = !anySide || own(actions, tag.name) && !sidesOf(tag.name).length;
    const read = whole ? { action: tag.name, direction: "" } : readTagName(profile, tag.name), frames = Array.from({ length: tag.to - tag.from + 1 }, (_, index) => tag.from + index);
    if (!read) { add("tag_name", `The tag '${tag.name}' does not follow ${profile.tagName}.`, { frames }); continue; }
    const rules = own(actions, read.action);
    if (!rules) { add("action", `'${read.action}', of the tag '${tag.name}', is not one of these actions: ${Object.keys(actions).join(", ")}.`, { frames }); continue; }
    if (!whole && !sidesOf(read.action).includes(read.direction)) {
      add("direction", sidesOf(read.action).length ? `The tag '${tag.name}' is of a direction that ${rules.directions ? "this action" : "this type"} does not have.` : `The action '${read.action}' has no directions, so its tag is '${read.action}' and not '${tag.name}'.`, { frames });
    }
    seen.set(read.action, (seen.get(read.action) ?? new Set()).add(read.direction));
    const count = tag.to - tag.from + 1, [from, to] = rules.frames;
    if (count < from || count > to) add("frame_count", `The tag '${tag.name}' has ${count} frame(s), and the profile asks for ${spoken(rules.frames)}.`, { frames });
    if (rules.loop !== undefined && rules.loop !== tag.loops) add("loop", `The tag '${tag.name}' ${tag.loops ? "repeats, and it should play once" : "plays once, and it should repeat"}.`, { frames });
    for (const event of piece.events ? rules.events : []) {
      if (!piece.events!.some(({ name, frameNumber }) => name === event && frameNumber >= tag.from && frameNumber <= tag.to)) add("event", `No frame of the tag '${tag.name}' has the event '${event}'.`, { frames });
    }
  }
  const animation = piece.subject.animation;
  if (animation !== undefined && own(actions, animation) && !seen.has(animation)) add("action", `The piece is about '${animation}', and no tag is of that action.`);
  for (const [action, which] of seen) {
    const missing = sidesOf(action).filter((direction) => !which.has(direction));
    if (missing.length) add("direction", `The action '${action}' has no tag for ${missing.join(", ")}.`);
  }
  if (tags.length === 0) add("action", `The sprite has no tags. The actions are: ${Object.keys(actions).join(", ")}.`);
}

/** One line for each, for an agent. */
export function describeDeviation({ message, frames, count, pixels }: Deviation): string {
  return [message, frames?.length ? `Frame(s) ${listNumbers([...frames].sort((left, right) => left - right))}.` : "", count ? `${count} pixel(s)${pixels ? `, the first at ${pixels[0].x},${pixels[0].y}` : ""}.` : ""].filter(Boolean).join(" ");
}
