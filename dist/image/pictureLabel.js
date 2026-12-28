import { FONT_5X7, drawText, measureText } from "./rulers.js";
const SCALE = 3, MARGIN = 1;
/** Height of the strip, in pixels. With it, a picture with 256 pixels of side costs a model the same. */
export const LABEL_HEIGHT = (FONT_5X7.charHeight + MARGIN) * SCALE;
/** The picture, with a number written in white on a black strip under it. */
export function withLabel(image, label) {
    const text = measureText(label, FONT_5X7);
    const small = { width: text.width + 2 * MARGIN, height: LABEL_HEIGHT / SCALE };
    const strip = new Uint8Array(small.width * small.height * 4);
    drawText(strip, small.width, small.height, MARGIN, MARGIN, label, FONT_5X7, 255, 255, 255);
    const width = Math.max(image.width, small.width * SCALE), height = image.height + LABEL_HEIGHT;
    const data = new Uint8Array(width * height * 4);
    for (let at = 3; at < data.length; at += 4)
        data[at] = 255;
    for (let y = 0; y < image.height; y++)
        data.set(image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4), y * width * 4);
    for (let y = 0; y < LABEL_HEIGHT; y++) {
        for (let x = 0; x < small.width * SCALE; x++) {
            const from = (Math.floor(y / SCALE) * small.width + Math.floor(x / SCALE)) * 4;
            data.fill(strip[from], ((image.height + y) * width + x) * 4, ((image.height + y) * width + x) * 4 + 3);
        }
    }
    return { width, height, data };
}
//# sourceMappingURL=pictureLabel.js.map