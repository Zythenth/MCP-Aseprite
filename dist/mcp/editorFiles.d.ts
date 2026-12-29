import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { type WriteTarget } from "../security/safeWrite.js";
type ExportCommand = "export_png" | "export_file" | "export_sprite_sheet" | "render_animation_gif";
export interface EditorExport {
    command: ExportCommand;
    params: Record<string, unknown>;
    target: WriteTarget;
    /** Changes the file that the editor wrote, before anything is made from it. Answers its new size. */
    rework?: (file: string) => {
        width: number;
        height: number;
    };
}
/**
 * Exports files that only appear, or replace the old ones, after all of them were read back
 * whole. `texts` go with them: either everything is written or nothing is. A text may be made from the exported files.
 */
export declare function exportFromEditor(dispatcher: CommandDispatcher, exports: EditorExport[], texts?: Array<{
    target: WriteTarget;
    text: string | ((exported: string[]) => string);
}>, 
/** Called with the finished files right before they take their places. */
onReady?: (exported: string[], results: Array<Record<string, any>>, texts: string[]) => void): Promise<Array<Record<string, any>>>;
export interface SavedSprite {
    success: true;
    filename: string;
    sizeBytes: number;
    isModified: boolean;
    revision: number;
    message: string;
    warnings?: string[];
}
/**
 * Saves the active sprite. The editor writes a copy, the copy is read back and replaces the
 * file, and only then does the sprite take the name and stop being marked as modified.
 */
export declare function saveActiveSprite(dispatcher: CommandDispatcher, target: WriteTarget, current?: {
    filename: string;
}): Promise<SavedSprite>;
export {};
//# sourceMappingURL=editorFiles.d.ts.map