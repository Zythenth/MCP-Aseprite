import { EventEmitter } from "node:events";
import { type ConnectionIssue } from "./protocol.js";
import { type BuildInfo } from "./build.js";
import { type AccessRules } from "./accessRules.js";
import type { CommandDispatcher } from "./dispatcher.js";
import type { BridgeState } from "./state.js";
export interface SharedBridgeClientOptions {
    /** Who comes back with the same one is the same conversation, and keeps the undo of what it did. */
    clientId?: string;
    host: string;
    port: number;
    /** Replaces the token of the current user, for tests. */
    token?: string;
    handshakeTimeoutMs?: number;
    /** Rules that the daemon must enforce on this connection. By default, the configured ones. */
    access?: AccessRules;
}
/** Why a connection to the daemon failed. The other side is not trusted, so its own words are never repeated here. */
export declare class ConnectionProblem extends Error implements ConnectionIssue {
    readonly code: string;
    constructor(code: string, message: string);
}
export declare function newClientId(): string;
export declare class SharedBridgeClient extends EventEmitter {
    private socket;
    private closing;
    private daemon;
    private readonly clientId;
    private readonly dispatcher;
    private readonly state;
    private readonly host;
    private readonly port;
    private readonly token?;
    private readonly handshakeTimeoutMs;
    private readonly access?;
    constructor(dispatcher: CommandDispatcher, state: BridgeState, options: SharedBridgeClientOptions);
    connect(): Promise<void>;
    private otherPort;
    private explainRejection;
    private applyOwnerStatus;
    private deactivate;
    /** Which code the daemon runs, or null when it is from before daemons told it. */
    getDaemon(): BuildInfo | null;
    /** Asks the daemon to end, after the commands that are running, so that another one can take its place. */
    retireDaemon(): void;
    isConnected(): boolean;
    close(): Promise<void>;
}
//# sourceMappingURL=sharedClient.d.ts.map