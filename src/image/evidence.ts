import type { ImageBuffer } from "./png.js";
import type { PixelRegion } from "./spriteMap.js";

/** Longest side of one enlarged crop. Small enough to stay cheap, large enough to count pixels. */
const TARGET_SIDE = 224;
const MAX_SCALE = 16;
const MARGIN = 3;
/** A smaller crop shows a speck without saying where on the figure it is. */
const SMALLEST_SIDE = 24;
const GAP = 6;
const BACKDROP = [128, 128, 136, 255] as const;
const MARK = [255, 0, 200, 255] as const;

export interface EvidenceImage extends ImageBuffer {
  /** Canvas area shown in each panel. */
  crop: PixelRegion;
  scale: number;
  panels: number;
}

function cropAround(image: ImageBuffer, region: PixelRegion, smallestSide: number): PixelRegion {
  const along = (start: number, length: number, limit: number): readonly [number, number] => {
    if (start >= limit || start + length <= 0) return [0, 0];
    const margin = Math.max(MARGIN, Math.ceil((smallestSide - length) / 2));
    const from = Math.max(0, start - margin), to = Math.min(limit, start + length + margin);
    return [from, to - from];
  };
  const [x, width] = along(region.x, region.width, image.width), [y, height] = along(region.y, region.height, image.height);
  return { x, y, width, height };
}

/** Smallest box that holds every region. */
export function joinRegions(regions: readonly PixelRegion[]): PixelRegion {
  const x = Math.min(...regions.map((region) => region.x)), y = Math.min(...regions.map((region) => region.y));
  return {
    x, y,
    width: Math.max(...regions.map((region) => region.x + region.width)) - x,
    height: Math.max(...regions.map((region) => region.y + region.height)) - y,
  };
}

/**
 * Enlarges the same area of one or more frames, side by side on a neutral gray.
 * The panels that carry the finding get a colored frame outside the art, so no pixel is covered.
 */
export function composeEvidence(images: readonly ImageBuffer[], region: PixelRegion, markedPanels: readonly number[] = [0], smallestSide = SMALLEST_SIDE): EvidenceImage {
  if (images.length === 0) throw new Error("At least one image is required.");
  const [first] = images;
  if (images.some((image) => image.width !== first.width || image.height !== first.height)) throw new Error("All images must have identical dimensions.");
  const crop = cropAround(first, region, smallestSide);
  if (crop.width < 1 || crop.height < 1) throw new Error("The region is outside the image.");
  const scale = Math.max(1, Math.min(MAX_SCALE, Math.floor(TARGET_SIDE * Math.min(1, 3 / images.length) / Math.max(crop.width, crop.height))));
  const panelWidth = crop.width * scale, panelHeight = crop.height * scale;
  const width = images.length * panelWidth + (images.length + 1) * GAP, height = panelHeight + 2 * GAP;
  const data = new Uint8Array(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) data.set(BACKDROP, offset);
  images.forEach((image, panel) => {
    const left = GAP + panel * (panelWidth + GAP);
    if (markedPanels.includes(panel)) {
      for (let y = GAP - 2; y < GAP + panelHeight + 2; y++) for (let x = left - 2; x < left + panelWidth + 2; x++) {
        const inside = x >= left && x < left + panelWidth && y >= GAP && y < GAP + panelHeight;
        if (!inside) data.set(MARK, (y * width + x) * 4);
      }
    }
    for (let y = 0; y < panelHeight; y++) for (let x = 0; x < panelWidth; x++) {
      const source = ((crop.y + Math.floor(y / scale)) * image.width + crop.x + Math.floor(x / scale)) * 4;
      const alpha = image.data[source + 3] / 255;
      if (alpha === 0) continue;
      const target = ((GAP + y) * width + left + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        data[target + channel] = Math.round(image.data[source + channel] * alpha + BACKDROP[channel] * (1 - alpha));
      }
    }
  });
  return { width, height, data, crop, scale, panels: images.length };
}
