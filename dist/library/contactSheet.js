import { drawText, FONT_5X7, measureText } from "../image/rulers.js";
const COLUMNS = 4;
const THUMB = 96;
const LABEL = 16;
const BACKDROP = [136, 136, 144, 255];
export const SHEET_CAPACITY = 12;
/** Averages the pixels that share one place, so that a large image stays readable when small. Never enlarges. */
export function shrink(image, side) {
    const ratio = Math.max(image.width, image.height) / side;
    if (ratio <= 1)
        return image;
    const width = Math.max(1, Math.round(image.width / ratio)), height = Math.max(1, Math.round(image.height / ratio));
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const left = Math.floor(x * image.width / width), right = Math.max(left + 1, Math.floor((x + 1) * image.width / width));
            const top = Math.floor(y * image.height / height), bottom = Math.max(top + 1, Math.floor((y + 1) * image.height / height));
            const sum = [0, 0, 0, 0];
            for (let row = top; row < bottom; row++)
                for (let column = left; column < right; column++) {
                    const from = (row * image.width + column) * 4, alpha = image.data[from + 3];
                    for (let channel = 0; channel < 3; channel++)
                        sum[channel] += image.data[from + channel] * alpha;
                    sum[3] += alpha;
                }
            if (sum[3] === 0)
                continue;
            data.set([sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3], sum[3] / ((right - left) * (bottom - top))].map(Math.round), (y * width + x) * 4);
        }
    return { width, height, data };
}
/** Only the drawn part, or the whole image when nothing is drawn. */
function trimmed(image) {
    let left = image.width, right = -1, top = image.height, bottom = -1;
    for (let y = 0; y < image.height; y++)
        for (let x = 0; x < image.width; x++)
            if (image.data[(y * image.width + x) * 4 + 3] > 0) {
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
            }
    if (right < 0)
        return image;
    const width = right - left + 1, height = bottom - top + 1, data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++)
        data.set(image.data.subarray(((top + y) * image.width + left) * 4, ((top + y) * image.width + left + width) * 4), y * width * 4);
    return { width, height, data };
}
/** Puts an image in the middle of a box, in whole multiples when it grows. */
function place(target, source, left, top, side) {
    const image = shrink(source, side);
    const scale = Math.max(1, Math.floor(side / Math.max(image.width, image.height)));
    const x0 = left + Math.floor((side - image.width * scale) / 2), y0 = top + Math.floor((side - image.height * scale) / 2);
    for (let y = 0; y < image.height * scale; y++)
        for (let x = 0; x < image.width * scale; x++) {
            const from = (Math.floor(y / scale) * image.width + Math.floor(x / scale)) * 4, to = ((y0 + y) * target.width + x0 + x) * 4;
            const alpha = image.data[from + 3] / 255;
            for (let channel = 0; channel < 3; channel++)
                target.data[to + channel] = Math.round(image.data[from + channel] * alpha + target.data[to + channel] * (1 - alpha));
        }
}
function backdrop(width, height) {
    const data = new Uint8Array(width * height * 4);
    for (let offset = 0; offset < data.length; offset += 4)
        data.set(BACKDROP, offset);
    return { width, height, data };
}
/** Up to twelve small images in a grid, each under the number that the list gives it. */
export function composeContactSheet(entries) {
    const shown = entries.slice(0, SHEET_CAPACITY);
    const columns = Math.min(COLUMNS, Math.max(1, shown.length)), rows = Math.max(1, Math.ceil(shown.length / columns));
    const sheet = backdrop(columns * THUMB, rows * (THUMB + LABEL));
    shown.forEach(({ number, image }, index) => {
        const left = index % columns * THUMB, top = Math.floor(index / columns) * (THUMB + LABEL);
        for (let y = top; y < top + LABEL; y++)
            for (let x = left; x < left + THUMB; x++)
                sheet.data.set([32, 32, 40, 255], (y * sheet.width + x) * 4);
        const { width } = measureText(String(number), FONT_5X7);
        drawText(sheet.data, sheet.width, sheet.height, left + Math.floor((THUMB - width) / 2), top + 5, String(number), FONT_5X7, 255, 255, 255);
        place(sheet, trimmed(image), left, top + LABEL + 2, THUMB - 4);
    });
    return sheet;
}
/** One entry enlarged. Several frames go in a grid at the same scale. */
export function composeDetail(frames, side = 256) {
    const count = Math.min(frames.length, 16), columns = Math.ceil(Math.sqrt(count)), rows = Math.ceil(count / columns);
    const cell = Math.floor(side / columns);
    const sheet = backdrop(columns * cell, rows * cell);
    frames.slice(0, count).forEach((frame, index) => place(sheet, frame, index % columns * cell + 1, Math.floor(index / columns) * cell + 1, cell - 2));
    return sheet;
}
//# sourceMappingURL=contactSheet.js.map