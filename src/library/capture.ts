import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { decodeBridgeCanvas } from "../image/bridgeCanvas.js";
import { lintPixelArt } from "../image/pixelLint.js";
import type { ImageBuffer } from "../image/png.js";
import { SpriteMap } from "../image/spriteMap.js";
import { MAX_ANALYSIS_FRAMES } from "../image/temporalAnalysis.js";
import { analyzeAnimationTemporal } from "../image/temporalAnalysisTask.js";
import { requireTagNames, resolveAnimationPlayback, type AnimationInspection } from "../mcp/animationSelection.js";
import { readAnchors, type AnchorTrack } from "../mcp/projectProfile.js";
import { writeFilesSafely } from "../security/safeWrite.js";
import type { FrameTag } from "./cards.js";
import type { Artwork } from "./artHash.js";
import { LibraryError } from "./libraryConfig.js";
import { TEMPORARY_PREFIX } from "./storage.js";

const MAX_CAPTURE_PIXELS = 67_108_864;

export interface Capture extends Artwork {
  document: Buffer;
  inspection: AnimationInspection;
  revision: number;
  anchors: AnchorTrack[];
}

/**
 * Takes the pixels of every frame and the document itself, all of the same moment. If anything changes in the
 * editor meanwhile, nothing is taken.
 */
export async function captureActiveSprite(dispatcher: CommandDispatcher, folder: string): Promise<Capture> {
  const inspection = await dispatcher.send<AnimationInspection>("inspect_animation", {}, 10_000);
  const { width, height, revision } = inspection;
  requireTagNames(inspection.tags);
  if (width * height * inspection.frames.length > MAX_CAPTURE_PIXELS) throw new LibraryError("TOO_LARGE", `The library takes up to ${MAX_CAPTURE_PIXELS.toLocaleString("en")} pixels in all frames together.`);
  const changed = (): never => { throw new LibraryError("CHANGED_MEANWHILE", "The sprite changed while it was being copied. Nothing was submitted; try again."); };
  const frames: ImageBuffer[] = [];
  for (const { frameNumber } of inspection.frames) {
    const canvas = await dispatcher.send<any>("get_canvas", { frameNumber }, 10_000);
    if (canvas.revision !== revision || canvas.width !== width || canvas.height !== height || canvas.frameNumber !== frameNumber) changed();
    frames.push(decodeBridgeCanvas(canvas));
  }
  const file = path.join(folder, `${TEMPORARY_PREFIX}${randomBytes(6).toString("hex")}.aseprite`);
  try {
    const { result } = await writeFilesSafely(
      [{ path: file, overwrite: false }],
      ([temporary]) => dispatcher.send<any>("save_sprite_copy", { filePath: temporary }, 60_000),
      () => ({ width, height, frames: frames.length })
    );
    const document = fs.readFileSync(file), anchors = await readAnchors(dispatcher, frames.length);
    const after = await dispatcher.send<AnimationInspection>("inspect_animation", {}, 10_000);
    if (result.revision !== revision || after.revision !== revision) changed();
    const tags: FrameTag[] = inspection.tags.map(({ name, from, to, direction, repeats }) => ({ name, from, to, direction: direction as FrameTag["direction"], repeats: repeats ?? 0 }));
    return { document, inspection, anchors, revision: revision!, frames, durationsMs: inspection.frames.map((frame) => frame.durationMs), tags };
  } finally { fs.rmSync(file, { force: true }); }
}

/** What the server sees in the art. It informs the person who decides and never decides. */
export async function measureCapture({ frames, inspection }: Capture, palette?: string[]): Promise<Record<string, unknown>> {
  const { width, height } = inspection;
  const maps = frames.map((frame) => new SpriteMap(frame));
  const boxes = maps.filter((map) => map.area > 0).map((map) => map.regionOf(map.visible()));
  const range = (values: number[]): string | null => values.length === 0 ? null : Math.min(...values) === Math.max(...values) ? `${values[0]}` : `${Math.min(...values)}-${Math.max(...values)}`;
  const warnings = new Map<string, Set<number>>();
  const note = (rule: string, frame: number): void => { warnings.set(rule, (warnings.get(rule) ?? new Set()).add(frame)); };
  const linted = frames.slice(0, MAX_ANALYSIS_FRAMES);
  linted.forEach((frame, index) => { for (const finding of lintPixelArt(frame, 200, { palette }).findings) if (finding.severity === "warning") note(finding.rule, index + 1); });
  const notChecked: string[] = frames.length > linted.length ? [`frames after ${linted.length}`] : [];
  const cycles = inspection.tags.length ? inspection.tags.map((tag) => tag.name) : frames.length > 1 ? [undefined] : [];
  for (const tagName of cycles) {
    const playback = resolveAnimationPlayback(inspection, tagName === undefined ? {} : { tagName });
    if (playback.frameNumbers.length > MAX_ANALYSIS_FRAMES) { notChecked.push(`motion of ${tagName ?? "the whole sprite"}`); continue; }
    const report = await analyzeAnimationTemporal({ width, height, playback, frameBuffers: playback.frameNumbers.map((frame) => frames[frame - 1]), inspectionLayers: inspection.layers });
    for (const { rule, frames: where } of report.warnings) where.forEach((frame) => note(rule, frame));
  }
  return {
    canvas: `${width}x${height}`, figureWidth: range(boxes.map((box) => box.width)), figureHeight: range(boxes.map((box) => box.height)),
    colors: new Set(maps.flatMap((map) => [...map.colors.keys()])).size, emptyFrames: maps.flatMap((map, index) => map.area === 0 ? [index + 1] : []),
    warnings: [...warnings].map(([rule, where]) => `${rule}: frame(s) ${[...where].sort((a, b) => a - b).slice(0, 12).join(",")}`),
    ...(notChecked.length ? { notChecked } : {}),
  };
}
