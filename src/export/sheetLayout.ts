import { SHEET_LIMITS } from "../bridge/contracts/commands.js";

export interface SheetLayout { columns: number; rows: number; spacing: number; frameWidth: number; frameHeight: number; width: number; height: number }

/**
 * Where each frame goes in the sheet of a whole sprite. With tags of the same length, one after the other, each tag is
 * a row, as in 8 directions of one action. Otherwise the sheet is as square as it can be.
 */
export function layOutSheet(
  { width, height, frames, tags }: { width: number; height: number; frames: readonly unknown[]; tags: ReadonlyArray<{ from: number; to: number }> },
  { scale, spacing, columns }: { scale: number; spacing: number; columns?: number }
): SheetLayout {
  const frameWidth = width * scale, frameHeight = height * scale, count = frames.length;
  const across = (some: number): number => some * frameWidth + (some - 1) * spacing;
  const down = (some: number): number => Math.ceil(count / some) * (frameHeight + spacing) - spacing;
  const fits = (some: number): boolean => some <= SHEET_LIMITS.columns && across(some) <= SHEET_LIMITS.side && down(some) <= SHEET_LIMITS.side && across(some) * down(some) <= SHEET_LIMITS.pixels;
  const chosen = columns !== undefined ? Math.min(columns, count) : rowOfTags(tags, count, fits) ?? squarest(count, (some) => Math.max(across(some), down(some)));
  if (count > SHEET_LIMITS.frames) throw new Error(`One sheet holds up to ${SHEET_LIMITS.frames} frames, and the sprite has ${count}. Export it in parts, one sprite for each.`);
  if (!fits(chosen)) {
    throw new Error(`A sheet with ${chosen} column(s) would have ${across(chosen)}x${down(chosen)} pixels, and a sheet goes up to ${SHEET_LIMITS.columns} columns, ${SHEET_LIMITS.side} pixels on each side and ${SHEET_LIMITS.pixels} in all. ${columns === undefined ? "Use a smaller scale." : "Leave out 'columns' to have it chosen."}`);
  }
  return { columns: chosen, rows: Math.ceil(count / chosen), spacing, frameWidth, frameHeight, width: across(chosen), height: down(chosen) };
}

function rowOfTags(tags: ReadonlyArray<{ from: number; to: number }>, count: number, fits: (columns: number) => boolean): number | null {
  const sorted = [...tags].sort((left, right) => left.from - right.from), length = sorted.length ? sorted[0].to - sorted[0].from + 1 : 0;
  const regular = sorted.length > 1 && sorted.length * length === count && sorted.every(({ from, to }, index) => from === index * length + 1 && to === from + length - 1);
  return regular && fits(length) ? length : null;
}

function squarest(count: number, longest: (columns: number) => number): number {
  let best = 1;
  for (let columns = 2; columns <= Math.min(count, SHEET_LIMITS.columns); columns++) if (longest(columns) < longest(best)) best = columns;
  return best;
}

export const regionOf = (index: number, { columns, spacing, frameWidth, frameHeight }: SheetLayout): { x: number; y: number; width: number; height: number } => ({
  x: (index % columns) * (frameWidth + spacing), y: Math.floor(index / columns) * (frameHeight + spacing), width: frameWidth, height: frameHeight,
});
