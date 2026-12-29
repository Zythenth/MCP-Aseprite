import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { CommandDispatcher } from "../../bridge/dispatcher.js";
import { BridgeState } from "../../bridge/state.js";
import { composeFilmstrip, composeOnionSkin, compareFrames } from "../../image/animation.js";
import { encodeRgbaToPngBase64, type ImageBuffer } from "../../image/png.js";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
import { scaleNearestNeighbor } from "../../image/scaling.js";
import {
  computeCanonicalTemporalHash,
  MAX_ANALYSIS_FRAMES,
  MAX_RIGID_REGIONS,
  MAX_CONTACT_POINTS,
} from "../../image/temporalAnalysis.js";
import type { PureTemporalAnalysisInput } from "../../image/temporalAnalysis.js";
import { analyzeAnimationTemporal } from "../../image/temporalAnalysisTask.js";
import { buildTemporalEvidence } from "../findingEvidence.js";
import {
  resolveAnimationPlayback,
  type AnimationDirection,
  type AnimationInspection,
  type AnimationLayerInspection,
  type AnimationPlayback,
} from "../animationSelection.js";
import { listNumbers } from "../../image/numberRuns.js";
import { bridgeToolError, requireBridgeCapability } from "./common.js";
import type { AnimationWorkflowState } from "../animationWorkflowState.js";

const MAX_FILMSTRIP_FRAMES = 64;
const MAX_RENDERED_PIXELS = 16_777_216;
const MAX_AGGREGATE_INPUT_PIXELS = 67_108_864;
const MAX_GIF_PREVIEW_BYTES = 10 * 1024 * 1024;
const animationDirectionSchema = z.enum(["forward", "reverse", "pingpong", "pingpong_reverse"]);

export function assertAnimationPixelBudget(
  width: number,
  height: number,
  frameCount: number,
  scale: number
): void {
  const inputPixels = width * height * frameCount;
  const outputPixels = width * scale * height * scale;
  if (!Number.isSafeInteger(inputPixels) || inputPixels > MAX_AGGREGATE_INPUT_PIXELS) {
    throw new Error(`Animation inputs exceed the ${MAX_AGGREGATE_INPUT_PIXELS.toLocaleString()} pixel safety limit.`);
  }
  if (!Number.isSafeInteger(outputPixels) || outputPixels > MAX_RENDERED_PIXELS) {
    throw new Error(`Rendered image exceeds the ${MAX_RENDERED_PIXELS.toLocaleString()} pixel safety limit.`);
  }
}

function scaledImage(image: ImageBuffer, scale: number): ImageBuffer {
  assertAnimationPixelBudget(image.width, image.height, 1, scale);
  if (scale === 1) return image;
  const scaled = scaleNearestNeighbor(image.data, image.width, image.height, scale);
  return { width: scaled.width, height: scaled.height, data: scaled.data };
}

async function fetchFrame(
  dispatcher: CommandDispatcher,
  frameNumber: number
): Promise<ImageBuffer> {
  const result = await dispatcher.send<any>("get_canvas", { frameNumber: frameNumber });
  try {
    return decodeBridgeCanvas(result);
  } catch (error) {
    throw new Error(`Frame ${frameNumber} did not return valid canvas data: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function getFrameContext(dispatcher: CommandDispatcher): Promise<{
  frameCount: number;
  activeFrame: number;
  width: number;
  height: number;
}> {
  const info = await dispatcher.send<any>("get_sprite_info", {});
  const frameCount = Array.isArray(info.frames) ? info.frames.length : 0;
  if (frameCount < 1) throw new Error("The active sprite has no animation frames.");
  return {
    frameCount,
    activeFrame: Number(info.activeFrame) || 1,
    width: Number(info.width),
    height: Number(info.height),
  };
}

function imageToolResult(image: ImageBuffer, metadata: Record<string, unknown>): any {
  const encoded = encodeRgbaToPngBase64(image.data, image.width, image.height);
  return {
    content: [
      { type: "image" as const, data: encoded.base64, mimeType: "image/png" },
      { type: "text" as const, text: JSON.stringify({ ...metadata, width: image.width, height: image.height }) },
    ],
  };
}

function requireAnimationCapability(state: BridgeState, name: "animationGif" | "animationInspection"): void {
  requireBridgeCapability(state, name);
}

async function fetchAnimationInspection(
  dispatcher: CommandDispatcher,
  state: BridgeState
): Promise<AnimationInspection> {
  requireAnimationCapability(state, "animationInspection");
  const inspection = await dispatcher.send<AnimationInspection>("inspect_animation", {});
  if (
    !Number.isInteger(inspection.width) || !Number.isInteger(inspection.height)
    || inspection.width < 1 || inspection.height < 1
    || !Array.isArray(inspection.frames) || !Array.isArray(inspection.tags) || !Array.isArray(inspection.layers)
  ) {
    throw new Error("Aseprite returned invalid animation inspection metadata.");
  }
  return inspection;
}

async function fetchPlaybackFrames(
  dispatcher: CommandDispatcher,
  frameNumbers: number[]
): Promise<ImageBuffer[]> {
  const unique = [...new Set(frameNumbers)];
  const cache = new Map<number, ImageBuffer>();
  for (let offset = 0; offset < unique.length; offset += 8) {
    const batch = unique.slice(offset, offset + 8);
    const frames = await Promise.all(batch.map((frameNumber) => fetchFrame(dispatcher, frameNumber)));
    batch.forEach((frameNumber, index) => cache.set(frameNumber, frames[index]));
  }
  return frameNumbers.map((frameNumber) => cache.get(frameNumber)!);
}

function animationSelectionSchema(): Record<string, z.ZodTypeAny> {
  return {
    tagName: z.string().min(1).max(128).optional().describe("Name of the tag"),
    fromFrame: z.number().int().positive().optional(),
    toFrame: z.number().int().positive().optional(),
    direction: animationDirectionSchema.optional().describe("Default: the tag's"),
  };
}

/** Above this, the whole sprite is told in short: every cel of a sheet of 8 directions would fill the memory of an agent. */
const MAX_FRAMES_IN_FULL = 64;
/** A tag that repeats plays the same frames many times over. Their numbers are told up to here, and then only how many they are. */
const MAX_NUMBERS_PLAYED = 256;

/** The frames, tags, layers and cels of what was asked for, and nothing of the other frames. */
export function describeSelection(inspection: AnimationInspection, playback: AnimationPlayback): Record<string, unknown> {
  const chosen = new Set(playback.frameNumbers), short = chosen.size > MAX_FRAMES_IN_FULL;
  const layersOf = (layers: readonly AnimationLayerInspection[]): unknown[] => layers.map(({ cels, celFrames: everywhere, children, ...layer }) => { const celFrames = everywhere.filter((frame) => chosen.has(frame)); return {
    ...layer, celCount: celFrames.length,
    ...(short ? { celFrames: listNumbers(celFrames) } : {
      celFrames,
      ...(cels ? { cels: cels.filter(({ frameNumber }) => chosen.has(frameNumber)).map(({ position: _position, ...cel }) => cel) } : {}),
    }),
    ...(children ? { children: layersOf(children) } : {}),
  }; });
  const { frames: played, frameNumbers, ...rest } = playback;
  if (!short) return { frames: inspection.frames.filter(({ frameNumber }) => chosen.has(frameNumber)), tags: inspection.tags, layers: layersOf(inspection.layers), playback: {
    ...rest, ...(played.length > MAX_NUMBERS_PLAYED ? { framesPlayed: played.length } : { frameNumbers }), ...(played.length > MAX_FRAMES_IN_FULL ? {} : { frames: played }),
  } };
  const durations = new Map<number, number[]>();
  for (const { frameNumber, durationMs } of inspection.frames) if (chosen.has(frameNumber)) durations.set(durationMs, [...(durations.get(durationMs) ?? []), frameNumber]);
  return {
    inShort: `These are ${chosen.size} frames. For the cels and the timing of each one, ask for a tag, or for up to ${MAX_FRAMES_IN_FULL} frames.`,
    durationsMs: Object.fromEntries([...durations].map(([ms, numbers]) => [ms, listNumbers(numbers)])),
    tags: inspection.tags, layers: layersOf(inspection.layers), playback: { ...rest, framesPlayed: played.length },
  };
}

/** What a GIF had to change in the timing of the sprite, or nothing when it kept it. */
export function gifTimingNote(gif: { durationsMs: number[]; gifDurationsMs: number[]; totalDurationMs: number; gifTotalDurationMs: number }): Record<string, unknown> {
  if (gif.durationsMs.every((duration, index) => duration === gif.gifDurationsMs[index])) return {};
  return {
    timingAdjusted: {
      reason: "GIF only holds steps of 10 ms, of at least 20 ms. The durations of the sprite did not change.",
      requestedMs: gif.durationsMs,
      usedMs: gif.gifDurationsMs,
      totalDifferenceMs: gif.gifTotalDurationMs - gif.totalDurationMs,
    },
  };
}

async function renderPlaybackGif(
  dispatcher: CommandDispatcher,
  playback: ReturnType<typeof resolveAnimationPlayback>,
  scale: number,
  loop: boolean
): Promise<{ base64: string; metadata: Record<string, unknown> }> {
  const gif = await dispatcher.send<any>("render_animation_gif", {
    frameNumbers: playback.frameNumbers,
    tagName: playback.tagName ?? undefined,
    scale,
    loop,
  });
  if (typeof gif.gifBase64 !== "string" || gif.gifBase64.length === 0) throw new Error("Aseprite did not return a GIF preview.");
  const bytes = Buffer.from(gif.gifBase64, "base64");
  if (!["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("ascii")) || bytes.length > MAX_GIF_PREVIEW_BYTES) {
    throw new Error("Aseprite returned an invalid or oversized GIF preview.");
  }
  const expected = playback.frames.map((frame) => frame.durationMs);
  if (JSON.stringify(gif.durationsMs) !== JSON.stringify(expected)) {
    throw new Error("Animation timing changed while the preview was being rendered; inspect and render again.");
  }
  return {
    base64: gif.gifBase64,
    metadata: { width: gif.width, height: gif.height, scale, sizeBytes: bytes.length, ...gifTimingNote(gif) },
  };
}

export function registerAnimationInspectionTools(
  server: McpServer,
  dispatcher: CommandDispatcher,
  state: BridgeState,
  workflowState?: AnimationWorkflowState
): void {
  server.tool(
    "inspect_animation",
    "Tells the timing, order, loops, layers and cels of a tag, range or the sprite, in short if long.",
    animationSelectionSchema(),
    async (params: { tagName?: string; fromFrame?: number; toFrame?: number; direction?: AnimationDirection }) => {
      try {
        const inspection = await fetchAnimationInspection(dispatcher, state);
        const playback = resolveAnimationPlayback(inspection, params);
        return { content: [{ type: "text" as const, text: JSON.stringify({
          success: true,
          width: inspection.width,
          height: inspection.height,
          colorMode: inspection.colorMode,
          frameCount: inspection.frames.length,
          totalLayers: inspection.totalLayers ?? null,
          totalCels: inspection.totalCels ?? null,
          ...describeSelection(inspection, playback),
          loopBoundary: playback.frameNumbers.length > 1 ? {
            lastSequenceFrame: playback.frameNumbers.at(-1),
            firstSequenceFrame: playback.frameNumbers[0],
          } : null,
          revision: inspection.revision ?? state.getRevision(),
        }) }] };
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );

  server.tool(
    "render_animation_preview",
    "Returns the frames of a tag or range side by side, in the order they play, with their timing. Its size is of the picture only: never resize the canvas to match it.",
    {
      ...animationSelectionSchema(),
      loop: z.boolean().optional().describe("Default: as the tag repeats"),
      includeGif: z.boolean().optional().default(false).describe("Also a GIF. Its times are rounded to 10 ms steps, of at least 20 ms, and the difference is reported"),
      scale: z.number().int().min(1).max(8).optional().default(2).describe("Times larger, for the GIF"),
      filmstripScale: z.number().int().min(1).max(8).optional().default(2).describe("Times larger, for the pictures side by side"),
      columns: z.number().int().min(1).max(16).optional().default(8),
      gap: z.number().int().min(0).max(8).optional().default(1),
    },
    async (params: {
      tagName?: string;
      fromFrame?: number;
      toFrame?: number;
      direction?: AnimationDirection;
      loop?: boolean;
      includeGif?: boolean;
      scale?: number;
      filmstripScale?: number;
      columns?: number;
      gap?: number;
    }) => {
      try {
        if (params.includeGif) requireAnimationCapability(state, "animationGif");
        const inspection = await fetchAnimationInspection(dispatcher, state);
        const playback = resolveAnimationPlayback(inspection, params);
        if (playback.frameNumbers.length > MAX_FILMSTRIP_FRAMES) {
          throw new Error(`Animation preview is limited to ${MAX_FILMSTRIP_FRAMES} playback frames.`);
        }
        const scale = params.scale ?? 2;
        const filmstripScale = params.filmstripScale ?? 2;
        const columns = Math.min(params.columns ?? 8, playback.frameNumbers.length);
        const rows = Math.ceil(playback.frameNumbers.length / columns);
        const gap = params.gap ?? 1;
        if (params.includeGif) assertAnimationPixelBudget(inspection.width, inspection.height, playback.frameNumbers.length, scale);
        assertAnimationPixelBudget(inspection.width, inspection.height, playback.frameNumbers.length, filmstripScale);
        const filmstripWidth = columns * inspection.width * filmstripScale + (columns - 1) * gap;
        const filmstripHeight = rows * inspection.height * filmstripScale + (rows - 1) * gap;
        if (filmstripWidth * filmstripHeight > MAX_RENDERED_PIXELS) {
          throw new Error(`Rendered filmstrip exceeds the ${MAX_RENDERED_PIXELS.toLocaleString()} pixel safety limit.`);
        }
        const loop = params.loop ?? playback.loopsContinuously;
        const gif = params.includeGif ? await renderPlaybackGif(dispatcher, playback, scale, loop) : undefined;
        const frames = await fetchPlaybackFrames(dispatcher, playback.frameNumbers);
        const verification = await fetchAnimationInspection(dispatcher, state);
        if (typeof inspection.revision === "number" && verification.revision !== inspection.revision) {
          throw new Error("The sprite changed while the preview was being rendered; render again for a coherent review.");
        }
        const filmstrip = composeFilmstrip(frames.map((frame) => scaledImage(frame, filmstripScale)), columns, gap);
        const encodedFilmstrip = encodeRgbaToPngBase64(filmstrip.data, filmstrip.width, filmstrip.height);
        const effectiveRevision = inspection.revision ?? state.getRevision();
        const temporalHash = computeCanonicalTemporalHash(
          inspection.width,
          inspection.height,
          playback.frameNumbers,
          playback.frames.map((f) => f.durationMs),
          frames
        );
        const previewId = createHash("sha256").update(JSON.stringify([temporalHash, playback.tagName ?? null, loop])).digest("hex");

        if (workflowState) {
          workflowState.registerPreview({
            previewId,
            revision: effectiveRevision,
            temporalHash,
            playback: {
              frameNumbers: playback.frameNumbers,
              tagName: playback.tagName ?? undefined,
              loop,
            },
            recordedAt: new Date().toISOString(),
          });
        }

        return { content: [
          { type: "image" as const, data: encodedFilmstrip.base64, mimeType: "image/png" },
          ...(gif ? [{ type: "image" as const, data: gif.base64, mimeType: "image/gif" }] : []),
          { type: "text" as const, text: JSON.stringify({
            success: true,
            previewId,
            temporalHash,
            contentOrder: ["contactSheet", ...(gif ? ["playableGif"] : []), "metadata"],
            playback: { ...playback, loop },
            ...(gif ? { gif: gif.metadata } : {}),
            contactSheet: { width: filmstrip.width, height: filmstrip.height, columns, rows, gap, scale: filmstripScale },
            revision: effectiveRevision,
          }) },
        ] };
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );

  server.tool(
    "analyze_animation_temporal",
    "Compares the frames of an animation: size, silhouette, jumps, parts that vanish or change color, gaps, lost outline, blended in-betweens, stray pixels, planted feet, loop seam, timing. Returns the problem frames between their neighbors. A 'warning' deserves a look, an 'info' is a note, and small changes can pass unnoticed.",
    {
      ...animationSelectionSchema(),
      rigidRegions: z.array(z.object({
        id: z.string().min(1).max(64).describe("Its name"),
        x: z.number().int().finite().min(0).describe("X coordinate within canvas"),
        y: z.number().int().finite().min(0).describe("Y coordinate within canvas"),
        width: z.number().int().finite().positive().describe("Width of rigid region"),
        height: z.number().int().finite().positive().describe("Height of rigid region"),
      })).max(MAX_RIGID_REGIONS).optional().describe("Parts that must not change"),
      contactPoints: z.array(z.object({
        id: z.string().min(1).max(64).describe("Its name"),
        positions: z.array(z.object({
          frameNumber: z.number().int().finite().positive().describe("Frame"),
          x: z.number().int().finite().min(0).describe("X coordinate within canvas"),
          y: z.number().int().finite().min(0).describe("Y coordinate within canvas"),
        })).min(2).max(64).describe("Where it is, frame by frame"),
        maxDisplacement: z.number().finite().min(0).optional().describe("Pixels it may move"),
      })).max(MAX_CONTACT_POINTS).optional().describe("Points that stay in place, such as a planted foot"),
      maxContactPointDisplacement: z.number().finite().min(0).optional().default(0).describe("Maximum allowed Euclidean displacement between consecutive contact points (default: 0)"),
      pixelDiffThreshold: z.number().int().finite().min(0).max(255).optional().default(0).describe("Per-channel delta treated as unchanged (default: 0)"),
      maxAdjacentChangeRatio: z.number().finite().min(0).max(1).optional().describe("Share of the canvas that may change between two frames (default: 0.85 of the area that the figure covers)"),
      maxCenterShift: z.number().finite().min(0).optional().describe("Visual center shift threshold in pixels (default: 0.60 of the size of the figure)"),
      maxAreaChangeRatio: z.number().finite().min(0).max(1).optional().describe("Relative change of occupied area that becomes a warning. Without it, changes above 0.60 are only noted"),
      maxCelPositionJump: z.number().finite().min(0).optional().describe("Displacement threshold in pixels for layer cel jumps (default: max(w,h) * 0.50)"),
      rigidTolerance: z.number().finite().min(0).max(1).optional().default(0.0).describe("Allowed ratio of mutated pixels in rigid regions (default: 0.0)"),
      checkLoopContinuity: z.boolean().optional().describe("Whether it repeats. Default: as the tag"),
      locomotion: z.object({
        kind: z.enum(["in_place", "travelling"]).describe("in_place: the game moves the figure. travelling: it crosses the canvas"),
        pxPerFrame: z.number().int().min(0).max(256).describe("Pixels the unit advances on each frame"),
        facing: z.enum(["left", "right"]),
      }).optional().describe("Needed to judge, from the side, whether planted feet slide"),
      includeEvidence: z.boolean().optional().default(true).describe("Up to three crops"),
    },
    async (params: {
      tagName?: string;
      fromFrame?: number;
      toFrame?: number;
      direction?: AnimationDirection;
      rigidRegions?: Array<{ id: string; x: number; y: number; width: number; height: number }>;
      contactPoints?: Array<{
        id: string;
        positions: Array<{ frameNumber: number; x: number; y: number }>;
        maxDisplacement?: number;
      }>;
      maxContactPointDisplacement?: number;
      pixelDiffThreshold?: number;
      maxAdjacentChangeRatio?: number;
      maxCenterShift?: number;
      maxAreaChangeRatio?: number;
      maxCelPositionJump?: number;
      rigidTolerance?: number;
      checkLoopContinuity?: boolean;
      locomotion?: { kind: "in_place" | "travelling"; pxPerFrame: number; facing: "left" | "right" };
      includeEvidence?: boolean;
    }) => {
      try {
        const inspection = await fetchAnimationInspection(dispatcher, state);
        const playback = resolveAnimationPlayback(inspection, params);
        if (playback.frameNumbers.length > MAX_ANALYSIS_FRAMES) {
          throw new Error(`Animation temporal analysis is limited to ${MAX_ANALYSIS_FRAMES} playback frames.`);
        }
        assertAnimationPixelBudget(inspection.width, inspection.height, playback.frameNumbers.length, 1);

        const frames = await fetchPlaybackFrames(dispatcher, playback.frameNumbers);
        const verification = await fetchAnimationInspection(dispatcher, state);
        const effectiveRevision = inspection.revision ?? state.getRevision();
        if (typeof inspection.revision === "number" && verification.revision !== inspection.revision) {
          throw new Error("The sprite changed while temporal analysis was being performed; analyze again for coherent results.");
        }

        const analyze = (order: typeof playback, extras: Pick<PureTemporalAnalysisInput, "rigidRegions" | "contactPoints" | "locomotion" | "thresholds"> = {}) => analyzeAnimationTemporal({
          width: inspection.width,
          height: inspection.height,
          playback: order,
          frameBuffers: order.frameNumbers.map((frame) => frames[playback.frameNumbers.indexOf(frame)]),
          inspectionLayers: inspection.layers,
          ...extras,
        });
        const thresholds = {
          pixelDiffThreshold: params.pixelDiffThreshold,
          maxAdjacentChangeRatio: params.maxAdjacentChangeRatio,
          maxCenterShift: params.maxCenterShift,
          maxAreaChangeRatio: params.maxAreaChangeRatio,
          maxCelPositionJump: params.maxCelPositionJump,
          rigidTolerance: params.rigidTolerance,
          maxContactPointDisplacement: params.maxContactPointDisplacement,
          checkLoopContinuity: params.checkLoopContinuity,
        };
        const analysisResult = await analyze(playback, {
          rigidRegions: params.rigidRegions,
          contactPoints: params.contactPoints,
          locomotion: params.locomotion && { kind: params.locomotion.kind, stridePx: params.locomotion.pxPerFrame, facing: params.locomotion.facing },
          thresholds,
        });

        const evidence = params.includeEvidence === false
          ? { images: [], notes: [] }
          : buildTemporalEvidence(playback.frameNumbers, frames, playback.loopsContinuously, analysisResult.findings);
        const analysisId = randomUUID();
        let workflowCheck = {
          hasActiveWorkflow: false,
          matches: false,
          workflowId: undefined as string | undefined,
          workflowName: undefined as string | undefined,
          reason: undefined as string | undefined,
        };

        // Another order, other limits and more things to check are fine for looking closer. What counts for the work
        // under review is the order in which the file plays, measured without any choice of who asks.
        const standing = resolveAnimationPlayback(inspection, { ...params, direction: undefined });
        const sameOrder = standing.frameNumbers.join() === playback.frameNumbers.join() && standing.loopsContinuously === playback.loopsContinuously;
        if (workflowState && standing.frameNumbers.length <= MAX_ANALYSIS_FRAMES) {
          const asIs = sameOrder && !params.rigidRegions && !params.contactPoints && !params.locomotion && Object.values(thresholds).every((limit) => limit === undefined || limit === 0);
          const measured = asIs ? analysisResult : await analyze(standing);
          const { totalFrames, totalDurationMs, totalFindings, findingsCount, truncated, warningCount, infoCount } = measured.summary;
          workflowState.registerTemporalAnalysis({
            analysisId,
            revision: effectiveRevision,
            temporalHash: measured.temporalHash,
            targetSelection: {
              tagName: standing.tagName ?? undefined,
              frameRange: { from: standing.fromFrame, to: standing.toFrame },
              frameNumbers: standing.frameNumbers,
            },
            playback: {
              frameNumbers: standing.frameNumbers,
              tagName: standing.tagName ?? undefined,
              direction: standing.direction,
              loop: standing.loopsContinuously,
            },
            summary: { totalFrames, totalDurationMs, totalFindings, findingsCount, truncated, warningCount, infoCount },
            warnings: [...measured.warnings, ...(asIs || !sameOrder ? [] : analysisResult.warnings)],
            recordedAt: new Date().toISOString(),
          });

          const check = workflowState.checkActiveWorkflowMatch(
            { frameNumbers: playback.frameNumbers, tagName: playback.tagName ?? undefined },
            effectiveRevision
          );
          workflowCheck = {
            hasActiveWorkflow: check.hasActiveWorkflow,
            matches: check.matches,
            workflowId: check.workflowId,
            workflowName: check.workflowName,
            reason: check.reason,
          };
        }

        return {
          content: [
            ...evidence.images,
            {
              type: "text" as const,
              text: JSON.stringify({
                success: true,
                analysisId,
                temporalHash: analysisResult.temporalHash,
                playback: {
                  tagName: playback.tagName,
                  fromFrame: playback.fromFrame,
                  toFrame: playback.toFrame,
                  direction: playback.direction,
                  repeats: playback.repeats,
                  loopsContinuously: playback.loopsContinuously,
                  frameNumbers: playback.frameNumbers,
                  totalDurationMs: playback.totalDurationMs,
                  averageFps: playback.averageFps,
                },
                summary: analysisResult.summary,
                findings: analysisResult.findings,
                evidence: evidence.notes,
                metrics: analysisResult.metrics,
                workflow: {
                  hasActiveWorkflow: workflowCheck.hasActiveWorkflow,
                  matchesActiveWorkflow: workflowCheck.matches,
                  workflowId: workflowCheck.workflowId,
                  workflowName: workflowCheck.workflowName,
                  reason: workflowCheck.reason,
                },
                revision: effectiveRevision,
              }),
            },
          ],
        };
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );

  server.tool(
    "get_onion_skin",
    "Renders the current frame over red-tinted previous frames and green-tinted next frames for animation review.",
    {
      frameNumber: z.number().int().positive().optional().describe("Center frame (defaults to active frame)"),
      before: z.number().int().min(0).max(3).optional().default(1).describe("Previous frames to include"),
      after: z.number().int().min(0).max(3).optional().default(1).describe("Next frames to include"),
      opacity: z.number().min(0.05).max(0.9).optional().default(0.35).describe("Maximum opacity of adjacent frames"),
      scale: z.number().int().min(1).max(16).optional().default(4).describe("Nearest-neighbor preview scale"),
    },
    async (params) => {
      try {
        const context = await getFrameContext(dispatcher);
        const center = params.frameNumber ?? context.activeFrame;
        if (center > context.frameCount) throw new Error(`frameNumber must be between 1 and ${context.frameCount}.`);
        const previousNumbers = Array.from(
          { length: Math.min(params.before ?? 1, center - 1) },
          (_, index) => center - Math.min(params.before ?? 1, center - 1) + index
        );
        const nextNumbers = Array.from(
          { length: Math.min(params.after ?? 1, context.frameCount - center) },
          (_, index) => center + index + 1
        );
        assertAnimationPixelBudget(
          context.width,
          context.height,
          previousNumbers.length + 1 + nextNumbers.length,
          params.scale ?? 4
        );
        const [previous, current, next] = await Promise.all([
          Promise.all(previousNumbers.map((frame) => fetchFrame(dispatcher, frame))),
          fetchFrame(dispatcher, center),
          Promise.all(nextNumbers.map((frame) => fetchFrame(dispatcher, frame))),
        ]);
        const onion = composeOnionSkin(previous, current, next, params.opacity ?? 0.35);
        const scale = params.scale ?? 4;
        return imageToolResult(scaledImage(onion, scale), {
          frameNumber: center,
          previousFrames: previousNumbers,
          nextFrames: nextNumbers,
          opacity: params.opacity ?? 0.35,
          scale,
          revision: state.getRevision(),
        });
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );

  server.tool(
    "get_filmstrip",
    "Returns a range of frames in one row, as a PNG. render_animation_preview does this too, with the timing and the order of a tag.",
    {
      fromFrame: z.number().int().positive().optional().default(1),
      toFrame: z.number().int().positive().optional().describe("Last frame (defaults to the final frame)"),
      columns: z.number().int().min(1).max(16).optional().default(8),
      gap: z.number().int().min(0).max(8).optional().default(1),
      scale: z.number().int().min(1).max(8).optional().default(2),
    },
    async (params) => {
      try {
        const context = await getFrameContext(dispatcher);
        const from = params.fromFrame ?? 1;
        const to = params.toFrame ?? context.frameCount;
        if (from > to || to > context.frameCount) {
          throw new Error(`Frame range must satisfy 1 <= fromFrame <= toFrame <= ${context.frameCount}.`);
        }
        const count = to - from + 1;
        if (count > MAX_FILMSTRIP_FRAMES) throw new Error(`Filmstrip is limited to ${MAX_FILMSTRIP_FRAMES} frames.`);
        const scale = params.scale ?? 2;
        const columns = Math.min(params.columns ?? 8, count);
        const rows = Math.ceil(count / columns);
        const gap = params.gap ?? 1;
        const estimatedWidth = columns * context.width * scale + (columns - 1) * gap;
        const estimatedHeight = rows * context.height * scale + (rows - 1) * gap;
        if (estimatedWidth * estimatedHeight > MAX_RENDERED_PIXELS) {
          throw new Error(`Rendered filmstrip exceeds the ${MAX_RENDERED_PIXELS.toLocaleString()} pixel safety limit.`);
        }
        const frameNumbers = Array.from({ length: count }, (_, index) => from + index);
        const frames = await Promise.all(frameNumbers.map((frame) => fetchFrame(dispatcher, frame)));
        const filmstrip = composeFilmstrip(frames.map((frame) => scaledImage(frame, scale)), columns, gap);
        return imageToolResult(filmstrip, {
          fromFrame: from,
          toFrame: to,
          frameCount: count,
          columns,
          rows,
          gap,
          scale,
          revision: state.getRevision(),
        });
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );

  server.tool(
    "compare_frames",
    "Shows the pixels that differ between two frames, how many and where.",
    {
      frameA: z.number().int().positive(),
      frameB: z.number().int().positive(),
      threshold: z.number().int().min(0).max(255).optional().default(0).describe("Difference per channel that still counts as equal"),
      scale: z.number().int().min(1).max(16).optional().default(4),
    },
    async (params) => {
      try {
        const context = await getFrameContext(dispatcher);
        if (params.frameA > context.frameCount || params.frameB > context.frameCount) {
          throw new Error(`Frame numbers must be between 1 and ${context.frameCount}.`);
        }
        assertAnimationPixelBudget(context.width, context.height, 2, params.scale ?? 4);
        const [before, after] = await Promise.all([
          fetchFrame(dispatcher, params.frameA),
          fetchFrame(dispatcher, params.frameB),
        ]);
        const diff = compareFrames(before, after, params.threshold ?? 0);
        const scale = params.scale ?? 4;
        return imageToolResult(scaledImage(diff, scale), {
          frameA: params.frameA,
          frameB: params.frameB,
          threshold: params.threshold ?? 0,
          changedPixels: diff.changedPixels,
          changeRatio: diff.changeRatio,
          bounds: diff.bounds,
          scale,
          revision: state.getRevision(),
        });
      } catch (error) {
        return bridgeToolError(error);
      }
    }
  );
}
