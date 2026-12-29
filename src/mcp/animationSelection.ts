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
export interface FrameEvent { frameNumber: number; name: string; payload?: string }

/**
 * The events that the tags keep in the file, and the ones of the call. Two with one name in a frame are two when their
 * payloads differ. One of the call takes the place of the ones of the tags with its name in that frame.
 */
export function eventsOf(tags: ReadonlyArray<{ events?: readonly FrameEvent[] }>, called: readonly FrameEvent[] = []): FrameEvent[] {
  const place = ({ frameNumber, name }: FrameEvent): string => `${frameNumber}:${name}`, taken = new Set(called.map(place));
  const kept = tags.flatMap(({ events = [] }) => events).filter((event) => !taken.has(place(event)));
  // Two tags over the same frame may tell the same event.
  return [...new Map([...kept, ...called].map((event) => [JSON.stringify([event.frameNumber, event.name, event.payload]), event])).values()].sort((left, right) => left.frameNumber - right.frameNumber);
}

export interface AnimationCelSummary {
  frameNumber: number;
  x: number;
  y: number;
  bounds?: { x: number; y: number; width: number; height: number };
  position?: { x: number; y: number };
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
  frames: Array<AnimationFrameSummary & { sequenceIndex: number }>;
  totalDurationMs: number;
  averageFps: number;
  variableTiming: boolean;
}

/** A tag without a name plays in the editor and cannot be asked for anywhere else. */
export function requireTagNames(tags: ReadonlyArray<{ name: string; from: number; to: number }>): void {
  const unnamed = tags.find(({ name }) => !name.trim());
  if (unnamed) throw new Error(`The tag of the frames ${unnamed.from} to ${unnamed.to} has no name. Give it one in Aseprite, or with update_tag.`);
}

export function buildPlaybackFrameNumbers(
  fromFrame: number,
  toFrame: number,
  direction: AnimationDirection
): number[] {
  if (!Number.isInteger(fromFrame) || !Number.isInteger(toFrame) || fromFrame < 1 || fromFrame > toFrame) {
    throw new Error("Animation range must use positive integers with fromFrame <= toFrame.");
  }
  const forward = Array.from({ length: toFrame - fromFrame + 1 }, (_, index) => fromFrame + index);
  if (direction === "forward") return forward;
  if (direction === "reverse") return [...forward].reverse();
  const interior = forward.slice(1, -1);
  if (direction === "pingpong") return [...forward, ...interior.reverse()];
  if (direction === "pingpong_reverse") return [...forward].reverse().concat(interior);
  throw new Error(`Unsupported animation direction: ${direction}`);
}

function buildFiniteTagPlaybackFrameNumbers(
  fromFrame: number,
  toFrame: number,
  direction: AnimationDirection,
  repeats: number
): number[] {
  const forward = buildPlaybackFrameNumbers(fromFrame, toFrame, "forward");
  const reverse = [...forward].reverse();
  if (direction === "forward" || direction === "reverse") {
    const pass = direction === "forward" ? forward : reverse;
    return Array.from({ length: repeats }, () => pass).flat();
  }

  const startsForward = direction === "pingpong";
  const result: number[] = [];
  for (let passIndex = 0; passIndex < repeats; passIndex++) {
    const forwardPass = passIndex % 2 === 0 ? startsForward : !startsForward;
    const pass = forwardPass ? forward : reverse;
    result.push(...(result.at(-1) === pass[0] ? pass.slice(1) : pass));
  }
  return result;
}

export function resolveAnimationPlayback(
  inspection: AnimationInspection,
  input: AnimationSelectionInput
): AnimationPlayback {
  if (!Array.isArray(inspection.frames) || inspection.frames.length < 1) {
    throw new Error("The active sprite has no animation frames.");
  }
  if (input.tagName && (input.fromFrame !== undefined || input.toFrame !== undefined)) {
    throw new Error("tagName is mutually exclusive with fromFrame/toFrame.");
  }
  if ((input.fromFrame === undefined) !== (input.toFrame === undefined)) {
    throw new Error("fromFrame and toFrame must be provided together.");
  }

  const byNumber = new Map<number, AnimationFrameSummary>();
  for (const frame of inspection.frames) {
    if (!Number.isInteger(frame.frameNumber) || !Number.isFinite(frame.durationMs) || frame.durationMs <= 0) {
      throw new Error("Aseprite returned invalid animation frame metadata.");
    }
    byNumber.set(frame.frameNumber, frame);
  }
  const lastFrame = Math.max(...byNumber.keys());
  let tag: AnimationTagSummary | undefined;
  if (input.tagName) {
    tag = inspection.tags.find((candidate) => candidate.name === input.tagName);
    if (!tag) throw new Error(`Animation tag not found: '${input.tagName}'.`);
  }

  const fromFrame = tag?.from ?? input.fromFrame ?? 1;
  const toFrame = tag?.to ?? input.toFrame ?? lastFrame;
  if (fromFrame < 1 || toFrame > lastFrame || fromFrame > toFrame) {
    throw new Error(`Frame range must satisfy 1 <= fromFrame <= toFrame <= ${lastFrame}.`);
  }
  const direction = input.direction ?? tag?.direction ?? "forward";
  const repeats = tag ? Math.max(0, Math.floor(tag.repeats ?? 0)) : null;
  if (repeats !== null && !Number.isFinite(repeats)) {
    throw new Error("Aseprite returned invalid animation tag repeat metadata.");
  }
  const frameNumbers = tag && repeats! > 0
    ? buildFiniteTagPlaybackFrameNumbers(fromFrame, toFrame, direction, repeats!)
    : buildPlaybackFrameNumbers(fromFrame, toFrame, direction);
  const frames = frameNumbers.map((frameNumber, index) => {
    const frame = byNumber.get(frameNumber);
    if (!frame) throw new Error(`Aseprite did not return metadata for frame ${frameNumber}.`);
    return { ...frame, sequenceIndex: index + 1 };
  });
  const totalDurationMs = frames.reduce((sum, frame) => sum + frame.durationMs, 0);
  const distinctDurations = new Set(frames.map((frame) => frame.durationMs));
  return {
    tagName: tag?.name ?? null,
    fromFrame,
    toFrame,
    direction,
    repeats,
    loopsContinuously: repeats === 0 && tag !== undefined,
    frameNumbers,
    frames,
    totalDurationMs,
    averageFps: totalDurationMs > 0 ? 1000 * frames.length / totalDurationMs : 0,
    variableTiming: distinctDurations.size > 1,
  };
}
