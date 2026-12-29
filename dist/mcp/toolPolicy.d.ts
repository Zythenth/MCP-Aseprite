import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Toolset } from "../config.js";
import type { DocumentSession } from "./documentSession.js";
import type { DocumentWork } from "./documentWork.js";
import type { LessonsInUse } from "./lessonsInUse.js";
export interface ToolRegistrationPolicy {
    readOnly: boolean;
    toolsets: ReadonlySet<Toolset>;
}
/**
 * The single place where tools are registered. Every tool needs a class, a description of itself
 * and of each parameter, and gets hints for the client, a strict
 * schema, the former parameter names, the read-only filter, the live painting guard and the
 * sprite it is for.
 */
export declare function createPolicyToolRegistrar(server: McpServer, { readOnly, offers }: {
    readOnly: boolean;
    offers?: (name: string) => boolean;
}, work: DocumentWork, documents: DocumentSession, lessons?: LessonsInUse): McpServer;
//# sourceMappingURL=toolPolicy.d.ts.map