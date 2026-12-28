import { Canvas, CLEAR, hexOf, seeded, type Region, type Rgba } from "./canvas.js";

/** Ways to spoil a correct drawing. Each one returns a new image. */

export function speckled(source: Canvas, area: Region, colors: readonly Rgba[], count: number, seed: number): { image: Canvas; region: Region } {
  const image = source.clone();
  const random = seeded(seed);
  const taken: Array<[number, number]> = [];
  for (let attempt = 0; attempt < 4000 && taken.length < count; attempt++) {
    const x = area.x + Math.floor(random() * area.width);
    const y = area.y + Math.floor(random() * area.height);
    if (!source.solid(x, y) || taken.some(([a, b]) => Math.abs(a - x) <= 1 && Math.abs(b - y) <= 1)) continue;
    image.set(x, y, colors[taken.length % colors.length]);
    taken.push([x, y]);
  }
  if (taken.length < count) throw new Error("There is no room for the requested speckles.");
  const xs = taken.map(([x]) => x), ys = taken.map(([, y]) => y);
  return {
    image,
    region: { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs) + 1, height: Math.max(...ys) - Math.min(...ys) + 1 },
  };
}

/** Removes outline pixels, either to transparency or to the color right behind them. */
export function chipped(source: Canvas, points: ReadonlyArray<readonly [number, number]>, fill: Rgba = CLEAR): Canvas {
  const image = source.clone();
  for (const [x, y] of points) {
    if (!source.solid(x, y)) throw new Error(`There is no outline at ${x},${y}.`);
    image.set(x, y, fill);
  }
  return image;
}

/** Average of two poses, the way a video cross-fade would build an in-between. */
export function crossFade(left: Canvas, right: Canvas, mix = 0.5): Canvas {
  const image = new Canvas(left.width, left.height);
  for (let y = 0; y < left.height; y++) for (let x = 0; x < left.width; x++) {
    const a = left.get(x, y), b = right.get(x, y);
    const alpha = a[3] * (1 - mix) + b[3] * mix;
    if (alpha === 0) continue;
    const channel = (index: number): number => Math.round((a[index] * a[3] * (1 - mix) + b[index] * b[3] * mix) / alpha);
    image.set(x, y, [channel(0), channel(1), channel(2), Math.round(alpha)]);
  }
  return image;
}

/** Every solid pixel in both poses, which doubles limbs. */
export function doubleImage(left: Canvas, right: Canvas): Canvas { return left.clone().over(right); }

export function punched(source: Canvas, holes: ReadonlyArray<readonly [number, number]>): Canvas {
  const image = source.clone();
  for (const [x, y] of holes) {
    if (!source.solid(x, y)) throw new Error(`There is nothing to punch at ${x},${y}.`);
    image.set(x, y, CLEAR);
  }
  return image;
}

/** Slides one horizontal band sideways, as when a limb is cut from the body. */
export function torn(source: Canvas, fromY: number, toY: number, offset: number): Canvas {
  const image = source.clone().erase({ x: 0, y: fromY, width: source.width, height: toY - fromY });
  for (let y = fromY; y < toY; y++) for (let x = 0; x < source.width; x++) if (source.solid(x, y)) image.set(x + offset, y, source.get(x, y));
  return image;
}

export function usedColors(...images: Canvas[]): string[] {
  const colors = new Set<string>();
  for (const image of images) for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) if (image.solid(x, y)) colors.add(hexOf(image.get(x, y)));
  return [...colors].sort();
}

/** Shades a figure by distance to its border instead of by a light direction. */
export function pillowShaded(source: Canvas, tones: readonly Rgba[], thickness: number, keep: (color: Rgba) => boolean): Canvas {
  let pending = new Set<number>();
  for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) if (source.solid(x, y) && !keep(source.get(x, y))) pending.add(y * source.width + x);
  const image = source.clone();
  for (let level = 0; pending.size > 0; level++) {
    const tone = tones[Math.min(tones.length - 1, Math.floor(level / thickness))];
    const next = new Set<number>();
    for (const index of pending) {
      const exposed = [1, -1, source.width, -source.width].some((step) => !pending.has(index + step));
      if (exposed) image.set(index % source.width, Math.floor(index / source.width), tone);
      else next.add(index);
    }
    pending = next;
  }
  return image;
}

/** Repeats a tile so its seams can be drawn on purpose. */
export function pattern(width: number, height: number, colorAt: (x: number, y: number) => Rgba): Canvas {
  return new Canvas(width, height).rect(0, 0, width, height, colorAt);
}
