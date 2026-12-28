/**
 * src/bridge/token.ts
 * Access token shared by the Aseprite extension, the daemon and the MCP servers of one user.
 * It lives in a file that only this user can read, unless ASEPRITE_BRIDGE_TOKEN replaces it.
 */
/** The Lua bridge builds the same path; change both together. */
export declare function bridgeTokenPath(): string;
/** Current token, read again on every call so that a new one is used without a restart. */
export declare function readBridgeToken(): string | undefined;
/** Current token. The first program to need it creates the file. */
export declare function ensureBridgeToken(): string;
/** Replaces the token file. Connections that are already open stay open. */
export declare function rotateBridgeToken(): void;
//# sourceMappingURL=token.d.ts.map