import { rgbToLab, type LabColor } from "./color.js";
import type { ImageBuffer } from "./png.js";

export interface PixelRegion { x: number; y: number; width: number; height: number }

export interface ColorEntry {
  /** Packed RGBA, used as the identity of the color. */
  id: number;
  r: number;
  g: number;
  b: number;
  a: number;
  lab: LabColor;
  chroma: number;
  count: number;
}

export interface PixelGroup { pixels: number[]; region: PixelRegion }

const EDGES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/**
 * Read-only view of one image with the measurements that the still and temporal rules share.
 * Pixels are addressed by index (y * width + x).
 */
export class SpriteMap {
  public readonly width: number;
  public readonly height: number;
  public readonly ids: Uint32Array;
  public readonly colors = new Map<number, ColorEntry>();
  /** Number of visible pixels. */
  public readonly area: number;

  public constructor(image: ImageBuffer) {
    this.width = image.width;
    this.height = image.height;
    this.ids = new Uint32Array(image.width * image.height);
    let area = 0;
    for (let index = 0; index < this.ids.length; index++) {
      const offset = index * 4;
      const a = image.data[offset + 3];
      // Every invisible pixel is the same nothing, whatever color hides behind it.
      if (a === 0) continue;
      area++;
      const r = image.data[offset], g = image.data[offset + 1], b = image.data[offset + 2];
      const id = (r << 24 | g << 16 | b << 8 | a) >>> 0;
      this.ids[index] = id;
      const known = this.colors.get(id);
      if (known) known.count++;
      else {
        const lab = rgbToLab({ r, g, b, a });
        this.colors.set(id, { id, r, g, b, a, lab, chroma: Math.hypot(lab.a, lab.b), count: 1 });
      }
    }
    this.area = area;
  }

  public x(index: number): number { return index % this.width; }
  public y(index: number): number { return Math.floor(index / this.width); }
  public solid(index: number): boolean { return this.ids[index] !== 0; }
  public color(index: number): ColorEntry | undefined { return this.colors.get(this.ids[index]); }
  public lightness(index: number): number { return this.color(index)?.lab.l ?? 0; }

  private collect(index: number, steps: ReadonlyArray<readonly [number, number]>): number[] {
    const x = this.x(index), y = this.y(index);
    const result: number[] = [];
    for (const [dx, dy] of steps) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < this.width && ny < this.height) result.push(ny * this.width + nx);
    }
    return result;
  }

  public visible(): number[] {
    const result: number[] = [];
    for (let index = 0; index < this.ids.length; index++) if (this.ids[index] !== 0) result.push(index);
    return result;
  }

  /** Neighbors that share an edge and are inside the canvas. */
  public edges(index: number): number[] { return this.collect(index, EDGES); }
  /** Neighbors that share an edge or a corner and are inside the canvas. */
  public around(index: number): number[] { return this.collect(index, AROUND); }

  /** Visible pixels next to transparency. A shape cropped by the canvas has no rim on that side. */
  public rim(): number[] {
    const result: number[] = [];
    for (let index = 0; index < this.ids.length; index++) {
      if (this.solid(index) && this.edges(index).some((near) => !this.solid(near))) result.push(index);
    }
    return result;
  }

  public regionOf(pixels: Iterable<number>): PixelRegion {
    let left = this.width, top = this.height, right = -1, bottom = -1;
    for (const index of pixels) {
      const x = this.x(index), y = this.y(index);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  }

  /** Splits pixels into groups whose members are at most `reach` pixels apart. */
  public group(pixels: Iterable<number>, reach = 1): PixelGroup[] {
    const pending = new Set(pixels);
    const groups: PixelGroup[] = [];
    for (const start of [...pending].sort((a, b) => a - b)) {
      if (!pending.delete(start)) continue;
      const members = [start];
      for (let cursor = 0; cursor < members.length; cursor++) {
        const x = this.x(members[cursor]), y = this.y(members[cursor]);
        for (let ny = Math.max(0, y - reach); ny <= Math.min(this.height - 1, y + reach); ny++) {
          for (let nx = Math.max(0, x - reach); nx <= Math.min(this.width - 1, x + reach); nx++) {
            const near = ny * this.width + nx;
            if (pending.delete(near)) members.push(near);
          }
        }
      }
      members.sort((a, b) => a - b);
      groups.push({ pixels: members, region: this.regionOf(members) });
    }
    return groups;
  }

  /** Connected shapes, the largest first. */
  public shapes(accept: (index: number) => boolean = () => true): PixelGroup[] {
    const pending = Uint8Array.from(this.ids, (id, index) => id !== 0 && accept(index) ? 1 : 0);
    const shapes: PixelGroup[] = [];
    for (let start = 0; start < pending.length; start++) {
      if (pending[start] === 0) continue;
      pending[start] = 0;
      const pixels = [start];
      for (let cursor = 0; cursor < pixels.length; cursor++) {
        const x = pixels[cursor] % this.width, y = (pixels[cursor] - x) / this.width;
        for (let ny = Math.max(0, y - 1); ny <= Math.min(this.height - 1, y + 1); ny++) for (let nx = Math.max(0, x - 1); nx <= Math.min(this.width - 1, x + 1); nx++) {
          const near = ny * this.width + nx;
          if (pending[near] === 1) { pending[near] = 0; pixels.push(near); }
        }
      }
      shapes.push({ pixels, region: this.regionOf(pixels) });
    }
    return shapes.sort((a, b) => b.pixels.length - a.pixels.length);
  }
}

/** Colors that read as light being given off, not as a material: very bright, or bright and vivid. */
export function looksEmissive(color: ColorEntry): boolean {
  return color.lab.l >= 88 || color.lab.l >= 60 && color.chroma >= 45;
}

export interface OutlineStyle {
  /** Dominant outline color. */
  ink: number;
  /** Share of the rim painted with it. */
  coverage: number;
}

/** Finds the dark line drawn around the figure, or null when the art has no outline. */
export function findOutline(map: SpriteMap, rim = map.rim(), thin = 0.75): OutlineStyle | null {
  if (rim.length < 8) return null;
  const counts = new Map<number, number>();
  for (const index of rim) counts.set(map.ids[index], (counts.get(map.ids[index]) ?? 0) + 1);
  const [ink, count] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const coverage = count / rim.length;
  const inkColor = map.colors.get(ink)!;
  let light = 0, inside = 0;
  for (const color of map.colors.values()) if (color.id !== ink) { light += color.lab.l * color.count; inside += color.count; }
  // One flat color has a rim but no outline, and a light border is not a drawn line.
  if (inside === 0 || coverage < 0.65 || inkColor.lab.l + 8 > light / inside) return null;
  // The same dark color may also fill clothes or armor. An outline is one pixel wide almost everywhere.
  const onRim = new Set(rim);
  let line = 0;
  for (let index = 0; index < map.ids.length; index++) {
    if (map.ids[index] !== ink) continue;
    const x = map.x(index), y = map.y(index);
    const other = (dx: number, dy: number): boolean =>
      x + dx < 0 || y + dy < 0 || x + dx >= map.width || y + dy >= map.height || map.ids[(y + dy) * map.width + x + dx] !== ink;
    if (onRim.has(index) || other(1, 0) && other(-1, 0) || other(0, 1) && other(0, -1)) line++;
  }
  return line / inkColor.count >= thin ? { ink, coverage } : null;
}
