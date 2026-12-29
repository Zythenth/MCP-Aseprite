export type AnimationDirection = "forward" | "reverse" | "pingpong" | "pingpong_reverse";
export interface AnimationFrameSummary {
    frameNumber: number;
    durationMs: number;
    celCount?: number;
}
export interface AnimationTagSummary {
    name: string;
    from: number;
    to: number;
    direction: AnimationDirection;
    repeats: number;
    events?: FrameEvent[];
}
/** Something that the game does in a frame. `frameNumber` is of the sprite. */
export interface FrameEvent {
    frameNumber: number;
    name: string;
    payload?: string;
}
/**
 * The events that the tags keep in the file, and the ones of the call. Two with one name in a frame are two when their
 * payloads differ. One of the call takes the place of the ones of the tags with its name in that frame.
 */
export declare function eventsOf(tags: ReadonlyArray<{
    events?: readonly FrameEvent[];
}>, called?: readonly FrameEvent[]): FrameEvent[];
export interface AnimationCelSummary {
    frameNumber: number;
    x: number;
    y: number;
    bounds?: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    position?: {
        x: number;
        y: number;
    };
}
export interface AnimationLayerInspection {
    layerId: string;
    name: string;
    path: string;
    isVisible: boolean;
    opacity: number;
    isGroup: boolean;
    isImage: boolean;
    isTilemap: boolean;
    celCount: number;
    celFrames: number[];
    cels?: AnimationCelSummary[];
    children?: AnimationLayerInspection[];
}
export interface AnimationInspection {
    success?: boolean;
    width: number;
    height: number;
    colorMode: string;
    frames: AnimationFrameSummary[];
    tags: AnimationTagSummary[];
    layers: AnimationLayerInspection[];
    totalLayers?: number;
    totalCels?: number;
    totalDurationMs?: number;
    revision?: number;
    documentId?: string | null;
}
export interface AnimationSelectionInput {
    tagName?: string;
    fromFrame?: number;
    toFrame?: number;
    direction?: AnimationDirection;
}
export interface AnimationPlayback {
    tagName: string | null;
    fromFrame: number;
    toFrame: number;
    direction: AnimationDirection;
    repeats: number | null;
    loopsContinuously: boolean;
    frameNumbers: number[];
    frames: Array<AnimationFrameSummary & {
        sequenceIndex: number;
    }>;
    totalDurationMs: number;
    averageFps: number;
    variableTiming: boolean;
}
/** A tag without a name plays in the editor and cannot be asked for anywhere else. */
export declare function requireTagNames(tags: ReadonlyArray<{
    name: string;
    from: number;
    to: number;
}>): void;
export declare function buildPlaybackFrameNumbers(fromFrame: number, toFrame: number, direction: AnimationDirection): number[];
export declare function resolveAnimationPlayback(inspection: AnimationInspection, input: AnimationSelectionInput): AnimationPlayback;
//# sourceMappingURL=animationSelection.d.ts.map