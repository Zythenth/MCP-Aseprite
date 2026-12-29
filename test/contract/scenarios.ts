/**
 * The same steps run on the simulated editor and on the real one. Every command of the
 * contract appears in at least one scenario; commandContract.test.ts enforces that.
 */
export interface Step {
  command: string;
  params?: Record<string, unknown>;
  /** Fields that legitimately differ between the two editors in this step. */
  ignore?: string[];
}

export interface Scenario {
  name: string;
  steps: Step[];
  /** A disagreement not fixed yet: why, and the commands whose answers differ because of it. */
  pending?: { reason: string; differs: string[] };
}

const RED = "#FF0000FF";
const GREEN = "#00FF00FF";
const BLUE = "#0000FFFF";
const s = (command: string, params: Record<string, unknown> = {}, ignore?: string[]): Step => ({ command, params, ignore });
const canvas = (width = 8, height = 8, colorMode = "rgb") => s("new_sprite", { width, height, colorMode });
const grid = (params: Record<string, unknown> = {}) => s("get_pixel_grid", { format: "compact", ...params });

export const SCENARIOS: Scenario[] = [
  {
    name: "status and empty sprite",
    steps: [
      canvas(), s("aseprite_status"), s("get_sprite_info"), s("list_layers"), s("list_layer_tree"), s("list_frames"), s("list_tags"),
      s("list_slices"), s("list_tilesets"), s("get_selection"), s("inspect_animation"), s("get_cel"), s("get_canvas"), s("inspect_sprite"),
      s("get_changes_since", { documentId: "@SPRITE@", sinceRevision: 1 }), s("get_changes_since", { documentId: "@SPRITE@", sinceRevision: 0 }), s("get_changes_since", { sinceRevision: 1 }), s("get_changes_since", { documentId: "another", sinceRevision: 1 }),
    ],
  },
  {
    name: "pixels",
    steps: [
      canvas(), s("set_pixels", { pixels: [{ x: 1, y: 1, color: RED }, { x: 9, y: 1, color: RED }, { x: 2, y: 3, color: "#336699" }] }),
      s("set_pixel", { x: 1, y: 1, color: RED }), s("set_pixel", { x: 4, y: 4, color: GREEN, returnPreview: true }),
      s("erase_pixels", { points: [{ x: 1, y: 1 }] }), s("erase_pixels", { points: [{ x: 0, y: 0 }] }),
      s("get_canvas", { region: { x: 1, y: 2, width: 4, height: 60 } }), s("get_canvas", { region: { x: 60, y: 2, width: 4, height: 4 } }), s("inspect_sprite", { includePixels: false }),
      grid(), grid({ format: "hex", region: { x: 1, y: 1, width: 2, height: 3 } }), grid({ format: "rgba", region: { x: 4, y: 4, width: 1, height: 1 } }),
      s("get_canvas", { frameNumber: 1, layerName: "Layer 1" }), s("get_cel"), s("get_changes_since", { documentId: "@SPRITE@", sinceRevision: 2 }),
      s("set_pixel", { x: 0, y: 0, color: RED, layerName: "missing" }), s("set_pixel", { x: 0, y: 0, color: RED, frameNumber: 7 }),
    ],
  },
  {
    name: "interventions",
    steps: [
      canvas(16, 16), s("observe_painting", {}, ["layerId", "hash", "rgbaBase64"]), s("paint_intervention", { strokes: [
        { rectangle: [1, 1, 8, 6], color: RED }, { ellipse: [8, 6, 7, 9], color: BLUE }, { line: [0, 15, 15, 3], color: GREEN, thickness: 2 },
        { pixels: [[3, 3], [30, 3], [3, 3]], color: "#336699" }, { erase: [[1, 1], [2, 1]] },
      ], returnPreview: true }), grid(), s("get_painting_log"),
      s("paint_intervention", { strokes: [{ erase: [[14, 0]] }] }), s("paint_intervention", { strokes: [] }), s("paint_intervention", { strokes: [{ color: RED }] }),
      s("paint_intervention", { strokes: [{ pixels: [[1, 1]] }] }), s("paint_intervention", { strokes: [{ line: [1, 1, 2, 2], erase: [[1, 1]] }] }),
      s("paint_intervention", { strokes: [{ pixels: [[1, 1]], color: RED }, { rectangle: [1, 1, 0, 4], color: RED }] }), s("undo_intervention"), s("undo"), grid(),
    ],
  },
  {
    name: "painting around the edges of a cel",
    steps: [
      canvas(), s("create_layer", { name: "Ship" }), s("set_pixel", { layerName: "Ship", x: 9, y: 9, color: RED }), s("get_cel", { layerName: "Ship" }),
      s("set_pixels", { layerName: "Ship", pixels: [{ x: 5, y: 2, color: RED }, { x: 3, y: 4, color: GREEN }, { x: 3, y: 4, color: BLUE }] }), s("get_cel", { layerName: "Ship" }),
      s("set_cel_position", { layerName: "Ship", x: -2, y: 6 }), s("set_pixel", { layerName: "Ship", x: 7, y: 0, color: "#11223380" }), s("get_cel", { layerName: "Ship" }), grid({ layerName: "Ship" }),
      s("set_pixel", { layerName: "Ship", x: 7, y: 0, color: "#11223380" }), s("erase_pixels", { layerName: "Ship", points: [{ x: 2, y: 2 }, { x: 7, y: 0 }] }), s("get_cel", { layerName: "Ship" }),
      s("undo"), s("undo"), s("get_cel", { layerName: "Ship" }), s("set_cel_position", { layerName: "Ship", x: 3, y: 2 }), grid({ layerName: "Ship" }),
    ],
  },
  {
    name: "shapes and fills",
    steps: [
      canvas(16, 16), s("draw_line", { x1: 1, y1: 2, x2: 12, y2: 7, color: RED }), grid(),
      s("draw_line", { x1: 0, y1: 15, x2: 5, y2: 15, color: RED, thickness: 2 }),
      s("draw_rectangle", { x: 8, y: 8, width: 5, height: 4, color: GREEN }), s("draw_rectangle", { x: 0, y: 0, width: 3, height: 3, color: BLUE, filled: true }),
      s("draw_ellipse", { x: 2, y: 5, width: 7, height: 7, color: GREEN }), s("draw_ellipse", { x: 9, y: 0, width: 6, height: 4, color: BLUE, filled: true }), grid(),
      s("flood_fill", { x: 15, y: 15, color: "#112233FF" }), s("flood_fill", { x: 15, y: 15, color: "#112233FF" }),
      s("flood_fill", { x: 0, y: 0, color: RED, contiguous: false }), s("replace_color", { fromColor: GREEN, toColor: BLUE }),
      s("replace_color", { fromColor: "#ABCDEF", toColor: BLUE }), grid(), s("flood_fill", { x: 40, y: 0, color: RED }),
    ],
  },
  {
    name: "shapes that leave the canvas",
    steps: [
      canvas(16, 16), s("draw_line", { x1: -5, y1: 3, x2: 40, y2: 20, color: RED }), s("draw_line", { x1: 18, y1: 900000, x2: 3, y2: -900000, color: GREEN, thickness: 3 }),
      s("draw_line", { x1: 12, y1: 1, x2: 2, y2: 14, color: BLUE }), s("draw_line", { x1: 7, y1: 7, x2: 7, y2: 7, color: "#112233" }), s("draw_line", { x1: 20, y1: 20, x2: 30, y2: 30, color: RED }), grid(),
      s("draw_rectangle", { x: -3, y: 2, width: 1000, height: 5, color: RED }), s("draw_rectangle", { x: 14, y: 14, width: 999999, height: 999999, color: BLUE, filled: true }), grid(),
      s("draw_ellipse", { x: -400, y: -6, width: 420, height: 30, color: GREEN }), s("draw_ellipse", { x: -20, y: -20, width: 30, height: 30, color: BLUE, filled: true }), grid(),
      s("draw_line", { x1: 0, y1: 0, x2: 5000000, y2: 0, color: RED }), s("draw_rectangle", { x: 0, y: 0, width: 2000000, height: 1, color: RED }), s("aseprite_status", {}, ["filename"]),
      canvas(400, 400), s("draw_rectangle", { x: 0, y: 0, width: 400, height: 400, color: RED, filled: true }), s("draw_rectangle", { x: 0, y: 0, width: 400, height: 400, color: RED }),
      s("draw_ellipse", { x: 3, y: 1, width: 397, height: 301, color: GREEN }), grid(),
    ],
  },
  {
    name: "undo and redo",
    steps: [
      canvas(), s("set_pixel", { x: 1, y: 1, color: RED }), s("set_pixel", { x: 2, y: 2, color: RED }), s("undo"), grid(), s("redo"), grid(),
      s("get_changes_since", { documentId: "@SPRITE@", sinceRevision: 3 }),
      s("set_frame_duration", { frameNumber: 1, durationMs: 1001 }), s("list_frames"), s("undo"), s("list_frames"),
      s("rename_layer", { oldName: "Layer 1", newName: "Base" }), s("undo"), s("list_layers"), s("set_selection", { x: 1, y: 1, width: 2, height: 2 }), s("undo"), s("get_selection"),
    ],
  },
  {
    name: "nothing to undo",
    steps: [canvas(), s("undo"), s("redo"), s("set_pixel", { x: 1, y: 1, color: RED }), s("undo", { steps: 2 }), s("redo"), s("undo", { steps: 0 }), s("undo", { includeOthers: true })],
  },
  {
    name: "undoing several steps",
    steps: [
      canvas(), s("get_history"), s("set_pixel", { x: 1, y: 1, color: RED }), s("create_layer", { name: "Top" }), s("select_layer", { name: "Top" }), s("set_pixel", { x: 2, y: 2, color: RED }),
      s("get_history"), s("get_history", { limit: 1 }), s("undo", { steps: 2 }), s("list_layers"), s("get_history"), s("redo", { steps: 2 }), s("list_layers"), grid(),
      s("undo", { steps: 3 }), grid(), s("set_pixel", { x: 3, y: 3, color: RED }), s("redo"), s("get_history"),
    ],
  },
  {
    name: "undoing a new layer",
    steps: [canvas(), s("create_layer", { name: "Above" }), s("undo"), s("list_layers")],
  },
  {
    name: "asking for what already is",
    steps: [
      canvas(), s("create_group", { name: "Body" }), s("create_frame"), s("create_slice", { name: "Box", bounds: { x: 1, y: 1, width: 4, height: 4 }, center: { x: 1, y: 1, width: 2, height: 2 }, color: "#112233FF" }),
      s("create_tag", { name: "walk", fromFrame: 1, toFrame: 2 }), s("set_selection", { x: 1, y: 1, width: 3, height: 3 }),
      ...[1, 2].flatMap(() => [
        s("rename_layer", { oldName: "Layer 1", newName: "Layer 1" }), s("set_layer_opacity", { name: "Layer 1", opacity: 100 }), s("set_layer_visibility", { name: "Layer 1", visible: false }),
        s("set_layer_blend_mode", { layerName: "Layer 1", blendMode: "multiply" }), s("move_layer", { name: "Body", targetIndex: 1 }), s("set_frame_duration", { frameNumber: 1, durationMs: 70 }),
        s("set_frame_durations", { durations: [{ frameNumber: 1, durationMs: 70 }, { frameNumber: 2, durationMs: 90 }] }), s("update_tag", { name: "walk", direction: "reverse" }),
        s("update_slice", { name: "Box", bounds: { x: 0, y: 1, width: 4, height: 4 }, pivot: { x: 1, y: 1 }, data: "hit" }), s("set_palette_color", { index: 1, color: "#A1B2C3FF" }),
        s("set_selection", { x: 1, y: 1, width: 2, height: 2 }), s("set_selection", { x: 1, y: 1, width: 1, height: 1, operation: "add" }), s("resize_canvas", { width: 8, height: 8, anchor: "center" }),
        s("run_together", { label: "same", steps: [{ command: "set_frame_duration", params: { frameNumber: 1, durationMs: 70 } }, { command: "rename_layer", params: { oldName: "Body", newName: "Body" } }] }),
        s("run_together", { label: "hide", steps: [{ command: "set_layer_visibility", params: { name: "Body", visible: false } }] }),
      ]),
      s("undo"), s("list_layers"), s("list_slices"), s("list_frames"), s("get_selection"),
      s("run_together", { label: "fails", steps: [{ command: "set_layer_visibility", params: { name: "Body", visible: true } }, { command: "rename_layer", params: { oldName: "none", newName: "x" } }] }), s("list_layers"), s("redo"), s("list_layers"),
    ],
  },
  {
    name: "palette",
    steps: [
      canvas(), s("get_palette", {}, ["colors", "count"]), s("set_palette_color", { index: 3, color: "#123456FF" }), s("find_palette_color", { color: "#123456FF" }),
      s("find_palette_color", { color: "#010203FF", findNearest: false }),
    ],
  },
  {
    name: "layers and groups",
    steps: [
      canvas(), s("create_layer", { name: "Ink" }), s("create_group", { name: "Body" }), s("aseprite_status", {}, ["filename"]), s("create_group", { name: "Arms", parentGroup: "Body" }),
      s("create_layer", { name: "Hand", parentGroup: "Arms" }), s("aseprite_status", {}, ["filename"]), s("list_layers"), s("list_layer_tree"), s("get_sprite_info"),
      s("rename_layer", { oldName: "Ink", newName: "Lines" }), s("set_layer_visibility", { name: "Lines", visible: false }),
      s("set_layer_opacity", { name: "Lines", opacity: 128 }), s("set_layer_blend_mode", { layerName: "Lines", blendMode: "multiply" }),
      s("set_layer_blend_mode", { layerName: "Lines", blendMode: "multiply" }), s("select_layer", { name: "Hand" }),
      s("move_layer", { name: "Lines", targetIndex: 1 }), s("move_layer_to_group", { name: "Lines", parentGroup: "Body" }),
      s("move_layer_to_group", { name: "Lines", parentGroup: "Body" }), s("list_layer_tree"), s("inspect_animation"), s("ungroup_layer", { name: "Arms" }), s("list_layers"),
      s("delete_layer", { name: "Hand" }), s("aseprite_status", {}, ["filename"]), s("delete_layer", { name: "missing" }), s("list_layers"),
    ],
  },
  {
    name: "a sprite always keeps an image layer",
    steps: [
      canvas(), s("delete_layer", { name: "missing" }), s("delete_layer", { name: "Layer 1" }), s("create_group", { name: "All" }), s("delete_layer", { name: "Layer 1" }),
      s("move_layer_to_group", { name: "Layer 1", parentGroup: "All" }), s("delete_layer", { name: "All" }), s("create_layer", { name: "Free" }), s("delete_layer", { name: "All" }), s("list_layers"),
    ],
  },
  {
    name: "indexes and repeated names",
    steps: [
      canvas(), s("create_group", { name: "Body" }), s("create_layer", { name: "Ink", parentGroup: "Body" }), s("create_layer", { name: "Top" }), s("list_layers"), s("get_sprite_info"),
      ...[1, 3, 4].map((layerIndex) => s("set_pixel", { x: layerIndex, y: 0, color: RED, layerIndex })),
      ...[0, 2, 5].map((layerIndex) => s("set_pixel", { x: layerIndex, y: 0, color: RED, layerIndex })),
      s("move_layer", { name: "Top", targetIndex: 1 }), s("move_layer", { name: "Top", targetIndex: 9 }), s("move_layer", { name: "Top", targetIndex: 0 }),
      s("create_layer", { name: "Ink" }), s("set_pixel", { x: 0, y: 1, color: RED, layerName: "Ink" }), s("set_pixel", { x: 0, y: 1, color: RED }), s("rename_layer", { oldName: "Top", newName: "Body" }),
      s("create_layer", { name: "New", parentGroup: "Body" }), s("create_layer", { name: "New", parentGroup: "Ink" }), s("delete_layer", { name: "Ink" }), s("list_layer_tree"),
    ],
  },
  {
    name: "linked cels",
    steps: [
      canvas(), s("create_frame"), s("create_frame"), s("set_pixel", { x: 1, y: 1, color: RED, frameNumber: 1 }),
      s("link_cel", { sourceFrame: 1, targetFrame: 2, replaceExisting: true }), s("get_cel", { frameNumber: 2 }),
      s("set_pixel", { x: 2, y: 1, color: RED, frameNumber: 2 }), s("set_pixel", { x: 2, y: 1, color: RED, frameNumber: 2 }), s("set_cel_position", { frameNumber: 1, dx: 1 }),
      s("set_cel_opacity", { frameNumber: 1, opacity: 90 }), s("get_cel", { frameNumber: 2 }),
      s("batch_animation_edits", { operations: [{ op: "set_pixels", frameNumber: 1, pixels: [{ x: 5, y: 5, color: RED }] }, { op: "set_frame_duration", frameNumber: 3, durationMs: 50 }] }),
      s("batch_animation_edits", { operations: [{ op: "set_cel_position", frameNumber: 1, x: 0, y: 0 }] }), s("get_cel", { frameNumber: 2 }),
      s("batch_animation_edits", { operations: [1, 2].map((frameNumber) => ({ op: "set_pixels", frameNumber, pixels: [{ x: 6, y: frameNumber, color: RED }] })) }),
      s("unlink_cel", { frameNumber: 2 }), s("set_pixel", { x: 7, y: 1, color: RED, frameNumber: 2 }), s("inspect_animation"),
    ],
  },
  {
    name: "tags around new frames",
    steps: [
      canvas(), s("create_frame"), s("create_frame"), s("create_frame"), s("set_pixel", { x: 1, y: 1, color: RED, frameNumber: 2 }), s("set_cel_opacity", { frameNumber: 2, opacity: 77 }),
      s("create_tag", { name: "a", fromFrame: 1, toFrame: 2 }), s("create_tag", { name: "b", fromFrame: 3, toFrame: 4 }), s("create_tag", { name: "all", fromFrame: 1, toFrame: 4 }),
      s("create_frame", { afterFrame: 2 }), s("list_tags"), s("create_frame", { afterFrame: 3, keepTags: true, copyFrom: 2 }), s("list_tags"), s("get_cel", { frameNumber: 4 }),
      s("create_frame", { keepTags: true, copyFrom: 4, duration: 70 }), s("list_tags"), s("create_frame"), s("list_tags"), s("create_frame", { copyFrom: 99 }), s("create_frame", { copyFrom: 2, mirror: true }), s("get_pixel_grid"), s("inspect_animation"), s("undo"),
      s("undo"), s("undo"), s("list_tags"),
    ],
  },
  {
    name: "several commands as one",
    steps: [
      canvas(), s("set_pixel", { x: 0, y: 0, color: RED }),
      s("run_together", { label: "test", steps: [
        { command: "create_frame", params: { copyFrom: 1 } }, { command: "create_layer", params: { name: "Top" } },
        { command: "set_pixel", params: { layerName: "Top", frameNumber: 2, x: 3, y: 3, color: RED } }, { command: "create_tag", params: { name: "t", fromFrame: 1, toFrame: 2 } },
      ] }, ["results"]),
      s("inspect_animation"), s("get_pixel_grid", { layerName: "Top", frameNumber: 2 }), s("get_changes_since", { documentId: "@SPRITE@", sinceRevision: 2 }), s("undo"), s("inspect_animation"), s("redo"), s("inspect_animation"),
      s("run_together", { label: "fails", steps: [{ command: "create_frame", params: {} }, { command: "set_pixel", params: { x: 5, y: 5, color: RED } }, { command: "set_pixel", params: { layerName: "missing", x: 0, y: 0, color: RED } }] }),
      s("inspect_animation"), s("get_pixel_grid"), s("undo"), s("inspect_animation"),
      s("run_together", { label: "no", steps: [{ command: "undo", params: {} }] }), s("run_together", { label: "no", steps: [{ command: "save_sprite_copy", params: { filePath: "@DIR@/no.aseprite" } }] }),
      s("run_together", { label: "no", steps: [] }), s("run_together", { label: "no", steps: [{ command: "create_layer", params: { colour: 1 } }] }),
      s("reserve_document", { seconds: 5, reason: "test" }), s("set_pixel", { x: 1, y: 0, color: RED }), s("release_document"), s("release_document"), s("reserve_document", { seconds: 0, reason: "test" }),
    ],
  },
  {
    name: "the user while several commands run",
    steps: [
      canvas(), s("create_frame"), s("create_layer", { name: "Top" }), s("select_frame", { frameNumber: 2 }), s("select_layer", { name: "Top" }),
      s("run_together", { label: "test", steps: [{ command: "create_frame", params: { afterFrame: 1 } }, { command: "create_frame", params: { afterFrame: 3 } }, { command: "create_layer", params: { name: "New" } }] }, ["results"]), s("aseprite_status"),
    ],
  },
  {
    name: "merging layers",
    steps: [
      canvas(), s("set_pixel", { x: 0, y: 0, color: RED }), s("create_layer", { name: "Top" }), s("set_pixel", { layerName: "Top", x: 1, y: 1, color: GREEN }),
      s("merge_down_layer", { layerName: "Top", confirm: true }), grid(), s("merge_down_layer", { layerName: "Layer 1", confirm: true }),
      s("flatten_layers", { confirm: true }), s("create_layer", { name: "Other" }), s("flatten_layers", { confirm: true }), s("list_layers"),
      s("delete_layer", { name: "Flattened" }), s("list_layers"),
    ],
  },
  {
    name: "cels",
    steps: [
      canvas(), s("create_frame", { duration: 80 }), s("create_layer", { name: "Item" }),
      s("create_cel", { layerName: "Item", frameNumber: 1, x: 2, y: 3, width: 3, height: 2, color: RED }), s("get_cel", { layerName: "Item", frameNumber: 1 }),
      s("create_cel", { layerName: "Item", frameNumber: 1 }), s("set_cel_position", { layerName: "Item", frameNumber: 1, dx: 1, dy: -1 }),
      s("set_cel_position", { layerName: "Item", frameNumber: 1, x: 3, y: 2 }), s("set_cel_opacity", { layerName: "Item", frameNumber: 1, opacity: 200 }),
      s("copy_cel", { sourceLayerName: "Item", sourceFrame: 1, targetLayerName: "Item", targetFrame: 2 }), s("get_cel", { layerName: "Item", frameNumber: 2 }),
      s("copy_cel", { sourceLayerName: "Item", sourceFrame: 1, targetLayerName: "Item", targetFrame: 2 }),
      s("delete_cel", { layerName: "Item", frameNumber: 2, confirm: true }),
      s("move_cel", { sourceLayerName: "Item", sourceFrame: 1, targetLayerName: "Item", targetFrame: 2 }), s("get_cel", { layerName: "Item", frameNumber: 1 }),
      s("unlink_cel", { layerName: "Item", frameNumber: 2 }), s("inspect_animation"),
    ],
  },
  {
    name: "slices and selection",
    steps: [
      canvas(), s("create_slice", { name: "Hit", bounds: { x: 1, y: 1, width: 4, height: 4 }, pivot: { x: 1, y: 2 }, color: RED, data: "note" }),
      s("get_slice", { name: "Hit" }), s("update_slice", { name: "Hit", newName: "Box", center: { x: 1, y: 1, width: 2, height: 2 } }), s("list_slices"), s("list_slices", { withKeys: true }),
      s("create_slice", { name: "Box", bounds: { x: 0, y: 0, width: 1, height: 1 } }), s("delete_slice", { name: "Box", confirm: true }), s("get_slice", { name: "Box" }),
      s("set_selection", { x: 1, y: 1, width: 3, height: 3 }), s("get_selection"), s("set_selection", { x: 4, y: 1, width: 2, height: 2, operation: "add" }),
      s("invert_selection"), s("clear_selection"), s("clear_selection"), s("get_selection"),
    ],
  },
  {
    name: "tilesets and tilemaps",
    steps: [
      canvas(16, 16), s("create_tileset", { name: "Ground", tileWidth: 8, tileHeight: 8, tileCount: 3 }), s("list_tilesets"),
      s("set_tile_pixels", { tilesetIndex: 0, tileIndex: 1, pixels: [{ x: 1, y: 1, color: RED }] }), s("get_tile", { tilesetIndex: 0, tileIndex: 1 }),
      s("create_tilemap_layer", { name: "Map", tilesetIndex: 0 }), s("set_tiles", { layerName: "Map", tiles: [{ x: 0, y: 0, tileIndex: 1 }, { x: 1, y: 1, tileIndex: 2, xFlip: true }] }),
      s("get_tilemap", { layerName: "Map" }), s("set_tiles", { layerName: "Map", tiles: [{ x: 0, y: 0, tileIndex: 1 }] }), s("list_layer_tree"), grid({ layerName: "Map" }), s("get_canvas", { layerName: "Map" }), s("set_pixel", { layerName: "Map", x: 0, y: 0, color: RED }),
      s("copy_cel", { sourceLayerName: "Map", sourceFrame: 1, targetLayerName: "Layer 1", targetFrame: 1, replaceExisting: true }), s("merge_down_layer", { layerName: "Map", confirm: true }),
      s("delete_tileset", { tilesetIndex: 0, confirm: true }), s("set_tile_pixels", { tilesetIndex: 0, tileIndex: 0, pixels: [{ x: 0, y: 0, color: RED }] }),
      s("create_tileset", { name: "Spare", tileWidth: 4, tileHeight: 4 }), s("delete_tileset", { tilesetIndex: 1, confirm: true }), s("list_tilesets"),
    ],
  },
  {
    name: "a frame that goes through tags, and how long a frame lasts",
    steps: [
      canvas(), ...[1, 2, 3, 4, 5].flatMap((x) => [s("create_frame", { duration: x * 10 }), s("set_pixel", { frameNumber: x + 1, x, y: 0, color: RED })]),
      s("create_tag", { name: "walk", fromFrame: 1, toFrame: 2 }), s("create_tag", { name: "run", fromFrame: 3, toFrame: 5 }),
      ...[[1, 4], [4, 1], [1, 6], [6, 1], [3, 5], [6, 2], [4, 6], [2, 1]].flatMap(([fromFrame, toFrame], index) => [s("select_frame", { frameNumber: 1 + (index * 2) % 6 }), s("move_frame", { fromFrame, toFrame }), s("list_tags"), s("list_frames"), s("inspect_animation")]),
      ...[1001, 1003, 2999, 65_535, 65_536, 100_000_000, 0].map((durationMs) => s("set_frame_duration", { frameNumber: 1, durationMs })), s("list_frames"),
      s("create_frame", { duration: 65_536 }), s("set_frame_durations", { fromFrame: 1, toFrame: 2, durationMs: 65_535 }), s("set_frame_durations", { fromFrame: 1, toFrame: 2, durationMs: 65_536 }),
      s("batch_animation_edits", { operations: [{ op: "set_frame_duration", frameNumber: 2, durationMs: 65_536 }] }), s("list_frames"),
    ],
  },
  {
    name: "frames and tags",
    steps: [
      canvas(), s("set_pixel", { x: 0, y: 0, color: RED }), s("create_frame", { duration: 120 }), s("aseprite_status", {}, ["filename"]), s("duplicate_frame", { frameNumber: 1 }), s("aseprite_status", {}, ["filename"]), s("list_frames"),
      s("set_frame_duration", { frameNumber: 1, durationMs: 90 }), s("set_frame_durations", { fromFrame: 1, toFrame: 2, durationMs: 60 }),
      s("set_frame_durations", { durations: [{ frameNumber: 3, durationMs: 70 }] }), s("move_frame", { fromFrame: 1, toFrame: 3 }), s("move_frame", { fromFrame: 1, toFrame: 1 }),
      s("list_frames"), s("create_tag", { name: "walk", fromFrame: 1, toFrame: 2, direction: "pingpong", repeats: 2, color: GREEN }), s("list_tags"),
      s("update_tag", { name: "walk", newName: "run", toFrame: 3 }), s("update_tag", { name: "run" }), s("list_tags"), s("inspect_animation"),
      s("delete_tag", { name: "run", confirm: true }), s("delete_tag", { name: "run", confirm: true }), s("select_frame", { frameNumber: 2 }), s("aseprite_status"),
      s("delete_frame", { frameNumber: 3 }), s("aseprite_status", {}, ["filename"]), s("delete_frame", { frameNumber: 9 }), s("create_frame", { afterFrame: 1 }), s("aseprite_status", {}, ["filename"]), s("list_frames"),
    ],
  },
  {
    name: "ellipses of many sizes",
    steps: [
      canvas(100, 100), ...Array.from({ length: 81 }, (_, index) => [index % 9 + 1, Math.floor(index / 9) + 1]).map(([width, height]) =>
        s("draw_ellipse", { x: width * 10 - 5, y: height * 10 - 5, width, height, color: RED, filled: (width + height) % 5 === 0 })), grid(),
    ],
  },
  {
    name: "painting only what is selected, and how close a color is",
    steps: [
      canvas(12, 12), s("flood_fill", { x: 0, y: 0, color: RED, withinSelection: true }), s("set_selection", { x: 3, y: 3, width: 2, height: 2 }), s("set_selection", { x: 6, y: 6, width: 3, height: 4, operation: "add" }),
      s("flood_fill", { x: 0, y: 0, color: RED, withinSelection: true }), grid(), s("replace_color", { fromColor: RED, toColor: BLUE, withinSelection: true }), s("replace_color", { fromColor: GREEN, toColor: RED, withinSelection: true }),
      s("draw_ellipse", { x: 0, y: 0, width: 12, height: 12, color: GREEN, filled: true, withinSelection: true }), s("draw_line", { x1: 0, y1: 0, x2: 11, y2: 11, color: RED, withinSelection: true }),
      s("draw_rectangle", { x: 0, y: 0, width: 5, height: 5, color: BLUE, withinSelection: true }), grid(), s("draw_line", { x1: 0, y1: 5, x2: 11, y2: 5, color: BLUE }), grid(),
      s("clear_selection"), s("draw_rectangle", { x: 0, y: 0, width: 5, height: 5, color: BLUE, withinSelection: true }), s("replace_color", { fromColor: BLUE, toColor: RED, withinSelection: true }),
      ...["#FF0000FF", "#00FF00FF", "#F01010FF", "#FF000080", "#FF000001", "#808080FF"].map((color, x) => s("set_pixel", { x, y: 0, color })),
      ...[0, 15, 16, 126, 127, 128, 254, 255].flatMap((tolerance) => [s("replace_color", { fromColor: "#FF0000", toColor: "#123456", tolerance }), grid(), s("undo")]),
      s("replace_color", { fromColor: "#00000000", toColor: "#123456", tolerance: 255 }), grid(), s("undo"), s("flood_fill", { x: 0, y: 0, color: "#FFFFFF", tolerance: 200 }), grid(),
    ],
  },
  {
    name: "batch edits",
    steps: [
      canvas(), s("create_frame", {}),
      s("batch_animation_edits", { operations: [
        { op: "set_pixels", frameNumber: 1, pixels: [{ x: 1, y: 1, color: RED }] }, { op: "set_pixels", frameNumber: 2, pixels: [{ x: 2, y: 2, color: GREEN }] },
        { op: "set_frame_duration", frameNumber: 2, durationMs: 75 },
      ] }),
      s("batch_animation_edits", { operations: [{ op: "erase_pixels", frameNumber: 1, points: [{ x: 1, y: 1 }] }] }),
      s("batch_animation_edits", { operations: [{ op: "erase_pixels", frameNumber: 1, points: [{ x: 1, y: 1 }] }] }), grid({ frameNumber: 1 }), grid({ frameNumber: 2 }), s("list_frames"),
      s("batch_animation_edits", { operations: [
        { op: "set_cel_position", frameNumber: 1, x: -3, y: 2 }, { op: "set_cel_opacity", frameNumber: 2, opacity: 90 }, { op: "set_pixels", frameNumber: 2, pixels: [{ x: 6, y: 0, color: RED }] },
      ] }), s("get_cel", { frameNumber: 1 }), s("get_cel", { frameNumber: 2 }),
      s("batch_animation_edits", { operations: [{ op: "set_pixels", frameNumber: 1, pixels: [{ x: 0, y: 0, color: RED }] }, { op: "run_lua", code: "1" }] }),
      s("batch_animation_edits", { operations: [{ op: "set_pixels", frameNumber: 1, pixels: [{ x: 0, y: 0, color: RED }] }, { op: "set_pixels", frameNumber: 2, pixels: [{ x: 99, y: 0, color: RED }] }] }),
      s("aseprite_status", {}, ["filename"]), s("undo"), s("get_cel", { frameNumber: 1 }), s("get_cel", { frameNumber: 2 }), s("list_frames"),
    ],
  },
  {
    name: "canvas size and color modes",
    steps: [
      canvas(4, 4), s("set_pixel", { x: 0, y: 0, color: RED }), s("resize_canvas", { width: 6, height: 6, anchor: "center" }), grid(), s("get_cel"),
      s("set_pixel", { x: 5, y: 5, color: GREEN }), s("get_cel"), s("resize_canvas", { width: 3, height: 3, anchor: "bottom_right" }), s("get_cel"), grid(), s("undo"), s("get_cel"),
      canvas(4, 4, "grayscale"), s("set_pixel", { x: 0, y: 0, color: "#808080FF" }), grid({ format: "hex" }), s("get_sprite_info"),
    ],
  },
  {
    name: "colors in indexed and grayscale sprites",
    steps: [
      canvas(4, 4, "indexed"), s("get_palette"), s("set_pixels", { pixels: [{ x: 0, y: 0, color: "#000000FF" }, { x: 1, y: 0, color: "#FBF236" }, { x: 2, y: 0, color: RED }, { x: 3, y: 0, color: RED }] }),
      grid({ format: "hex" }), grid({ format: "indexed" }), s("draw_line", { x1: 0, y1: 1, x2: 3, y2: 1, color: "#0F0" }), s("flood_fill", { x: 0, y: 3, color: "#30608280" }), s("flood_fill", { x: 0, y: 3, color: "#306082" }),
      s("set_palette_color", { index: 5, color: RED }), s("set_pixel", { x: 0, y: 2, color: RED }), s("replace_color", { fromColor: "#ABCDEF", toColor: "#12345678" }), s("replace_color", { fromColor: "#306082", toColor: "#0000" }), s("set_pixel", { x: 0, y: 0, color: "#12345600" }), grid({ format: "hex" }),
      s("batch_animation_edits", { operations: [{ op: "set_pixels", pixels: [{ x: 1, y: 1, color: BLUE }] }] }), s("set_palette_color", { index: 60, color: RED }),
      canvas(4, 4, "grayscale"), s("set_pixels", { pixels: [{ x: 0, y: 0, color: RED }, { x: 1, y: 0, color: "#33669980" }, { x: 2, y: 0, color: "#808080" }] }), grid({ format: "hex" }), s("undo"),
      canvas(4, 4), s("set_pixels", { pixels: [{ x: 0, y: 0, color: "#F00" }, { x: 1, y: 0, color: "#0F08" }, { x: 2, y: 0, color: "#00F" }] }), grid({ format: "hex" }),
      s("set_pixels", { pixels: [{ x: 0, y: 1, color: RED }, { x: 1, y: 1, color: "red" }] }), s("set_pixels", { pixels: [{ x: 0, y: 1, color: "" }] }), s("set_pixels", { pixels: [{ x: 0, y: 1, color: "#GG0000" }] }), s("set_pixels", { pixels: [{ x: 0, y: 1, color: "FF0000" }] }),
      grid({ format: "hex" }),
    ],
  },
  {
    name: "events and anchors follow the frames",
    steps: [
      canvas(8, 8), s("set_pixel", { x: 1, y: 1, color: RED }), ...[1, 2, 3, 4, 5].map((frameNumber) => s("duplicate_frame", { frameNumber })),
      s("create_tag", { name: "fire", fromFrame: 4, toFrame: 6, events: [{ frameNumber: 6, name: "end" }, { frameNumber: 5, name: "shot", payload: "left" }] }), s("create_tag", { name: "bad", fromFrame: 1, toFrame: 2, events: [{ frameNumber: 3, name: "x" }] }),
      s("create_slice", { name: "muzzle", bounds: { x: 0, y: 0, width: 1, height: 1 }, data: "1:1,1 5:6,2 6:4,4" }), s("list_tags"),
      s("create_frame", { afterFrame: 1 }), s("list_tags"), s("list_slices"), s("create_frame", { afterFrame: 7, copyFrom: 6, mirror: true, keepTags: true }), s("list_tags"), s("list_slices"),
      s("move_frame", { fromFrame: 7, toFrame: 5 }), s("list_tags"), s("list_slices"), s("move_frame", { fromFrame: 1, toFrame: 6 }), s("list_tags"), s("list_slices"), s("duplicate_frame", { frameNumber: 7 }), s("list_tags"), s("list_slices"),
      s("delete_frame", { frameNumber: 7 }), s("delete_frame", { frameNumber: 5 }), s("list_tags"), s("list_slices"),
      s("update_tag", { name: "fire", events: [{ frameNumber: 5, name: "step" }] }), s("update_tag", { name: "fire", events: [{ frameNumber: 5, name: "step" }] }), s("update_tag", { name: "fire", fromFrame: 6 }), s("update_tag", { name: "fire", events: [{ frameNumber: 1, name: "far" }] }), s("list_tags"),
      s("undo"), s("list_tags"), s("inspect_animation"),
      s("create_tag", { name: "pose", fromFrame: 1, toFrame: 1, events: [{ frameNumber: 1, name: "now" }] }), s("create_slice", { name: "late", bounds: { x: 0, y: 0, width: 1, height: 1 }, data: "2:1,1 4:none" }),
      s("create_frame", { afterFrame: 3, copyFrom: 2, mirror: true }), s("list_slices"), s("move_frame", { fromFrame: 1, toFrame: 3 }), s("list_slices"), s("move_frame", { fromFrame: 3, toFrame: 1 }),
      s("delete_frame", { frameNumber: 1 }), s("list_tags"), s("list_slices"), s("undo"), s("list_tags"),
      s("create_slice", { name: "once", bounds: { x: 0, y: 0, width: 8, height: 8 }, pivot: { x: 4, y: 4 }, data: "1:none 2:3,3 3:none" }), s("delete_frame", { frameNumber: 2 }), s("list_slices"),
    ],
  },
  {
    name: "files",
    steps: [
      canvas(4, 4), s("set_pixel", { x: 0, y: 0, color: RED }), s("save_sprite_copy", { filePath: "@DIR@/copy.aseprite" }), s("save_sprite_copy", { filePath: "@DIR@/copy.aseprite" }),
      s("mark_sprite_saved", { filePath: "@DIR@/copy.aseprite", documentId: "@SPRITE@", expectedRevision: 2 }), s("aseprite_status"),
      s("save_sprite_copy", { filePath: "@DIR@/again.aseprite", expectedFilePath: "@DIR@/copy.aseprite" }), s("save_sprite_copy", { filePath: "@DIR@/other.aseprite", expectedFilePath: "@DIR@/other.aseprite" }),
      s("set_pixel", { x: 1, y: 0, color: RED }), s("mark_sprite_saved", { filePath: "@DIR@/again.aseprite", documentId: "@SPRITE@", expectedRevision: 2 }), s("mark_sprite_saved", { filePath: "@DIR@/again.aseprite", documentId: "another", expectedRevision: 2 }),
      s("mark_sprite_saved", { filePath: "@DIR@/copy.aseprite", documentId: "@SPRITE@", expectedRevision: 3 }),
      s("save_sprite_copy", { filePath: "@DIR@/flat.png" }), s("create_tag", { name: "one", fromFrame: 1, toFrame: 1 }), s("save_sprite_copy", { filePath: "@DIR@/tagged.png" }), s("delete_tag", { name: "one", confirm: true }),
      s("export_png", { outputPath: "@DIR@/art.png", scale: 2 }), s("export_png", { outputPath: "@DIR@/art.png" }), s("load_reference_image", { filePath: "@DIR@/art.png" }, ["width", "height", "pngBase64"]),
      s("create_frame", {}), s("export_sprite_sheet", { outputPath: "@DIR@/sheet.png", fromFrame: 1, toFrame: 2 }),
      s("export_sprite_sheet", { outputPath: "@DIR@/grid.png", frameNumbers: [1, 2, 1], layout: "grid", columns: 2, spacing: 1 }),
      s("render_animation_gif", { frameNumbers: [1, 2], scale: 2 }, ["gifBase64", "sizeBytes", "outputPath"]), s("open_sprite", { filePath: "@DIR@/again.aseprite" }, ["filename"]), s("open_sprite", { filePath: "@DIR@/again.aseprite" }), s("select_document", { documentId: "@SPRITE@" }), s("select_document", { documentId: "another" }), s("aseprite_status", {}, ["filename"]),
      s("export_file", { filePath: "@DIR@/copy.aseprite", outputPath: "@DIR@/copy.png", format: "png", scale: 3 }, ["unsavedInEditor"]), s("inspect_file", { filePath: "@DIR@/copy.aseprite" }), s("export_file", { filePath: "@DIR@/again.aseprite", outputPath: "@DIR@/copy.png", format: "spritesheet" }),
      s("set_pixel", { x: 2, y: 2, color: RED, frameNumber: 1 }), s("export_file", { filePath: "@DIR@/again.aseprite", outputPath: "@DIR@/copy.png", format: "spritesheet", frameNumbers: [1], overwrite: true }), s("aseprite_status", {}, ["filename"]),
    ],
  },
];

/** Commands with a reason not to run in the shared scenarios. */
export const OUTSIDE_SCENARIOS: Record<string, string> = {
  get_operation: "the connection answers it; see the operations of the real editor",
  cancel_operation: "the connection answers it; see the operations of the real editor",
  control_painting: "the simulated editor paints at once; see the painting of the real editor",
  show_human_approval: "waits for a person; test/real/approval.real.test.ts covers it with real clicks",
};
