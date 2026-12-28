/**
 * src/mcp/animationWorkflowState.ts
 * Animation workflow of one sprite: references, plan, key poses, reviews and the evidence that
 * each of them rests on, which is only good for the revision it was taken from.
 */

import { randomUUID } from "node:crypto";
import { pointText, warningsForPeople } from "../approval/labels.js";
import { parseHexColor, rgbaToHex } from "../image/pixelArt.js";

export const ANIMATION_WORKFLOW_22_CATEGORIES = [
  "silhouette",
  "proportions",
  "volume",
  "palette",
  "lighting",
  "structural_stability",
  "arcs",
  "timing",
  "spacing",
  "anticipation",
  "impact",
  "recovery",
  "loop_continuity",
  "jitter",
  "flicker",
  "foot_sliding",
  "accessories",
  "outlines",
  "clusters",
  "banding",
  "pillow_shading",
  "first_last_frame_consistency",
] as const;

export type AnimationWorkflowCategory = (typeof ANIMATION_WORKFLOW_22_CATEGORIES)[number];

export type FindingSeverity = "critical" | "high" | "medium" | "low";
export type FindingStatus = "open" | "resolved" | "accepted";

export interface AnimationFinding {
  id: string;
  category: string;
  severity: FindingSeverity;
  frameOrRange: string | number | { from: number; to: number };
  bounds?: { x: number; y: number; width: number; height: number };
  description: string;
  evidence: string;
  suggestion: string;
  status: FindingStatus;
  /** Of the sprite, when it was reported and when it was said to be resolved. */
  reportedRevision?: number;
  resolvedRevision?: number;
  resolutionReason?: string;
  acceptedReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FindingInput {
  id: string;
  category: string;
  severity: FindingSeverity;
  frameOrRange: string | number | { from: number; to: number };
  bounds?: { x: number; y: number; width: number; height: number };
  description: string;
  evidence: string;
  suggestion: string;
}

export interface TransparencySummary {
  hasTransparency: boolean;
  transparentPixels: number;
  translucentPixels: number;
}

export interface ReferenceAnalysis {
  referenceIdOuPath: string;
  hash: string;
  dimensions: { width: number; height: number };
  transparency: TransparencySummary;
  observedPalette: string[];
  silhouette: string;
  proportions: string;
  anatomy: string;
  accessories: string;
  rigidParts: string;
  flexibleParts: string;
  joints: string;
  materials: string;
  emissiveRegions: string;
  lightDirection: string;
  outline: string;
  deformableRegions: string;
  stableRegions: string;
  allowedColors: string[];
  newColorsJustification?: string;
  recordedAt: string;
}

export interface PlannedKeyPose {
  id: string;
  name: string;
  role: "key" | "breakdown" | "anticipation" | "hold" | "inbetween";
  description: string;
  targetFrame?: number;
}

export type AnimationPlanTarget =
  | { type: "tag"; tagName: string }
  | { type: "range"; frameRange: { from: number; to: number } };

export interface AnimationPlan {
  requestedAction: string;
  target: AnimationPlanTarget;
  totalDurationMs: number;
  plannedFps: number;
  frameCount: number;
  loopType: "forward" | "reverse" | "pingpong" | "pingpong_reverse" | "none" | "loop";
  anticipation?: string;
  contacts?: string;
  extremes?: string;
  passing?: string;
  recovery?: string;
  keyPoses: PlannedKeyPose[];
  inBetweenFrames?: string;
  motionArcs?: string;
  rigidRegions?: string;
  flexibleRegions?: string;
  lightingRules?: string;
  paletteRules?: string;
  completionCriteria?: string[];
  recordedAt: string;
  authorId?: string;
}

export interface KeyPoseMark {
  poseId: string;
  name: string;
  frameNumber: number;
  role: "key" | "breakdown" | "anticipation" | "hold" | "inbetween";
  description?: string;
  markedAt: string;
}

export interface PreviewEvidence {
  previewId: string;
  revision: number;
  temporalHash: string;
  playback: {
    frameNumbers: number[];
    tagName?: string;
    loop?: boolean;
  };
  recordedAt: string;
}

export interface TemporalAnalysisEvidence {
  analysisId: string;
  revision: number;
  temporalHash: string;
  targetSelection?: TargetSelection;
  playback: {
    frameNumbers: number[];
    tagName?: string;
    direction?: string;
    loop?: boolean;
  };
  summary: {
    totalFrames: number;
    totalDurationMs: number;
    totalFindings?: number;
    findingsCount: number;
    truncated?: boolean;
    warningCount: number;
    infoCount: number;
  };
  /** What the analysis accuses, measured on the pixels. */
  warnings?: Array<{ rule: string; frames: number[] }>;
  recordedAt: string;
}

export interface KeyPoseReview {
  revision: number;
  previewId: string;
  reviewedAt: string;
  passed: boolean;
  notes?: string;
}

export interface SelfReviewCategoryItem {
  category: AnimationWorkflowCategory;
  status: "pass" | "attention_needed" | "waived";
  notes: string;
}

export interface SelfReviewRecord {
  revision: number;
  previewId: string;
  selection?: { x: number; y: number; width: number; height: number };
  temporalHash: string;
  categories: Partial<Record<AnimationWorkflowCategory, SelfReviewCategoryItem>>;
  reviewedAt: string;
  reviewerId: string;
}

export type QaResultPtBr = "aprovado" | "aprovado_com_ressalvas" | "reprovado";

export interface AnimationQaRecord {
  reviewerId: string;
  authorId: string;
  independenceConfirmed: true;
  revision: number;
  previewId: string;
  result: QaResultPtBr;
  feedback: string;
  submittedAt: string;
}

export interface TargetSelection {
  tagName?: string;
  frameRange?: { from: number; to: number };
  frameNumbers?: number[];
}

export interface CompactCompletionEvidence {
  workflowId: string;
  workflowName: string;
  authorId: string;
  currentRevision: number;
  isComplete: boolean;
  unresolvedCounts: {
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  preview: {
    previewId: string;
    revision: number;
    temporalHash: string;
  };
  analysis: { analysisId: string; warnings: number };
  /** Open points that a person saw and accepted, and where. */
  acceptedPoints: OpenPoint[];
  humanApprovalId?: string;
  opinions: CompletionOpinions;
}

/** What agents think. It is told and never decides. */
export interface CompletionOpinions {
  selfReview: { reviewerId: string; revision: number; reviewedAt: string } | null;
  qa: { reviewerId: string; revision: number; result: QaResultPtBr; submittedAt: string } | null;
}

/** The points that are not among the others. The same words said by an agent are another point. */
export const withoutPoints = (points: readonly OpenPoint[], others: readonly OpenPoint[]): OpenPoint[] =>
  points.filter(({ from, text }) => !others.some((other) => other.from === from && other.text === text));

/** Something that blocks the completion until the art changes or a person accepts it. */
export interface OpenPoint {
  /** `program`: measured on the pixels. `agent`: said by an agent. */
  from: "program" | "agent";
  /** As the person reads it in the approval window. */
  text: string;
}

export interface LoadedReferenceEvidence {
  referenceId: string;
  hash: string;
  filePath: string;
  fileName?: string;
  projectRelativePath?: string | null;
  sourceFormat?: string;
  dimensions: { width: number; height: number };
  sourceDimensions?: { width: number; height: number };
  transparency: TransparencySummary;
  observedPalette: string[];
  palette?: Record<string, unknown>;
  recordedAt: string;
}

export function matchesTargetSelection(
  targetSelection: TargetSelection,
  playback: { frameNumbers: number[]; tagName?: string }
): { matches: boolean; reason?: string } {
  if (targetSelection.tagName) {
    if (playback.tagName !== targetSelection.tagName) {
      return {
        matches: false,
        reason: `Preview was rendered for tag '${playback.tagName || "none"}', but workflow targetSelection requires tag '${targetSelection.tagName}'.`,
      };
    }
  }

  if (targetSelection.frameRange) {
    const { from, to } = targetSelection.frameRange;
    const previewFrames = new Set(playback.frameNumbers);
    const missing: number[] = [];
    for (let f = from; f <= to; f++) {
      if (!previewFrames.has(f)) missing.push(f);
    }
    const extra: number[] = [];
    for (const f of previewFrames) {
      if (f < from || f > to) extra.push(f);
    }
    if (missing.length > 0 || extra.length > 0) {
      return {
        matches: false,
        reason: `Preview frame numbers do not match workflow targetSelection frameRange (${from}..${to}).${missing.length > 0 ? ` Missing frames: ${missing.join(", ")}.` : ""}${extra.length > 0 ? ` Extra frames: ${extra.join(", ")}.` : ""}`,
      };
    }
  }

  if (targetSelection.frameNumbers && targetSelection.frameNumbers.length > 0) {
    const previewFrames = new Set(playback.frameNumbers);
    const expectedFrames = new Set(targetSelection.frameNumbers);
    const missing: number[] = [];
    for (const f of expectedFrames) {
      if (!previewFrames.has(f)) missing.push(f);
    }
    const extra: number[] = [];
    for (const f of previewFrames) {
      if (!expectedFrames.has(f)) extra.push(f);
    }
    if (missing.length > 0 || extra.length > 0) {
      return {
        matches: false,
        reason: `Preview frame numbers do not match workflow targetSelection frameNumbers.${missing.length > 0 ? ` Missing frames: ${missing.join(", ")}.` : ""}${extra.length > 0 ? ` Extra frames: ${extra.join(", ")}.` : ""}`,
      };
    }
  }

  return { matches: true };
}

export interface AnimationWorkflowData {
  workflowId: string;
  name: string;
  sessionId: string;
  spriteIdentifier: string;
  createdRevision: number;
  createdAt: string;
  authorId: string;
  targetSelection: TargetSelection;
  strictCompletionRequired: boolean;
  initialFramesCount: number;
  referenceAnalysis?: ReferenceAnalysis;
  plan?: AnimationPlan;
  keyPoses: Map<string, KeyPoseMark>; // poseId -> mark
  keyPoseReview?: KeyPoseReview;
  selfReview?: SelfReviewRecord;
  qaSubmissions: AnimationQaRecord[];
  /** What agents doubt, by category or "qa", with the revision of the art that they were looking at. */
  doubts: Map<string, { text: string; revision: number }>;
  findings: Map<string, AnimationFinding>; // findingId -> finding
}

export const MAX_FINDINGS = 256;
export const MAX_KEY_POSES = 128;
export const MAX_QA_SUBMISSIONS = 32;
export const MAX_REGISTERED_PREVIEWS = 32;
export const MAX_LOADED_REFERENCES = 32;
export const MAX_REGISTERED_TEMPORAL_ANALYSES = 32;

export class AnimationWorkflowState {
  private activeWorkflow: AnimationWorkflowData | null = null;
  private registeredPreviews = new Map<string, PreviewEvidence>();
  private loadedReferences = new Map<string, LoadedReferenceEvidence>();
  private registeredTemporalAnalyses = new Map<string, TemporalAnalysisEvidence>();

  /** `elsewhere` tells about a workflow that waits in another sprite. */
  constructor(
    private readonly document: { getRevision(): number } = { getRevision: () => 1 },
    private readonly elsewhere: () => string = () => ""
  ) {}

  private get currentRevision(): number {
    return this.document.getRevision();
  }

  public getRevision(): number {
    return this.currentRevision;
  }

  public isEmpty(): boolean {
    return this.activeWorkflow === null && this.registeredPreviews.size + this.loadedReferences.size + this.registeredTemporalAnalyses.size === 0;
  }

  public snapshot(): unknown {
    return {
      activeWorkflow: this.activeWorkflow, registeredPreviews: this.registeredPreviews,
      loadedReferences: this.loadedReferences, registeredTemporalAnalyses: this.registeredTemporalAnalyses,
    };
  }

  public restore(data: any): void {
    const maps = [data?.registeredPreviews, data?.loadedReferences, data?.registeredTemporalAnalyses];
    if (!maps.every((map) => map instanceof Map) || (data.activeWorkflow !== null && !data.activeWorkflow?.workflowId)) throw new Error("the animation workflow is damaged");
    this.activeWorkflow = data.activeWorkflow;
    // Kept by a version that had no such list.
    if (this.activeWorkflow) this.activeWorkflow.doubts ??= new Map();
    this.registeredPreviews = data.registeredPreviews;
    this.loadedReferences = data.loadedReferences;
    this.registeredTemporalAnalyses = data.registeredTemporalAnalyses;
  }

  /** The sprite was closed and opened again. Its revisions are others now, so the evidence taken from them is void. */
  public documentReopened(): void {
    this.registeredPreviews.clear();
    this.registeredTemporalAnalyses.clear();
    if (!this.activeWorkflow) return;
    this.activeWorkflow.createdRevision = this.currentRevision;
    this.activeWorkflow.keyPoseReview = undefined;
    this.activeWorkflow.selfReview = undefined;
    this.activeWorkflow.qaSubmissions = [];
    // What was open stays open, counted from the revisions of now.
    for (const doubt of this.activeWorkflow.doubts.values()) doubt.revision = this.currentRevision;
    for (const finding of this.activeWorkflow.findings.values()) if (finding.status !== "resolved") finding.reportedRevision = this.currentRevision;
  }

  public clearWorkflow(_reason?: string): void {
    this.activeWorkflow = null;
    this.registeredPreviews.clear();
    this.registeredTemporalAnalyses.clear();
    this.loadedReferences.clear();
  }

  public registerLoadedReference(ref: LoadedReferenceEvidence): void {
    if (!this.loadedReferences.has(ref.hash)) {
      if (this.loadedReferences.size >= MAX_LOADED_REFERENCES) {
        const oldestKey = this.loadedReferences.keys().next().value;
        if (oldestKey) this.loadedReferences.delete(oldestKey);
      }
    }
    this.loadedReferences.set(ref.hash, ref);
  }

  public getLoadedReference(identifierOrHash: string): LoadedReferenceEvidence | undefined {
    if (this.loadedReferences.has(identifierOrHash)) {
      return this.loadedReferences.get(identifierOrHash);
    }
    for (const ref of this.loadedReferences.values()) {
      if (
        ref.referenceId === identifierOrHash ||
        ref.hash === identifierOrHash ||
        ref.filePath === identifierOrHash ||
        ref.fileName === identifierOrHash ||
        (ref.projectRelativePath && ref.projectRelativePath === identifierOrHash)
      ) {
        return ref;
      }
    }
    return undefined;
  }

  public getLoadedReferences(): LoadedReferenceEvidence[] {
    return [...this.loadedReferences.values()];
  }

  public clearLoadedReferences(): void {
    this.loadedReferences.clear();
  }

  public registerPreview(preview: PreviewEvidence): void {
    if (this.registeredPreviews.size >= MAX_REGISTERED_PREVIEWS) {
      const oldestKey = this.registeredPreviews.keys().next().value;
      if (oldestKey) this.registeredPreviews.delete(oldestKey);
    }
    this.registeredPreviews.set(preview.previewId, preview);
  }

  public getRegisteredPreview(previewId: string): PreviewEvidence | undefined {
    return this.registeredPreviews.get(previewId);
  }

  public registerTemporalAnalysis(analysis: TemporalAnalysisEvidence): void {
    if (this.registeredTemporalAnalyses.size >= MAX_REGISTERED_TEMPORAL_ANALYSES) {
      const oldestKey = this.registeredTemporalAnalyses.keys().next().value;
      if (oldestKey) this.registeredTemporalAnalyses.delete(oldestKey);
    }
    this.registeredTemporalAnalyses.set(analysis.analysisId, analysis);
  }


  public getRegisteredTemporalAnalyses(): TemporalAnalysisEvidence[] {
    return [...this.registeredTemporalAnalyses.values()];
  }

  public clearTemporalAnalyses(): void {
    this.registeredTemporalAnalyses.clear();
  }

  public checkActiveWorkflowMatch(
    playback: { frameNumbers: number[]; tagName?: string },
    revision: number
  ): {
    hasActiveWorkflow: boolean;
    workflowId?: string;
    workflowName?: string;
    matches: boolean;
    reason?: string;
  } {
    if (!this.activeWorkflow) {
      return { hasActiveWorkflow: false, matches: false, reason: "No active animation workflow." };
    }
    if (this.currentRevision !== revision) {
      return {
        hasActiveWorkflow: true,
        workflowId: this.activeWorkflow.workflowId,
        workflowName: this.activeWorkflow.name,
        matches: false,
        reason: `Analysis revision (${revision}) does not match active workflow revision (${this.currentRevision}).`,
      };
    }
    const coverage = matchesTargetSelection(this.activeWorkflow.targetSelection, playback);
    return {
      hasActiveWorkflow: true,
      workflowId: this.activeWorkflow.workflowId,
      workflowName: this.activeWorkflow.name,
      matches: coverage.matches,
      reason: coverage.reason,
    };
  }

  public createWorkflow(params: {
    name: string;
    authorId: string;
    targetSelection: TargetSelection;
    strictCompletionRequired: boolean;
    sessionId: string;
    spriteIdentifier: string;
    framesCount: number;
  }): AnimationWorkflowData {
    if (!params.sessionId || params.sessionId === "default") {
      throw new Error("Cannot create animation workflow: valid active bridge session is required.");
    }
    if (!params.spriteIdentifier || params.spriteIdentifier === "active") {
      throw new Error("Cannot create animation workflow: active sprite is required.");
    }

    const workflowId = randomUUID();
    this.activeWorkflow = {
      workflowId,
      name: params.name,
      sessionId: params.sessionId,
      spriteIdentifier: params.spriteIdentifier,
      createdRevision: this.currentRevision,
      createdAt: new Date().toISOString(),
      authorId: params.authorId,
      targetSelection: params.targetSelection,
      strictCompletionRequired: params.strictCompletionRequired,
      initialFramesCount: params.framesCount,
      keyPoses: new Map(),
      qaSubmissions: [],
      doubts: new Map(),
      findings: new Map(),
    };
    return this.activeWorkflow;
  }

  public getWorkflow(): AnimationWorkflowData | null {
    return this.activeWorkflow;
  }

  public recordReferenceAnalysis(analysis: Omit<ReferenceAnalysis, "recordedAt">): ReferenceAnalysis {
    if (!this.activeWorkflow) {
      throw new Error(`No active animation workflow. Call create_animation_workflow first.${this.elsewhere()}`);
    }

    const ref = this.getLoadedReference(analysis.hash) || this.getLoadedReference(analysis.referenceIdOuPath);
    if (!ref) {
      throw new Error(
        `Cannot record reference analysis: no loaded reference matches hash '${analysis.hash}' or identifier '${analysis.referenceIdOuPath}' in the current session. Use load_reference_image first.`
      );
    }

    if (analysis.hash !== ref.hash) {
      throw new Error(
        `Reference analysis hash '${analysis.hash}' does not match loaded reference hash '${ref.hash}'.`
      );
    }

    if (
      analysis.dimensions.width !== ref.dimensions.width ||
      analysis.dimensions.height !== ref.dimensions.height
    ) {
      throw new Error(
        `Reference analysis dimensions ${analysis.dimensions.width}x${analysis.dimensions.height} do not match loaded reference dimensions ${ref.dimensions.width}x${ref.dimensions.height}.`
      );
    }

    if (
      analysis.transparency.hasTransparency !== ref.transparency.hasTransparency ||
      analysis.transparency.transparentPixels !== ref.transparency.transparentPixels ||
      analysis.transparency.translucentPixels !== ref.transparency.translucentPixels
    ) {
      throw new Error(
        `Reference analysis transparency does not match loaded reference transparency.`
      );
    }

    const normalizeColors = (colors: string[]) => colors.map((color) => rgbaToHex(parseHexColor(color))).sort();
    const analysisColors = normalizeColors(analysis.observedPalette);
    const refColors = normalizeColors(ref.observedPalette);
    if (
      analysisColors.length !== refColors.length ||
      analysisColors.some((color, idx) => color !== refColors[idx])
    ) {
      throw new Error(
        `Reference analysis observedPalette does not match loaded reference observed palette.`
      );
    }

    const fullAnalysis: ReferenceAnalysis = {
      ...analysis,
      recordedAt: new Date().toISOString(),
    };
    this.activeWorkflow.referenceAnalysis = fullAnalysis;
    return fullAnalysis;
  }

  public recordPlan(plan: Omit<AnimationPlan, "recordedAt">): AnimationPlan {
    if (!this.activeWorkflow) {
      throw new Error(`No active animation workflow. Call create_animation_workflow first.${this.elsewhere()}`);
    }

    // Coherence validations
    if (plan.keyPoses.length === 0) {
      throw new Error("Animation plan must include at least one planned key pose in keyPoses.");
    }
    const seenIds = new Set<string>();
    for (const pose of plan.keyPoses) {
      if (seenIds.has(pose.id)) {
        throw new Error(`Duplicate pose ID '${pose.id}' in planned keyPoses.`);
      }
      seenIds.add(pose.id);
    }
    if (plan.frameCount <= 0) {
      throw new Error("Animation plan frameCount must be a positive integer.");
    }
    if (plan.totalDurationMs <= 0) {
      throw new Error("Animation plan totalDurationMs must be positive.");
    }
    if (plan.plannedFps <= 0) {
      throw new Error("Animation plan plannedFps must be positive.");
    }
    if (plan.target.type === "range") {
      if (plan.target.frameRange.from > plan.target.frameRange.to) {
        throw new Error("Animation plan target frameRange: from must be <= to.");
      }
    }

    // Coherence with workflow targetSelection
    const wfTarget = this.activeWorkflow.targetSelection;
    if (wfTarget.tagName) {
      if (plan.target.type !== "tag" || plan.target.tagName !== wfTarget.tagName) {
        throw new Error(
          `Animation plan target (${plan.target.type === "tag" ? `tag '${plan.target.tagName}'` : "range"}) is not coherent with workflow targetSelection tag '${wfTarget.tagName}'.`
        );
      }
    }
    if (wfTarget.frameRange) {
      if (
        plan.target.type !== "range" ||
        plan.target.frameRange.from !== wfTarget.frameRange.from ||
        plan.target.frameRange.to !== wfTarget.frameRange.to
      ) {
        throw new Error(
          `Animation plan target (${plan.target.type === "range" ? `range ${plan.target.frameRange.from}..${plan.target.frameRange.to}` : "tag"}) is not coherent with workflow targetSelection frameRange (${wfTarget.frameRange.from}..${wfTarget.frameRange.to}).`
        );
      }
    }
    if (wfTarget.frameNumbers && wfTarget.frameNumbers.length > 0) {
      if (plan.target.type === "range") {
        const minFrame = Math.min(...wfTarget.frameNumbers);
        const maxFrame = Math.max(...wfTarget.frameNumbers);
        if (plan.target.frameRange.from !== minFrame || plan.target.frameRange.to !== maxFrame) {
          throw new Error(
            `Animation plan target range (${plan.target.frameRange.from}..${plan.target.frameRange.to}) is not coherent with workflow targetSelection frameNumbers (${minFrame}..${maxFrame}).`
          );
        }
      }
    }

    // frameCount coherent with selection
    if (plan.target.type === "range") {
      const expectedFrameCount = plan.target.frameRange.to - plan.target.frameRange.from + 1;
      if (plan.frameCount !== expectedFrameCount) {
        throw new Error(
          `Animation plan frameCount (${plan.frameCount}) is not coherent with target frameRange count (${expectedFrameCount}).`
        );
      }
    } else if (wfTarget.frameNumbers && wfTarget.frameNumbers.length > 0) {
      if (plan.frameCount !== wfTarget.frameNumbers.length) {
        throw new Error(
          `Animation plan frameCount (${plan.frameCount}) is not coherent with targetSelection frameNumbers count (${wfTarget.frameNumbers.length}).`
        );
      }
    }

    // targetFrame of planned poses inside target
    for (const pose of plan.keyPoses) {
      if (pose.targetFrame !== undefined) {
        if (plan.target.type === "range") {
          const { from, to } = plan.target.frameRange;
          if (pose.targetFrame < from || pose.targetFrame > to) {
            throw new Error(
              `Planned key pose '${pose.id}' targetFrame (${pose.targetFrame}) is outside plan target range (${from}..${to}).`
            );
          }
        } else if (plan.target.type === "tag") {
          if (pose.targetFrame < 1 || pose.targetFrame > plan.frameCount) {
            throw new Error(
              `Planned key pose '${pose.id}' targetFrame (${pose.targetFrame}) is outside planned frameCount (1..${plan.frameCount}).`
            );
          }
        }
      }
    }

    const fullPlan: AnimationPlan = {
      ...plan,
      authorId: plan.authorId || this.activeWorkflow.authorId,
      recordedAt: new Date().toISOString(),
    };
    this.activeWorkflow.plan = fullPlan;
    return fullPlan;
  }

  public markKeyPose(params: {
    poseId: string;
    frameNumber: number;
    currentFramesCount: number;
    description?: string;
  }): KeyPoseMark {
    if (!this.activeWorkflow) {
      throw new Error(`No active animation workflow. Call create_animation_workflow first.${this.elsewhere()}`);
    }
    if (!this.activeWorkflow.plan) {
      throw new Error("Cannot mark key pose without a recorded animation plan.");
    }

    const plannedPose = this.activeWorkflow.plan.keyPoses.find((p) => p.id === params.poseId);
    if (!plannedPose) {
      throw new Error(
        `Pose ID '${params.poseId}' does not exist in the recorded animation plan. Available poses: ${this.activeWorkflow.plan.keyPoses
          .map((p) => p.id)
          .join(", ")}`
      );
    }

    if (params.frameNumber < 1 || params.frameNumber > params.currentFramesCount) {
      throw new Error(
        `frameNumber ${params.frameNumber} is outside the active sprite's current frames (1..${params.currentFramesCount}).`
      );
    }

    // Check target boundaries if target is a range
    if (this.activeWorkflow.plan.target.type === "range") {
      const { from, to } = this.activeWorkflow.plan.target.frameRange;
      if (params.frameNumber < from || params.frameNumber > to) {
        throw new Error(
          `frameNumber ${params.frameNumber} is outside the planned target range (${from}..${to}).`
        );
      }
    }

    if (this.activeWorkflow.keyPoses.size >= MAX_KEY_POSES && !this.activeWorkflow.keyPoses.has(params.poseId)) {
      throw new Error(`Maximum key poses limit (${MAX_KEY_POSES}) reached.`);
    }

    const mark: KeyPoseMark = {
      poseId: plannedPose.id,
      name: plannedPose.name,
      role: plannedPose.role,
      frameNumber: params.frameNumber,
      description: params.description || plannedPose.description,
      markedAt: new Date().toISOString(),
    };
    this.activeWorkflow.keyPoses.set(params.poseId, mark);
    return mark;
  }

  public reviewKeyPoses(params: {
    previewId: string;
    revision: number;
    notes?: string;
    findings?: FindingInput[];
  }): KeyPoseReview {
    if (!this.activeWorkflow) {
      throw new Error(`No active animation workflow. Call create_animation_workflow first.${this.elsewhere()}`);
    }
    if (!this.activeWorkflow.plan || this.activeWorkflow.plan.keyPoses.length === 0) {
      throw new Error("Cannot review key poses without a recorded animation plan containing planned poses.");
    }

    if (params.revision !== this.currentRevision) {
      throw new Error(
        `Provided revision (${params.revision}) does not match current sprite revision (${this.currentRevision}).`
      );
    }

    const preview = this.getRegisteredPreview(params.previewId);
    if (!preview || preview.revision !== this.currentRevision) {
      throw new Error(
        `Preview ID '${params.previewId}' is not registered or was not rendered at current revision (${this.currentRevision}). Render animation preview first.`
      );
    }

    const coverage = matchesTargetSelection(this.activeWorkflow.targetSelection, preview.playback);
    if (!coverage.matches) {
      throw new Error(
        `Preview ID '${params.previewId}' does not cover workflow targetSelection: ${coverage.reason}`
      );
    }

    // Register any passed findings atomically
    if (params.findings && params.findings.length > 0) {
      this.validateAndAddFindingsBatch(params.findings);
    }

    // Verify all planned poses are mapped
    const unmappedPoses = this.activeWorkflow.plan.keyPoses.filter(
      (p) => !this.activeWorkflow!.keyPoses.has(p.id)
    );
    if (unmappedPoses.length > 0) {
      throw new Error(
        `Cannot complete key pose review: ${unmappedPoses.length} planned pose(s) not mapped (${unmappedPoses
          .map((p) => p.name || p.id)
          .join(", ")}).`
      );
    }

    // Open critical findings block review
    const openCritical = [...this.activeWorkflow.findings.values()].filter(
      (f) => f.severity === "critical" && f.status === "open"
    );
    if (openCritical.length > 0) {
      throw new Error(
        `Cannot pass key pose review: ${openCritical.length} open critical finding(s) exist.`
      );
    }

    const review: KeyPoseReview = {
      revision: this.currentRevision,
      previewId: params.previewId,
      reviewedAt: new Date().toISOString(),
      passed: true,
      notes: params.notes,
    };
    this.activeWorkflow.keyPoseReview = review;
    return review;
  }

  public recordSelfReview(params: {
    previewId: string;
    revision: number;
    selection?: { x: number; y: number; width: number; height: number };
    categories: Record<string, { status: "pass" | "attention_needed" | "waived"; notes: string }>;
    reviewerId: string;
    findings?: FindingInput[];
  }): SelfReviewRecord {
    if (!this.activeWorkflow) {
      throw new Error(`No active animation workflow. Call create_animation_workflow first.${this.elsewhere()}`);
    }

    if (params.revision !== this.currentRevision) {
      throw new Error(
        `Provided revision (${params.revision}) does not match current sprite revision (${this.currentRevision}).`
      );
    }

    const preview = this.getRegisteredPreview(params.previewId);
    if (!preview || preview.revision !== this.currentRevision) {
      throw new Error(
        `Preview ID '${params.previewId}' is not registered or was not rendered at current revision (${this.currentRevision}). Render animation preview first.`
      );
    }

    const coverage = matchesTargetSelection(this.activeWorkflow.targetSelection, preview.playback);
    if (!coverage.matches) {
      throw new Error(
        `Preview ID '${params.previewId}' does not cover workflow targetSelection: ${coverage.reason}`
      );
    }

    // Register any passed findings atomically
    if (params.findings && params.findings.length > 0) {
      this.validateAndAddFindingsBatch(params.findings);
    }

    const known: readonly string[] = ANIMATION_WORKFLOW_22_CATEGORIES;
    const unknown = Object.keys(params.categories).filter((name) => !known.includes(name));
    if (unknown.length > 0) throw new Error(`Unknown self-review categories: ${unknown.join(", ")}. Known: ${known.join(", ")}`);

    const typedCategories: SelfReviewRecord["categories"] = {};
    for (const cat of ANIMATION_WORKFLOW_22_CATEGORIES) {
      const item = params.categories[cat];
      if (item) typedCategories[cat] = {
        category: cat,
        status: item.status,
        notes: item.notes,
      };
    }

    const record: SelfReviewRecord = {
      revision: this.currentRevision,
      previewId: params.previewId,
      selection: params.selection,
      temporalHash: preview.temporalHash, // Taken from registered preview, NOT caller
      categories: typedCategories,
      reviewedAt: new Date().toISOString(),
      reviewerId: params.reviewerId,
    };

    this.activeWorkflow.selfReview = record;
    for (const { category, status, notes } of Object.values(typedCategories)) this.weighOpinion(category, status === "attention_needed" ? `${category}: ${notes}` : null);
    return record;
  }

  public validateAndAddFindingsBatch(findings?: FindingInput[]): AnimationFinding[] {
    if (!findings || findings.length === 0) return [];
    if (!this.activeWorkflow) {
      throw new Error(`No active animation workflow. Call create_animation_workflow first.${this.elsewhere()}`);
    }

    const totalAfter = this.activeWorkflow.findings.size + findings.length;
    if (totalAfter > MAX_FINDINGS) {
      throw new Error(
        `Cannot add batch of ${findings.length} findings: total findings (${totalAfter}) would exceed maximum limit of ${MAX_FINDINGS} (currently ${this.activeWorkflow.findings.size}).`
      );
    }

    const batchIds = new Set<string>();
    for (const f of findings) {
      if (batchIds.has(f.id)) {
        throw new Error(
          `Cannot add batch of findings: duplicate finding ID '${f.id}' within the incoming batch.`
        );
      }
      batchIds.add(f.id);
    }

    for (const f of findings) {
      if (this.activeWorkflow.findings.has(f.id)) {
        throw new Error(
          `Cannot add batch of findings: finding with ID '${f.id}' already exists in workflow.`
        );
      }
    }

    const now = new Date().toISOString();
    const added: AnimationFinding[] = [];
    for (const f of findings) {
      const finding: AnimationFinding = {
        ...f,
        status: "open",
        reportedRevision: this.currentRevision,
        createdAt: now,
        updatedAt: now,
      };
      this.activeWorkflow.findings.set(finding.id, finding);
      added.push(finding);
    }
    return added;
  }

  public addFinding(findingInput: FindingInput): AnimationFinding {
    if (!this.activeWorkflow) {
      throw new Error(`No active animation workflow. Call create_animation_workflow first.${this.elsewhere()}`);
    }
    if (this.activeWorkflow.findings.has(findingInput.id)) {
      throw new Error(`Finding with ID '${findingInput.id}' already exists.`);
    }
    if (this.activeWorkflow.findings.size >= MAX_FINDINGS) {
      throw new Error(`Maximum findings limit (${MAX_FINDINGS}) reached.`);
    }

    const now = new Date().toISOString();
    const finding: AnimationFinding = {
      ...findingInput,
      status: "open",
      reportedRevision: this.currentRevision,
      createdAt: now,
      updatedAt: now,
    };
    this.activeWorkflow.findings.set(finding.id, finding);
    return finding;
  }

  public resolveFinding(findingId: string, resolution: { status: "resolved" | "accepted"; reason: string }): AnimationFinding {
    if (!this.activeWorkflow) {
      throw new Error(`No active animation workflow. Call create_animation_workflow first.${this.elsewhere()}`);
    }
    const finding = this.activeWorkflow.findings.get(findingId);
    if (!finding) {
      throw new Error(`Finding '${findingId}' not found.`);
    }
    if (!resolution.reason || resolution.reason.trim().length === 0) {
      throw new Error("Resolution/acceptance requires a non-empty justification reason.");
    }
    if (resolution.status === "accepted" && finding.severity === "critical") {
      throw new Error("Cannot accept findings with 'critical' severity; critical findings must be resolved.");
    }

    finding.status = resolution.status;
    if (resolution.status === "resolved") {
      finding.resolutionReason = resolution.reason.trim();
      finding.resolvedRevision = this.currentRevision;
    } else {
      finding.acceptedReason = resolution.reason.trim();
    }
    finding.updatedAt = new Date().toISOString();
    return finding;
  }

  public submitQa(params: {
    reviewerId: string;
    authorId: string;
    independenceConfirmed: true;
    previewId: string;
    revision: number;
    result: QaResultPtBr;
    feedback: string;
    findings?: FindingInput[];
  }): AnimationQaRecord {
    if (!this.activeWorkflow) {
      throw new Error(`No active animation workflow. Call create_animation_workflow first.${this.elsewhere()}`);
    }

    if (params.revision !== this.currentRevision) {
      throw new Error(
        `Provided revision (${params.revision}) does not match current sprite revision (${this.currentRevision}).`
      );
    }

    if (params.authorId !== this.activeWorkflow.authorId) {
      throw new Error(
        `authorId '${params.authorId}' does not match workflow authorId '${this.activeWorkflow.authorId}'.`
      );
    }

    // Reviewer independence check
    if (params.reviewerId === params.authorId) {
      throw new Error("Independent QA requires reviewerId to be different from authorId.");
    }
    if (!params.independenceConfirmed) {
      throw new Error("Independent QA requires independenceConfirmed to be true.");
    }

    const preview = this.getRegisteredPreview(params.previewId);
    if (!preview || preview.revision !== this.currentRevision) {
      throw new Error(
        `Preview ID '${params.previewId}' is not registered or was not rendered at current revision (${this.currentRevision}). Render animation preview first.`
      );
    }

    const coverage = matchesTargetSelection(this.activeWorkflow.targetSelection, preview.playback);
    if (!coverage.matches) {
      throw new Error(
        `Preview ID '${params.previewId}' does not cover workflow targetSelection: ${coverage.reason}`
      );
    }

    // Register any findings first atomically
    if (params.findings && params.findings.length > 0) {
      this.validateAndAddFindingsBatch(params.findings);
    }

    // Critical findings block QA approval
    const openCritical = [...this.activeWorkflow.findings.values()].filter(
      (f) => f.severity === "critical" && f.status === "open"
    );
    const isApproved = params.result === "aprovado" || params.result === "aprovado_com_ressalvas";
    if (isApproved && openCritical.length > 0) {
      throw new Error(`Cannot approve QA with open critical findings (${openCritical.length} critical finding(s) open).`);
    }

    // High findings require resolution or explicit acceptance
    const unresolvedHigh = [...this.activeWorkflow.findings.values()].filter(
      (f) => f.severity === "high" && f.status === "open"
    );
    if (isApproved && unresolvedHigh.length > 0) {
      throw new Error(`Cannot approve QA with unaddressed high findings (${unresolvedHigh.length} high finding(s) open).`);
    }

    if (this.activeWorkflow.qaSubmissions.length >= MAX_QA_SUBMISSIONS) {
      throw new Error(`Maximum QA submissions limit (${MAX_QA_SUBMISSIONS}) reached.`);
    }

    const record: AnimationQaRecord = {
      reviewerId: params.reviewerId,
      authorId: params.authorId,
      independenceConfirmed: true,
      revision: this.currentRevision,
      previewId: params.previewId,
      result: params.result,
      feedback: params.feedback,
      submittedAt: new Date().toISOString(),
    };

    this.activeWorkflow.qaSubmissions.push(record);
    this.weighOpinion("qa", params.result === "aprovado" ? null : `QA ${params.result.replaceAll("_", " ")}: ${params.feedback}`);
    return record;
  }

  /** The analysis of the whole selection at this revision, when there is one. */
  private currentAnalysis(): TemporalAnalysisEvidence | null {
    const wf = this.activeWorkflow;
    return wf ? [...this.registeredTemporalAnalyses.values()].reverse().find((analysis) => analysis.revision === this.currentRevision && matchesTargetSelection(wf.targetSelection, analysis.playback).matches) ?? null : null;
  }

  /** What still has to be fixed in the art or accepted by a person. An agent cannot take a point away by saying that it is fine. */
  public openPoints(): OpenPoint[] {
    const wf = this.activeWorkflow;
    if (!wf) return [];
    const points: OpenPoint[] = warningsForPeople(this.currentAnalysis()?.warnings ?? []).map((text) => ({ from: "program", text: pointText(text) }));
    const say = (text: string): void => { points.push({ from: "agent", text: pointText(text) }); };
    for (const finding of wf.findings.values()) {
      if (finding.severity !== "critical" && finding.severity !== "high") continue;
      if (finding.status !== "resolved") say(finding.description);
      else if (finding.resolvedRevision === finding.reportedRevision) say(`dado como resolvido sem mudar a arte: ${finding.description}`);
    }
    for (const { text } of wf.doubts.values()) say(text);
    return [...new Map(points.map((point) => [`${point.from} ${point.text}`, point])).values()];
  }

  /** A doubt stays until the art changes and is reviewed again: taking it back on the same pixels fixes nothing. */
  private weighOpinion(subject: string, doubt: string | null): void {
    const { doubts } = this.activeWorkflow!;
    if (doubt !== null) doubts.set(subject, { text: doubt, revision: this.currentRevision });
    else if (doubts.has(subject) && doubts.get(subject)!.revision !== this.currentRevision) doubts.delete(subject);
  }

  /** Whether what a person sees covers what this workflow is about. */
  /** What the program accuses in these animations as they are now, besides what openPoints tells when the work is about them. */
  public warningPoints(animations: ReadonlyArray<{ name: string; frameNumbers: number[] }>): OpenPoint[] {
    const known = [...this.registeredTemporalAnalyses.values()].reverse().filter(({ revision }) => revision === this.currentRevision);
    const mine = this.isAbout(animations) ? this.currentAnalysis() : null;
    const found = animations.flatMap(({ frameNumbers }) => known.find(({ playback }) => playback.frameNumbers.join() === frameNumbers.join()) ?? []);
    return warningsForPeople(found.filter((analysis) => analysis !== mine).flatMap(({ warnings = [] }) => warnings)).map((text) => ({ from: "program", text: pointText(text) }));
  }

  public isAbout(animations: ReadonlyArray<{ name: string; frameNumbers: number[] }>): boolean {
    const selection = this.activeWorkflow?.targetSelection;
    return selection !== undefined && animations.some(({ name, frameNumbers }) => matchesTargetSelection(selection, { frameNumbers, tagName: name }).matches);
  }

  /**
   * Every gate is measured on the sprite. `accepted` has the open points that a person saw in the approval window when
   * they approved this very art. What agents think is told in `opinions` and opens or closes nothing by itself.
   */
  public validateCompletion(accepted: readonly OpenPoint[] = []) {
    const wf = this.activeWorkflow, revision = this.currentRevision;
    const analysis = this.currentAnalysis();
    const preview = this.currentPreview();
    const frames = analysis ? new Set(analysis.playback.frameNumbers) : null;
    const gate = (problem: string | null, fine: string): { passed: boolean; message: string } => ({ passed: problem === null, message: problem ?? fine });
    const planned = wf?.plan?.keyPoses ?? [], marks = planned.map(({ id }) => wf!.keyPoses.get(id)?.frameNumber);
    const points = this.openPoints(), waiting = withoutPoints(points, accepted);

    const gates = {
      workflowExists: gate(wf ? null : "No active animation workflow.", `Workflow '${wf?.name}' active.`),
      planMatchesArt: gate(
        planned.length === 0 ? "Animation plan missing or has 0 key poses."
          : !frames ? "The plan was not compared with the art yet: run analyze_animation_temporal on the selection."
          : wf!.plan!.frameCount !== frames.size ? `The plan has ${wf!.plan!.frameCount} frame(s), and the animation has ${frames.size}. Record the plan again or change the animation.` : null,
        `The plan and the animation have ${frames?.size} frame(s).`
      ),
      keyPosesMapped: gate(
        planned.length === 0 || marks.some((frame) => frame === undefined) ? "One or more planned key poses are not mapped."
          : new Set(marks).size < marks.length ? "Two planned key poses are in the same frame."
          : frames && marks.some((frame) => !frames.has(frame!)) ? "A planned key pose is in a frame outside the animation." : null,
        "Each planned pose has a frame of its own."
      ),
      previewCurrent: gate(preview ? null : "No animation preview rendered for the current revision matching targetSelection.", "Preview rendered at the current revision."),
      motionAnalyzed: gate(analysis ? null : "The selection was not analyzed at the current revision: run analyze_animation_temporal.", `Analyzed at the current revision, with ${analysis?.warnings?.length ?? 0} warning(s).`),
      pointsSettled: gate(
        waiting.length ? `${waiting.length} open point(s): ${waiting.map(({ text }) => text).join("; ")}. Change the art, or call request_human_approval so that the user sees and accepts them.` : null,
        points.length ? `A person accepted ${points.length} open point(s).` : "No open points."
      ),
    };

    const open = (severity: FindingSeverity): number => wf ? [...wf.findings.values()].filter((finding) => finding.severity === severity && finding.status === "open").length : 0;
    return {
      isComplete: Object.values(gates).every(({ passed }) => passed),
      currentRevision: revision,
      gates,
      openPoints: waiting,
      opinions: this.opinions(),
      unresolvedFindings: { critical: open("critical"), high: open("high"), medium: open("medium"), low: open("low") },
    };
  }

  private currentPreview(): PreviewEvidence | null {
    const wf = this.activeWorkflow;
    return wf ? [...this.registeredPreviews.values()].reverse().find((preview) => preview.revision === this.currentRevision && matchesTargetSelection(wf.targetSelection, preview.playback).matches) ?? null : null;
  }

  private opinions(): CompletionOpinions {
    const review = this.activeWorkflow?.selfReview, qa = this.activeWorkflow?.qaSubmissions.at(-1);
    return {
      selfReview: review ? { reviewerId: review.reviewerId, revision: review.revision, reviewedAt: review.reviewedAt } : null,
      qa: qa ? { reviewerId: qa.reviewerId, revision: qa.revision, result: qa.result, submittedAt: qa.submittedAt } : null,
    };
  }

  public getCompletionEvidence(accepted: readonly OpenPoint[] = [], humanApprovalId?: string): CompactCompletionEvidence | null {
    const validation = this.validateCompletion(accepted), wf = this.activeWorkflow, preview = this.currentPreview(), analysis = this.currentAnalysis();
    if (!validation.isComplete || !wf || !preview || !analysis) return null;
    return {
      workflowId: wf.workflowId, workflowName: wf.name, authorId: wf.authorId, currentRevision: validation.currentRevision, isComplete: true,
      unresolvedCounts: validation.unresolvedFindings,
      preview: { previewId: preview.previewId, revision: preview.revision, temporalHash: preview.temporalHash },
      analysis: { analysisId: analysis.analysisId, warnings: analysis.warnings?.length ?? 0 },
      acceptedPoints: this.openPoints(), ...(humanApprovalId ? { humanApprovalId } : {}),
      opinions: validation.opinions,
    };
  }
}
