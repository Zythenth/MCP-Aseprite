import fs from "node:fs";
import path from "node:path";
import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { atlasProblems, buildAtlas, writeAtlas, type Atlas } from "../export/atlas.js";
import type { Box, RegionTrack } from "../export/regions.js";
import { godotPiece, godotSpriteFrames, godotTileSet } from "../export/godot.js";
import { layOutSheet, regionOf } from "../export/sheetLayout.js";
import { trimSheet, type TrimmedFrame } from "../export/trim.js";
import { listNumbers } from "../image/numberRuns.js";
import { decodePngBufferSync, encodeRgbaToPngBuffer } from "../image/png.js";
import { checkAgainstProfile, describeDeviation } from "../project-profile/check.js";
import { readTagName, type ProjectProfile } from "../project-profile/profile.js";
import type { WriteTarget } from "../security/safeWrite.js";
import { requireTagNames, resolveAnimationPlayback, type AnimationInspection, type FrameEvent } from "./animationSelection.js";
import { exportFromEditor, type EditorExport } from "./editorFiles.js";
import type { AnchorTrack } from "./projectProfile.js";

export interface GamePiece { inspection: AnimationInspection; anchors: AnchorTrack[]; events: FrameEvent[]; regions: RegionTrack[]; /** Why a slice did not become a region. */ leftOut: string[] }

/** The piece as if it had only the frames of its tags. They are numbered again, and `frameNumbers` has what they are in the sprite. */
function withoutLoose({ inspection, anchors, events, regions, leftOut }: GamePiece): GamePiece & { frameNumbers: number[]; loose: number[] } {
  const all = inspection.frames.map(({ frameNumber }) => frameNumber), tagged = all.filter((frame) => inspection.tags.some(({ from, to }) => frame >= from && frame <= to));
  const number = new Map(tagged.map((frame, index) => [frame, index + 1]));
  return {
    frameNumbers: tagged, loose: all.filter((frame) => !number.has(frame)),
    inspection: {
      ...inspection, frames: inspection.frames.filter(({ frameNumber }) => number.has(frameNumber)).map((frame) => ({ ...frame, frameNumber: number.get(frame.frameNumber)! })),
      tags: inspection.tags.map((tag) => ({ ...tag, from: number.get(tag.from)!, to: number.get(tag.to)! })),
    },
    anchors: anchors.map(({ name, positions }) => ({ name, positions: positions.filter((_, index) => number.has(index + 1)) })),
    regions: regions.map(({ name, places }) => ({ name, places: places.filter((_, index) => number.has(index + 1)) })), leftOut,
    events: events.filter(({ frameNumber }) => number.has(frameNumber)).map((event) => ({ ...event, frameNumber: number.get(event.frameNumber)! })),
  };
}

export interface EngineFiles { png: WriteTarget; godot: WriteTarget; atlas: WriteTarget }

/** `events` are the ones that went, by the frames of the sprite. */
export interface WrittenSheet { frames: number; /** Not when the frames were cut. */ columns?: number; events: FrameEvent[]; outsideProfile: string[]; warnings: string[]; /** Pixels of the sheet before and after the empty margins were cut. */ trimmed?: { before: number; after: number } }

/** A sheet, its atlas and the same as a SpriteFrames. Either the three of them are written, or none is. */
export async function writeEngineFiles(dispatcher: CommandDispatcher, whole: GamePiece, { files, id, assetId, delivery, profile, onlyTagged, trim, columns, spacing, scale, texturePath, sheet, onReady, more }: {
  files: EngineFiles; id: string; /** Compared with how the project names its assets. */ assetId?: string; delivery: Pick<Atlas, "delivery" | "humanApproval">; profile: ProjectProfile | null; onlyTagged: boolean; /** Cuts the empty margins of each frame. */ trim: boolean; columns?: number; spacing: number; scale: number; texturePath: string;
  sheet: (params: { frameNumbers: number[]; columns: number; spacing: number; scale: number }) => Pick<EditorExport, "command" | "params">;
  /** What Godot opens besides the SpriteFrames, each in a file of its own: where the one with this ending goes. */
  more?: { tileSet: boolean; pieces: boolean; target: (ending: string) => WriteTarget };
  /** Right before the files take their places: the sheet, the SpriteFrames and the atlas. */
  onReady?: (written: string[], told: WrittenSheet) => void;
}): Promise<WrittenSheet & { exported: Record<string, any>; resources: string[] }> {
  if (!whole.inspection.frames.length) throw new Error("The sprite has no frames.");
  requireTagNames(whole.inspection.tags);
  const tagged = whole.inspection.tags.length ? withoutLoose(whole) : null;
  if (trim && columns !== undefined) throw new Error("With trim, the frames have different sizes and there are no columns. Leave out one of the two.");
  const { inspection, anchors, events, regions } = onlyTagged && tagged ? tagged : whole, frameNumbers = onlyTagged && tagged ? tagged.frameNumbers : whole.inspection.frames.map(({ frameNumber }) => frameNumber);
  const animations = (inspection.tags.length ? inspection.tags.map(({ name }) => name) : [null]).map((name) => {
    const playback = resolveAnimationPlayback(inspection, { tagName: name ?? undefined });
    return { name: name ?? "default", loop: playback.loopsContinuously, frameNumbers: playback.frameNumbers };
  });
  const layout = layOutSheet(inspection, { columns, spacing, scale });
  // Only the names: what the piece is about is not known here.
  const outsideProfile = profile ? checkAgainstProfile({ ...profile, factions: undefined, types: undefined, categories: undefined }, { assetId, subject: {}, width: inspection.width, height: inspection.height, frames: [], tags: [], anchors, events }).map(describeDeviation) : [];
  const loose = tagged?.loose ?? [], lost = onlyTagged ? whole.events.filter(({ frameNumber }) => loose.includes(frameNumber)) : [];
  const told: WrittenSheet = {
    frames: frameNumbers.length, ...(trim ? {} : { columns: layout.columns }), events: whole.events.filter((event) => !lost.includes(event)), outsideProfile,
    warnings: [...(loose.length && !onlyTagged ? [looseWarning(loose)] : []), ...lost.map(({ name, frameNumber }) => `The event '${name}' did not go, because frame ${frameNumber} is in no tag.`), ...whole.leftOut],
  };
  let atlas: Atlas | undefined, trimmed: TrimmedFrame[] | undefined;
  const cut = (png: string): { width: number; height: number } => {
    const before = decodePngBufferSync(fs.readFileSync(png)), scaled = ({ x, y, width, height }: Box): Box => ({ x: x * scale, y: y * scale, width: width * scale, height: height * scale });
    const { image, frames } = trimSheet(before, inspection.frames.map((_, index) => regionOf(index, layout)), inspection.frames.map((_, index) => regions.flatMap(({ places }) => places[index] ? [scaled(places[index].box)] : [])), spacing);
    fs.writeFileSync(png, encodeRgbaToPngBuffer(image.data, image.width, image.height, { deflateLevel: 9 }));
    trimmed = frames;
    told.trimmed = { before: before.width * before.height, after: image.width * image.height };
    return { width: image.width, height: image.height };
  };
  /** From the sheet that was just written, so that the atlas is about those pixels. */
  const describe = (png: string): Atlas => {
    if (atlas) return atlas;
    const image = decodePngBufferSync(fs.readFileSync(png));
    const built = buildAtlas({
      id, delivery, file: path.basename(files.png.path), image, scale, layout, durationsMs: inspection.frames.map(({ durationMs }) => durationMs), anchors, events, animations, regions, trimmed,
      readName: profile ? (name) => readTagName(profile, name) ?? { action: name, direction: null } : undefined,
    });
    const problems = atlasProblems(built, image);
    if (problems.length) throw new Error(`The atlas would be wrong, so nothing was written: ${problems.slice(0, 5).join(" ")}`);
    return atlas = built;
  };
  if (more?.tileSet && trim) throw new Error("The tiles of a tile set have the same size, and trim would cut them. Leave out one of the two.");
  const resources = [
    ...(more?.tileSet ? [{ target: more.target("tileset"), text: ([png]: string[]) => { describe(png); return godotTileSet(frameNumbers.length, layout, texturePath); } }] : []),
    ...(more?.pieces ? piecesOf(inspection, regions, frameNumbers, whole.leftOut).map(({ name, frame, ending }) => ({ target: more.target(ending), text: ([png]: string[]) => godotPiece(describe(png), name, frame, texturePath) })) : []),
  ];
  const twice = resources.map(({ target }) => target.path).find((file, index, all) => all.findIndex((other) => other.toLowerCase() === file.toLowerCase()) !== index);
  if (twice !== undefined) throw new Error(`Two pieces would be written to ${twice}. Give their slices, or the tags of their frames, names that differ in letters and digits.`);
  const [exported] = await exportFromEditor(dispatcher, [{ ...sheet({ frameNumbers, columns: layout.columns, spacing, scale }), target: files.png, ...(trim ? { rework: cut } : {}) }], [
    { target: files.godot, text: ([png]) => godotSpriteFrames(describe(png), texturePath) },
    { target: files.atlas, text: ([png]) => writeAtlas(describe(png)) },
    ...resources,
  ], onReady && ((exportedFiles, _results, texts) => onReady([...exportedFiles, ...texts], told)));
  // Of the sheet before the margins were cut.
  if (trim) { delete exported.columns; delete exported.rows; }
  return { ...told, exported, resources: resources.map(({ target }) => target.path) };
}

const MAX_PIECES = 256;
/** One for each region in each frame. A frame that is alone in a tag, such as "hover", gives the piece its name. */
function piecesOf({ frames, tags }: AnimationInspection, regions: readonly RegionTrack[], frameNumbers: readonly number[], leftOut: readonly string[]): Array<{ name: string; frame: number; ending: string }> {
  const safe = (name: string): string => name.replace(/[^\p{L}\p{N}_-]+/gu, "_");
  const pieces = regions.flatMap(({ name, places }) => places.flatMap((place, frame) => {
    if (!place) return [];
    const state = tags.find(({ from, to }) => from === frame + 1 && to === from)?.name ?? String(frameNumbers[frame]);
    return [{ name, frame, ending: frames.length === 1 ? safe(name) : `${safe(name)}.${safe(state)}` }];
  }));
  if (!pieces.length) throw new Error(leftOut.length ? `There is no piece to write. ${leftOut.join(" ")}` : "There is no piece to write: no slice has a center. Divide one in nine with the center of update_slice, or name the ones that go in 'regions'.");
  if (pieces.length > MAX_PIECES) throw new Error(`Each piece of each frame is a file, and there would be ${pieces.length}. The limit is ${MAX_PIECES}: name fewer in 'regions', or leave out the frames that are in no tag with onlyTagged.`);
  return pieces;
}

const looseWarning = (loose: readonly number[]): string =>
  `Frame${loose.length > 1 ? "s" : ""} ${listNumbers(loose)} ${loose.length > 1 ? "are" : "is"} in no animation, and went in the sheet. With onlyTagged, only the frames of the tags go.`;
