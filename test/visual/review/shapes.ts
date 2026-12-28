import type { ImageBuffer } from "../../../src/image/png.js";
import { Canvas, regionAround, rgb, type Region, type Rgba } from "../support/canvas.js";

/** From light to dark. */
export type Ramp = readonly Rgba[];
export const ramp = (...hex: string[]): Ramp => hex.map((value) => rgb(value));
export const UP_LEFT = [-0.6, -0.8] as const;
export const UP_RIGHT = [0.6, -0.8] as const;
export const LEFT = [-1, 0] as const;
export const RIGHT = [1, 0] as const;
export const DOWN_RIGHT = [0.7, 0.7] as const;
export const DOWN_LEFT = [-0.7, 0.7] as const;
export const UP = [0, -1] as const;
export const DOWN = [0, 1] as const;
type Direction = readonly [number, number];

/** Which tone of the ramp a place gets, from 1 (faces the light) to -1 (away from it). */
const tone = (tones: Ramp, facing: number): Rgba => tones[Math.max(0, Math.min(tones.length - 1, Math.floor((1 - facing) / 2 * tones.length)))];

/** A rounded thing lit from one side. */
export function ball(canvas: Canvas, x: number, y: number, rx: number, ry: number, tones: Ramp, light: Direction): Canvas {
  return canvas.ellipse(x, y, rx, ry, (px, py) => tone(tones, ((px - x) / rx * light[0] + (py - y) / ry * light[1]) * 1.15));
}

/** An upright thing, such as a trunk or a leg, lit from one side and darker at the bottom. */
export function block(canvas: Canvas, x: number, y: number, width: number, height: number, tones: Ramp, light: Direction): Canvas {
  return canvas.rect(x, y, width, height, (px, py) =>
    tone(tones, ((px - x + 0.5) / width * 2 - 1) * light[0] + ((py - y + 0.5) / height * 2 - 1) * light[1]));
}

/** Cloth that opens downward, with the same light. */
export function skirt(canvas: Canvas, x: number, y: number, top: number, bottom: number, height: number, tones: Ramp, light: Direction): Canvas {
  for (let row = 0; row < height; row++) {
    const half = (top + (bottom - top) * row / Math.max(1, height - 1)) / 2;
    const from = Math.round(x - half), to = Math.round(x + half);
    canvas.rect(from, y + row, to - from, 1, (px) => tone(tones, ((px - x) / half * light[0] + (row / height * 2 - 1) * light[1]) * 1.1));
  }
  return canvas;
}

export const layer = (width: number, height: number, draw: (canvas: Canvas) => unknown, ink?: Rgba): Canvas => {
  const canvas = new Canvas(width, height);
  draw(canvas);
  return ink ? canvas.outlined(ink) : canvas;
};

/** Puts the layers one over the other, the first at the back. */
export const stack = (...layers: Canvas[]): Canvas => layers.slice(1).reduce((under, over) => under.over(over), layers[0].clone());

/** Mixes the near side of what is painted with the color of a light, less as it gets farther. */
export function glowOn(canvas: Canvas, at: readonly [number, number], color: Rgba, reach: number, keep: readonly Rgba[] = [], strength = 0.6): Canvas {
  return canvas.mapSolid((was, x, y) => {
    const distance = Math.hypot(x - at[0], y - at[1]);
    if (distance > reach || keep.some((other) => other.every((part, index) => part === was[index]))) return was;
    const share = strength * (distance < reach / 2 ? 1 : 0.55);
    return [0, 1, 2].map((part) => Math.round(was[part] * (1 - share) + color[part] * share)).concat(255) as unknown as Rgba;
  });
}

export type Aspect = "contact" | "light" | "volume";
export interface ReviewCase {
  id: string;
  aspect: Aspect;
  verdict: "defect" | "sound";
  image: ImageBuffer;
  /** Where the planted defect is. */
  region?: Region;
  /** Where the painter says that light comes from. */
  lights?: ReadonlyArray<{ x: number; y: number }>;
}

export class ReviewBook {
  public readonly cases: ReviewCase[] = [];
  public constructor(private readonly prefix: string) {}
  public bad(aspect: Aspect, name: string, image: ImageBuffer, region: Region, lights?: ReviewCase["lights"]): void { this.add({ id: `${this.prefix}/${aspect}/defect/${name}`, aspect, verdict: "defect", image, region, lights }); }
  public good(aspect: Aspect, name: string, image: ImageBuffer, lights?: ReviewCase["lights"]): void { this.add({ id: `${this.prefix}/${aspect}/sound/${name}`, aspect, verdict: "sound", image, lights }); }
  private add(entry: ReviewCase): void {
    if (this.cases.some(({ id }) => id === entry.id)) throw new Error(`Repeated case: ${entry.id}`);
    this.cases.push(entry);
  }
}
export const box = (x: number, y: number, width: number, height: number): Region => ({ x, y, width, height });
export { Canvas, regionAround, rgb, type Rgba };
