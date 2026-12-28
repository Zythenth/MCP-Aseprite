import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Toolset } from "../config.js";
import type { DocumentSession } from "./documentSession.js";
import type { LivePaintingState } from "./livePaintingState.js";
export interface ToolRegistrationPolicy {
    readOnly: boolean;
    toolsets: ReadonlySet<Toolset>;
}
/**
 * The single place where tools are registered. Every tool needs a class, and gets a strict
 * schema, the former parameter names, the read-only filter, the live painting guard and the
 * sprite it is for.
 */
export declare function createPolicyToolRegistrar(server: McpServer, readOnly: boolean, livePainting: LivePaintingState, documents: DocumentSession): McpServer;
//# sourceMappingURL=toolPolicy.d.ts.map