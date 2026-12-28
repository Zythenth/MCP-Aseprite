import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Toolset } from "../config.js";
/** Replaces the list that the library gives with a shorter one of the same tools. */
export declare function publishBriefly(server: McpServer, brief: boolean): void;
/** Whoever asks for a tool that exists and is off hears how the user turns it on, and not that it does not exist. */
export declare function explainWhatIsOff(server: McpServer, off: ReadonlyMap<string, Toolset | null>): void;
//# sourceMappingURL=publishedTools.d.ts.map