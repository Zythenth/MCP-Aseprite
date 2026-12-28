import { Canvas, type Rgba } from "./canvas.js";

export interface Tweaks {
  /** Parts left out of this frame. */
  omit?: readonly string[];
  /** Extra offset for one part. */
  move?: Readonly<Record<string, readonly [number, number]>>;
  /** Color change for one part, applied before the outline. */
  recolor?: Readonly<Record<string, (color: Rgba) => Rgba>>;
  /** Size change for one part, around the middle of its base. */
  scale?: Readonly<Record<string, number>>;
  /** Extra offset for the whole figure. */
  shift?: readonly [number, number];
}

export interface Part {
  id: string;
  draw: (canvas: Canvas) => void;
  outline?: Rgba;
}

/** Draws the parts from back to front, each with its own outline. */
export function assemble(width: number, height: number, parts: readonly Part[], tweaks: Tweaks = {}): Canvas {
  const result = new Canvas(width, height);
  for (const part of parts) {
    if (tweaks.omit?.includes(part.id)) continue;
    let layer = new Canvas(width, height);
    part.draw(layer);
    const recolor = tweaks.recolor?.[part.id];
    if (recolor) layer = layer.mapSolid(recolor);
    const scale = tweaks.scale?.[part.id];
    if (scale) layer = layer.resizedFigure(scale, scale);
    if (part.outline) layer = layer.outlined(part.outline);
    const [dx, dy] = tweaks.move?.[part.id] ?? [0, 0];
    result.over(layer, dx, dy);
  }
  return tweaks.shift ? result.shifted(...tweaks.shift) : result;
}
