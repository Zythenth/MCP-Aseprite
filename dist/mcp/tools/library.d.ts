import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ApprovalWindow } from "../../approval/approvalWindow.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { LessonsInUse } from "../lessonsInUse.js";
import type { ReviewState } from "../reviewState.js";
/** The folder of the library comes from ASEPRITE_LIBRARY_ROOT. Without it, these tools are not offered. */
export declare function registerLibraryTools(server: McpServer, dispatcher: CommandDispatcher, window: ApprovalWindow, reviews?: ReviewState, inUse?: LessonsInUse, configuredRoot?: string | undefined): void;
//# sourceMappingURL=library.d.ts.map