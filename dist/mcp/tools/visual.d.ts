import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CommandDispatcher } from "../../bridge/dispatcher.js";
export declare function applyLegacyRegionFallback(res: any, region: {
    x: number;
    y: number;
    width: number;
    height: number;
}): any;
export declare function registerVisualTools(server: McpServer, dispatcher: CommandDispatcher): void;
//# sourceMappingURL=visual.d.ts.map