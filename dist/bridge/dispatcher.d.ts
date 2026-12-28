/**
 * src/bridge/dispatcher.ts
 * Correlated JSON-RPC command envelope dispatcher with request IDs and timeouts.
 */
import { WebSocket } from "ws";
import { EventEmitter } from "node:events";
import { type BridgeRequestMessage } from "./protocol.js";
export interface CommandDispatcherOptions {
    maxPendingCommands?: number;
    maxPayloadBytes?: number;
}
export declare class CommandDispatcher extends EventEmitter {
    private activeSocket;
    private pending;
    private counter;
    private readonly maxPendingCommands;
    private readonly maxPayloadBytes;
    constructor(options?: CommandDispatcherOptions);
    setActiveSocket(socket: WebSocket | null): void;
    isConnected(): boolean;
    generateId(): string;
    send<T = unknown>(command: string, params?: Record<string, unknown>, timeoutMs?: number, { access, document, client, operation }?: Pick<BridgeRequestMessage, "access" | "document" | "client" | "operation">): Promise<T>;
    /** Tells the editor something that needs no answer. */
    notify(event: string, data: Record<string, unknown>): void;
    handleIncomingMessage(raw: string): void;
    private handleResponse;
    private handleEvent;
    clearActiveSocket(reason: string): void;
    getPendingCount(): number;
}
//# sourceMappingURL=dispatcher.d.ts.map