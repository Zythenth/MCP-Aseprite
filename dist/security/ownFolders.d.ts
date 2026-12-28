export declare const OWNED_BY_SERVER = "this server keeps its own records there, such as what people were asked to approve. Save it somewhere else.";
/**
 * Whether a file is in a folder that this server keeps for itself: the token, the work in progress, and what people
 * were asked to approve and answered. No tool writes there, even when an allowed folder holds it. Expects a path without links.
 */
export declare function belongsToServer(file: string, env?: NodeJS.ProcessEnv): boolean;
//# sourceMappingURL=ownFolders.d.ts.map