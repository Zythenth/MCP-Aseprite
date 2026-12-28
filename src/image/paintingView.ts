import { decodeBridgeCanvas, showImage, type BridgeCanvasPayload } from "./bridgeCanvas.js";
import { ERASED_COLOR, colorName, differenceOf, neutralBackground, onBackground, silhouetteOf } from "./looks.js";
import { withLabel } from "./pictureLabel.js";
import { decodePngBase64Sync, encodeRgbaToPngBase64, type ImageBuffer } from "./png.js";

interface Bounds { x: number; y: number; width: number; height: number }

/** Side of the pictures, in pixels. Models pay for them by area, and this is enough to tell one pixel from the next. */
const WHOLE_SIDE = 256;
const PART_SIDE = 192;
const LARGEST_SCALE = 16;
/** Pixels of the drawing shown around the part that changed. */
const MARGIN = 2;
const SMALLEST_PART = 12;

const scaleFor = (width: number, height: number, side: number): number => Math.max(1, Math.min(LARGEST_SCALE, Math.floor(side / Math.max(width, height))));

/** From where to where, of `length`, so that all of the change is seen with some of what is around it. */
function around(start: number, size: number, length: number): [number, number] {
  const wanted = Math.min(length, Math.max(SMALLEST_PART, size + 2 * MARGIN));
  const from = Math.max(0, Math.min(length - wanted, start - Math.floor((wanted - size) / 2)));
  return [from, wanted];
}

function cut(image: ImageBuffer, x: number, y: number, width: number, height: number): ImageBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * image.width + x) * 4;
    data.set(image.data.subarray(from, from + width * 4), row * width * 4);
  }
  return { width, height, data };
}

/** One pixel for each `by` x `by` of them, with their average color: a line stays there, only fainter. The image has no transparency. */
function reduced(image: ImageBuffer, by: number): ImageBuffer {
  const width = Math.ceil(image.width / by), height = Math.ceil(image.height / by);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0, 0];
      const right = Math.min(image.width, (x + 1) * by), bottom = Math.min(image.height, (y + 1) * by);
      for (let row = y * by; row < bottom; row++) {
        for (let at = (row * image.width + x * by) * 4, end = (row * image.width + right) * 4; at < end; at += 4) {
          for (let channel = 0; channel < 4; channel++) sum[channel] += image.data[at + channel];
        }
      }
      const count = (right - x * by) * (bottom - y * by);
      sum.forEach((value, channel) => { data[(y * width + x) * 4 + channel] = Math.round(value / count); });
    }
  }
  return { width, height, data };
}

export interface MoreViews {
  silhouette?: boolean;
  /** The drawing as it was, to show what is different. */
  before?: ImageBuffer;
  /** Written under the picture of the whole. */
  label?: string;
}

/** The whole drawing, and from close the part that changed, unless that is nearly all of it. */
export function paintingView(canvas: BridgeCanvasPayload | ImageBuffer, changed?: Bounds, { silhouette, before, label }: MoreViews = {}): { images: any[]; view: object } {
  const image = "data" in canvas ? canvas : decodeBridgeCanvas(canvas);
  const background = neutralBackground(image), shown = onBackground(image, background);
  const images: any[] = [];
  const picture = (from: ImageBuffer, side: number, small = false): { scale: number } => {
    // The whole of a large drawing is only to find one's way, when the part that matters is shown from close.
    const by = small ? Math.ceil(Math.max(from.width, from.height) / side) : 1;
    const { pngBase64, scale } = by > 1 ? showImage(reduced(from, by), 1) : showImage(from, scaleFor(from.width, from.height, side));
    images.push({ type: "image" as const, data: pngBase64, mimeType: "image/png" });
    return { scale: by > 1 ? Number((1 / by).toFixed(3)) : scale };
  };
  const place = (box: Bounds) => [...around(box.x, box.width, image.width), ...around(box.y, box.height, image.height)] as const;
  const isSmall = (box: Bounds): boolean => {
    const [, width, , height] = place(box);
    return width * height <= (image.width * image.height) / 2;
  };
  /** From close, or null when that would be nearly the whole drawing. */
  const part = (from: ImageBuffer, box: Bounds) => {
    const [x, width, y, height] = place(box);
    if (!isSmall(box)) return null;
    return { x, y, width, height, ...picture(cut(from, x, y, width, height), PART_SIDE) };
  };

  // In the order of the pictures.
  const view: Record<string, unknown> = { background: colorName(background) };
  const isPart = changed !== undefined && changed.width > 0 && changed.height > 0 && isSmall(changed);
  view.whole = picture(shown, WHOLE_SIDE, isPart);
  if (label) {
    const { data, width, height } = withLabel(decodePngBase64Sync(images[0].data), label);
    images[0].data = encodeRgbaToPngBase64(data, width, height).base64;
  }
  const close = isPart ? part(shown, changed) : null;
  if (close) view.changedPart = close;
  if (silhouette) view.silhouette = picture(silhouetteOf(image), PART_SIDE, isPart);
  if (before && (before.width !== image.width || before.height !== image.height)) {
    view.difference = { canvasWas: { width: before.width, height: before.height }, note: "The canvas has another size now, so there is nothing to compare pixel by pixel." };
  } else if (before) {
    const difference = differenceOf(before, image, background);
    view.difference = difference
      ? { pixels: difference.pixels, erased: ERASED_COLOR, ...(part(difference.image, difference.bounds) ?? picture(difference.image, PART_SIDE, isPart)) }
      : { pixels: 0 };
  }
  return { images, view };
}
