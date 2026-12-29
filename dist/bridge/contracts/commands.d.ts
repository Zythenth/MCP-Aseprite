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
export type CommandAccess = "read" | "context" | "paint" | "fill" | "composite" | "structure" | "history" | "document" | "file";
export type FieldMap = Readonly<Record<string, string>>;
export interface CommandContract {
    readonly access: CommandAccess;
    readonly params: FieldMap;
    readonly result: FieldMap;
}
/** What one exported sheet can hold: 8 directions with 30 frames and more, in a texture that game engines open. The bridge has the same numbers. */
export declare const SHEET_LIMITS: {
    readonly frames: 1024;
    readonly columns: 256;
    readonly side: 16384;
    readonly pixels: 67108864;
};
/** The longest that a frame can last, in milliseconds. */
export declare const MAX_FRAME_DURATION_MS = 65535;
export declare const COMMAND_CONTRACTS: {
    aseprite_status: CommandContract;
    get_sprite_info: CommandContract;
    get_changes_since: CommandContract;
    new_sprite: CommandContract;
    open_sprite: CommandContract;
    select_document: CommandContract;
    resize_canvas: CommandContract;
    get_canvas: CommandContract;
    get_pixel_grid: CommandContract;
    inspect_sprite: CommandContract;
    set_pixels: CommandContract;
    set_pixel: CommandContract;
    erase_pixels: CommandContract;
    draw_line: CommandContract;
    draw_rectangle: CommandContract;
    draw_ellipse: CommandContract;
    flood_fill: CommandContract;
    replace_color: CommandContract;
    paint_intervention: CommandContract;
    observe_painting: CommandContract;
    undo_intervention: CommandContract;
    get_painting_log: CommandContract;
    batch_animation_edits: CommandContract;
    undo: CommandContract;
    redo: CommandContract;
    get_history: CommandContract;
    get_palette: CommandContract;
    set_palette_color: CommandContract;
    find_palette_color: CommandContract;
    list_layers: CommandContract;
    list_layer_tree: CommandContract;
    create_layer: CommandContract;
    create_group: CommandContract;
    rename_layer: CommandContract;
    delete_layer: CommandContract;
    select_layer: CommandContract;
    set_layer_visibility: CommandContract;
    set_layer_opacity: CommandContract;
    move_layer: CommandContract;
    move_layer_to_group: CommandContract;
    ungroup_layer: CommandContract;
    set_layer_blend_mode: CommandContract;
    merge_down_layer: CommandContract;
    flatten_layers: CommandContract;
    get_cel: CommandContract;
    create_cel: CommandContract;
    delete_cel: CommandContract;
    set_cel_position: CommandContract;
    set_cel_opacity: CommandContract;
    link_cel: CommandContract;
    unlink_cel: CommandContract;
    copy_cel: CommandContract;
    move_cel: CommandContract;
    /** With `withKeys`, each slice also has where it is from each frame on, as a person can set by hand in the editor. */
    list_slices: CommandContract;
    get_slice: CommandContract;
    create_slice: CommandContract;
    update_slice: CommandContract;
    delete_slice: CommandContract;
    get_selection: CommandContract;
    set_selection: CommandContract;
    clear_selection: CommandContract;
    invert_selection: CommandContract;
    list_tilesets: CommandContract;
    create_tileset: CommandContract;
    delete_tileset: CommandContract;
    get_tile: CommandContract;
    set_tile_pixels: CommandContract;
    create_tilemap_layer: CommandContract;
    get_tilemap: CommandContract;
    set_tiles: CommandContract;
    inspect_animation: CommandContract;
    list_frames: CommandContract;
    select_frame: CommandContract;
    create_frame: CommandContract;
    duplicate_frame: CommandContract;
    delete_frame: CommandContract;
    set_frame_duration: CommandContract;
    set_frame_durations: CommandContract;
    move_frame: CommandContract;
    list_tags: CommandContract;
    create_tag: CommandContract;
    update_tag: CommandContract;
    delete_tag: CommandContract;
    run_together: CommandContract;
    reserve_document: CommandContract;
    release_document: CommandContract;
    get_operation: CommandContract;
    control_painting: CommandContract;
    cancel_operation: CommandContract;
    save_sprite_copy: CommandContract;
    mark_sprite_saved: CommandContract;
    export_png: CommandContract;
    inspect_file: CommandContract;
    export_file: CommandContract;
    export_sprite_sheet: CommandContract;
    render_animation_gif: CommandContract;
    load_reference_image: CommandContract;
    /** With `review`, opens the window. Without it, tells what became of it: `decided` only after a person pressed a button. */
    show_human_approval: CommandContract;
};
export type CommandName = keyof typeof COMMAND_CONTRACTS;
export declare function canBeStep(name: string): boolean;
/** Commands that must say which sprite, and which revision of it, they were written for. */
export declare function needsDocument(name: string, params?: Record<string, unknown>): boolean;
/** Commands that a read-only connection may send. A GIF without a path is made in memory. */
export declare function isReadOnlyCommand(name: string, params?: Record<string, unknown>): boolean;
export declare function contractOf(name: string): CommandContract | undefined;
//# sourceMappingURL=commands.d.ts.map