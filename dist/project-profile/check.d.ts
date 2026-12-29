import type { ImageBuffer } from "../image/png.js";
import type { Subject } from "../library/cards.js";
import { type ProjectProfile } from "./profile.js";
export interface PieceToCheck {
    assetId?: string;
    subject: Subject;
    width: number;
    height: number;
    frames: readonly ImageBuffer[];
    tags: ReadonlyArray<{
        name: string;
        from: number;
        to: number;
        loops: boolean;
    }>;
    /** What is known of anchors and events. Without it, they are not checked. */
    anchors?: ReadonlyArray<{
        name: string;
        positions: ReadonlyArray<unknown | null>;
    }>;
    events?: ReadonlyArray<{
        name: string;
        frameNumber: number;
    }>;
}
export interface Deviation {
    rule: "asset_id" | "faction" | "type" | "category" | "size" | "color" | "partial_alpha" | "tag_name" | "action" | "direction" | "frame_count" | "loop" | "anchor" | "event" | "tile_seam";
    message: string;
    /** Frames with the problem, from 1. */
    frames?: number[];
    /** The first pixels with the problem, in each color. */
    pixels?: Array<{
        frame: number;
        x: number;
        y: number;
        color: string;
    }>;
    count?: number;
}
/** Where a piece differs from the profile. The rules are the ones of the project, and nothing is refused here. */
export declare function checkAgainstProfile(profile: ProjectProfile, piece: PieceToCheck): Deviation[];
/** One line for each, for an agent. */
export declare function describeDeviation({ message, frames, count, pixels }: Deviation): string;
//# sourceMappingURL=check.d.ts.map