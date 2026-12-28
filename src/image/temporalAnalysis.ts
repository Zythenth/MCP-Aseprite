import { createHash } from "node:crypto";
import type { ImageBuffer } from "./png.js";
import { analyzeBody, BODY_RULES, type LocomotionInput } from "./motionRules.js";
import type { PixelRegion } from "./spriteMap.js";
import type {
  AnimationCelSummary,
  AnimationLayerInspection,
  AnimationPlayback,
} from "../mcp/animationSelection.js";

export type TemporalFindingSeverity = "warning" | "info";
export type TemporalFindingConfidence = "high" | "medium" | "low";

export interface RigidRegionInput {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ContactPointPosition {
  frameNumber: number;
  x: number;
  y: number;
}

export interface ContactPointInput {
  id: string;
  positions: ContactPointPosition[];
  maxDisplacement?: number;
}

export interface TemporalAnalysisThresholds {
  pixelDiffThreshold?: number; // default 0 (0-255)
  maxAdjacentChangeRatio?: number; // share of the canvas (0-1); default 0.85 of the area covered by the figure
  maxCenterShift?: number; // pixels; default 0.60 of the size of the figure
  maxAreaChangeRatio?: number; // default 0.60 (0-1)
  maxCelPositionJump?: number; // default max(w, h) * 0.50
  rigidTolerance?: number; // default 0.0 (0-1)
  maxContactPointDisplacement?: number; // default 0
  checkLoopContinuity?: boolean; // default true if playback loops
}

export interface TemporalAnalysisFinding {
  id: string;
  ruleId: string;
  severity: TemporalFindingSeverity;
  confidence: TemporalFindingConfidence;
  method: string;
  limitation: string;
  /** Frames with the problem. */
  affectedFrames: number[];
  /** Frames that were fine and served as comparison. */
  comparedFrames?: number[];
  observedMetrics: Record<string, unknown>;
  description: string;
  suggestion: string;
  /** Area to look at, in canvas pixels. Missing when the finding is about timing or the whole canvas. */
  region?: PixelRegion;
}

export interface PairwiseStepMetric {
  stepIndex: number;
  frameA: number;
  frameB: number;
  changedPixels: number;
  changeRatio: number;
  visualCenterShift: number;
  areaDelta: number;
  relAreaChange: number;
  boundsA: { x: number; y: number; width: number; height: number } | null;
  boundsB: { x: number; y: number; width: number; height: number } | null;
  changedBounds: { x: number; y: number; width: number; height: number } | null;
}

export interface PerFrameMetric {
  sequenceIndex: number;
  frameNumber: number;
  durationMs: number;
  occupiedArea: number;
  visualCenter: { x: number; y: number } | null;
  bounds: { x: number; y: number; width: number; height: number } | null;
  uniqueColors: number;
}

export interface PureTemporalAnalysisInput {
  width: number;
  height: number;
  playback: Pick<AnimationPlayback, "frameNumbers" | "frames" | "loopsContinuously" | "tagName" | "direction" | "totalDurationMs" | "averageFps">;
  frameBuffers: ImageBuffer[];
  inspectionLayers?: AnimationLayerInspection[];
  rigidRegions?: RigidRegionInput[];
  contactPoints?: ContactPointInput[];
  /** Needed to judge planted feet. Without it, foot sliding is reported as not evaluated. */
  locomotion?: LocomotionInput;
  thresholds?: TemporalAnalysisThresholds;
}

export interface TemporalAnalysisResult {
  temporalHash: string;
  frameCount: number;
  totalDurationMs: number;
  averageFps: number;
  summary: {
    totalFrames: number;
    totalDurationMs: number;
    totalFindings: number;
    findingsCount: number;
    truncated: boolean;
    warningCount: number;
    infoCount: number;
    /** Rules that ran and found nothing. */
    passedRules: string[];
    /** Rules that ran and found something. */
    flaggedRules: string[];
    /** Rules that had nothing to work with, and why. They are not approvals. */
    notEvaluatedRules: Array<{ rule: string; reason: string }>;
  };
  findings: TemporalAnalysisFinding[];
  /** Every rule that warned, with all of its frames, also of the findings that did not fit in the list. */
  warnings: Array<{ rule: string; frames: number[] }>;
  metrics: {
    canvas: { width: number; height: number };
    pairwiseDifferences: PairwiseStepMetric[];
    perFrameMetrics: PerFrameMetric[];
    paletteSummary: {
      totalUniqueColors: number;
      perFrameUniqueColors: number[];
    };
    loopSummary: {
      loopsContinuously: boolean;
      seamDiff?: {
        changedPixels: number;
        changeRatio: number;
        centerShift: number;
      };
    };
  };
}

export const MAX_ANALYSIS_FRAMES = 64;
export const MAX_AGGREGATE_INPUT_PIXELS = 67_108_864;
export const MAX_RIGID_REGIONS = 16;
export const MAX_CONTACT_POINTS = 16;
export const MAX_CONTACT_POSITIONS_PER_POINT = 64;
export const MAX_FINDINGS_LIMIT = 128;

export const ALL_TEMPORAL_RULES = [
  "unexpected_duplicate_frame",
  "adjacent_pixel_diff_spike",
  "bounds_change_spike",
  "visual_center_jump",
  "occupied_area_spike",
  "isolated_pixel_flicker",
  "palette_variation",
  "rigid_region_instability",
  "contact_point_displacement",
  "loop_continuity_mismatch",
  "duration_inconsistency",
  "anomalous_cel_position_jump",
  ...BODY_RULES,
] as const;

export function computeCanonicalTemporalHash(
  width: number,
  height: number,
  frameNumbers: number[],
  durationsMs: number[],
  frames: ImageBuffer[]
): string {
  if (!Number.isInteger(width) || !Number.isFinite(width) || width <= 0) {
    throw new Error(`Invalid width for canonical temporal hash: ${width}. Expected positive finite integer.`);
  }
  if (!Number.isInteger(height) || !Number.isFinite(height) || height <= 0) {
    throw new Error(`Invalid height for canonical temporal hash: ${height}. Expected positive finite integer.`);
  }
  if (!Array.isArray(frameNumbers) || !Array.isArray(durationsMs) || !Array.isArray(frames)) {
    throw new Error("frameNumbers, durationsMs, and frames must be arrays.");
  }
  if (frames.length === 0) {
    throw new Error("At least one frame is required for temporal hash calculation.");
  }
  if (frameNumbers.length !== frames.length || durationsMs.length !== frames.length) {
    throw new Error(
      `Array length mismatch in temporal hash: frameNumbers (${frameNumbers.length}), durationsMs (${durationsMs.length}), frames (${frames.length}).`
    );
  }

  for (let i = 0; i < frameNumbers.length; i++) {
    const fn = frameNumbers[i];
    if (!Number.isInteger(fn) || !Number.isFinite(fn) || fn < 1) {
      throw new Error(`frameNumbers[${i}] must be a positive finite integer.`);
    }
    const dur = durationsMs[i];
    if (!Number.isInteger(dur) || !Number.isFinite(dur) || dur < 0) {
      throw new Error(`durationsMs[${i}] must be a non-negative finite integer.`);
    }
  }

  const expectedBytes = width * height * 4;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.width !== width || f.height !== height) {
      throw new Error(`Frame at index ${i} has mismatched dimensions (${f.width}x${f.height}), expected ${width}x${height}.`);
    }
    if (f.data.byteLength !== expectedBytes) {
      throw new Error(`Frame at index ${i} has byteLength ${f.data.byteLength}, expected exactly ${expectedBytes} (${width}x${height}*4).`);
    }
  }

  const hash = createHash("sha256");
  // Domain version header
  hash.update(Buffer.from("aseprite-temporal-v1\0", "utf8"));

  // Length-prefixed binary metadata: width (uint32BE), height (uint32BE), frameCount (uint32BE)
  const metaBuf = Buffer.alloc(12);
  metaBuf.writeUInt32BE(width, 0);
  metaBuf.writeUInt32BE(height, 4);
  metaBuf.writeUInt32BE(frames.length, 8);
  hash.update(metaBuf);

  // Length-prefixed binary frameNumbers: count (uint32BE) + each uint32BE
  const fnBuf = Buffer.alloc(4 + frameNumbers.length * 4);
  fnBuf.writeUInt32BE(frameNumbers.length, 0);
  for (let i = 0; i < frameNumbers.length; i++) {
    fnBuf.writeUInt32BE(frameNumbers[i], 4 + i * 4);
  }
  hash.update(fnBuf);

  // Length-prefixed binary durationsMs: count (uint32BE) + each uint32BE
  const durBuf = Buffer.alloc(4 + durationsMs.length * 4);
  durBuf.writeUInt32BE(durationsMs.length, 0);
  for (let i = 0; i < durationsMs.length; i++) {
    durBuf.writeUInt32BE(durationsMs[i], 4 + i * 4);
  }
  hash.update(durBuf);

  // Length-prefixed binary frames: each frame has width (uint32BE), height (uint32BE), byteLength (uint32BE), then raw RGBA bytes
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const frameMeta = Buffer.alloc(12);
    frameMeta.writeUInt32BE(f.width, 0);
    frameMeta.writeUInt32BE(f.height, 4);
    frameMeta.writeUInt32BE(f.data.byteLength, 8);
    hash.update(frameMeta);
    hash.update(Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength));
  }

  return hash.digest("hex");
}

function hexColorFromRgba(r: number, g: number, b: number, a: number): string {
  const hex = (v: number) => v.toString(16).padStart(2, "0").toUpperCase();
  return `#${hex(r)}${hex(g)}${hex(b)}${hex(a)}`;
}

interface FrameStats {
  occupiedArea: number;
  visualCenter: { x: number; y: number } | null;
  bounds: { x: number; y: number; width: number; height: number } | null;
  colors: Set<string>;
  data32: Uint32Array;
}

function computeFrameStats(image: ImageBuffer): FrameStats {
  const { width, height, data } = image;
  let occupiedArea = 0;
  let sumWeight = 0;
  let sumX = 0;
  let sumY = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  const colors = new Set<string>();

  const data32 = new Uint32Array(data.buffer, data.byteOffset, width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const a = data[idx + 3];
      if (a > 0) {
        occupiedArea++;
        const weight = a / 255;
        sumWeight += weight;
        sumX += x * weight;
        sumY += y * weight;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        colors.add(hexColorFromRgba(data[idx], data[idx + 1], data[idx + 2], a));
      }
    }
  }

  const visualCenter = sumWeight > 0
    ? { x: Number((sumX / sumWeight).toFixed(2)), y: Number((sumY / sumWeight).toFixed(2)) }
    : null;

  const bounds = maxX >= minX && maxY >= minY
    ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
    : null;

  return { occupiedArea, visualCenter, bounds, colors, data32 };
}

function computeFrameDiff(
  imgA: ImageBuffer,
  imgB: ImageBuffer,
  pixelThreshold: number
): {
  changedPixels: number;
  changedBounds: { x: number; y: number; width: number; height: number } | null;
} {
  const { width, height } = imgA;
  const dataA = imgA.data;
  const dataB = imgB.data;
  let changed = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const dr = Math.abs(dataA[idx] - dataB[idx]);
      const dg = Math.abs(dataA[idx + 1] - dataB[idx + 1]);
      const db = Math.abs(dataA[idx + 2] - dataB[idx + 2]);
      const da = Math.abs(dataA[idx + 3] - dataB[idx + 3]);
      if (dr > pixelThreshold || dg > pixelThreshold || db > pixelThreshold || da > pixelThreshold) {
        changed++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const changedBounds = maxX >= minX && maxY >= minY
    ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
    : null;

  return { changedPixels: changed, changedBounds };
}

function collectImageLayers(layers?: AnimationLayerInspection[]): AnimationLayerInspection[] {
  if (!layers) return [];
  const result: AnimationLayerInspection[] = [];
  function recurse(list: AnimationLayerInspection[]) {
    for (const l of list) {
      if (l.isGroup && l.children) {
        recurse(l.children);
      } else if (!l.isGroup) {
        result.push(l);
      }
    }
  }
  recurse(layers);
  return result;
}

function validateLocomotion(locomotion: LocomotionInput | undefined): void {
  if (!locomotion) return;
  if (locomotion.kind !== "in_place" && locomotion.kind !== "travelling") throw new Error("locomotion.kind must be 'in_place' or 'travelling'.");
  if (locomotion.facing !== "left" && locomotion.facing !== "right") throw new Error("locomotion.facing must be 'left' or 'right'.");
  if (!Number.isInteger(locomotion.stridePx) || locomotion.stridePx < 0) {
    throw new Error(`locomotion.stridePx must be a non-negative finite integer (received ${locomotion.stridePx}).`);
  }
}

/** A layer that has art before and after a frame, but not on it. */
function checkMissingCels(
  layers: readonly AnimationLayerInspection[],
  frameNumbers: readonly number[],
  loops: boolean,
  record: (finding: TemporalAnalysisFinding) => void
): void {
  if (frameNumbers.length < 3) return;
  const visible = layers.filter((layer) => layer.isVisible);
  for (const layer of visible) {
    const present = new Set(layer.celFrames);
    const absent = [...new Set(frameNumbers.filter((frame) => !present.has(frame)))];
    if (absent.length !== 1) continue;
    const [frameNumber] = absent;
    const step = frameNumbers.indexOf(frameNumber);
    if (!loops && (step === 0 || step === frameNumbers.length - 1)) continue;
    // Eyes that close and mouths that open swap one layer for another on the same frame.
    const swapped = visible.some((other) => other !== layer && other.celFrames.includes(frameNumber)
      && frameNumbers.filter((frame) => other.celFrames.includes(frame)).length === 1);
    record({
      id: `temporal-missing-cel-${layer.name}-f${frameNumber}`,
      ruleId: "missing_part",
      severity: swapped ? "info" : "warning",
      confidence: "high",
      method: "Cel coverage of each visible layer across the sequence",
      limitation: "A part may be hidden on purpose for one frame.",
      affectedFrames: [frameNumber],
      observedMetrics: { layerName: layer.name, framesWithCel: new Set(frameNumbers).size - 1 },
      description: `Layer '${layer.name}' has art on every frame of the sequence except ${frameNumber}.`,
      suggestion: `Check whether the content of layer '${layer.name}' was left out of frame ${frameNumber}.`,
    });
  }
}

export function analyzeAnimationTemporalPure(input: PureTemporalAnalysisInput): TemporalAnalysisResult {
  const { width, height, playback, frameBuffers, inspectionLayers, rigidRegions, contactPoints } = input;
  const totalFrames = playback.frameNumbers.length;

  if (!Number.isInteger(width) || !Number.isFinite(width) || width <= 0) {
    throw new Error(`Invalid canvas width: ${width}. Expected positive finite integer.`);
  }
  if (!Number.isInteger(height) || !Number.isFinite(height) || height <= 0) {
    throw new Error(`Invalid canvas height: ${height}. Expected positive finite integer.`);
  }

  if (totalFrames === 0) {
    throw new Error("No playback frames available for temporal analysis.");
  }
  if (totalFrames > MAX_ANALYSIS_FRAMES) {
    throw new Error(`Temporal analysis is limited to ${MAX_ANALYSIS_FRAMES} playback frames (received ${totalFrames}).`);
  }
  if (frameBuffers.length !== totalFrames) {
    throw new Error(`Mismatch between playback frame count (${totalFrames}) and frame buffers count (${frameBuffers.length}).`);
  }

  const totalInputPixels = width * height * totalFrames;
  if (!Number.isSafeInteger(totalInputPixels) || totalInputPixels > MAX_AGGREGATE_INPUT_PIXELS) {
    throw new Error(`Animation inputs exceed safety budget of ${MAX_AGGREGATE_INPUT_PIXELS.toLocaleString()} aggregate pixels.`);
  }

  const expectedByteLength = width * height * 4;
  for (let i = 0; i < frameBuffers.length; i++) {
    const f = frameBuffers[i];
    if (f.width !== width || f.height !== height) {
      throw new Error(`Frame buffer at sequence index ${i + 1} has mismatched dimensions (${f.width}x${f.height}), expected ${width}x${height}.`);
    }
    if (f.data.byteLength !== expectedByteLength) {
      throw new Error(`Frame buffer at sequence index ${i + 1} has insufficient byte length (${f.data.byteLength}), expected exactly ${expectedByteLength}.`);
    }
  }

  // Validate rigid regions
  if (rigidRegions) {
    if (rigidRegions.length > MAX_RIGID_REGIONS) {
      throw new Error(`rigidRegions is limited to a maximum of ${MAX_RIGID_REGIONS} regions.`);
    }
    const seenRegionIds = new Set<string>();
    for (const r of rigidRegions) {
      if (!r.id || typeof r.id !== "string" || r.id.trim().length === 0) {
        throw new Error("Each rigid region must have a non-empty string 'id'.");
      }
      if (seenRegionIds.has(r.id)) {
        throw new Error(`Duplicate rigid region id: '${r.id}'.`);
      }
      seenRegionIds.add(r.id);
      if (!Number.isInteger(r.x) || !Number.isFinite(r.x) || !Number.isInteger(r.y) || !Number.isFinite(r.y) ||
          !Number.isInteger(r.width) || !Number.isFinite(r.width) || !Number.isInteger(r.height) || !Number.isFinite(r.height)) {
        throw new Error(`Rigid region '${r.id}' coordinates and dimensions must be finite integers.`);
      }
      if (r.width <= 0 || r.height <= 0) {
        throw new Error(`Rigid region '${r.id}' must have positive width and height.`);
      }
      if (r.x < 0 || r.y < 0 || r.x + r.width > width || r.y + r.height > height) {
        throw new Error(`Rigid region '${r.id}' (${r.x},${r.y},${r.width}x${r.height}) extends outside canvas boundaries (${width}x${height}).`);
      }
    }
  }

  // Validate contact points
  if (contactPoints) {
    if (contactPoints.length > MAX_CONTACT_POINTS) {
      throw new Error(`contactPoints is limited to a maximum of ${MAX_CONTACT_POINTS} points.`);
    }
    const seenPointIds = new Set<string>();
    const validPlaybackFrameSet = new Set(playback.frameNumbers);

    for (const p of contactPoints) {
      if (!p.id || typeof p.id !== "string" || p.id.trim().length === 0) {
        throw new Error("Each contact point must have a non-empty string 'id'.");
      }
      if (seenPointIds.has(p.id)) {
        throw new Error(`Duplicate contact point id: '${p.id}'.`);
      }
      seenPointIds.add(p.id);

      if (!Array.isArray(p.positions) || p.positions.length < 2) {
        throw new Error(`Contact point '${p.id}' must provide 'positions' with at least 2 entries.`);
      }
      if (p.positions.length > MAX_CONTACT_POSITIONS_PER_POINT) {
        throw new Error(`Contact point '${p.id}' positions array exceeds maximum limit of ${MAX_CONTACT_POSITIONS_PER_POINT}.`);
      }

      if (p.maxDisplacement !== undefined) {
        if (typeof p.maxDisplacement !== "number" || !Number.isFinite(p.maxDisplacement) || p.maxDisplacement < 0) {
          throw new Error(`Contact point '${p.id}' maxDisplacement must be a finite non-negative number.`);
        }
      }

      const seenFramesInPoint = new Set<number>();
      for (const pos of p.positions) {
        if (!Number.isInteger(pos.frameNumber) || !Number.isFinite(pos.frameNumber) || pos.frameNumber < 1) {
          throw new Error(`Contact point '${p.id}' position frameNumber must be a positive finite integer.`);
        }
        if (seenFramesInPoint.has(pos.frameNumber)) {
          throw new Error(`Contact point '${p.id}' has duplicate position for frameNumber ${pos.frameNumber}.`);
        }
        seenFramesInPoint.add(pos.frameNumber);
        if (!validPlaybackFrameSet.has(pos.frameNumber)) {
          throw new Error(`Contact point '${p.id}' references frameNumber ${pos.frameNumber} which is not present in playback sequence.`);
        }
        if (!Number.isInteger(pos.x) || !Number.isFinite(pos.x) || !Number.isInteger(pos.y) || !Number.isFinite(pos.y)) {
          throw new Error(`Contact point '${p.id}' coordinates must be finite integers.`);
        }
        if (pos.x < 0 || pos.y < 0 || pos.x >= width || pos.y >= height) {
          throw new Error(`Contact point '${p.id}' position (${pos.x},${pos.y}) is outside canvas boundaries (${width}x${height}).`);
        }
      }
    }
  }

  validateLocomotion(input.locomotion);

  // Resolve and strictly validate safe thresholds
  const th = input.thresholds ?? {};

  if (th.pixelDiffThreshold !== undefined) {
    if (typeof th.pixelDiffThreshold !== "number" || !Number.isFinite(th.pixelDiffThreshold) || !Number.isInteger(th.pixelDiffThreshold) || th.pixelDiffThreshold < 0 || th.pixelDiffThreshold > 255) {
      throw new Error(`pixelDiffThreshold must be a finite integer between 0 and 255 (received ${th.pixelDiffThreshold}).`);
    }
  }
  if (th.maxAdjacentChangeRatio !== undefined) {
    if (typeof th.maxAdjacentChangeRatio !== "number" || !Number.isFinite(th.maxAdjacentChangeRatio) || th.maxAdjacentChangeRatio < 0 || th.maxAdjacentChangeRatio > 1) {
      throw new Error(`maxAdjacentChangeRatio must be a finite number between 0 and 1 (received ${th.maxAdjacentChangeRatio}).`);
    }
  }
  if (th.maxCenterShift !== undefined) {
    if (typeof th.maxCenterShift !== "number" || !Number.isFinite(th.maxCenterShift) || th.maxCenterShift < 0) {
      throw new Error(`maxCenterShift must be a finite non-negative number (received ${th.maxCenterShift}).`);
    }
  }
  if (th.maxAreaChangeRatio !== undefined) {
    if (typeof th.maxAreaChangeRatio !== "number" || !Number.isFinite(th.maxAreaChangeRatio) || th.maxAreaChangeRatio < 0 || th.maxAreaChangeRatio > 1) {
      throw new Error(`maxAreaChangeRatio must be a finite number between 0 and 1 (received ${th.maxAreaChangeRatio}).`);
    }
  }
  if (th.maxCelPositionJump !== undefined) {
    if (typeof th.maxCelPositionJump !== "number" || !Number.isFinite(th.maxCelPositionJump) || th.maxCelPositionJump < 0) {
      throw new Error(`maxCelPositionJump must be a finite non-negative number (received ${th.maxCelPositionJump}).`);
    }
  }
  if (th.rigidTolerance !== undefined) {
    if (typeof th.rigidTolerance !== "number" || !Number.isFinite(th.rigidTolerance) || th.rigidTolerance < 0 || th.rigidTolerance > 1) {
      throw new Error(`rigidTolerance must be a finite number between 0 and 1 (received ${th.rigidTolerance}).`);
    }
  }
  if (th.maxContactPointDisplacement !== undefined) {
    if (typeof th.maxContactPointDisplacement !== "number" || !Number.isFinite(th.maxContactPointDisplacement) || th.maxContactPointDisplacement < 0) {
      throw new Error(`maxContactPointDisplacement must be a finite non-negative number (received ${th.maxContactPointDisplacement}).`);
    }
  }

  const pixelDiffThreshold = Math.max(0, Math.min(255, Math.floor(th.pixelDiffThreshold ?? 0)));
  const maxAreaChangeRatio = Math.max(0, Math.min(1, th.maxAreaChangeRatio ?? 0.60));
  const maxCelPositionJump = Math.max(0, th.maxCelPositionJump ?? Math.max(width, height) * 0.50);
  const rigidTolerance = Math.max(0, Math.min(1, th.rigidTolerance ?? 0.0));
  const defaultContactThreshold = Math.max(0, th.maxContactPointDisplacement ?? 0);
  const checkLoopContinuity = th.checkLoopContinuity ?? playback.loopsContinuously;

  // Compute per-frame statistics
  const frameStats: FrameStats[] = frameBuffers.map((buf) => computeFrameStats(buf));
  const canvasArea = width * height;
  // Small figures on large canvases never reach a share of the canvas, so the defaults are measured against the figure.
  const figureSizes = frameStats.flatMap((stats) => stats.bounds ? [Math.max(stats.bounds.width, stats.bounds.height)] : []).sort((a, b) => a - b);
  const figureSize = figureSizes[Math.floor((figureSizes.length - 1) / 2)] ?? Math.max(width, height);
  const maxCenterShift = Math.max(0, th.maxCenterShift ?? figureSize * 0.6);
  const maxBoundsChange = figureSize * 0.5;
  /** Share of the canvas when the caller set a limit, or of the area covered by either frame. */
  const changeLimitFor = (left: FrameStats, right: FrameStats): number => th.maxAdjacentChangeRatio !== undefined
    ? th.maxAdjacentChangeRatio
    : 0.85 * Math.min(canvasArea, left.occupiedArea + right.occupiedArea) / canvasArea;

  const perFrameMetrics: PerFrameMetric[] = frameStats.map((stats, idx) => ({
    sequenceIndex: idx + 1,
    frameNumber: playback.frameNumbers[idx],
    durationMs: playback.frames[idx]?.durationMs ?? 0,
    occupiedArea: stats.occupiedArea,
    visualCenter: stats.visualCenter,
    bounds: stats.bounds,
    uniqueColors: stats.colors.size,
  }));

  const allColors = new Set<string>();
  const colorFrameCounts = new Map<string, number>();
  for (const stats of frameStats) {
    for (const c of stats.colors) {
      allColors.add(c);
      colorFrameCounts.set(c, (colorFrameCounts.get(c) ?? 0) + 1);
    }
  }

  // Safe bounded findings accumulator
  let totalFindings = 0;
  let warningCount = 0;
  let infoCount = 0;
  const flaggedRuleSet = new Set<string>(), warned = new Map<string, Set<number>>();
  const notEvaluated = new Map<string, string>();
  const findings: TemporalAnalysisFinding[] = [];

  function recordFinding(finding: TemporalAnalysisFinding): void {
    totalFindings++;
    flaggedRuleSet.add(finding.ruleId);
    if (finding.severity === "warning") {
      warningCount++;
      const frames = warned.get(finding.ruleId) ?? new Set<number>();
      finding.affectedFrames.forEach((frame) => frames.add(frame));
      warned.set(finding.ruleId, frames);
    } else if (finding.severity === "info") {
      infoCount++;
    }
    if (findings.length < MAX_FINDINGS_LIMIT) {
      findings.push(finding);
    }
  }

  const pairwiseDifferences: PairwiseStepMetric[] = [];

  // Pairwise differences and transitions
  for (let k = 0; k < totalFrames - 1; k++) {
    const frameA = playback.frameNumbers[k];
    const frameB = playback.frameNumbers[k + 1];
    const bufA = frameBuffers[k];
    const bufB = frameBuffers[k + 1];
    const statsA = frameStats[k];
    const statsB = frameStats[k + 1];

    const diff = computeFrameDiff(bufA, bufB, pixelDiffThreshold);
    const changeRatio = Number((diff.changedPixels / canvasArea).toFixed(4));

    let visualCenterShift = 0;
    if (statsA.visualCenter && statsB.visualCenter) {
      const dx = statsB.visualCenter.x - statsA.visualCenter.x;
      const dy = statsB.visualCenter.y - statsA.visualCenter.y;
      visualCenterShift = Number(Math.hypot(dx, dy).toFixed(2));
    }

    const areaDelta = Math.abs(statsB.occupiedArea - statsA.occupiedArea);
    const maxAdjacentChangeRatio = changeLimitFor(statsA, statsB);
    const maxArea = Math.max(statsA.occupiedArea, statsB.occupiedArea, 1);
    const relAreaChange = Number((areaDelta / maxArea).toFixed(4));

    pairwiseDifferences.push({
      stepIndex: k + 1,
      frameA,
      frameB,
      changedPixels: diff.changedPixels,
      changeRatio,
      visualCenterShift,
      areaDelta,
      relAreaChange,
      boundsA: statsA.bounds,
      boundsB: statsB.bounds,
      changedBounds: diff.changedBounds,
    });

    // Rule 1: Unexpected duplicate frames
    if (diff.changedPixels === 0) {
      recordFinding({
        id: `temporal-duplicate-step-${k + 1}-f${frameA}-f${frameB}`,
        ruleId: "unexpected_duplicate_frame",
        // Holding a pose for two frames is a normal way to time an animation.
        severity: "info",
        confidence: "high",
        method: "Exact adjacent frame RGBA buffer comparison",
        limitation: "Flags 100% identical consecutive playback frames; does not evaluate whether an intentional hold was intended without extending frame duration.",
        affectedFrames: [frameA, frameB],
        observedMetrics: { stepIndex: k + 1, frameA, frameB, changedPixels: 0, changeRatio: 0 },
        description: `Adjacent frames ${frameA} and ${frameB} (step ${k + 1}) have 100% identical pixel content.`,
        suggestion: `If this is a hold, one frame with a longer duration does the same; otherwise frame ${frameB} may be a leftover copy.`,
      });
    }

    // Rule 2: Adjacent pixel diff spike
    if (changeRatio > maxAdjacentChangeRatio) {
      recordFinding({
        id: `temporal-diff-spike-step-${k + 1}-f${frameA}-f${frameB}`,
        ruleId: "adjacent_pixel_diff_spike",
        severity: "info",
        confidence: "medium",
        method: "Adjacent frame pixel difference ratio against configured threshold",
        limitation: "High contrast visual cuts, camera transitions, or screen-clearing effects naturally exhibit high pixel change ratios.",
        affectedFrames: [frameA, frameB],
        observedMetrics: { stepIndex: k + 1, frameA, frameB, changedPixels: diff.changedPixels, changeRatio, threshold: maxAdjacentChangeRatio },
        description: `Pixel difference between frame ${frameA} and frame ${frameB} is ${(changeRatio * 100).toFixed(1)}%, exceeding threshold of ${(maxAdjacentChangeRatio * 100).toFixed(1)}%.`,
        suggestion: `Verify whether this large visual change is intentional or indicates missing transition/in-between frames.`,
      });
    }

    // Rule 3: Visual center jump
    if (statsA.visualCenter && statsB.visualCenter && visualCenterShift > maxCenterShift) {
      recordFinding({
        id: `temporal-center-jump-step-${k + 1}-f${frameA}-f${frameB}`,
        ruleId: "visual_center_jump",
        severity: "warning",
        confidence: "medium",
        method: "Alpha-weighted visual center Euclidean displacement calculation",
        limitation: "High-velocity actions, teleports, dashes, or camera tracking shifts cause abrupt center displacements.",
        affectedFrames: [frameA, frameB],
        observedMetrics: {
          stepIndex: k + 1,
          frameA,
          frameB,
          shiftDistance: visualCenterShift,
          fromCenter: statsA.visualCenter,
          toCenter: statsB.visualCenter,
          threshold: maxCenterShift,
        },
        description: `Visual center shifted by ${visualCenterShift}px between frames ${frameA} and ${frameB}, exceeding threshold of ${maxCenterShift}px.`,
        suggestion: `Inspect visual center continuity between frames ${frameA} and ${frameB}.`,
      });
    }

    // Rule 4: Sudden occupied area change
    if (Math.max(statsA.occupiedArea, statsB.occupiedArea) > 8 && relAreaChange > maxAreaChangeRatio) {
      recordFinding({
        id: `temporal-area-spike-step-${k + 1}-f${frameA}-f${frameB}`,
        ruleId: "occupied_area_spike",
        // Growth that goes on is how effects start and end. A frame that differs from both neighbors is reported by its own rule.
        severity: th.maxAreaChangeRatio !== undefined ? "warning" : "info",
        confidence: "medium",
        method: "Non-transparent pixel coverage delta ratio calculation",
        limitation: "Sudden reveals, dissolves, or visual impact bursts cause legitimate rapid coverage expansion or collapse.",
        affectedFrames: [frameA, frameB],
        observedMetrics: {
          stepIndex: k + 1,
          frameA,
          frameB,
          areaA: statsA.occupiedArea,
          areaB: statsB.occupiedArea,
          relAreaChange,
          threshold: maxAreaChangeRatio,
        },
        description: `Occupied pixel area changed by ${(relAreaChange * 100).toFixed(1)}% between frames ${frameA} (${statsA.occupiedArea}px) and ${frameB} (${statsB.occupiedArea}px).`,
        suggestion: `Check whether the occupied pixel area change between frames ${frameA} and ${frameB} is intentional.`,
      });
    }

    // Rule 5: Bounds change spike
    if (statsA.bounds && statsB.bounds) {
      const dw = Math.abs(statsB.bounds.width - statsA.bounds.width);
      const dh = Math.abs(statsB.bounds.height - statsA.bounds.height);
      const maxDimDelta = Math.max(dw, dh);
      if (maxDimDelta > maxBoundsChange) {
        recordFinding({
          id: `temporal-bounds-spike-step-${k + 1}-f${frameA}-f${frameB}`,
          ruleId: "bounds_change_spike",
          severity: "info",
          confidence: "medium",
          method: "Bounding box dimension delta check against the size of the figure",
          limitation: "Large weapon swings, squash-and-stretch, or visual effects legitimately alter bounding box dimensions.",
          affectedFrames: [frameA, frameB],
          observedMetrics: {
            stepIndex: k + 1,
            frameA,
            frameB,
            boundsA: statsA.bounds,
            boundsB: statsB.bounds,
            deltaWidth: dw,
            deltaHeight: dh,
            threshold: maxBoundsChange,
          },
          description: `Content bounding box changed dimension by ${maxDimDelta}px (W: ${statsA.bounds.width}->${statsB.bounds.width}, H: ${statsA.bounds.height}->${statsB.bounds.height}) between frames ${frameA} and ${frameB}.`,
          suggestion: `Check whether the bounding box dimension change between frames ${frameA} and ${frameB} reflects intended content expansion.`,
        });
      }
    }

    // Rule 7: Rigid regions stability
    if (rigidRegions && rigidRegions.length > 0) {
      for (const reg of rigidRegions) {
        let regDiffCount = 0;
        const regArea = reg.width * reg.height;
        for (let ry = reg.y; ry < reg.y + reg.height; ry++) {
          for (let rx = reg.x; rx < reg.x + reg.width; rx++) {
            const idx = (ry * width + rx) * 4;
            const dr = Math.abs(bufA.data[idx] - bufB.data[idx]);
            const dg = Math.abs(bufA.data[idx + 1] - bufB.data[idx + 1]);
            const db = Math.abs(bufA.data[idx + 2] - bufB.data[idx + 2]);
            const da = Math.abs(bufA.data[idx + 3] - bufB.data[idx + 3]);
            if (dr > pixelDiffThreshold || dg > pixelDiffThreshold || db > pixelDiffThreshold || da > pixelDiffThreshold) {
              regDiffCount++;
            }
          }
        }
        const diffRatio = regDiffCount / regArea;
        if (diffRatio > rigidTolerance) {
          recordFinding({
            id: `temporal-rigid-${reg.id}-step-${k + 1}-f${frameA}-f${frameB}`,
            ruleId: "rigid_region_instability",
            severity: "warning",
            confidence: "high",
            method: "Sub-region pixel delta check against zero-mutation tolerance",
            limitation: "Assumes designated sub-region represents a rigid body or static UI element that must not deform or mutate.",
            affectedFrames: [frameA, frameB],
            observedMetrics: {
              regionId: reg.id,
              bounds: { x: reg.x, y: reg.y, width: reg.width, height: reg.height },
              diffPixels: regDiffCount,
              totalRegionPixels: regArea,
              diffRatio: Number(diffRatio.toFixed(3)),
              tolerance: rigidTolerance,
            },
            description: `Marked rigid region '${reg.id}' mutated by ${regDiffCount}px (${(diffRatio * 100).toFixed(1)}%) between frames ${frameA} and ${frameB}.`,
            suggestion: `Verify whether pixel changes inside rigid region '${reg.id}' were intentional.`,
          });
        }
      }
    }
  }

  // Rule 6: the figure against itself (jitter, volume, missing parts, colors, gaps, outline, feet and flicker)
  const body = analyzeBody(frameBuffers, playback.loopsContinuously, input.locomotion);
  body.notEvaluated.forEach(({ rule, reason }) => notEvaluated.set(rule, reason));
  body.findings.forEach((finding, order) => {
    const affectedFrames = finding.steps.map((step) => playback.frameNumbers[step]);
    recordFinding({
      id: `temporal-${finding.rule.replaceAll("_", "-")}-${order + 1}-f${affectedFrames.join("-f")}`,
      ruleId: finding.rule,
      severity: finding.severity,
      confidence: finding.confidence,
      method: "Comparison with the neighboring frames and with the rest of the sequence, relative to the size of the figure",
      limitation: "Effects that last a single frame can look like faults. Check the frames side by side before changing the art.",
      affectedFrames,
      comparedFrames: finding.comparedWith?.map((step) => playback.frameNumbers[step]),
      observedMetrics: finding.rule === "isolated_pixel_flicker" ? { frameNumber: affectedFrames[0], ...finding.metrics } : finding.metrics,
      description: finding.description,
      suggestion: finding.suggestion,
      region: finding.region,
    });
  });

  // Rule 7: Palette variation
  for (let k = 0; k < totalFrames; k++) {
    const fn = playback.frameNumbers[k];
    const stats = frameStats[k];
    const isolatedColors: string[] = [];
    for (const c of stats.colors) {
      if (colorFrameCounts.get(c) === 1) {
        isolatedColors.push(c);
      }
    }
    if (isolatedColors.length > 4) {
      recordFinding({
        id: `temporal-palette-variation-f${fn}`,
        ruleId: "palette_variation",
        severity: "info",
        confidence: "low",
        method: "Per-frame RGBA unique color histogram and cross-frame isolation check",
        limitation: "Intentional single-frame visual effects or unique lighting flashes use exclusive color entries.",
        affectedFrames: [fn],
        observedMetrics: {
          frameNumber: fn,
          uniqueColorsInFrame: stats.colors.size,
          exclusiveColorCount: isolatedColors.length,
          sampleColors: isolatedColors.slice(0, 5),
        },
        description: `Frame ${fn} introduces ${isolatedColors.length} unique color(s) that appear in no other frame of this animation.`,
        suggestion: `Verify whether the colors introduced exclusively in frame ${fn} are intentional palette variations.`,
      });
    }
  }

  // Rule 8: Contact points displacement evaluation. In an in-place cycle the planted point recedes with the stride.
  const { locomotion } = input;
  const expectedContactMove = locomotion?.kind === "in_place" ? (locomotion.facing === "right" ? -1 : 1) * locomotion.stridePx : 0;
  if (!contactPoints?.length) notEvaluated.set("contact_point_displacement", "No contact points were given.");
  if (contactPoints && contactPoints.length > 0) {
    for (const pt of contactPoints) {
      const effectiveThreshold = pt.maxDisplacement ?? defaultContactThreshold;
      const posByFrame = new Map<number, ContactPointPosition>();
      for (const p of pt.positions) {
        posByFrame.set(p.frameNumber, p);
      }

      // Collect positions in order of appearance in playback sequence
      const contactSteps: Array<{ stepIndex: number; frameNumber: number; pos: ContactPointPosition }> = [];
      for (let k = 0; k < totalFrames; k++) {
        const fn = playback.frameNumbers[k];
        const pos = posByFrame.get(fn);
        if (pos) {
          contactSteps.push({ stepIndex: k + 1, frameNumber: fn, pos });
        }
      }

      for (let i = 0; i < contactSteps.length - 1; i++) {
        const stepA = contactSteps[i];
        const stepB = contactSteps[i + 1];
        const dx = stepB.pos.x - stepA.pos.x;
        const dy = stepB.pos.y - stepA.pos.y;
        const expectedDx = expectedContactMove * (stepB.stepIndex - stepA.stepIndex);
        const distance = Math.hypot(dx - expectedDx, dy);

        if (distance > effectiveThreshold) {
          recordFinding({
            id: `temporal-contact-displacement-${pt.id}-step-${stepA.stepIndex}-to-${stepB.stepIndex}-f${stepA.frameNumber}-f${stepB.frameNumber}`,
            ruleId: "contact_point_displacement",
            severity: "warning",
            confidence: "high",
            method: "Euclidean displacement between consecutive marked contact point positions",
            limitation: "Evaluates Euclidean displacement between specified expected contact coordinates across consecutive playback frames against threshold.",
            affectedFrames: [stepA.frameNumber, stepB.frameNumber],
            observedMetrics: {
              pointId: pt.id,
              fromFrame: stepA.frameNumber,
              toFrame: stepB.frameNumber,
              fromStep: stepA.stepIndex,
              toStep: stepB.stepIndex,
              fromPos: { x: stepA.pos.x, y: stepA.pos.y },
              toPos: { x: stepB.pos.x, y: stepB.pos.y },
              dx,
              dy,
              expectedDx,
              distance: Number(distance.toFixed(2)),
              threshold: effectiveThreshold,
            },
            description: `Contact point '${pt.id}' displacement of ${distance.toFixed(2)}px (dx: ${dx}, dy: ${dy}, expected dx: ${expectedDx}) from frame ${stepA.frameNumber} to ${stepB.frameNumber} exceeds threshold of ${effectiveThreshold}px.`,
            suggestion: `Adjust contact point '${pt.id}' position from frame ${stepA.frameNumber} to ${stepB.frameNumber} to maintain contact stability within ${effectiveThreshold}px.`,
          });
        }
      }
    }
  }

  // Rule 9: Loop start/end matching
  let loopSeamDiff: { changedPixels: number; changeRatio: number; centerShift: number } | undefined;
  if (checkLoopContinuity && totalFrames > 1) {
    const firstBuf = frameBuffers[0];
    const lastBuf = frameBuffers[totalFrames - 1];
    const firstFrame = playback.frameNumbers[0];
    const lastFrame = playback.frameNumbers[totalFrames - 1];
    const firstStats = frameStats[0];
    const lastStats = frameStats[totalFrames - 1];

    const seamDiff = computeFrameDiff(lastBuf, firstBuf, pixelDiffThreshold);
    const maxAdjacentChangeRatio = changeLimitFor(lastStats, firstStats);
    const steps = pairwiseDifferences.map((step) => step.changedPixels).sort((a, b) => a - b);
    // Where poses are held elsewhere, or only a small detail moves, a rest at the seam looks intended.
    const restIsNormal = steps[0] === 0 || steps[Math.floor(steps.length / 2)] < 0.1 * Math.max(firstStats.occupiedArea, 1);
    const seamChangeRatio = Number((seamDiff.changedPixels / canvasArea).toFixed(4));
    let seamCenterShift = 0;
    if (firstStats.visualCenter && lastStats.visualCenter) {
      const dx = firstStats.visualCenter.x - lastStats.visualCenter.x;
      const dy = firstStats.visualCenter.y - lastStats.visualCenter.y;
      seamCenterShift = Number(Math.hypot(dx, dy).toFixed(2));
    }

    loopSeamDiff = {
      changedPixels: seamDiff.changedPixels,
      changeRatio: seamChangeRatio,
      centerShift: seamCenterShift,
    };

    if (seamDiff.changedPixels === 0) {
      recordFinding({
        id: `temporal-loop-duplicate-seam-f${firstFrame}-f${lastFrame}`,
        ruleId: "unexpected_duplicate_frame",
        severity: restIsNormal || totalFrames < 3 ? "info" : "warning",
        confidence: "high",
        method: "Loop boundary seam pixel exact comparison",
        limitation: "In continuous forward playback, identical first and last frames create a duplicate-duration hold at the loop seam.",
        affectedFrames: [firstFrame, lastFrame],
        observedMetrics: { firstFrame, lastFrame, changedPixels: 0, changeRatio: 0 },
        description: `Loop seam terminal frame ${lastFrame} and initial frame ${firstFrame} have identical pixel contents, causing a double-duration pause when looping.`,
        suggestion: `Adjust loop boundaries so the terminal frame does not duplicate the initial frame.`,
      });
    } else if (seamChangeRatio > maxAdjacentChangeRatio || seamCenterShift > maxCenterShift) {
      recordFinding({
        id: `temporal-loop-continuity-mismatch-f${firstFrame}-f${lastFrame}`,
        ruleId: "loop_continuity_mismatch",
        severity: "warning",
        confidence: "medium",
        method: "Loop seam pixel difference and visual center discontinuity check",
        limitation: "Non-cyclical animations or intentional dramatic loop resets naturally exhibit large boundary differences.",
        affectedFrames: [firstFrame, lastFrame],
        observedMetrics: {
          firstFrame,
          lastFrame,
          changedPixels: seamDiff.changedPixels,
          changeRatio: seamChangeRatio,
          centerShift: seamCenterShift,
        },
        description: `Loop seam between last frame ${lastFrame} and first frame ${firstFrame} has ${(seamChangeRatio * 100).toFixed(1)}% changed pixels and ${seamCenterShift}px center shift.`,
        suggestion: `Check loop continuity so the transition from final frame ${lastFrame} back to frame ${firstFrame} connects smoothly.`,
      });
    }
  }

  if (!checkLoopContinuity) notEvaluated.set("loop_continuity_mismatch", "The sequence does not repeat.");
  if (!rigidRegions?.length) notEvaluated.set("rigid_region_instability", "No rigid regions were given.");
  if (totalFrames < 2) {
    for (const rule of ["unexpected_duplicate_frame", "adjacent_pixel_diff_spike", "bounds_change_spike", "visual_center_jump", "occupied_area_spike", "palette_variation", "rigid_region_instability", "contact_point_displacement", "loop_continuity_mismatch", "duration_inconsistency"]) {
      notEvaluated.set(rule, "A single frame has nothing to compare with.");
    }
  }
  if (totalFrames < 3) notEvaluated.set("isolated_pixel_flicker", "At least three frames are needed to compare a frame with its neighbors.");

  // Rule 10: Duration consistency
  const durations = playback.frames.map((f) => f.durationMs);
  const sortedDurations = [...durations].sort((a, b) => a - b);
  const medianDuration = sortedDurations[Math.floor(sortedDurations.length / 2)] ?? 100;

  for (let k = 0; k < totalFrames; k++) {
    const f = playback.frames[k];
    if (f.durationMs <= 0) {
      recordFinding({
        id: `temporal-duration-zero-f${f.frameNumber}`,
        ruleId: "duration_inconsistency",
        severity: "warning",
        confidence: "high",
        method: "Zero or negative duration validation",
        limitation: "Frames with non-positive duration violate standard animation playback specifications.",
        affectedFrames: [f.frameNumber],
        observedMetrics: { frameNumber: f.frameNumber, durationMs: f.durationMs },
        description: `Frame ${f.frameNumber} has non-positive duration (${f.durationMs}ms).`,
        suggestion: `Set frame ${f.frameNumber} duration to a positive value (standard default is 100ms).`,
      });
    } else if (medianDuration > 0 && (f.durationMs > medianDuration * 3.5 || f.durationMs < medianDuration / 3.5)) {
      recordFinding({
        id: `temporal-duration-outlier-f${f.frameNumber}`,
        ruleId: "duration_inconsistency",
        severity: "info",
        confidence: "medium",
        method: "Timeline duration variance against playback median duration",
        limitation: "Intentional anticipation holds, hit-stops, or lingering recovery frames deliberately use variable timing.",
        affectedFrames: [f.frameNumber],
        observedMetrics: { frameNumber: f.frameNumber, durationMs: f.durationMs, medianDurationMs: medianDuration, averageFps: playback.averageFps },
        description: `Frame ${f.frameNumber} duration (${f.durationMs}ms) deviates significantly from the median frame duration of ${medianDuration}ms.`,
        suggestion: `Verify whether duration variation on frame ${f.frameNumber} is intentional timing choreography.`,
      });
    }
  }

  // Rule 11: Anomalous cel position jumps
  const imageLayers = collectImageLayers(inspectionLayers);
  if (totalFrames < 2 || !imageLayers.some((layer) => (layer.cels?.length ?? 0) > 1)) {
    notEvaluated.set("anomalous_cel_position_jump", "There is no layer with cels on more than one frame to compare.");
  }
  checkMissingCels(imageLayers, playback.frameNumbers, playback.loopsContinuously, recordFinding);
  for (const layer of imageLayers) {
    if (!layer.cels || layer.cels.length === 0) continue;

    const celByFrame = new Map<number, AnimationCelSummary>();
    for (const cel of layer.cels) {
      celByFrame.set(cel.frameNumber, cel);
    }

    for (let k = 0; k < totalFrames - 1; k++) {
      const frameA = playback.frameNumbers[k];
      const frameB = playback.frameNumbers[k + 1];
      const celA = celByFrame.get(frameA);
      const celB = celByFrame.get(frameB);

      if (celA && celB) {
        const dx = celB.x - celA.x;
        const dy = celB.y - celA.y;
        const jumpDist = Number(Math.hypot(dx, dy).toFixed(2));

        if (jumpDist > maxCelPositionJump) {
          recordFinding({
            id: `temporal-cel-jump-${layer.name}-step-${k + 1}-f${frameA}-f${frameB}`,
            ruleId: "anomalous_cel_position_jump",
            severity: "warning",
            confidence: "medium",
            method: "Layer cel coordinate delta tracking across playback sequence",
            limitation: "Deliberate cel teleports, shake effects, or parallax layer offsets legitimately produce large position jumps.",
            affectedFrames: [frameA, frameB],
            observedMetrics: {
              layerName: layer.name,
              frameA,
              frameB,
              posA: { x: celA.x, y: celA.y },
              posB: { x: celB.x, y: celB.y },
              jumpDistance: jumpDist,
              threshold: maxCelPositionJump,
            },
            description: `Cel on layer '${layer.name}' shifted by ${jumpDist}px between frames ${frameA} and ${frameB} (from [${celA.x}, ${celA.y}] to [${celB.x}, ${celB.y}]).`,
            suggestion: `Verify whether the cel displacement on layer '${layer.name}' is an intentional offset or accidental drag.`,
          });
        }
      }
    }
  }

  // Stable deterministic sorting of findings
  findings.sort((a, b) => {
    const fA = a.affectedFrames[0] ?? 0;
    const fB = b.affectedFrames[0] ?? 0;
    if (fA !== fB) return fA - fB;
    if (a.ruleId !== b.ruleId) return a.ruleId.localeCompare(b.ruleId);
    return a.id.localeCompare(b.id);
  });

  // A finding proves that the rule ran, even when part of its input was missing.
  const notEvaluatedRules = ALL_TEMPORAL_RULES.filter((r) => notEvaluated.has(r) && !flaggedRuleSet.has(r))
    .map((rule) => ({ rule, reason: notEvaluated.get(rule)! }));
  const passedRules = ALL_TEMPORAL_RULES.filter((r) => !flaggedRuleSet.has(r) && !notEvaluated.has(r));
  const flaggedRules = ALL_TEMPORAL_RULES.filter((r) => flaggedRuleSet.has(r));

  const temporalHash = computeCanonicalTemporalHash(
    width,
    height,
    playback.frameNumbers,
    playback.frames.map((f) => f.durationMs),
    frameBuffers
  );

  return {
    temporalHash,
    frameCount: totalFrames,
    totalDurationMs: playback.totalDurationMs,
    averageFps: playback.averageFps,
    summary: {
      totalFrames,
      totalDurationMs: playback.totalDurationMs,
      totalFindings,
      findingsCount: findings.length,
      truncated: totalFindings > MAX_FINDINGS_LIMIT,
      warningCount,
      infoCount,
      passedRules,
      flaggedRules,
      notEvaluatedRules,
    },
    findings,
    warnings: [...warned].map(([rule, frames]) => ({ rule, frames: [...frames].sort((left, right) => left - right) })),
    metrics: {
      canvas: { width, height },
      pairwiseDifferences,
      perFrameMetrics,
      paletteSummary: {
        totalUniqueColors: allColors.size,
        perFrameUniqueColors: perFrameMetrics.map((m) => m.uniqueColors),
      },
      loopSummary: {
        loopsContinuously: playback.loopsContinuously,
        seamDiff: loopSeamDiff,
      },
    },
  };
}
