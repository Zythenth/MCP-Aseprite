/**
 * src/bridge/dispatcher.ts
 * Correlated JSON-RPC command envelope dispatcher with request IDs and timeouts.
 */
import { WebSocket } from "ws";
import { EventEmitter } from "node:events";
import { logger } from "../logger.js";
import { BridgeErrorCode, BridgeError, DEFAULT_COMMAND_TIMEOUT_MS, isBridgeResponseMessage, isBridgeEventMessage, } from "./protocol.js";
import { checkCommandParams, checkCommandResult } from "./contracts/validate.js";
import { MAX_BRIDGE_PAYLOAD_BYTES, MAX_PENDING_COMMANDS } from "../config.js";
export class CommandDispatcher extends EventEmitter {
    activeSocket = null;
    pending = new Map();
    counter = 0;
    maxPendingCommands;
    maxPayloadBytes;
    constructor(options = {}) {
        super();
        this.maxPendingCommands = options.maxPendingCommands ?? MAX_PENDING_COMMANDS;
        this.maxPayloadBytes = options.maxPayloadBytes ?? MAX_BRIDGE_PAYLOAD_BYTES;
    }
    setActiveSocket(socket) {
        this.activeSocket = socket;
    }
    isConnected() {
        return this.activeSocket !== null && this.activeSocket.readyState === WebSocket.OPEN;
    }
    generateId() {
        const ts = Date.now();
        const count = ++this.counter;
        const rnd = Math.random().toString(36).substring(2, 7);
        return `req_${ts}_${count}_${rnd}`;
    }
    async send(command, params = {}, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS, { access, document, client } = {}) {
        if (!this.isConnected()) {
            throw new BridgeError("Aseprite is not connected. aseprite_status says why, and what to do.", BridgeErrorCode.DISCONNECTED);
        }
        const problems = checkCommandParams(command, params);
        if (problems.length > 0) {
            this.emit("command_refused", { command, problems });
            throw new BridgeError(`Invalid parameters for '${command}': ${problems.join("; ")}`, BridgeErrorCode.INVALID_PARAMS, { problems });
        }
        if (this.pending.size >= this.maxPendingCommands) {
            throw new BridgeError(`Maximum pending bridge requests reached (${this.maxPendingCommands})`, BridgeErrorCode.INVALID_PARAMS, { pendingCount: this.pending.size, maxPending: this.maxPendingCommands });
        }
        const id = this.generateId();
        const requestMessage = { id, command, params, timeoutMs, access, document, client };
        const serialized = JSON.stringify(requestMessage);
        const payloadBytes = Buffer.byteLength(serialized, "utf-8");
        if (payloadBytes > this.maxPayloadBytes) {
            throw new BridgeError(`Request payload exceeds maximum allowed size (${payloadBytes} bytes > ${this.maxPayloadBytes} bytes)`, BridgeErrorCode.INVALID_PARAMS, { byteLength: payloadBytes, maxPayloadBytes: this.maxPayloadBytes });
        }
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                const timeoutError = new BridgeError(`Command '${command}' timed out after ${timeoutMs}ms. Aseprite may be busy, or have a window open that waits for a click. The command may still run: look at the sprite before trying again.`, BridgeErrorCode.TIMEOUT);
                logger.warn(`Command timeout`, { id, command, timeoutMs });
                reject(timeoutError);
            }, timeoutMs);
            const deferred = {
                id,
                command,
                resolve,
                reject,
                timer,
                sentAt: Date.now(),
                timeoutMs,
            };
            this.pending.set(id, deferred);
            this.activeSocket.send(serialized, (err) => {
                if (err) {
                    clearTimeout(timer);
                    this.pending.delete(id);
                    logger.error(`Failed to send command '${command}' over WebSocket: ${err.message}`);
                    reject(new BridgeError(`Socket transmission error: ${err.message}`, BridgeErrorCode.EXECUTION_ERROR));
                }
            });
        });
    }
    /** Tells the editor something that needs no answer. */
    notify(event, data) {
        if (this.isConnected())
            this.activeSocket.send(JSON.stringify({ event, data }));
    }
    handleIncomingMessage(raw) {
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            logger.warn(`Received non-JSON message over bridge WebSocket: ${raw.slice(0, 150)}`);
            return;
        }
        if (isBridgeResponseMessage(parsed)) {
            this.handleResponse(parsed);
            return;
        }
        if (isBridgeEventMessage(parsed)) {
            this.handleEvent(parsed);
            return;
        }
        logger.warn(`Unrecognized envelope received over bridge WebSocket`, { preview: raw.slice(0, 150) });
    }
    handleResponse(msg) {
        const deferred = this.pending.get(msg.id);
        if (!deferred) {
            logger.warn(`Received response for unknown or already timed-out request ID: ${msg.id}`);
            return;
        }
        clearTimeout(deferred.timer);
        this.pending.delete(msg.id);
        const elapsed = Date.now() - deferred.sentAt;
        logger.debug(`Command '${deferred.command}' completed in ${elapsed}ms`, { id: msg.id, success: msg.success });
        if (msg.success) {
            const problems = checkCommandResult(deferred.command, msg.result);
            if (problems.length > 0) {
                logger.warn(`Bridge answer for '${deferred.command}' does not match its contract`, { problems });
                this.emit("contract_violation", { command: deferred.command, problems });
            }
            deferred.resolve(msg.result);
        }
        else {
            const errCode = msg.error?.code || BridgeErrorCode.EXECUTION_ERROR;
            const errMsg = msg.error?.message || `Bridge command '${deferred.command}' failed`;
            deferred.reject(new BridgeError(errMsg, errCode, msg.error?.details));
        }
    }
    handleEvent(msg) {
        const eventName = msg.event;
        const eventData = msg.data || msg.params || {};
        logger.debug(`Bridge unsolicited event: ${eventName}`, eventData);
        if (eventName !== "error" || this.listenerCount("error") > 0) {
            this.emit(eventName, eventData);
        }
        else {
            logger.warn(`Bridge unsolicited error event received without error listener:`, eventData);
        }
        this.emit("bridge_event", { event: eventName, data: eventData });
    }
    clearActiveSocket(reason) {
        this.activeSocket = null;
        const count = this.pending.size;
        if (count > 0) {
            logger.warn(`Aborting ${count} pending bridge commands due to disconnect: ${reason}`);
            for (const req of this.pending.values()) {
                clearTimeout(req.timer);
                req.reject(new BridgeError(`It is not known whether '${req.command}' was done: ${reason}. Look at the sprite before doing it again.`, BridgeErrorCode.DISCONNECTED));
            }
            this.pending.clear();
        }
    }
    getPendingCount() {
        return this.pending.size;
    }
}
//# sourceMappingURL=dispatcher.js.map