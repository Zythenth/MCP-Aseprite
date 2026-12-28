import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { type AnimationInspection } from "../mcp/animationSelection.js";
import { type AnchorTrack } from "../mcp/projectProfile.js";
import type { Artwork } from "./artHash.js";
export interface Capture extends Artwork {
    document: Buffer;
    inspection: AnimationInspection;
    revision: number;
    anchors: AnchorTrack[];
}
/**
 * Takes the pixels of every frame and the document itself, all of the same moment. If anything changes in the
 * editor meanwhile, nothing is taken.
 */
export declare function captureActiveSprite(dispatcher: CommandDispatcher, folder: string): Promise<Capture>;
/** What the server sees in the art. It informs the person who decides and never decides. */
export declare function measureCapture({ frames, inspection }: Capture, palette?: string[]): Promise<Record<string, unknown>>;
//# sourceMappingURL=capture.d.ts.map