/**
 * src/mcp/toolClasses.ts
 * What each tool does to the work of the user. Registering a tool that is not here fails, so a
 * new one cannot escape the read-only mode or the live painting guard.
 */
export type ToolClass = "read" | "context" | "paint" | "fill" | "composite" | "structure" | "history" | "document" | "file" | "control";
export declare const TOOL_NAMES: readonly string[];
export declare function toolClass(name: string): ToolClass;
/**
 * What a client gets unless the user asks for more: enough to draw, animate, check and save. Of the tools
 * that do nearly the same, only the one to prefer is here.
 */
export declare const STANDARD_TOOLS: ReadonlySet<string>;
/** They exist only when the user configures a library or a project profile, and then come with the standard ones. */
export declare const STANDARD_PROJECT_TOOLS: ReadonlySet<string>;
export type ToolHints = {
    readOnlyHint: true;
} | {
    destructiveHint: boolean;
};
/** What a client may tell the user before it runs a tool. A tool that only reads has nothing to destroy, and the library and the reviews only add: they never write over what is there. */
export declare function toolHints(name: string): ToolHints;
export declare function isReadOnlyTool(name: string): boolean;
/** Whether a tool leaves the open sprite alone, although it writes something. */
export declare const isAboutNoSprite: (name: string) => boolean;
/** Whether a tool changes or saves the sprite that the client has been working on. */
export declare function toolNeedsDocument(name: string): boolean;
//# sourceMappingURL=toolClasses.d.ts.map