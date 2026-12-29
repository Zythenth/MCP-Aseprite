import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { type Atlas } from "../export/atlas.js";
import type { RegionTrack } from "../export/regions.js";
import { type ProjectProfile } from "../project-profile/profile.js";
import type { WriteTarget } from "../security/safeWrite.js";
import { type AnimationInspection, type FrameEvent } from "./animationSelection.js";
import { type EditorExport } from "./editorFiles.js";
import type { AnchorTrack } from "./projectProfile.js";
export interface GamePiece {
    inspection: AnimationInspection;
    anchors: AnchorTrack[];
    events: FrameEvent[];
    regions: RegionTrack[]; /** Why a slice did not become a region. */
    leftOut: string[];
}
export interface EngineFiles {
    png: WriteTarget;
    godot: WriteTarget;
    atlas: WriteTarget;
}
/** `events` are the ones that went, by the frames of the sprite. */
export interface WrittenSheet {
    frames: number; /** Not when the frames were cut. */
    columns?: number;
    events: FrameEvent[];
    outsideProfile: string[];
    warnings: string[]; /** Pixels of the sheet before and after the empty margins were cut. */
    trimmed?: {
        before: number;
        after: number;
    };
}
/** A sheet, its atlas and the same as a SpriteFrames. Either the three of them are written, or none is. */
export declare function writeEngineFiles(dispatcher: CommandDispatcher, whole: GamePiece, { files, id, assetId, delivery, profile, onlyTagged, trim, columns, spacing, scale, texturePath, sheet, onReady, more }: {
    files: EngineFiles;
    id: string; /** Compared with how the project names its assets. */
    assetId?: string;
    delivery: Pick<Atlas, "delivery" | "humanApproval">;
    profile: ProjectProfile | null;
    onlyTagged: boolean; /** Cuts the empty margins of each frame. */
    trim: boolean;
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
    /** What Godot opens besides the SpriteFrames, each in a file of its own: where the one with this ending goes. */
    more?: {
        tileSet: boolean;
        pieces: boolean;
        target: (ending: string) => WriteTarget;
    };
    /** Right before the files take their places: the sheet, the SpriteFrames and the atlas. */
    onReady?: (written: string[], told: WrittenSheet) => void;
}): Promise<WrittenSheet & {
    exported: Record<string, any>;
    resources: string[];
}>;
//# sourceMappingURL=engineFiles.d.ts.map