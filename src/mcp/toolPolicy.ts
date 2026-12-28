import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Toolset } from "../config.js";
import type { LivePaintingState } from "./livePaintingState.js";
import { toolParameters } from "./parameters.js";
import { isReadOnlyTool, toolClass } from "./toolClasses.js";

export interface ToolRegistrationPolicy {
  readOnly: boolean;
  toolsets: ReadonlySet<Toolset>;
}

function failure(code: string | undefined, error: unknown, details?: unknown): any {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ success: false, code, error: error instanceof Error ? error.message : String(error), details }, null, 2) }],
    isError: true,
  };
}

/** Adds the warnings to the JSON text of a result, where the client already looks. */
function withWarnings(result: any, warnings: string[]): any {
  if (warnings.length === 0 || !Array.isArray(result?.content)) return result;
  const content = [...result.content];
  for (let index = content.length - 1; index >= 0; index--) {
    if (content[index].type !== "text") continue;
    try {
      const data = JSON.parse(content[index].text);
      if (data && typeof data === "object" && !Array.isArray(data)) {
        content[index] = { ...content[index], text: JSON.stringify({ ...data, warnings: [...(data.warnings ?? []), ...warnings] }, null, 2) };
        return { ...result, content };
      }
    } catch { /* Not JSON: the warnings go in a text of their own. */ }
  }
  return { ...result, content: [...content, { type: "text" as const, text: JSON.stringify({ warnings }) }] };
}

/**
 * The single place where tools are registered. Every tool needs a class, and gets a strict
 * schema, the former parameter names, the read-only filter and the live painting guard.
 */
export function createPolicyToolRegistrar(server: McpServer, readOnly: boolean, livePainting?: LivePaintingState): McpServer {
  const register = (name: string, ...rest: any[]): unknown => {
    const changesWork = !isReadOnlyTool(name);
    if (readOnly && changesWork) return undefined;
    const handler = rest.pop() as (args: any, extra: any) => Promise<any>;
    const description = typeof rest[0] === "string" ? rest.shift() as string : undefined;
    const { schema, check } = toolParameters(rest[0] ?? {});
    const guarded = changesWork && toolClass(name) !== "control" ? livePainting : undefined;
    // The SDK gets the schema to publish it, and leaves the arguments to the check below.
    const published = schema.strict();
    Object.defineProperty(published, "safeParseAsync", { value: async (input: unknown) => ({ success: true, data: input }) });
    return server.registerTool(name, { description, inputSchema: published as any }, async (input: any, extra: any) => {
      const { args, warnings, problems } = await check(input);
      if (problems.length > 0) return failure("INVALID_PARAMS", `Invalid parameters for '${name}': ${problems.join("; ")}`, { problems });
      try {
        guarded?.beforeSpriteMutation(name);
      } catch (error) {
        return failure(undefined, error);
      }
      const result = await handler(args, extra);
      if (!result?.isError) guarded?.recordSpriteMutation(name);
      return withWarnings(result, warnings);
    });
  };
  return new Proxy(server, {
    get(target, property) {
      if (property === "tool") return register;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
