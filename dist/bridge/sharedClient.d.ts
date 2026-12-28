import { EventEmitter } from "node:events";
import { type AccessRules } from "./accessRules.js";
import type { CommandDispatcher } from "./dispatcher.js";
import type { BridgeState } from "./state.js";
export interface SharedBridgeClientOptions {
    host: string;
    port: number;
    /** Replaces the token of the current user, for tests. */
    token?: string;
    handshakeTimeoutMs?: number;
    /** Rules that the daemon must enforce on this connection. By default, the configured ones. */
    access?: AccessRules;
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
    private readonly access?;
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