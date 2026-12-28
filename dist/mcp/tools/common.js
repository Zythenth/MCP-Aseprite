import { BridgeError, BridgeErrorCode } from "../../bridge/protocol.js";
import { bridgePreviewPngBase64 } from "../../image/bridgeCanvas.js";
import { FileWriteError } from "../../security/safeWrite.js";
export function bridgeToolResult(result, stateTracker, returnPreview = false) {
    if (typeof result?.revision === "number")
        stateTracker.setRevision(result.revision);
    const content = [];
    const previewPng = returnPreview ? bridgePreviewPngBase64(result ?? {}) : undefined;
    if (previewPng) {
        content.push({ type: "image", data: previewPng, mimeType: "image/png" });
    }
    const textResult = result && typeof result === "object"
        ? { ...result, pngBase64: undefined, rgbaBase64: undefined, preview: undefined }
        : result;
    content.push({ type: "text", text: JSON.stringify(textResult, null, 2) });
    return { content };
}
export function bridgeToolError(error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = error instanceof FileWriteError || (error instanceof BridgeError && error.code !== BridgeErrorCode.EXECUTION_ERROR)
        ? error.code : undefined;
    const details = error instanceof BridgeError ? error.details : undefined;
    return {
        content: [{ type: "text", text: JSON.stringify({ success: false, code, error: message, details }, null, 2) }],
        isError: true,
    };
}
export function confirmationError(operation) {
    return {
        content: [{
                type: "text",
                text: JSON.stringify({ success: false, error: `${operation} requires confirm: true` }, null, 2),
            }],
        isError: true,
    };
}
export function requireBridgeCapability(state, capability) {
    if (!state.getCapabilities()[capability]) {
        throw new Error(`The connected Aseprite bridge does not advertise '${capability}'. Reinstall the bundled Lua bridge.`);
    }
}
//# sourceMappingURL=common.js.map