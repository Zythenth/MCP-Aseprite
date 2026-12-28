/**
 * src/mcp/animationWorkflowState.ts
 * Animation workflow of one sprite: references, plan, key poses, reviews and the evidence that
 * each of them rests on, which is only good for the revision it was taken from.
 */
export declare const ANIMATION_WORKFLOW_22_CATEGORIES: readonly ["silhouette", "proportions", "volume", "palette", "lighting", "structural_stability", "arcs", "timing", "spacing", "anticipation", "impact", "recovery", "loop_continuity", "jitter", "flicker", "foot_sliding", "accessories", "outlines", "clusters", "banding", "pillow_shading", "first_last_frame_consistency"];
export type AnimationWorkflowCategory = (typeof ANIMATION_WORKFLOW_22_CATEGORIES)[number];
export type FindingSeverity = "critical" | "high" | "medium" | "low";
export type FindingStatus = "open" | "resolved" | "accepted";
export interface AnimationFinding {
    id: string;
    category: string;
    severity: FindingSeverity;
    frameOrRange: string | number | {
        from: number;
        to: number;
    };
    bounds?: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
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
    frameOrRange: string | number | {
        from: number;
        to: number;
    };
    bounds?: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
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
    dimensions: {
        width: number;
        height: number;
    };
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
export type AnimationPlanTarget = {
    type: "tag";
    tagName: string;
} | {
    type: "range";
    frameRange: {
        from: number;
        to: number;
    };
};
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
    warnings?: Array<{
        rule: string;
        frames: number[];
    }>;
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
    selection?: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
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
    frameRange?: {
        from: number;
        to: number;
    };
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
    analysis: {
        analysisId: string;
        warnings: number;
    };
    /** Open points that a person saw and accepted, and where. */
    acceptedPoints: OpenPoint[];
    humanApprovalId?: string;
    opinions: CompletionOpinions;
}
/** What agents think. It is told and never decides. */
export interface CompletionOpinions {
    selfReview: {
        reviewerId: string;
        revision: number;
        reviewedAt: string;
    } | null;
    qa: {
        reviewerId: string;
        revision: number;
        result: QaResultPtBr;
        submittedAt: string;
    } | null;
}
/** The points that are not among the others. The same words said by an agent are another point. */
export declare const withoutPoints: (points: readonly OpenPoint[], others: readonly OpenPoint[]) => OpenPoint[];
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
    dimensions: {
        width: number;
        height: number;
    };
    sourceDimensions?: {
        width: number;
        height: number;
    };
    transparency: TransparencySummary;
    observedPalette: string[];
    palette?: Record<string, unknown>;
    recordedAt: string;
}
export declare function matchesTargetSelection(targetSelection: TargetSelection, playback: {
    frameNumbers: number[];
    tagName?: string;
}): {
    matches: boolean;
    reason?: string;
};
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
    keyPoses: Map<string, KeyPoseMark>;
    keyPoseReview?: KeyPoseReview;
    selfReview?: SelfReviewRecord;
    qaSubmissions: AnimationQaRecord[];
    /** What agents doubt, by category or "qa", with the revision of the art that they were looking at. */
    doubts: Map<string, {
        text: string;
        revision: number;
    }>;
    findings: Map<string, AnimationFinding>;
}
export declare const MAX_FINDINGS = 256;
export declare const MAX_KEY_POSES = 128;
export declare const MAX_QA_SUBMISSIONS = 32;
export declare const MAX_REGISTERED_PREVIEWS = 32;
export declare const MAX_LOADED_REFERENCES = 32;
export declare const MAX_REGISTERED_TEMPORAL_ANALYSES = 32;
export declare class AnimationWorkflowState {
    private readonly document;
    private readonly elsewhere;
    private activeWorkflow;
    private registeredPreviews;
    private loadedReferences;
    private registeredTemporalAnalyses;
    /** `elsewhere` tells about a workflow that waits in another sprite. */
    constructor(document?: {
        getRevision(): number;
    }, elsewhere?: () => string);
    private get currentRevision();
    getRevision(): number;
    isEmpty(): boolean;
    snapshot(): unknown;
    restore(data: any): void;
    /** The sprite was closed and opened again. Its revisions are others now, so the evidence taken from them is void. */
    documentReopened(): void;
    clearWorkflow(_reason?: string): void;
    registerLoadedReference(ref: LoadedReferenceEvidence): void;
    getLoadedReference(identifierOrHash: string): LoadedReferenceEvidence | undefined;
    getLoadedReferences(): LoadedReferenceEvidence[];
    clearLoadedReferences(): void;
    registerPreview(preview: PreviewEvidence): void;
    getRegisteredPreview(previewId: string): PreviewEvidence | undefined;
    registerTemporalAnalysis(analysis: TemporalAnalysisEvidence): void;
    getRegisteredTemporalAnalyses(): TemporalAnalysisEvidence[];
    clearTemporalAnalyses(): void;
    checkActiveWorkflowMatch(playback: {
        frameNumbers: number[];
        tagName?: string;
    }, revision: number): {
        hasActiveWorkflow: boolean;
        workflowId?: string;
        workflowName?: string;
        matches: boolean;
        reason?: string;
    };
    createWorkflow(params: {
        name: string;
        authorId: string;
        targetSelection: TargetSelection;
        strictCompletionRequired: boolean;
        sessionId: string;
        spriteIdentifier: string;
        framesCount: number;
    }): AnimationWorkflowData;
    getWorkflow(): AnimationWorkflowData | null;
    recordReferenceAnalysis(analysis: Omit<ReferenceAnalysis, "recordedAt">): ReferenceAnalysis;
    recordPlan(plan: Omit<AnimationPlan, "recordedAt">): AnimationPlan;
    markKeyPose(params: {
        poseId: string;
        frameNumber: number;
        currentFramesCount: number;
        description?: string;
    }): KeyPoseMark;
    reviewKeyPoses(params: {
        previewId: string;
        revision: number;
        notes?: string;
        findings?: FindingInput[];
    }): KeyPoseReview;
    recordSelfReview(params: {
        previewId: string;
        revision: number;
        selection?: {
            x: number;
            y: number;
            width: number;
            height: number;
        };
        categories: Record<string, {
            status: "pass" | "attention_needed" | "waived";
            notes: string;
        }>;
        reviewerId: string;
        findings?: FindingInput[];
    }): SelfReviewRecord;
    validateAndAddFindingsBatch(findings?: FindingInput[]): AnimationFinding[];
    addFinding(findingInput: FindingInput): AnimationFinding;
    resolveFinding(findingId: string, resolution: {
        status: "resolved" | "accepted";
        reason: string;
    }): AnimationFinding;
    submitQa(params: {
        reviewerId: string;
        authorId: string;
        independenceConfirmed: true;
        previewId: string;
        revision: number;
        result: QaResultPtBr;
        feedback: string;
        findings?: FindingInput[];
    }): AnimationQaRecord;
    /** The analysis of the whole selection at this revision, when there is one. */
    private currentAnalysis;
    /** What still has to be fixed in the art or accepted by a person. An agent cannot take a point away by saying that it is fine. */
    openPoints(): OpenPoint[];
    /** A doubt stays until the art changes and is reviewed again: taking it back on the same pixels fixes nothing. */
    private weighOpinion;
    /** Whether what a person sees covers what this workflow is about. */
    /** What the program accuses in these animations as they are now, besides what openPoints tells when the work is about them. */
    warningPoints(animations: ReadonlyArray<{
        name: string;
        frameNumbers: number[];
    }>): OpenPoint[];
    isAbout(animations: ReadonlyArray<{
        name: string;
        frameNumbers: number[];
    }>): boolean;
    /**
     * Every gate is measured on the sprite. `accepted` has the open points that a person saw in the approval window when
     * they approved this very art. What agents think is told in `opinions` and opens or closes nothing by itself.
     */
    validateCompletion(accepted?: readonly OpenPoint[]): {
        isComplete: boolean;
        currentRevision: number;
        gates: {
            workflowExists: {
                passed: boolean;
                message: string;
            };
            planMatchesArt: {
                passed: boolean;
                message: string;
            };
            keyPosesMapped: {
                passed: boolean;
                message: string;
            };
            previewCurrent: {
                passed: boolean;
                message: string;
            };
            motionAnalyzed: {
                passed: boolean;
                message: string;
            };
            pointsSettled: {
                passed: boolean;
                message: string;
            };
        };
        openPoints: OpenPoint[];
        opinions: CompletionOpinions;
        unresolvedFindings: {
            critical: number;
            high: number;
            medium: number;
            low: number;
        };
    };
    private currentPreview;
    private opinions;
    getCompletionEvidence(accepted?: readonly OpenPoint[], humanApprovalId?: string): CompactCompletionEvidence | null;
}
//# sourceMappingURL=animationWorkflowState.d.ts.map