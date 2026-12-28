import { createHash } from "node:crypto";
/** The pixels as a person sees them: the color under a fully transparent pixel does not count. */
export function visiblePixels(image) {
    const pixels = Buffer.from(image.data);
    for (let index = 0; index < pixels.length; index += 4)
        if (pixels[index + 3] === 0)
            pixels.fill(0, index, index + 3);
    return pixels;
}
export const hashPixels = (image) => createHash("sha256").update(`${image.width}x${image.height}\n`).update(visiblePixels(image)).digest("hex");
//# sourceMappingURL=pixelHash.js.map