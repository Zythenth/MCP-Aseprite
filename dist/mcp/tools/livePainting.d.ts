import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
import type { SuspendedWork } from "../documentWork.js";
import { LivePaintingState } from "../livePaintingState.js";
export declare function registerLivePaintingTools(server: McpServer, dispatcher: CommandDispatcher, state: BridgeState, livePainting: LivePaintingState, others?: () => {
    suspended: SuspendedWork[];
    notKept?: string;
}): void;
//# sourceMappingURL=livePainting.d.ts.map