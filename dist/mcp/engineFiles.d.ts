import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { type Atlas } from "../export/atlas.js";
import { type ProjectProfile } from "../project-profile/profile.js";
import type { WriteTarget } from "../security/safeWrite.js";
import { type AnimationInspection, type FrameEvent } from "./animationSelection.js";
import { type EditorExport } from "./editorFiles.js";
import type { AnchorTrack } from "./projectProfile.js";
export interface GamePiece {
    inspection: AnimationInspection;
    anchors: AnchorTrack[];
    events: FrameEvent[];
}
export interface EngineFiles {
    png: WriteTarget;
    godot: WriteTarget;
    atlas: WriteTarget;
}
/** `events` are the ones that went, by the frames of the sprite. */
export interface WrittenSheet {
    frames: number;
    columns: number;
    events: FrameEvent[];
    outsideProfile: string[];
    warnings: string[];
}
/** A sheet, its atlas and the same as a SpriteFrames. Either the three of them are written, or none is. */
export declare function writeEngineFiles(dispatcher: CommandDispatcher, whole: GamePiece, { files, id, assetId, delivery, profile, onlyTagged, columns, spacing, scale, texturePath, sheet, onReady }: {
    files: EngineFiles;
    id: string; /** Compared with how the project names its assets. */
    assetId?: string;
    delivery: Pick<Atlas, "delivery" | "humanApproval">;
    profile: ProjectProfile | null;
    onlyTagged: boolean;
    columns?: number;
    spacing: number;
    scale: number;
    texturePath: string;
    sheet: (params: {
        frameNumbers: number[];
        columns: number;
        spacing: number;
        scale: number;
    }) => Pick<EditorExport, "command" | "params">;
    /** Right before the files take their places: the sheet, the SpriteFrames and the atlas. */
    onReady?: (written: string[], told: WrittenSheet) => void;
}): Promise<WrittenSheet & {
    exported: Record<string, any>;
}>;
//# sourceMappingURL=engineFiles.d.ts.map