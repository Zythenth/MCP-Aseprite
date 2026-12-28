import type { ConnectionIssue } from "./protocol.js";
export declare function daemonLogPath(): string;
/**
 * Starts a daemon that outlives this process. It works from the user folder, so that it does not
 * hold the project folder of the first conversation. `onEnd` is told when it ends right away.
 */
export declare function launchBridgeDaemon(onEnd: (problem: ConnectionIssue) => void): void;
//# sourceMappingURL=daemonLauncher.d.ts.map