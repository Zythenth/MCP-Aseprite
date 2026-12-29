import type { Point, SliceWithKeys } from "./anchors.js";

export interface Box extends Point { width: number; height: number }
/** How far from each side of the region the middle of the nine slices starts. */
export interface Margins { left: number; top: number; right: number; bottom: number }

/** A named piece of the canvas, such as a button or a panel, and where it is in each frame. */
export interface RegionTrack { name: string; places: ReadonlyArray<{ box: Box; margins: Margins | null } | null> }

/** Slices that a person or an agent divided in nine, so that a game may stretch only the middle. */
export const isNineSlice = ({ keys }: SliceWithKeys): boolean => keys.some(({ center }) => !!center);

/** Where a slice is in each frame, in pixels of the canvas. In the editor, a place holds until the next one. */
export function regionPlaces({ name, keys }: SliceWithKeys, frames: number, canvas: { width: number; height: number }): RegionTrack {
  const marks = [...keys].sort((left, right) => left.frameNumber - right.frameNumber);
  let next = 0, now: RegionTrack["places"][number] = null;
  const places = Array.from({ length: frames }, (_, index) => {
    while (next < marks.length && marks[next].frameNumber <= index + 1) {
      const { bounds, center } = marks[next++];
      // Without a size, the slice was removed from there on.
      if (bounds.width < 1 || bounds.height < 1) { now = null; continue; }
      if (bounds.x < 0 || bounds.y < 0 || bounds.x + bounds.width > canvas.width || bounds.y + bounds.height > canvas.height) {
        throw new Error(`The slice '${name}' goes out of the canvas in frame ${marks[next - 1].frameNumber}, and what is out would not be in the file.`);
      }
      const margins = center && { left: center.x, top: center.y, right: bounds.width - center.x - center.width, bottom: bounds.height - center.y - center.height };
      if (margins && Object.values(margins).some((margin) => margin < 0)) throw new Error(`The middle of the slice '${name}' goes out of it in frame ${marks[next - 1].frameNumber}.`);
      now = { box: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, margins: margins ?? null };
    }
    return now;
  });
  return { name, places };
}
