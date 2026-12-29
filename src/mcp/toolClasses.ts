/**
 * src/mcp/toolClasses.ts
 * What each tool does to the work of the user. Registering a tool that is not here fails, so a
 * new one cannot escape the read-only mode or the live painting guard.
 */

export type ToolClass =
  | "read" | "context" | "paint" | "fill" | "composite" | "structure" | "history" | "document" | "file" | "control";

const TOOLS_BY_CLASS: Record<ToolClass, readonly string[]> = {
  /** Changes some pixels. */
  paint: [
    "set_pixel", "set_pixels", "erase_pixels", "draw_line", "draw_rectangle", "draw_ellipse",
    "apply_ordered_dither", "set_tile_pixels", "set_tiles", "paint_intervention",
  ],
  /** Changes every pixel of an area or color. */
  fill: [
    "flood_fill", "replace_color",
  ],
  /** Creates whole frames or many edits at once. */
  composite: [
    "batch_animation_edits", "create_pixel_art_tween", "create_smear_frame",
    "generate_directional_animation_from_key_poses", "mirror_directional_animation",
  ],
  /** Changes layers, frames, cels, tags, palette, slices or tilesets. */
  structure: [
    "resize_canvas", "create_layer", "rename_layer", "delete_layer", "set_layer_visibility", "set_layer_opacity",
    "move_layer", "create_group", "move_layer_to_group", "ungroup_layer", "set_layer_blend_mode",
    "merge_down_layer", "flatten_layers", "create_frame", "duplicate_frame", "delete_frame", "set_frame_duration",
    "set_frame_durations", "move_frame", "create_tag", "update_tag", "delete_tag", "set_palette_color",
    "create_cel", "delete_cel", "set_cel_position", "set_cel_opacity", "link_cel", "unlink_cel", "copy_cel",
    "move_cel", "create_slice", "update_slice", "delete_slice", "create_tileset", "delete_tileset",
    "create_tilemap_layer", "create_directional_animation_timeline",
  ],
  /** Undo and redo. */
  history: [
    "undo", "redo", "undo_intervention",
  ],
  /** Changes which document is active. */
  document: [
    "new_sprite", "open_sprite", "select_document",
  ],
  /** Writes to disk. */
  file: [
    "save_sprite", "save_sprite_as", "save_project", "export_png", "export_sprite_sheet", "export_animation",
    "export_engine_assets", "batch_export_sprites",
    "library_repair", "library_add_reference", "library_submit", "library_propose_standard", "library_request_decision",
    "library_expect", "library_take_next", "library_record_feedback", "library_record_lesson", "library_record_correction",
    "prepare_art_review", "record_art_review",
  ],
  /** Changes only what is selected in the editor. */
  context: [
    "select_layer", "select_frame", "set_selection", "clear_selection", "invert_selection",
  ],
  /** Controls the live painting session. */
  control: [
    "start_live_painting", "begin_live_painting_stage", "complete_live_painting_stage", "pause_live_painting",
    "continue_live_painting", "set_live_painting_speed", "cancel_live_painting", "undo_live_painting_stage", "finish_live_painting",
  ],
  /** Never changes the document or the disk. Some record notes in the memory of the server. */
  read: [
    "aseprite_status", "get_operation", "observe_painting", "get_painting_log", "get_sprite_info", "get_canvas", "get_pixel_grid", "inspect_sprite",
    "get_pixel_grid_preview", "get_live_painting_status", "list_live_painting_snapshots",
    "get_live_painting_snapshot", "render_live_painting_replay", "find_reference_images", "load_reference_image",
    "get_changes_since", "list_layers", "list_layer_tree", "list_frames", "list_tags", "get_palette",
    "find_palette_color", "get_cel", "list_slices", "get_slice", "get_selection", "list_tilesets", "get_tile",
    "get_tilemap", "inspect_animation", "render_animation_preview", "analyze_animation_temporal", "get_onion_skin",
    "get_filmstrip", "compare_frames", "create_animation_workflow", "get_animation_workflow",
    "record_reference_analysis", "record_animation_plan", "mark_key_pose", "review_key_poses", "record_self_review",
    "submit_animation_qa", "resolve_animation_finding", "validate_animation_completion", "reset_animation_workflow",
    "request_human_approval", "list_human_approvals", "plan_directional_animation", "analyze_directional_animation",
    "assess_directional_mirroring", "lint_pixel_art", "review_artwork", "analyze_palette", "find_perceptual_palette_color",
    "generate_palette_ramp", "create_review_checkpoint", "list_review_checkpoints", "compare_review_checkpoint",
    "delete_review_checkpoint", "add_lint_waiver", "list_lint_waivers", "delete_lint_waiver",
    "library_verify", "library_query", "library_progress", "check_project_profile",
  ],
};

const CLASS_OF_TOOL = new Map(
  (Object.entries(TOOLS_BY_CLASS) as Array<[ToolClass, readonly string[]]>).flatMap(([kind, names]) => names.map((name) => [name, kind] as const))
);

export const TOOL_NAMES: readonly string[] = [...CLASS_OF_TOOL.keys()];

export function toolClass(name: string): ToolClass {
  const kind = CLASS_OF_TOOL.get(name);
  if (!kind) throw new Error(`Tool '${name}' has no class. Add it to src/mcp/toolClasses.ts.`);
  return kind;
}

/**
 * What a client gets unless the user asks for more: enough to draw, animate, check and save. Of the tools
 * that do nearly the same, only the one to prefer is here.
 */
export const STANDARD_TOOLS: ReadonlySet<string> = new Set([
  "aseprite_status", "get_operation", "new_sprite", "open_sprite", "select_document", "save_sprite", "save_sprite_as",
  "get_sprite_info", "inspect_sprite", "get_canvas", "get_pixel_grid", "get_changes_since",
  "observe_painting", "paint_intervention", "undo_intervention", "get_painting_log", "set_pixels", "draw_rectangle", "draw_ellipse",
  "flood_fill", "replace_color", "undo", "redo", "resize_canvas", "set_selection", "clear_selection",
  "list_layer_tree", "create_layer", "delete_layer", "set_layer_visibility",
  "create_frame", "duplicate_frame", "delete_frame", "select_frame", "set_frame_durations", "create_tag",
  "copy_cel", "unlink_cel", "get_palette", "set_palette_color", "lint_pixel_art", "review_artwork",
  "inspect_animation", "render_animation_preview", "compare_frames",
  "export_png", "export_animation", "find_reference_images", "load_reference_image",
  "analyze_animation_temporal", "request_human_approval",
]);

/** They exist only when the user configures a library or a project profile, and then come with the standard ones. */
export const STANDARD_PROJECT_TOOLS: ReadonlySet<string> = new Set([
  "library_query", "library_add_reference", "library_submit", "library_propose_standard", "library_record_feedback", "library_record_lesson", "library_record_correction", "library_request_decision", "check_project_profile",
]);

/** What may lose something that undo does not bring back at once, or that somebody else made. */
const DESTRUCTIVE: ReadonlySet<string> = new Set([
  "flatten_layers", "merge_down_layer", "resize_canvas", "erase_pixels", "reset_animation_workflow", "cancel_live_painting",
]);

export type ToolHints = { readOnlyHint: true } | { destructiveHint: boolean };

/** What a client may tell the user before it runs a tool. A tool that only reads has nothing to destroy, and the library and the reviews only add: they never write over what is there. */
export function toolHints(name: string): ToolHints {
  if (isReadOnlyTool(name)) return { readOnlyHint: true };
  return { destructiveHint: DESTRUCTIVE.has(name) || name.startsWith("delete_") || (toolClass(name) === "file" && !name.startsWith("library_") && !name.endsWith("_art_review")) };
}

/** Looking around needs these; none of them changes a sprite or a file. */
const NAVIGATION: ReadonlySet<string> = new Set(["open_sprite", "select_document", "select_layer", "select_frame"]);

export function isReadOnlyTool(name: string): boolean {
  return toolClass(name) === "read" || NAVIGATION.has(name);
}

/** These choose the sprites they work on, and the control of live painting has its own checks. */
const CHOOSES_DOCUMENT: ReadonlySet<string> = new Set(["new_sprite", "open_sprite", "select_document", "batch_export_sprites"]);

/** These write in the art library and have nothing to do with the open sprite. */
const ABOUT_NO_SPRITE: ReadonlySet<string> = new Set(["library_repair", "library_add_reference", "library_propose_standard", "library_request_decision", "library_expect", "library_take_next", "library_record_feedback", "library_record_lesson", "library_record_correction", "record_art_review"]);

/** Whether a tool leaves the open sprite alone, although it writes something. */
export const isAboutNoSprite = (name: string): boolean => ABOUT_NO_SPRITE.has(name);

/** Whether a tool changes or saves the sprite that the client has been working on. */
export function toolNeedsDocument(name: string): boolean {
  const kind = toolClass(name);
  return (kind !== "read" && kind !== "control" && !CHOOSES_DOCUMENT.has(name) && !isAboutNoSprite(name)) || name === "undo_live_painting_stage" || name === "begin_live_painting_stage";
}
