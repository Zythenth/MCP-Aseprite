import fs from "node:fs";
import path from "node:path";
import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { atlasProblems, buildAtlas, writeAtlas, type Atlas } from "../export/atlas.js";
import { layOutSheet } from "../export/sheetLayout.js";
import { listNumbers } from "../image/numberRuns.js";
import { decodePngBufferSync } from "../image/png.js";
import { checkAgainstProfile, describeDeviation } from "../project-profile/check.js";
import { readTagName, type ProjectProfile } from "../project-profile/profile.js";
import type { WriteTarget } from "../security/safeWrite.js";
import { requireTagNames, resolveAnimationPlayback, type AnimationInspection, type FrameEvent } from "./animationSelection.js";
import { exportFromEditor, type EditorExport } from "./editorFiles.js";
import type { AnchorTrack } from "./projectProfile.js";

function godotString(value: string): string {
  return JSON.stringify(value).replace(/^"|"$/g, "");
}

/** The same regions and animations as in the atlas, as a resource that Godot 4 opens by itself. */
function godotSpriteFrames({ frames, animations }: Pick<Atlas, "frames" | "animations">, texturePath: string): string {
  const regions = frames.map(({ x, y, width, height }, index) => `[sub_resource type="AtlasTexture" id="AtlasTexture_${index + 1}"]\natlas = ExtResource("1_texture")\nregion = Rect2(${x}, ${y}, ${width}, ${height})`);
  // With a speed of 1, the duration of a frame is in seconds.
  const played = animations.map((animation) => `{
"frames": [${animation.frames.map((frame) => `{
"duration": ${frames[frame].durationMs / 1000},
"texture": SubResource("AtlasTexture_${frame + 1}")
}`).join(", ")}],
"loop": ${animation.loop},
"name": &"${godotString(animation.name)}",
"speed": 1.0
}`);
  return `[gd_resource type="SpriteFrames" load_steps=${frames.length + 2} format=3]\n\n[ext_resource type="Texture2D" path="${godotString(texturePath)}" id="1_texture"]\n\n${regions.join("\n\n")}\n\n[resource]\nanimations = [${played.join(", ")}]\n`;
}

export interface GamePiece { inspection: AnimationInspection; anchors: AnchorTrack[]; events: FrameEvent[] }

/** The piece as if it had only the frames of its tags. They are numbered again, and `frameNumbers` has what they are in the sprite. */
function withoutLoose({ inspection, anchors, events }: GamePiece): GamePiece & { frameNumbers: number[]; loose: number[] } {
  const all = inspection.frames.map(({ frameNumber }) => frameNumber), tagged = all.filter((frame) => inspection.tags.some(({ from, to }) => frame >= from && frame <= to));
  const number = new Map(tagged.map((frame, index) => [frame, index + 1]));
  return {
    frameNumbers: tagged, loose: all.filter((frame) => !number.has(frame)),
    inspection: {
      ...inspection, frames: inspection.frames.filter(({ frameNumber }) => number.has(frameNumber)).map((frame) => ({ ...frame, frameNumber: number.get(frame.frameNumber)! })),
      tags: inspection.tags.map((tag) => ({ ...tag, from: number.get(tag.from)!, to: number.get(tag.to)! })),
    },
    anchors: anchors.map(({ name, positions }) => ({ name, positions: positions.filter((_, index) => number.has(index + 1)) })),
    events: events.filter(({ frameNumber }) => number.has(frameNumber)).map((event) => ({ ...event, frameNumber: number.get(event.frameNumber)! })),
  };
}

export interface EngineFiles { png: WriteTarget; godot: WriteTarget; atlas: WriteTarget }

/** `events` are the ones that went, by the frames of the sprite. */
export interface WrittenSheet { frames: number; columns: number; events: FrameEvent[]; outsideProfile: string[]; warnings: string[] }

/** A sheet, its atlas and the same as a SpriteFrames. Either the three of them are written, or none is. */
export async function writeEngineFiles(dispatcher: CommandDispatcher, whole: GamePiece, { files, id, assetId, delivery, profile, onlyTagged, columns, spacing, scale, texturePath, sheet, onReady }: {
  files: EngineFiles; id: string; /** Compared with how the project names its assets. */ assetId?: string; delivery: Pick<Atlas, "delivery" | "humanApproval">; profile: ProjectProfile | null; onlyTagged: boolean; columns?: number; spacing: number; scale: number; texturePath: string;
  sheet: (params: { frameNumbers: number[]; columns: number; spacing: number; scale: number }) => Pick<EditorExport, "command" | "params">;
  /** Right before the files take their places: the sheet, the SpriteFrames and the atlas. */
  onReady?: (written: string[], told: WrittenSheet) => void;
}): Promise<WrittenSheet & { exported: Record<string, any> }> {
  if (!whole.inspection.frames.length) throw new Error("The sprite has no frames.");
  requireTagNames(whole.inspection.tags);
  const tagged = whole.inspection.tags.length ? withoutLoose(whole) : null;
  const { inspection, anchors, events } = onlyTagged && tagged ? tagged : whole, frameNumbers = onlyTagged && tagged ? tagged.frameNumbers : whole.inspection.frames.map(({ frameNumber }) => frameNumber);
  const animations = (inspection.tags.length ? inspection.tags.map(({ name }) => name) : [null]).map((name) => {
    const playback = resolveAnimationPlayback(inspection, { tagName: name ?? undefined });
    return { name: name ?? "default", loop: playback.loopsContinuously, frameNumbers: playback.frameNumbers };
  });
  const layout = layOutSheet(inspection, { columns, spacing, scale });
  // Only the names: what the piece is about is not known here.
  const outsideProfile = profile ? checkAgainstProfile({ ...profile, factions: undefined, types: undefined, categories: undefined }, { assetId, subject: {}, width: inspection.width, height: inspection.height, frames: [], tags: [], anchors, events }).map(describeDeviation) : [];
  const loose = tagged?.loose ?? [], lost = onlyTagged ? whole.events.filter(({ frameNumber }) => loose.includes(frameNumber)) : [];
  const told: WrittenSheet = {
    frames: frameNumbers.length, columns: layout.columns, events: whole.events.filter((event) => !lost.includes(event)), outsideProfile,
    warnings: [...(loose.length && !onlyTagged ? [looseWarning(loose)] : []), ...lost.map(({ name, frameNumber }) => `The event '${name}' did not go, because frame ${frameNumber} is in no tag.`)],
  };
  let atlas: Atlas | undefined;
  /** From the sheet that was just written, so that the atlas is about those pixels. */
  const describe = (png: string): Atlas => {
    if (atlas) return atlas;
    const image = decodePngBufferSync(fs.readFileSync(png));
    const built = buildAtlas({
      id, delivery, file: path.basename(files.png.path), image, scale, layout, durationsMs: inspection.frames.map(({ durationMs }) => durationMs), anchors, events, animations,
      readName: profile ? (name) => readTagName(profile, name) ?? { action: name, direction: null } : undefined,
    });
    const problems = atlasProblems(built, image);
    if (problems.length) throw new Error(`The atlas would be wrong, so nothing was written: ${problems.slice(0, 5).join(" ")}`);
    return atlas = built;
  };
  const [exported] = await exportFromEditor(dispatcher, [{ ...sheet({ frameNumbers, columns: layout.columns, spacing, scale }), target: files.png }], [
    { target: files.godot, text: ([png]) => godotSpriteFrames(describe(png), texturePath) },
    { target: files.atlas, text: ([png]) => writeAtlas(describe(png)) },
  ], onReady && ((exportedFiles, _results, texts) => onReady([...exportedFiles, ...texts], told)));
  return { ...told, exported };
}

const looseWarning = (loose: readonly number[]): string =>
  `Frame${loose.length > 1 ? "s" : ""} ${listNumbers(loose)} ${loose.length > 1 ? "are" : "is"} in no animation, and went in the sheet. With onlyTagged, only the frames of the tags go.`;
