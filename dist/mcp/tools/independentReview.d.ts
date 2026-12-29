import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import { type LessonsInUse } from "../lessonsInUse.js";
import type { ReviewState } from "../reviewState.js";
export declare function registerIndependentReviewTools(server: McpServer, dispatcher: CommandDispatcher, reviews: ReviewState, lessons?: LessonsInUse): void;
//# sourceMappingURL=independentReview.d.ts.map