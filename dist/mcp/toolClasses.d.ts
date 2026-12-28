/**
 * src/mcp/toolClasses.ts
 * What each tool does to the work of the user. Registering a tool that is not here fails, so a
 * new one cannot escape the read-only mode or the live painting guard.
 */
export type ToolClass = "read" | "context" | "paint" | "fill" | "composite" | "structure" | "history" | "document" | "file" | "control";
export declare function toolClass(name: string): ToolClass;
export declare function isReadOnlyTool(name: string): boolean;
//# sourceMappingURL=toolClasses.d.ts.map