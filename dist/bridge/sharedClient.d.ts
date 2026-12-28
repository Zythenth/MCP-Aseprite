import { EventEmitter } from "node:events";
import type { CommandDispatcher } from "./dispatcher.js";
import type { BridgeState } from "./state.js";
export interface SharedBridgeClientOptions {
    host: string;
    port: number;
    /** Replaces the token of the current user, for tests. */
    token?: string;
    handshakeTimeoutMs?: number;
}
export declare class SharedBridgeClient extends EventEmitter {
    private socket;
    private closing;
    private readonly dispatcher;
    private readonly state;
    private readonly host;
    private readonly port;
    private readonly token?;
    private readonly handshakeTimeoutMs;
    constructor(dispatcher: CommandDispatcher, state: BridgeState, options: SharedBridgeClientOptions);
    connect(): Promise<void>;
    /** The other side is not trusted yet, so its own words are never repeated here. */
    private explainRejection;
    private applyOwnerStatus;
    private deactivate;
    isConnected(): boolean;
    close(): Promise<void>;
}
//# sourceMappingURL=sharedClient.d.ts.map