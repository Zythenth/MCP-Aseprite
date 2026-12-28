/**
 * src/mcp/toolClasses.ts
 * What each tool does to the work of the user. Registering a tool that is not here fails, so a
 * new one cannot escape the read-only mode or the live painting guard.
 */
export type ToolClass = "read" | "context" | "paint" | "fill" | "composite" | "structure" | "history" | "document" | "file" | "control";
export declare const TOOL_NAMES: readonly string[];
export declare function toolClass(name: string): ToolClass;
export declare function isReadOnlyTool(name: string): boolean;
/** Whether a tool leaves the open sprite alone, although it writes something. */
export declare const isAboutNoSprite: (name: string) => boolean;
/** Whether a tool changes or saves the sprite that the client has been working on. */
export declare function toolNeedsDocument(name: string): boolean;
//# sourceMappingURL=toolClasses.d.ts.map