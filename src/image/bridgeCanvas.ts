import {
  BufferSizeMismatchError,
  ImagePipelineError,
  InvalidDimensionError,
  decodePngBase64Sync,
  encodeRgbaToPngBase64,
  type ImageBuffer,
} from "./png.js";
import { MAX_SHOWN_PIXELS, fittingScale, resizeNearestNeighbor, scaleNearestNeighbor } from "./scaling.js";

export interface BridgeCanvasPayload {
  width: number;
  height: number;
  pngBase64?: string;
  rgbaBase64?: string;
}

export interface BridgePreviewPayload {
  preview?: BridgeCanvasPayload;
  width?: number;
  height?: number;
  pngBase64?: string;
  rgbaBase64?: string;
}

function decodeBase64Strict(value: string): Buffer {
  // A pattern for the whole text runs out of stack in large pictures. Decoding skips what is not
  // base64, so a text with anything else gives fewer bytes than its length says.
  const clean = value.trim();
  const data = Buffer.from(clean, "base64");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  if (clean.length === 0 || clean.length % 4 !== 0 || data.length !== (clean.length / 4) * 3 - padding || /[-_]/.test(clean)) {
    throw new ImagePipelineError("Invalid RGBA base64 data returned from Aseprite bridge.");
  }
  return data;
}

export function decodeBridgeCanvas(payload: BridgeCanvasPayload): ImageBuffer {
  if (typeof payload.rgbaBase64 === "string" && payload.rgbaBase64.trim().length > 0) {
    const { width, height } = payload;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
      throw new InvalidDimensionError(width, height);
    }
    const rgba = decodeBase64Strict(payload.rgbaBase64);
    const expected = width * height * 4;
    if (!Number.isSafeInteger(expected) || rgba.length !== expected) {
      throw new BufferSizeMismatchError(expected, rgba.length);
    }
    return {
      width,
      height,
      data: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    };
  }

  if (typeof payload.pngBase64 === "string" && payload.pngBase64.trim().length > 0) {
    return decodePngBase64Sync(payload.pngBase64);
  }

  throw new ImagePipelineError("Aseprite bridge returned neither RGBA data nor PNG data for the canvas.");
}

export interface ShownImage {
  pngBase64: string;
  width: number;
  height: number;
  /** Below 1 when even the picture itself is too large to show. */
  scale: number;
  /** When it is not the scale that was asked for. */
  warning?: string;
}

/** What models take for one picture. */
const MAX_SHOWN_BYTES = 5 * 1024 * 1024;

/** The picture for the client, as large as asked for or as large as fits. */
export function showImage(image: ImageBuffer, scale: number): ShownImage {
  const wanted = Math.max(1, Math.floor(scale));
  const describe = (used: number, reduction: number) => (used === wanted ? {} : {
    warning: `Shown at ${reduction > 1 ? `1/${reduction}` : `${used}x`} instead of ${wanted}x, which would be too large. Ask for a region to see it closer.`,
  });
  let reduction = Math.ceil(Math.sqrt((image.width * image.height) / MAX_SHOWN_PIXELS));
  let enlarged = reduction > 1 ? 1 : fittingScale(image.width, image.height, wanted);
  for (;;) {
    const shown = reduction > 1
      ? resizeNearestNeighbor(image.data, image.width, image.height, Math.ceil(image.width / reduction), Math.ceil(image.height / reduction))
      : enlarged > 1 ? scaleNearestNeighbor(image.data, image.width, image.height, enlarged) : image;
    const pngBase64 = encodeRgbaToPngBase64(shown.data, shown.width, shown.height).base64;
    const used = reduction > 1 ? 1 / reduction : enlarged;
    if (pngBase64.length <= MAX_SHOWN_BYTES) return { pngBase64, width: shown.width, height: shown.height, scale: used, ...describe(used, reduction) };
    if (enlarged > 1) enlarged = Math.floor(enlarged / 2);
    else reduction++;
  }
}

export function bridgeCanvasPngBase64(payload: BridgeCanvasPayload): string {
  if (
    typeof payload.pngBase64 === "string" &&
    payload.pngBase64.trim().length > 0 &&
    !(typeof payload.rgbaBase64 === "string" && payload.rgbaBase64.trim().length > 0)
  ) {
    const image = decodePngBase64Sync(payload.pngBase64);
    const fits = image.width * image.height <= MAX_SHOWN_PIXELS && payload.pngBase64.length <= MAX_SHOWN_BYTES;
    return fits ? payload.pngBase64 : showImage(image, 1).pngBase64;
  }
  return showImage(decodeBridgeCanvas(payload), 1).pngBase64;
}

export function bridgePreviewPngBase64(payload: BridgePreviewPayload): string | undefined {
  const preview = payload.preview ?? payload;
  const hasImage =
    (typeof preview.pngBase64 === "string" && preview.pngBase64.trim().length > 0) ||
    (typeof preview.rgbaBase64 === "string" && preview.rgbaBase64.trim().length > 0);
  if (!hasImage) return undefined;
  return bridgeCanvasPngBase64(preview as BridgeCanvasPayload);
}
