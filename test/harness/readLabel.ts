import { decodePngBase64Sync } from "../../src/image/png.js";
import { LABEL_HEIGHT } from "../../src/image/pictureLabel.js";
import { FONT_5X7 } from "../../src/image/rulers.js";

/** Reads the number under a picture, as who looks at it does. Undefined when there is none. */
export function readLabel(pngBase64: string): string | undefined {
  const { width, height, data } = decodePngBase64Sync(pngBase64), scale = LABEL_HEIGHT / 8, top = height - LABEL_HEIGHT;
  const isLit = (x: number, y: number) => x * scale + 1 < width && top >= 0 && data[((top + y * scale + 1) * width + x * scale + 1) * 4] === 255;
  let label = "";
  for (let left = 1; ; left += FONT_5X7.charWidth + FONT_5X7.spacing) {
    const rows = Array.from({ length: 7 }, (_, y) => Array.from({ length: 5 }, (_, x) => isLit(left + x, y + 1) ? 1 : 0).reduce<number>((row, bit) => row * 2 + bit, 0));
    const digit = Object.entries(FONT_5X7.glyphs).find(([character, glyph]) => /\d/.test(character) && glyph.every((row, y) => row === rows[y]))?.[0];
    if (digit === undefined) return label || undefined;
    label += digit;
  }
}
