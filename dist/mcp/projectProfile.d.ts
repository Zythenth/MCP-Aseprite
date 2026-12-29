import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { anchorPositions, type SliceWithKeys } from "../export/anchors.js";
import { type RegionTrack } from "../export/regions.js";
import type { ImageBuffer } from "../image/png.js";
import type { Subject } from "../library/cards.js";
import { type Deviation } from "../project-profile/check.js";
import type { ProjectProfile } from "../project-profile/profile.js";
import { type AnimationInspection } from "./animationSelection.js";
export interface AnchorTrack {
    name: string;
    positions: ReturnType<typeof anchorPositions>;
}
/** The slices that work as anchors, or the ones that were asked for, with their place in every frame. */
export declare function readAnchors(dispatcher: CommandDispatcher, frames: number, wanted?: readonly string[]): Promise<AnchorTrack[]>;
export declare function readSlices(dispatcher: CommandDispatcher): Promise<SliceWithKeys[]>;
/** The slices that go as named pieces of the art: the ones that were asked for, or the ones divided in nine. Of these, one that cannot go only gives a warning. */
export declare function regionsOf(slices: readonly SliceWithKeys[], frames: number, canvas: {
    width: number;
    height: number;
}, wanted?: readonly string[]): {
    regions: RegionTrack[];
    leftOut: string[];
};
export declare function anchorsOf(slices: readonly SliceWithKeys[], frames: number, wanted?: readonly string[]): AnchorTrack[];
/** Compares the sprite of the editor, whose frames were already read, with the profile. */
export declare function checkSprite(dispatcher: CommandDispatcher, profile: ProjectProfile, { inspection, frames, events, ...about }: {
    inspection: AnimationInspection;
    frames: readonly ImageBuffer[];
    assetId?: string;
    subject: Subject;
    events?: ReadonlyArray<{
        name: string;
        frameNumber: number;
    }>;
    anchors?: AnchorTrack[];
}): Promise<Deviation[]>;
//# sourceMappingURL=projectProfile.d.ts.map