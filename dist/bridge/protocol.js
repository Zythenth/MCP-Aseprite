/**
 * src/bridge/protocol.ts
 * Wire protocol interfaces, envelopes, error codes, and payload contracts
 * for communication between Node.js MCP Server and Aseprite Bridge (Lua / Mock).
 */
export const DEFAULT_BRIDGE_PORT = 32123;
export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
export const BRIDGE_PROTOCOL_VERSION = "2.0.0";
export const SHARED_BRIDGE_PROTOCOL_VERSION = "2.0.0";
export function isBridgeProtocolCompatible(version) {
    if (typeof version !== "string")
        return false;
    const candidate = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
    const current = /^(\d+)\.(\d+)\.(\d+)$/.exec(BRIDGE_PROTOCOL_VERSION);
    return candidate !== null && current !== null && candidate[1] === current[1];
}
export var BridgeErrorCode;
(function (BridgeErrorCode) {
    BridgeErrorCode["NO_ACTIVE_SPRITE"] = "NO_ACTIVE_SPRITE";
    BridgeErrorCode["INVALID_PARAMS"] = "INVALID_PARAMS";
    BridgeErrorCode["OUT_OF_BOUNDS"] = "OUT_OF_BOUNDS";
    BridgeErrorCode["LOCKED_LAYER"] = "LOCKED_LAYER";
    BridgeErrorCode["INVALID_LAYER"] = "INVALID_LAYER";
    BridgeErrorCode["INVALID_FRAME"] = "INVALID_FRAME";
    BridgeErrorCode["EXECUTION_ERROR"] = "EXECUTION_ERROR";
    BridgeErrorCode["TIMEOUT"] = "TIMEOUT";
    BridgeErrorCode["DISCONNECTED"] = "DISCONNECTED";
    BridgeErrorCode["UNKNOWN_COMMAND"] = "UNKNOWN_COMMAND";
    BridgeErrorCode["DOCUMENT_REQUIRED"] = "DOCUMENT_REQUIRED";
    BridgeErrorCode["DOCUMENT_NOT_ACTIVE"] = "DOCUMENT_NOT_ACTIVE";
    BridgeErrorCode["DOCUMENT_CLOSED"] = "DOCUMENT_CLOSED";
    BridgeErrorCode["REVISION_CHANGED"] = "REVISION_CHANGED";
    BridgeErrorCode["DOCUMENT_RESERVED"] = "DOCUMENT_RESERVED";
    BridgeErrorCode["EDITOR_WAITING"] = "EDITOR_WAITING";
    BridgeErrorCode["USER_DRAWING"] = "USER_DRAWING";
    /** Painting in steps: there is no authorization, or it does not count any more. */
    BridgeErrorCode["OBSERVE_FIRST"] = "OBSERVE_FIRST";
    /** The result of the last intervention was not evaluated yet. */
    BridgeErrorCode["EVALUATION_REQUIRED"] = "EVALUATION_REQUIRED";
    BridgeErrorCode["INTENTION_REQUIRED"] = "INTENTION_REQUIRED";
    BridgeErrorCode["INTERVENTION_TOO_LARGE"] = "INTERVENTION_TOO_LARGE";
    /** It paints whole frames at once. */
    BridgeErrorCode["NOT_IN_STEPS"] = "NOT_IN_STEPS";
    /** Another painting is being shown to the user. */
    BridgeErrorCode["PAINTING"] = "PAINTING";
    /** The user, or the client, stopped it. */
    BridgeErrorCode["PAINTING_STOPPED"] = "PAINTING_STOPPED";
    /** It was sent, and no answer says yet whether it was done. */
    BridgeErrorCode["OPERATION_UNKNOWN"] = "OPERATION_UNKNOWN";
    BridgeErrorCode["CANCELLED"] = "CANCELLED";
    BridgeErrorCode["IMAGE_TOO_LARGE"] = "IMAGE_TOO_LARGE";
    BridgeErrorCode["RESPONSE_TOO_LARGE"] = "RESPONSE_TOO_LARGE";
    BridgeErrorCode["NO_SELECTION"] = "NO_SELECTION";
    BridgeErrorCode["NOTHING_TO_UNDO"] = "NOTHING_TO_UNDO";
    BridgeErrorCode["NOTHING_TO_REDO"] = "NOTHING_TO_REDO";
    BridgeErrorCode["STEP_OF_OTHERS"] = "STEP_OF_OTHERS";
    BridgeErrorCode["STEP_FORGOTTEN"] = "STEP_FORGOTTEN";
    BridgeErrorCode["AMBIGUOUS_LAYER"] = "AMBIGUOUS_LAYER";
    BridgeErrorCode["READ_ONLY"] = "READ_ONLY";
    BridgeErrorCode["PATH_NOT_ALLOWED"] = "PATH_NOT_ALLOWED";
    BridgeErrorCode["CONFIRMATION_REQUIRED"] = "CONFIRMATION_REQUIRED";
    BridgeErrorCode["CANNOT_DELETE_LAST_LAYER"] = "CANNOT_DELETE_LAST_LAYER";
    BridgeErrorCode["CANNOT_DELETE_LAST_FRAME"] = "CANNOT_DELETE_LAST_FRAME";
})(BridgeErrorCode || (BridgeErrorCode = {}));
export function isBridgeResponseMessage(msg) {
    return (typeof msg === "object" &&
        msg !== null &&
        "id" in msg &&
        typeof msg.id === "string" &&
        "success" in msg &&
        typeof msg.success === "boolean");
}
function isDocumentRef(value) {
    if (typeof value !== "object" || value === null)
        return false;
    const { id, revision, layer, frame } = value;
    return typeof id === "string" && id.length <= 64 && (layer === undefined || typeof layer === "string")
        && [revision, frame].every((number) => number === undefined || Number.isSafeInteger(number));
}
export function isBridgeRequestMessage(msg) {
    if (typeof msg !== "object" || msg === null || Array.isArray(msg))
        return false;
    const request = msg;
    return (typeof request.id === "string" &&
        request.id.length >= 1 &&
        request.id.length <= 160 &&
        typeof request.command === "string" &&
        request.command.length >= 1 &&
        request.command.length <= 128 &&
        typeof request.params === "object" &&
        request.params !== null &&
        !Array.isArray(request.params) &&
        (request.timeoutMs === undefined ||
            (Number.isSafeInteger(request.timeoutMs) && request.timeoutMs > 0)) &&
        (request.operation === undefined || (typeof request.operation === "string" && /^[\w-]{8,64}$/.test(request.operation))) &&
        (request.document === undefined || isDocumentRef(request.document)));
}
export function isBridgeEventMessage(msg) {
    return (typeof msg === "object" &&
        msg !== null &&
        "event" in msg &&
        typeof msg.event === "string");
}
export class BridgeError extends Error {
    code;
    details;
    constructor(message, code = BridgeErrorCode.EXECUTION_ERROR, details) {
        super(message);
        this.name = "BridgeError";
        this.code = code;
        this.details = details;
        Object.setPrototypeOf(this, BridgeError.prototype);
    }
}
//# sourceMappingURL=protocol.js.map