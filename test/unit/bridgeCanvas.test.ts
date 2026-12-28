import { describe, expect, it } from "vitest";
import { bridgeCanvasPngBase64, bridgePreviewPngBase64, decodeBridgeCanvas, showImage } from "../../src/image/bridgeCanvas.js";
import { decodePngBase64Sync, encodeRgbaToPngBase64 } from "../../src/image/png.js";

describe("bridge canvas image conversion", () => {
  it("converts an in-memory RGBA bridge response into an exact PNG", () => {
    const rgba = Uint8Array.from([
      255, 0, 0, 255,
      0, 128, 255, 64,
    ]);
    const payload = {
      width: 2,
      height: 1,
      pngBase64: "",
      rgbaBase64: Buffer.from(rgba).toString("base64"),
    };

    expect(Array.from(decodeBridgeCanvas(payload).data)).toEqual(Array.from(rgba));
    const png = decodePngBase64Sync(bridgeCanvasPngBase64(payload));
    expect({ width: png.width, height: png.height, data: Array.from(png.data) }).toEqual({
      width: 2,
      height: 1,
      data: Array.from(rgba),
    });
  });

  it("rejects malformed or incorrectly sized RGBA responses", () => {
    expect(() => decodeBridgeCanvas({ width: 1, height: 1, rgbaBase64: "%%%=" })).toThrow(/Invalid RGBA base64/i);
    expect(() => decodeBridgeCanvas({
      width: 2,
      height: 1,
      rgbaBase64: Buffer.from([1, 2, 3, 4]).toString("base64"),
    })).toThrow(/expected 8 bytes.*received 4/i);
  });

  it("keeps compatibility with a valid legacy PNG response", () => {
    const pngBase64 = encodeRgbaToPngBase64(Uint8Array.from([1, 2, 3, 255]), 1, 1).base64;
    expect(Array.from(decodeBridgeCanvas({ width: 1, height: 1, pngBase64 }).data)).toEqual([1, 2, 3, 255]);
  });

  it("encodes nested in-memory mutation previews without a temporary PNG", () => {
    const result = bridgePreviewPngBase64({
      preview: {
        width: 1,
        height: 1,
        rgbaBase64: Buffer.from([12, 34, 56, 255]).toString("base64"),
      },
    });
    expect(result).toBeTypeOf("string");
    expect(Array.from(decodePngBase64Sync(result!).data)).toEqual([12, 34, 56, 255]);
  });

  it("reads pictures of any size, and refuses text with anything that is not base64", () => {
    const rgba = Buffer.alloc(1700 * 1700 * 4, 7);
    const text = rgba.toString("base64");
    expect(decodeBridgeCanvas({ width: 1700, height: 1700, rgbaBase64: text }).data.length).toBe(rgba.length);
    for (const wrong of ["*", "-", "=", " "]) {
      expect(() => decodeBridgeCanvas({ width: 1700, height: 1700, rgbaBase64: `${text.slice(0, 100)}${wrong}${text.slice(101)}` }), wrong).toThrow(/Invalid RGBA base64/);
    }
  });

  it("shows as much as fits, and says when it is less than asked for", () => {
    const flat = (width: number, height: number) => ({ width, height, data: new Uint8Array(width * height * 4) });
    expect(showImage(flat(16, 16), 8)).toMatchObject({ width: 128, scale: 8 });
    expect(showImage(flat(16, 16), 8)).not.toHaveProperty("warning");
    expect(showImage(flat(512, 512), 32)).toMatchObject({ width: 2048, scale: 4, warning: expect.stringContaining("4x instead of 32x") });
    expect(showImage(flat(4096, 1024), 1)).toMatchObject({ width: 4096, height: 1024, scale: 1 });
    expect(showImage(flat(4096, 2048), 1)).toMatchObject({ width: 2048, height: 1024, scale: 0.5 });
    const noise = flat(2000, 2000);
    let seed = 7;
    for (let index = 0; index < noise.data.length; index++) noise.data[index] = (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16;
    expect(showImage(noise, 1).pngBase64.length).toBeLessThanOrEqual(5 * 1024 * 1024);
  });
});
