import { randomUUID } from "node:crypto";
import { contractOf } from "./contracts/commands.js";
import { BridgeError, BridgeErrorCode } from "./protocol.js";
/** After these it is not known whether the editor did it. */
function isUncertain(error) {
    if (!(error instanceof BridgeError))
        return false;
    return error.code === BridgeErrorCode.TIMEOUT || (error.code === BridgeErrorCode.DISCONNECTED && error.details?.sent !== false);
}
const QUESTION_MS = 5_000;
const PAUSE_MS = 250;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cancelled = () => new BridgeError("Nothing was done: the request was cancelled.", BridgeErrorCode.CANCELLED);
/**
 * Sends a command that changes something, so that its answer always says what happened. The editor
 * keeps the result of each operation for a while and never does the same one twice, so when no answer
 * comes, because of the time or of the connection, it is asked again instead of guessing.
 */
export async function runOperation(dispatcher, command, params, timeoutMs, extras = {}, { signal, patienceMs = 20_000 } = {}) {
    if (signal?.aborted)
        throw cancelled();
    if (contractOf(command)?.access === "read")
        return dispatcher.send(command, params, timeoutMs, extras);
    const operation = randomUUID();
    const sentAt = Date.now();
    const cancel = () => { void dispatcher.send("cancel_operation", { operation }).catch(() => undefined); };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
        return await dispatcher.send(command, params, timeoutMs, { ...extras, operation });
    }
    catch (error) {
        if (!isUncertain(error))
            throw error;
        return await askWhatHappened(dispatcher, command, operation, sentAt, error, Date.now() + patienceMs);
    }
    finally {
        signal?.removeEventListener("abort", cancel);
    }
}
async function askWhatHappened(dispatcher, command, operation, sentAt, reason, until) {
    let painting;
    while (Date.now() < until) {
        let answer = null;
        try {
            if (dispatcher.isConnected())
                answer = await dispatcher.send("get_operation", { operation }, QUESTION_MS);
        }
        catch (error) {
            if (!isUncertain(error) && !(error instanceof BridgeError && error.code === BridgeErrorCode.DISCONNECTED))
                throw error;
        }
        if (answer?.status === "done")
            return answer.result;
        if (answer?.status === "failed")
            throw new BridgeError(answer.error.message, answer.error.code, answer.error.details);
        if (answer?.status === "cancelled")
            throw cancelled();
        if (answer?.status === "unknown") {
            if (answer.startedAt * 1000 > sentAt) {
                throw new BridgeError(`Aseprite was started again in the middle of '${command}'. What it had not saved is gone: look at what is open before going on.`, BridgeErrorCode.DISCONNECTED);
            }
            // Commands arrive in order, so this one will not come later.
            throw new BridgeError(`Nothing was done: '${command}' did not reach Aseprite${reason.code === BridgeErrorCode.TIMEOUT ? ` in time. ${reason.message}` : ", because the connection to it was lost. It is back now."}`, reason.code);
        }
        if (answer)
            painting = answer.painting;
        await pause(PAUSE_MS);
    }
    if (painting) {
        throw new BridgeError(`The painting did not end yet: ${painting.painted} of ${painting.total} pixels${painting.paused ? ", and the user paused it in Aseprite" : ""}. `
            + `Do not repeat it. Ask get_operation with operationId '${operation}' later.`, BridgeErrorCode.PAINTING, { operationId: operation, ...painting });
    }
    throw new BridgeError(`It is not known yet whether '${command}' was done: Aseprite does not answer. It may be busy, or have a window open that waits for a click. `
        + `Do not repeat it. When Aseprite answers again, ask get_operation with operationId '${operation}'.`, BridgeErrorCode.OPERATION_UNKNOWN, { operationId: operation });
}
//# sourceMappingURL=operations.js.map