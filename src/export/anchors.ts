export interface Point { x: number; y: number }
export interface SliceWithKeys {
  name: string;
  data?: string;
  keys: ReadonlyArray<{ frameNumber: number; bounds: Point & { width: number; height: number }; pivot: Point | null; /** The middle of the nine slices, counted from the corner of the slice. */ center?: (Point & { width: number; height: number }) | null }>;
}

const WRITTEN = /^\d+:(?:-?\d+,-?\d+|none)(?:\s+\d+:(?:-?\d+,-?\d+|none))*$/;

/** Positions of every frame as a short text: only where they change, and "none" where the point is not in the art. */
export const POSITIONS = /^(?:\d+:(?:-?\d+,-?\d+|none)(?: |$))*$/;
export function writePositions(positions: ReadonlyArray<Point | null>): string {
  const texts = positions.map((at) => at ? `${at.x},${at.y}` : "none");
  return texts.flatMap((text, index) => text === (texts[index - 1] ?? "none") ? [] : [`${index + 1}:${text}`]).join(" ");
}
export function readPositions(text: string, frames: number): Array<Point | null> {
  const marks = new Map(text.split(" ").filter(Boolean).map((mark) => { const [frame, x, y] = mark.split(/[:,]/); return [Number(frame), x === "none" ? null : { x: Number(x), y: Number(y) }]; }));
  let now: Point | null = null;
  return Array.from({ length: frames }, (_, index) => { const next = marks.get(index + 1); return now = next === undefined ? now : next; });
}

/** Whether its positions are in its data. */
export const isWritten = ({ data }: SliceWithKeys): boolean => WRITTEN.test(data?.trim() ?? "");
/** Whether a person moved it by hand, frame by frame. A script reads these places, and cannot write them. */
export const movedByHand = ({ keys }: SliceWithKeys): boolean => keys.length > 1;

/** Meant as positions and written in another way, which would otherwise be ignored without a word. */
const ALMOST_WRITTEN = /^\d+\s*:\s*-?\d+\s*,/;

/** Slices that mark a point of the art, such as a foot or the tip of a weapon: the ones with a pivot, or with positions written in their data. */
export const isAnchor = ({ data, keys }: SliceWithKeys): boolean => keys.some(({ pivot }) => pivot !== null) || WRITTEN.test(data?.trim() ?? "") || ALMOST_WRITTEN.test(data?.trim() ?? "");

/**
 * Where an anchor is in each frame, in pixels of the canvas, or null where it is not. A person moves the slice in the
 * editor, frame by frame. A script can only place it once, so an agent writes the other frames in the data of the slice,
 * as in "1:12,20 5:13,20 9:none". In both, a position holds until the next one.
 */
export function anchorPositions(slice: SliceWithKeys, frames: number): Array<Point | null> {
  const text = slice.data?.trim() ?? "", written = WRITTEN.test(text);
  if (!written && /^\d+\s*:/.test(text)) {
    throw new Error(`The data of the slice '${slice.name}' looks like positions and cannot be read: ${JSON.stringify(text.slice(0, 80))}. Write each one as frame:x,y, with one space between them, as in "1:12,20 5:13,20 9:none".`);
  }
  if (written && slice.keys.length > 1) {
    throw new Error(`The slice '${slice.name}' has positions in its data and others set by hand in the editor. Clear one of them, so that it is clear which ones count.`);
  }
  const marks = written
    ? text.split(/\s+/).map((mark) => { const [frameNumber, x, y] = mark.split(/[:,]/); return { frameNumber: Number(frameNumber), at: x === "none" ? null : { x: Number(x), y: Number(y) } as Point | null }; })
    // Without a size, the slice was removed from there on.
    : slice.keys.map(({ frameNumber, bounds, pivot }) => ({ frameNumber, at: bounds.width > 0 && bounds.height > 0 ? { x: bounds.x + (pivot?.x ?? 0), y: bounds.y + (pivot?.y ?? 0) } : null }));
  const outside = marks.find(({ frameNumber }) => frameNumber < 1 || (written && frameNumber > frames));
  if (outside) throw new Error(`The slice '${slice.name}' has a position for frame ${outside.frameNumber}, and the sprite has ${frames}.`);
  marks.sort((left, right) => left.frameNumber - right.frameNumber);
  let next = 0, now: Point | null = null;
  return Array.from({ length: frames }, (_, index) => {
    while (next < marks.length && marks[next].frameNumber <= index + 1) now = marks[next++].at;
    return now;
  });
}
