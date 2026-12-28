import { launchBridgeDaemon } from "./daemonLauncher.js";
import type { CommandDispatcher } from "./dispatcher.js";
import type { BridgeState } from "./state.js";
/**
 * Keeps this process joined to the persistent daemon. The daemon is started when there is none and
 * outlives conversations, so Aseprite keeps one stable socket while MCP clients come and go.
 */
export declare class DaemonConnection {
    private readonly dispatcher;
    private readonly state;
    private readonly options;
    private peer;
    private retryTimer;
    private joining;
    private closed;
    private launchedAt;
    private launchProblem;
    /** Only once: two servers with different code would go on replacing each other. */
    private askedToRetire;
    private readonly clientId;
    constructor(dispatcher: CommandDispatcher, state: BridgeState, options: {
        host: string;
        port: number;
        token?: string;
        launch?: typeof launchBridgeDaemon;
    });
    start(): Promise<void>;
    close(): Promise<void>;
    private isOutdated;
    private retry;
}
//# sourceMappingURL=connection.d.ts.map