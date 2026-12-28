export interface Point { x: number; y: number }
export interface SliceWithKeys {
  name: string;
  data?: string;
  keys: ReadonlyArray<{ frameNumber: number; bounds: Point & { width: number; height: number }; pivot: Point | null }>;
}

const WRITTEN = /^\d+:-?\d+,-?\d+(?:\s+\d+:-?\d+,-?\d+)*$/;

/** Slices that mark a point of the art, such as a foot or the tip of a weapon: the ones with a pivot, or with positions written in their data. */
export const isAnchor = ({ data, keys }: SliceWithKeys): boolean => keys.some(({ pivot }) => pivot !== null) || WRITTEN.test(data?.trim() ?? "");

/**
 * Where an anchor is in each frame, in pixels of the canvas, or null where it is not. A person moves the slice in the
 * editor, frame by frame. A script can only place it once, so an agent writes the other frames in the data of the slice,
 * as in "1:12,20 5:13,20". In both, a position holds until the next one.
 */
export function anchorPositions(slice: SliceWithKeys, frames: number): Array<Point | null> {
  const text = slice.data?.trim() ?? "", written = WRITTEN.test(text);
  if (written && slice.keys.length > 1) {
    throw new Error(`The slice '${slice.name}' has positions in its data and others set by hand in the editor. Clear one of them, so that it is clear which ones count.`);
  }
  const marks = written
    ? text.split(/\s+/).map((mark) => { const [frameNumber, x, y] = mark.split(/[:,]/).map(Number); return { frameNumber, at: { x, y } as Point | null }; })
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
