import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Toolset } from "../config.js";
import type { LivePaintingState } from "./livePaintingState.js";
import { toolParameters } from "./parameters.js";

export interface ToolRegistrationPolicy {
  readOnly: boolean;
  toolsets: ReadonlySet<Toolset>;
}

export const MUTATING_TOOLS = new Set([
  "set_pixels", "set_pixel", "erase_pixels", "undo", "redo",
  "draw_line", "draw_rectangle", "draw_ellipse", "flood_fill", "replace_color",
  "new_sprite", "save_sprite", "save_sprite_as", "save_project", "export_png", "export_sprite_sheet", "export_animation", "resize_canvas",
  "create_layer", "rename_layer", "delete_layer", "set_layer_visibility", "set_layer_opacity", "move_layer",
  "create_group", "move_layer_to_group", "ungroup_layer", "set_layer_blend_mode", "merge_down_layer", "flatten_layers",
  "create_frame", "duplicate_frame", "delete_frame", "set_frame_duration", "create_tag",
  "move_frame", "set_frame_durations", "update_tag", "delete_tag",
  "set_palette_color",
  "create_cel", "delete_cel", "set_cel_position", "set_cel_opacity", "link_cel", "unlink_cel",
  "copy_cel", "move_cel",
  "create_slice", "update_slice", "delete_slice",
  "set_selection", "clear_selection", "invert_selection",
  "create_tileset", "delete_tileset", "set_tile_pixels", "create_tilemap_layer", "set_tiles",
  "apply_ordered_dither",
  "batch_animation_edits",
  "create_directional_animation_timeline", "generate_directional_animation_from_key_poses", "mirror_directional_animation",
  "reset_animation_workflow",
  "start_live_painting", "begin_live_painting_stage", "complete_live_painting_stage",
  "pause_live_painting", "continue_live_painting", "set_live_painting_speed",
  "cancel_live_painting", "undo_live_painting_stage", "finish_live_painting",
]);

const LIVE_PAINTING_CONTROL_TOOLS = new Set([
  "start_live_painting", "begin_live_painting_stage", "complete_live_painting_stage",
  "pause_live_painting", "continue_live_painting", "set_live_painting_speed",
  "cancel_live_painting", "undo_live_painting_stage", "finish_live_painting",
]);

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
 * The single place where tools are registered. Every tool gets a strict schema, the former
 * parameter names, the read-only filter and the live painting guard.
 */
export function createPolicyToolRegistrar(server: McpServer, readOnly: boolean, livePainting?: LivePaintingState): McpServer {
  const register = (name: string, ...rest: any[]): unknown => {
    if (readOnly && MUTATING_TOOLS.has(name)) return undefined;
    const handler = rest.pop() as (args: any, extra: any) => Promise<any>;
    const description = typeof rest[0] === "string" ? rest.shift() as string : undefined;
    const { schema, check } = toolParameters(rest[0] ?? {});
    const guarded = livePainting && MUTATING_TOOLS.has(name) && !LIVE_PAINTING_CONTROL_TOOLS.has(name) ? livePainting : undefined;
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
