import type { Toolset } from "../config.js";
export declare const PIXEL_ART_WORKFLOW_INSTRUCTIONS: string;
/** The tools that a text sends the reader to. */
export declare const toolsNamedIn: (text: string) => string[];
/**
 * The same for everyone, but for what a client cannot do: a line that sends to a tool that is off is left out,
 * and the end says which sets are off. `off` has the set of each tool that the client did not get.
 */
export declare function workflowInstructions(off: ReadonlyMap<string, Toolset | null>): string;
//# sourceMappingURL=instructions.d.ts.map