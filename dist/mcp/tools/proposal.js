import { BridgeError, BridgeErrorCode } from "../../bridge/protocol.js";
import { composeFilmstrip } from "../../image/animation.js";
import { showImage } from "../../image/bridgeCanvas.js";
import { parseHexColor } from "../../image/pixelArt.js";
import { bridgeToolError } from "./common.js";
const SIDE = 256;
function draw(layers) {
    const height = layers[0].length, width = layers[0][0].length;
    const data = new Uint8Array(width * height * 4);
    for (const grid of layers) {
        grid.forEach((row, y) => row.forEach((color, x) => {
            const { r: red, g: green, b: blue, a: alpha } = parseHexColor(color);
            if (alpha === 0)
                return;
            const at = (y * width + x) * 4, under = data[at + 3] * (255 - alpha) / 255, total = alpha + under;
            [red, green, blue].forEach((value, channel) => { data[at + channel] = Math.round((value * alpha + data[at + channel] * under) / total); });
            data[at + 3] = Math.round(total);
        }));
    }
    return { width, height, data };
}
/**
 * While the sprite is painted in steps, a tool that generates whole frames shows what it would do and
 * leaves the painting to who looks at it. Any other error is told as it is.
 */
export function proposalOr(error, frames, instead) {
    if (!(error instanceof BridgeError) || error.code !== BridgeErrorCode.NOT_IN_STEPS || frames.length === 0)
        return bridgeToolError(error);
    const strip = composeFilmstrip(frames.map(({ layers }) => draw(layers)), Math.min(8, frames.length), 1);
    const { pngBase64 } = showImage(strip, Math.max(1, Math.floor(SIDE / Math.max(strip.height, strip.width / Math.min(8, frames.length)))));
    return { content: [
            { type: "image", data: pngBase64, mimeType: "image/png" },
            { type: "text", text: JSON.stringify({
                    success: false, code: BridgeErrorCode.NOT_IN_STEPS, proposal: frames.map(({ frameNumber }) => ({ frameNumber })),
                    message: `Nothing was painted: this sprite is painted in steps, and this picture is only a proposal of the frames. ${instead} Use the picture as a reference, not as a result: the shapes in it were moved by a rule, and nobody looked at them.`,
                }, null, 2) },
        ] };
}
//# sourceMappingURL=proposal.js.map