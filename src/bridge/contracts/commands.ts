/**
 * Contract of every command the Lua bridge accepts. This file is the single source
 * for names, parameters, access class and results: the server checks requests against
 * it, `scripts/generate-bridge-contract.mjs` copies it into the bridge, and the contract
 * tests run the same cases on the real editor and on the simulated one.
 *
 * A field is `type` when optional and `type!` when always present. Types: int, number,
 * string, bool, color, rect, point, array, object, any, `enum:a,b`, and a trailing
 * `|null` when null is a valid value. `path:read` and `path:write` are absolute paths that
 * must be inside the allowed folders of whoever asks: see accessRules.ts.
 */

/**
 * - read: never changes the document or the disk.
 * - context: changes only what is selected in the editor.
 * - paint / fill / composite: change pixels. See the painting policy.
 * - structure: changes layers, frames, tags, palette, slices or tilesets.
 * - history: undo and redo.
 * - document: creates, opens or resizes the active document.
 * - file: writes to disk.
 */
export type CommandAccess =
  | "read" | "context" | "paint" | "fill" | "composite" | "structure" | "history" | "document" | "file";

export type FieldMap = Readonly<Record<string, string>>;

export interface CommandContract {
  readonly access: CommandAccess;
  readonly params: FieldMap;
  readonly result: FieldMap;
}

/** What one exported sheet can hold: 8 directions with 30 frames and more, in a texture that game engines open. The bridge has the same numbers. */
export const SHEET_LIMITS = { frames: 1024, columns: 256, side: 16_384, pixels: 67_108_864 } as const;

/**
 * Every answer says which sprite was active at the end, and its revision. Both are of no sprite when none is open.
 * `active` has its active layer and frame, `moved` when the command itself changed them, and `userDrawing`
 * in the middle of a stroke of the user.
 */
const about = { documentId: "string|null!", revision: "int!", active: "object" } as const;

const command = (access: CommandAccess, params: FieldMap, result: FieldMap): CommandContract => ({ access, params, result: { ...about, ...result } });

const layer = { layerName: "string", layerIndex: "int" } as const;
const frame = { frameNumber: "int" } as const;
/** The longest that a frame can last, in milliseconds. */
export const MAX_FRAME_DURATION_MS = 65_535;
const preview = { returnPreview: "bool" } as const;
const target = { ...layer, ...frame, ...preview } as const;
/**
 * What painting in steps needs, unless the user turned it off in Aseprite: the authorization that came with the last
 * picture, and what the change is for. `intervention` has its number, and comes with a picture of the result.
 */
const permit = { authorization: "string", intention: "string", pass: "string" } as const;
const why = { intention: "string" } as const;
/** With `intervalMs`, the pixels appear one after the other in the editor, and the answer comes in the end. */
const brush = { ...target, ...permit, intervalMs: "int" } as const;

/** Only what is selected changes. */
const masked = { withinSelection: "bool" } as const;

/** Present when the color mode of the sprite could not hold a color as asked: [{ requested, used, index }]. */
const approximated = { approximatedColors: "array", approximatedColorCount: "int" } as const;

/** Every edit answers with these fields. `changed` is false when the sprite already was as asked, and then there is nothing to undo. */
const edited = { success: "bool!", changed: "bool!", bounds: "rect!", preview: "object", previewError: "string", ...approximated } as const;
/** Where a command wrote. `layerId` when the name is not enough, `alsoChangedFrames` when the cel is linked to others. */
const written = { layer: "string!", frameNumber: "int!", layerId: "string", alsoChangedFrames: "array" } as const;
const painted = { pixelsModified: "int!", pixelsChanged: "int!", bounds: "rect!", preview: "object", previewError: "string", undoSteps: "int", warnings: "array", intervention: "object", ...written, ...approximated } as const;
/** `warnings` when another layer has the same name. */
const newLayer = { ...edited, layerId: "string!", warnings: "array" } as const;

const opened = { success: "bool!", filename: "string!", width: "int!", height: "int!", frames: "int!", isModified: "bool!" } as const;

const cels = {
  sourceLayerName: "string", sourceLayerIndex: "int", sourceFrame: "int!",
  targetLayerName: "string", targetLayerIndex: "int", targetFrame: "int!",
  replaceExisting: "bool", ...preview,
} as const;
const celTransfer = { ...edited, sourceLayer: "string!", sourceFrame: "int!", targetLayer: "string!", targetFrame: "int!" } as const;

export const COMMAND_CONTRACTS = {
  // --- Document and status
  aseprite_status: command("read", {}, {
    connected: "bool!", hasActiveSprite: "bool!", filename: "string!", width: "int!", height: "int!", colorMode: "string!",
    layersCount: "int!", framesCount: "int!", activeLayer: "string!", activeLayerId: "string!", activeFrame: "int!",
    openDocuments: "array!", bridgeTarget: "string", remoteMode: "bool", healthCheckCount: "int",
    waitingFor: "string",
    // `steps`: each intervention needs observe_painting before it, and has the limits of the user.
    painting: "object!",
  }),
  get_sprite_info: command("read", {}, {
    width: "int!", height: "int!", colorMode: "enum:rgb,grayscale,indexed!", layers: "array!", frames: "array!",
    activeLayer: "string!", activeLayerId: "string!", activeFrame: "int!",
  }),
  get_changes_since: command("read", { documentId: "string", sinceRevision: "any", sessionId: "string" }, {
    changed: "bool!", sinceRevision: "any", currentRevision: "int!", sessionId: "string!", resyncRequired: "bool!", gap: "bool!",
    fullRefreshRequired: "bool", reason: "string", pixelsChanged: "int", bounds: "rect|null", changes: "array",
  }),
  new_sprite: command("document", { width: "int", height: "int", colorMode: "enum:rgb,grayscale,indexed", ...preview }, {
    success: "bool!", width: "int!", height: "int!", colorMode: "string!", preview: "object",
  }),
  open_sprite: command("document", { filePath: "path:read!", asAnimation: "bool" }, { ...opened, alreadyOpen: "bool!" }),
  select_document: command("document", { documentId: "string!" }, opened),
  resize_canvas: command("document", {
    width: "int!", height: "int!", anchor: "enum:top_left,center,top_right,bottom_left,bottom_right", ...preview,
  }, {
    ...edited, previousWidth: "int!", previousHeight: "int!", width: "int!", height: "int!",
    oldDimensions: "object!", newDimensions: "object!", anchor: "string!", contentOffset: "point!",
  }),

  // --- Reading pixels
  // Large pictures come as PNG. `width` and `height` are of the picture: with `region`, only a part of the canvas.
  get_canvas: command("read", { frameNumber: "int", layerName: "string", region: "rect" }, {
    width: "int!", height: "int!", frameNumber: "int!", rgbaBase64: "string", pngBase64: "string", layer: "object", region: "rect",
  }),
  get_pixel_grid: command("read", { ...layer, frameNumber: "int", format: "enum:hex,rgba,indexed,compact", region: "rect" }, {
    width: "int!", height: "int!", format: "string!", grid: "array!", palette: "array", indexedSource: "bool!",
    origin: "point", region: "rect",
  }),
  inspect_sprite: command("read", { ...layer, frameNumber: "int", format: "enum:hex,rgba,indexed,compact", region: "rect", includePixels: "bool" }, {
    width: "int!", height: "int!", rgbaBase64: "string", pngBase64: "string", activeLayer: "string!", activeFrame: "int!", pixelGrid: "object",
  }),

  // --- Painting
  set_pixels: command("paint", { pixels: "array!", ...brush }, painted),
  set_pixel: command("paint", { x: "int!", y: "int!", color: "color!", ...brush }, painted),
  erase_pixels: command("paint", { points: "array!", ...brush }, painted),
  draw_line: command("paint", { x1: "int!", y1: "int!", x2: "int!", y2: "int!", color: "color!", thickness: "int", ...masked, ...brush }, painted),
  draw_rectangle: command("paint", { x: "int!", y: "int!", width: "int!", height: "int!", color: "color!", filled: "bool", ...masked, ...brush }, painted),
  draw_ellipse: command("paint", { x: "int!", y: "int!", width: "int!", height: "int!", color: "color!", filled: "bool", ...masked, ...brush }, painted),
  flood_fill: command("fill", { x: "int!", y: "int!", color: "color!", tolerance: "int", contiguous: "bool", ...masked, ...brush }, painted),
  replace_color: command("fill", { fromColor: "color!", toColor: "color!", tolerance: "int", ...masked, ...brush }, painted),
  // Each stroke has one of pixels and erase (lists of [x, y]), line [x1, y1, x2, y2], rectangle and ellipse [x, y, width, height].
  paint_intervention: command("paint", { strokes: "array!", ...brush }, painted),
  // `resultId`, `evaluation` and `decision` are about the last intervention, and needed once after each one. Without `steps`, painting needs no authorization.
  observe_painting: command("read", { ...layer, ...frame, resultId: "string", evaluation: "string", decision: "enum:continue,correct" }, {
    width: "int!", height: "int!", rgbaBase64: "string", pngBase64: "string", layer: "string!", layerId: "string!", frameNumber: "int!", hash: "string!",
    steps: "bool!", authorization: "string", limits: "object", lastChange: "object",
  }),
  undo_intervention: command("history", { resultId: "string", evaluation: "string" }, {
    success: "bool!", changed: "bool!", steps: "array!", undoLeft: "int!", redoLeft: "int!", bounds: "rect!", preview: "object", previewError: "string", intervention: "object!",
  }),
  get_painting_log: command("read", { limit: "int" }, { success: "bool!", steps: "bool!", limits: "object!", total: "int!", interventions: "array!" }),
  batch_animation_edits: command("composite", { operations: "array!", ...preview }, {
    ...edited, operationsApplied: "int!", framesTouched: "int!", pixelsChanged: "int!", alsoChangedFrames: "array",
  }),

  // --- History
  // `steps` answers who made each one: "you", "user" or "another conversation". Those of others need `includeOthers`.
  // With `mark`, given by reserve_document or get_history, it goes back to that moment.
  undo: command("history", { steps: "int", mark: "string", includeOthers: "bool", ...preview }, { ...edited, steps: "array!", undoLeft: "int!", redoLeft: "int!" }),
  redo: command("history", { steps: "int", includeOthers: "bool", ...preview }, { ...edited, steps: "array!", undoLeft: "int!", redoLeft: "int!" }),
  // The last steps, or the ones after a mark, from the newest.
  get_history: command("read", { mark: "string", limit: "int" }, {
    success: "bool!", steps: "array!", others: "int!", undoLeft: "int!", redoLeft: "int!", mark: "string!",
  }),

  // --- Palette
  get_palette: command("read", {}, { count: "int!", colors: "array!" }),
  set_palette_color: command("structure", { index: "int!", color: "color!", ...preview }, { ...edited, index: "int!", color: "string!" }),
  find_palette_color: command("read", { color: "color!", findNearest: "bool" }, {
    success: "bool!", found: "bool!", exact: "bool!", index: "int", hex: "string", distance: "number",
  }),

  // --- Layers
  list_layers: command("read", {}, { layers: "array!" }),
  list_layer_tree: command("read", {}, { success: "bool!", layers: "array!" }),
  create_layer: command("structure", { name: "string", parentGroup: "string", ...preview }, { ...newLayer, name: "string!", parentGroup: "string|null!" }),
  create_group: command("structure", { name: "string", parentGroup: "string", ...preview }, { ...newLayer, group: "string!", parentGroup: "string|null!" }),
  rename_layer: command("structure", { oldName: "string!", newName: "string!", ...preview }, { ...newLayer, oldName: "string!", newName: "string!" }),
  delete_layer: command("structure", { name: "string!", confirm: "bool", ...why, ...preview }, { ...edited, deleted: "string!" }),
  select_layer: command("context", { name: "string!" }, { success: "bool!", activeLayer: "string!" }),
  set_layer_visibility: command("structure", { name: "string!", visible: "bool!", ...preview }, { ...edited, name: "string!", visible: "bool!" }),
  set_layer_opacity: command("structure", { name: "string!", opacity: "int!", ...preview }, { ...edited, name: "string!", opacity: "int!" }),
  move_layer: command("structure", { name: "string!", targetIndex: "int!", ...preview }, { ...edited, name: "string!", fromIndex: "int!", targetIndex: "int!" }),
  move_layer_to_group: command("structure", { name: "string!", parentGroup: "string", targetIndex: "int", ...preview }, {
    ...edited, name: "string!", parentGroup: "string|null!", stackIndex: "int",
  }),
  ungroup_layer: command("structure", { name: "string!", ...preview }, { ...edited, group: "string!", children: "array!" }),
  set_layer_blend_mode: command("structure", { ...layer, blendMode: "string!", ...preview }, { ...edited, name: "string!", blendMode: "string!" }),
  merge_down_layer: command("structure", { ...layer, confirm: "bool!", ...why, ...preview }, { ...edited, mergedLayer: "string!", resultLayer: "string!" }),
  flatten_layers: command("structure", { confirm: "bool!", ...why, ...preview }, { ...edited, layerCount: "int!", layer: "string" }),

  // --- Cels
  get_cel: command("read", { ...layer, ...frame }, { success: "bool!", hasCel: "bool!", layer: "string!", frameNumber: "int!", cel: "object" }),
  create_cel: command("structure", { ...target, ...permit, x: "int", y: "int", width: "int", height: "int", color: "color" }, {
    ...edited, layer: "string!", frameNumber: "int!", position: "point!", pixelsChanged: "int",
  }),
  delete_cel: command("structure", { ...target, ...why, confirm: "bool!" }, { ...edited, layer: "string!", frameNumber: "int!" }),
  set_cel_position: command("structure", { ...target, x: "int", y: "int", dx: "int", dy: "int" }, {
    ...edited, ...written, position: "point!",
  }),
  set_cel_opacity: command("structure", { ...target, opacity: "int!" }, { ...edited, ...written, opacity: "int!" }),
  link_cel: command("structure", cels, { ...celTransfer, linked: "bool!" }),
  unlink_cel: command("structure", target, { ...edited, ...written, linked: "bool!" }),
  copy_cel: command("structure", { ...cels, ...permit }, { ...celTransfer, copied: "bool!", intervention: "object", warnings: "array" }),
  move_cel: command("structure", { ...cels, ...why }, { ...celTransfer, moved: "bool!" }),

  // --- Slices and selection
  /** With `withKeys`, each slice also has where it is from each frame on, as a person can set by hand in the editor. */
  list_slices: command("read", { withKeys: "bool" }, { success: "bool!", slices: "array!" }),
  get_slice: command("read", { name: "string!" }, { success: "bool!", slice: "object!" }),
  create_slice: command("structure", {
    name: "string!", bounds: "rect!", center: "rect|null", pivot: "point|null", color: "color", data: "string", ...preview,
  }, { ...edited, slice: "object!" }),
  update_slice: command("structure", {
    name: "string!", newName: "string", bounds: "rect", center: "rect|null", pivot: "point|null", color: "color", data: "string", ...preview,
  }, { ...edited, slice: "object!" }),
  delete_slice: command("structure", { name: "string!", confirm: "bool!", ...preview }, { ...edited, deleted: "string!" }),
  get_selection: command("read", {}, { success: "bool!", isEmpty: "bool!", bounds: "rect|null!", origin: "point!" }),
  set_selection: command("context", {
    x: "int!", y: "int!", width: "int!", height: "int!", operation: "enum:replace,add,subtract,intersect", ...preview,
  }, { ...edited, isEmpty: "bool!", origin: "point!" }),
  clear_selection: command("context", { ...preview }, { success: "bool!", changed: "bool!", isEmpty: "bool!", bounds: "rect|null!", origin: "point!", preview: "object", previewError: "string" }),
  invert_selection: command("context", { ...preview }, { ...edited, isEmpty: "bool!", origin: "point!" }),

  // --- Tilesets
  list_tilesets: command("read", {}, { success: "bool!", tilesets: "array!" }),
  create_tileset: command("structure", { name: "string!", tileWidth: "int!", tileHeight: "int!", tileCount: "int", baseIndex: "int", ...preview }, { ...edited, tileset: "object!" }),
  delete_tileset: command("structure", { tilesetIndex: "int!", confirm: "bool!", ...preview }, { ...edited, deletedTilesetIndex: "int!" }),
  get_tile: command("read", { tilesetIndex: "int!", tileIndex: "int!" }, {
    success: "bool!", tilesetIndex: "int!", tileIndex: "int!", width: "int!", height: "int!", color: "string|null!", data: "string!", pngBase64: "string!",
  }),
  set_tile_pixels: command("paint", { tilesetIndex: "int!", tileIndex: "int!", pixels: "array!", ...preview, ...permit }, {
    ...edited, pixelsChanged: "int!", tilesetIndex: "int", tileIndex: "int", pngBase64: "string", intervention: "object",
  }),
  create_tilemap_layer: command("structure", { name: "string!", tilesetIndex: "int!", frameNumber: "int", parentGroup: "string", ...preview }, {
    ...newLayer, name: "string!", tilesetIndex: "int!", frameNumber: "int!",
  }),
  get_tilemap: command("read", { ...layer, ...frame }, {
    success: "bool!", hasCel: "bool!", layer: "string!", frameNumber: "int!", width: "int", height: "int", tileWidth: "int", tileHeight: "int",
    origin: "point", tiles: "array",
  }),
  set_tiles: command("paint", { ...target, ...permit, tiles: "array!" }, { ...edited, ...written, tilesChanged: "int!", intervention: "object" }),

  // --- Frames and tags
  inspect_animation: command("read", {}, {
    success: "bool!", width: "int!", height: "int!", colorMode: "string!", frames: "array!", tags: "array!", layers: "array!",
    totalLayers: "int!", totalCels: "int!", totalDurationMs: "int!",
  }),
  list_frames: command("read", {}, { frames: "array!" }),
  select_frame: command("context", { frameNumber: "int!" }, { success: "bool!", activeFrame: "int!" }),
  // `copyFrom` copies the cels of a frame, by the number it had before. `keepTags` leaves out the new frame of a tag that ended right before it.
  create_frame: command("structure", { afterFrame: "int", duration: "int", copyFrom: "int", mirror: "bool", keepTags: "bool", ...preview }, {
    ...edited, frameNumber: "int!", createdFrameNumber: "int!", totalFrames: "int!", durationMs: "int!", warnings: "array",
  }),
  duplicate_frame: command("structure", { frameNumber: "int!", ...preview }, { ...edited, copiedFrom: "int!", newFrameNumber: "int!", totalFrames: "int!", warnings: "array" }),
  delete_frame: command("structure", { frameNumber: "int!", confirm: "bool", ...why, ...preview }, { ...edited, deletedFrame: "int!", warnings: "array" }),
  set_frame_duration: command("structure", { frameNumber: "int!", durationMs: "int!", ...preview }, { ...edited, frameNumber: "int!", durationMs: "int!" }),
  set_frame_durations: command("structure", { durations: "array", fromFrame: "int", toFrame: "int", durationMs: "int", ...preview }, {
    ...edited, updatedFrames: "int!", durations: "array!",
  }),
  move_frame: command("structure", { fromFrame: "int!", toFrame: "int!", ...preview }, {
    success: "bool!", changed: "bool!", moved: "bool!", fromFrame: "int!", toFrame: "int!", totalFrames: "int", bounds: "rect", preview: "object",
    // The tags that have other frames now: they stay where they are. { name, fromFrame, toFrame, entered, left }.
    changedTags: "array", warnings: "array",
  }),
  list_tags: command("read", {}, { tags: "array!" }),
  // `events` is a list of { frameNumber, name, payload }, by the frames of the sprite. They stay in the file.
  create_tag: command("structure", {
    name: "string", fromFrame: "int!", toFrame: "int!", color: "color", direction: "enum:forward,reverse,pingpong,pingpong_reverse", repeats: "int", events: "array", ...preview,
  }, { ...edited, tag: "string!", repeats: "int!" }),
  update_tag: command("structure", {
    name: "string!", newName: "string", fromFrame: "int", toFrame: "int", color: "color",
    direction: "enum:forward,reverse,pingpong,pingpong_reverse", repeats: "int", events: "array", ...preview,
  }, { success: "bool!", changed: "bool!", tag: "string!", fromFrame: "int!", toFrame: "int!", repeats: "int!", warnings: "array", bounds: "rect", preview: "object", previewError: "string" }),
  delete_tag: command("structure", { name: "string!", confirm: "bool!", ...preview }, { ...edited, tag: "string!", deleted: "bool!", metadata: "object!" }),

  // --- Several commands as one, and one writer at a time
  // Every step is done, or none is. It counts as one change and as one step of undo.
  run_together: command("composite", { label: "string!", steps: "array!", ...why }, { ...edited, results: "array!" }),
  // While it lasts, the changes of other clients to the sprite are refused. Each change of the owner renews it.
  reserve_document: command("context", { seconds: "int!", reason: "string!" }, { success: "bool!", reason: "string!", seconds: "int!", mark: "string!" }),
  release_document: command("context", {}, { success: "bool!", released: "bool!" }),

  // --- Operations
  // The bridge remembers the last changes that it was asked for, by the identifier that came with them.
  // `startedAt` is when it began to remember, in seconds.
  get_operation: command("read", { operation: "string!" }, {
    success: "bool!", status: "enum:unknown,running,done,failed,cancelled", result: "object", error: "object", painting: "object", startedAt: "int!",
  }),
  // Only for the painting of the same client.
  control_painting: command("read", { action: "enum:status,pause,continue,cancel" }, { success: "bool!", active: "bool!", painted: "int", total: "int", paused: "bool" }),
  cancel_operation: command("read", { operation: "string!" }, { success: "bool!", status: "enum:cancelled,running,done,failed" }),

  // --- Files and dialogs
  // The server gives a temporary path, checks the copy, replaces the file and then marks the sprite as saved.
  save_sprite_copy: command("file", { filePath: "path:write!", expectedFilePath: "string" }, {
    success: "bool!", filePath: "string!", width: "int!", height: "int!", frames: "int!",
  }),
  mark_sprite_saved: command("file", { filePath: "path:read!", documentId: "string!", expectedRevision: "int!" }, {
    success: "bool!", filename: "string!", isModified: "bool!",
  }),
  export_png: command("file", { outputPath: "path:write!", frameNumber: "int", scale: "int", overwrite: "bool" }, {
    success: "bool!", outputPath: "string!", frameNumber: "int!", scale: "int!", width: "int!", height: "int!",
  }),
  // These two read a sprite from the disk and close it again, without touching what is open in the editor.
  inspect_file: command("read", { filePath: "path:read!" }, { success: "bool!", inspection: "object!", slices: "array!" }),
  export_file: command("file", {
    filePath: "path:read!", outputPath: "path:write!", format: "enum:png,spritesheet!", frameNumbers: "array", columns: "int", spacing: "int", scale: "int", overwrite: "bool",
  }, {
    success: "bool!", outputPath: "string!", width: "int!", height: "int!", scale: "int!", columns: "int", frames: "int!", unsavedInEditor: "bool!",
  }),
  export_sprite_sheet: command("file", {
    outputPath: "path:write!", frameNumbers: "array", tagName: "string", fromFrame: "int", toFrame: "int", layerNames: "array",
    layout: "enum:horizontal,vertical,grid", columns: "int", spacing: "int", scale: "int", overwrite: "bool",
  }, {
    success: "bool!", outputPath: "string!", frameNumbers: "array!", tagName: "string", layerNames: "array", layout: "string!",
    columns: "int!", rows: "int!", scale: "int!", spacing: "int!", width: "int!", height: "int!",
  }),
  render_animation_gif: command("file", {
    frameNumbers: "array!", tagName: "string", scale: "int", loop: "bool", outputPath: "path:write", overwrite: "bool",
  }, {
    success: "bool!", outputPath: "string", frameNumbers: "array!", durationsMs: "array!", totalDurationMs: "int!", gifDurationsMs: "array!", gifTotalDurationMs: "int!",
    width: "int!", height: "int!", scale: "int!", loop: "bool!", gifBase64: "string", sizeBytes: "int",
  }),
  load_reference_image: command("read", { filePath: "path:read!" }, { success: "bool!", width: "int!", height: "int!", colorMode: "string!", pngBase64: "string!" }),
  /** With `review`, opens the window. Without it, tells what became of it: `decided` only after a person pressed a button. */
  show_human_approval: command("read", { approvalId: "string!", contentHash: "string", review: "object" }, {
    state: "enum:open,busy,later,decided,unknown!", decision: "enum:approved,changes_requested,rejected", feedback: "string", reason: "string",
    contentHash: "string", zoom: "number", openApprovalId: "string",
  }),
} satisfies Record<string, CommandContract>;

export type CommandName = keyof typeof COMMAND_CONTRACTS;

/** Kinds of command that may be a step of run_together. */
const STEPS: ReadonlySet<CommandAccess> = new Set(["paint", "fill", "composite", "structure"]);

export function canBeStep(name: string): boolean {
  const access = contractOf(name)?.access;
  return access !== undefined && STEPS.has(access) && name !== "run_together";
}

/** Looking around needs these, and none of them changes a sprite or a file. */
const NAVIGATION: ReadonlySet<string> = new Set(["open_sprite", "select_document", "select_layer", "select_frame"]);

/** These choose a sprite, or name the one they are for in their own parameters. */
const WITHOUT_DOCUMENT: ReadonlySet<string> = new Set(["new_sprite", "open_sprite", "select_document", "mark_sprite_saved", "inspect_file", "export_file"]);

/** Commands that must say which sprite, and which revision of it, they were written for. */
export function needsDocument(name: string, params: Record<string, unknown> = {}): boolean {
  if (name === "render_animation_gif") return params.outputPath !== undefined;
  const access = contractOf(name)?.access;
  return access !== undefined && access !== "read" && !WITHOUT_DOCUMENT.has(name);
}

/** Commands that a read-only connection may send. A GIF without a path is made in memory. */
export function isReadOnlyCommand(name: string, params: Record<string, unknown> = {}): boolean {
  if (name === "render_animation_gif") return params.outputPath === undefined;
  return contractOf(name)?.access === "read" || NAVIGATION.has(name);
}

export function contractOf(name: string): CommandContract | undefined {
  return Object.prototype.hasOwnProperty.call(COMMAND_CONTRACTS, name)
    ? (COMMAND_CONTRACTS as Record<string, CommandContract>)[name]
    : undefined;
}
