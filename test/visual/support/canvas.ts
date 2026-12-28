import type { ImageBuffer } from "../../../src/image/png.js";

export type Rgba = readonly [number, number, number, number];
export interface Region { x: number; y: number; width: number; height: number }
type Fill = Rgba | ((x: number, y: number) => Rgba);

export const CLEAR: Rgba = [0, 0, 0, 0];
const FOUR = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

export function rgb(hex: string, alpha = 255): Rgba {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [value >> 16 & 255, value >> 8 & 255, value & 255, alpha];
}

export function hexOf(color: Rgba): string {
  return `#${[...color].map((part) => part.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

export function sameColor(left: Rgba, right: Rgba): boolean {
  return left.every((part, index) => part === right[index]);
}

/** Small drawing surface for the fictional sprites used by the visual cases. */
export class Canvas implements ImageBuffer {
  public readonly data: Uint8Array;

  public constructor(public readonly width: number, public readonly height: number, data?: Uint8Array) {
    this.data = data ? new Uint8Array(data) : new Uint8Array(width * height * 4);
  }

  public static from(image: ImageBuffer): Canvas {
    return new Canvas(image.width, image.height, image.data);
  }

  public clone(): Canvas { return Canvas.from(this); }

  public contains(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  public get(x: number, y: number): Rgba {
    if (!this.contains(x, y)) return CLEAR;
    const offset = (y * this.width + x) * 4;
    return [this.data[offset], this.data[offset + 1], this.data[offset + 2], this.data[offset + 3]];
  }

  public solid(x: number, y: number): boolean { return this.get(x, y)[3] > 0; }

  public set(x: number, y: number, color: Rgba): this {
    if (this.contains(x, y)) this.data.set(color, (y * this.width + x) * 4);
    return this;
  }

  private paint(x: number, y: number, fill: Fill): void {
    this.set(x, y, typeof fill === "function" ? fill(x, y) : fill);
  }

  public rect(x: number, y: number, width: number, height: number, fill: Fill): this {
    for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) this.paint(column, row, fill);
    return this;
  }

  public ellipse(centerX: number, centerY: number, radiusX: number, radiusY: number, fill: Fill): this {
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
      if (((x - centerX) / radiusX) ** 2 + ((y - centerY) / radiusY) ** 2 < 1) this.paint(x, y, fill);
    }
    return this;
  }

  /** Thick line made of square stamps, so limbs keep hard pixel edges. */
  public limb(fromX: number, fromY: number, toX: number, toY: number, thickness: number, fill: Fill): this {
    const steps = Math.max(Math.abs(toX - fromX), Math.abs(toY - fromY), 1);
    const lead = Math.floor((thickness - 1) / 2);
    for (let step = 0; step <= steps; step++) {
      const x = Math.round(fromX + (toX - fromX) * step / steps);
      const y = Math.round(fromY + (toY - fromY) * step / steps);
      this.rect(x - lead, y - lead, thickness, thickness, fill);
    }
    return this;
  }

  /** Draws a text map; "." is transparent and every other sign is looked up in the legend. */
  public stamp(rows: readonly string[], legend: Readonly<Record<string, Rgba>>, x = 0, y = 0, mirrored = false): this {
    rows.forEach((row, rowIndex) => [...row].forEach((sign, column) => {
      if (sign === ".") return;
      const color = legend[sign];
      if (!color) throw new Error(`The legend has no color for '${sign}'.`);
      this.set(x + (mirrored ? row.length - 1 - column : column), y + rowIndex, color);
    }));
    return this;
  }

  public over(image: ImageBuffer, offsetX = 0, offsetY = 0): this {
    const source = Canvas.from(image);
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      if (source.solid(x, y)) this.set(x + offsetX, y + offsetY, source.get(x, y));
    }
    return this;
  }

  public shifted(offsetX: number, offsetY: number): Canvas {
    return new Canvas(this.width, this.height).over(this, offsetX, offsetY);
  }

  /** Solid pixels that touch transparency by an edge, clockwise order not guaranteed. */
  public rim(): Array<{ x: number; y: number }> {
    const result: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
      if (this.solid(x, y) && FOUR.some(([dx, dy]) => this.contains(x + dx, y + dy) && !this.solid(x + dx, y + dy))) result.push({ x, y });
    }
    return result;
  }

  /** Adds a one-pixel outline around the drawing. */
  public outlined(color: Rgba): Canvas {
    const result = this.clone();
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
      if (!this.solid(x, y) && FOUR.some(([dx, dy]) => this.solid(x + dx, y + dy))) result.set(x, y, color);
    }
    return result;
  }

  public replace(from: Rgba, to: Rgba, region?: Region): this {
    const area = region ?? { x: 0, y: 0, width: this.width, height: this.height };
    for (let y = area.y; y < area.y + area.height; y++) for (let x = area.x; x < area.x + area.width; x++) {
      if (sameColor(this.get(x, y), from)) this.set(x, y, to);
    }
    return this;
  }

  public mapSolid(transform: (color: Rgba, x: number, y: number) => Rgba): Canvas {
    const result = this.clone();
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
      if (this.solid(x, y)) result.set(x, y, transform(this.get(x, y), x, y));
    }
    return result;
  }

  public erase(region: Region): this {
    return this.rect(region.x, region.y, region.width, region.height, CLEAR);
  }

  /** Nearest-neighbor resize that keeps the feet on the same ground line. */
  public resizedFigure(scaleX: number, scaleY: number): Canvas {
    const bounds = this.bounds();
    const result = new Canvas(this.width, this.height);
    if (!bounds) return result;
    const width = Math.max(1, Math.round(bounds.width * scaleX));
    const height = Math.max(1, Math.round(bounds.height * scaleY));
    const left = Math.round(bounds.x + (bounds.width - width) / 2);
    const top = bounds.y + bounds.height - height;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const color = this.get(bounds.x + Math.floor(x * bounds.width / width), bounds.y + Math.floor(y * bounds.height / height));
      if (color[3] > 0) result.set(left + x, top + y, color);
    }
    return result;
  }

  public bounds(): Region | null {
    let left = this.width, top = this.height, right = -1, bottom = -1;
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) if (this.solid(x, y)) {
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  }
}

export function regionAround(points: ReadonlyArray<{ x: number; y: number }>): Region {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x + 1, height: Math.max(...ys) - y + 1 };
}

/** Deterministic pseudo-random numbers, so every run builds the same images. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = state + 0x6d2b79f5 >>> 0;
    let value = Math.imul(state ^ state >>> 15, state | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}
