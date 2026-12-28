/**
 * src/bridge/accessRules.ts
 * What a connection may do, checked by the daemon before a command reaches the editor.
 * Each MCP server states its own rules when it connects, and ASEPRITE_DAEMON_ALLOWED_PATHS and
 * ASEPRITE_DAEMON_READ_ONLY limit every program, whatever it states.
 */
import { BridgeError } from "./protocol.js";
export interface AccessRules {
    readOnly: boolean;
    /** Real paths of the folders where files may be read and written. */
    folders: string[];
}
/** What a connection may state. It is only read together with the proof of the token. */
export declare const MAX_ACCESS_FOLDERS = 1000;
export declare const MAX_ACCESS_LENGTH: number;
/** Rules of this MCP server, from its own configuration. */
export declare function ownAccessRules(readOnly: boolean): AccessRules;
/** Rules of this computer, for every connection. Null folders mean that each connection states its own. */
export declare function daemonAccessRules(env?: NodeJS.ProcessEnv): {
    readOnly: boolean;
    folders: string[] | null;
};
/** Reads what a connection stated. Without a statement it may not touch files. */
export declare function parseAccessRules(value: unknown): AccessRules | null;
export declare function combineAccessRules(stated: AccessRules, daemon: {
    readOnly: boolean;
    folders: string[] | null;
}): AccessRules;
/** Why these rules refuse a command, or null when they allow it. */
export declare function refuseCommand(command: string, params: Record<string, unknown>, rules: AccessRules): BridgeError | null;
//# sourceMappingURL=accessRules.d.ts.map