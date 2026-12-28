import { decodeBridgeCanvas, showImage, type BridgeCanvasPayload } from "./bridgeCanvas.js";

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

/** The whole drawing, and from close the part that changed, unless that is nearly all of it. */
export function paintingView(canvas: BridgeCanvasPayload, changed?: Bounds): { images: any[]; view: object } {
  const image = decodeBridgeCanvas(canvas);
  const picture = (from: { width: number; height: number; data: Uint8Array }, side: number) => {
    const shown = showImage(from, scaleFor(from.width, from.height, side));
    return { image: { type: "image" as const, data: shown.pngBase64, mimeType: "image/png" }, scale: shown.scale };
  };
  const whole = picture(image, WHOLE_SIDE);
  if (!changed || changed.width < 1 || changed.height < 1) return { images: [whole.image], view: { whole: { scale: whole.scale } } };

  const [x, width] = around(changed.x, changed.width, image.width);
  const [y, height] = around(changed.y, changed.height, image.height);
  if (width * height > (image.width * image.height) / 2) return { images: [whole.image], view: { whole: { scale: whole.scale } } };
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * image.width + x) * 4;
    data.set(image.data.subarray(from, from + width * 4), row * width * 4);
  }
  const part = picture({ width, height, data }, PART_SIDE);
  return { images: [whole.image, part.image], view: { whole: { scale: whole.scale }, changedPart: { x, y, width, height, scale: part.scale } } };
}
