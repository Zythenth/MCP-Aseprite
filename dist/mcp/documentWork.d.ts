/**
 * src/mcp/documentWork.ts
 * What an agent has in progress on each sprite: live painting, animation workflow, references,
 * checkpoints and waivers. It belongs to the sprite, so it waits while another one is active and
 * goes on when that sprite comes back, also after the server or the editor is restarted.
 */
import type { BridgeState } from "../bridge/state.js";
import { AnimationWorkflowState } from "./animationWorkflowState.js";
import { LivePaintingState } from "./livePaintingState.js";
import { ReviewState } from "./reviewState.js";
export interface SuspendedWork {
    documentId: string;
    filename: string;
    livePainting?: string;
    workflow?: string;
}
/** Folder of the work in progress, or null when nothing is kept after the server ends. */
export declare function workFolder(env?: NodeJS.ProcessEnv): string | null;
/** Folder of what people were asked to approve, and of their answers, beside the work in progress. */
export declare function approvalFolder(env?: NodeJS.ProcessEnv): string | null;
/** Folder of what the batch exports have already written. */
export declare function batchFolder(env?: NodeJS.ProcessEnv): string | null;
export declare class DocumentWork {
    private readonly state;
    private readonly folder;
    private readonly ofCall;
    /** These always answer for the active sprite. */
    readonly livePainting: LivePaintingState;
    readonly workflow: AnimationWorkflowState;
    readonly reviews: ReviewState;
    private readonly works;
    /** While no sprite is open. References loaded then go to the first sprite that opens. */
    private withoutDocument;
    private readonly touched;
    /** Several servers may run at once, one for each conversation, and each one has its own folders. */
    private readonly suffix;
    /** `ofCall` is the sprite that the running tool is about, which stays the same when the user goes to another one. */
    constructor(state: BridgeState, folder: string | null, ofCall?: () => string | null);
    /** Work of other sprites, which goes on when they are active again. */
    suspended(): SuspendedWork[];
    /** Why the work of the active sprite would not survive a restart, if that is so. */
    problem(): string | undefined;
    /** Writes what changed since the last time. Losing this file never loses art, so an error only goes to the log. */
    save(): void;
    private keep;
    /** Follows the name and the revision of the active sprite, and lets go of what nobody can come back to. */
    private follow;
    private touch;
    private create;
    private current;
    /** The same file, closed and opened again, is another sprite for the editor, but not for who works on it. */
    private reopened;
    private rebind;
    private folderOf;
    private remove;
    /** The state in one file, and each image in its own, which is written only once. */
    private write;
    /** Work left by a server that ended: of this very sprite, or of its file when the editor was restarted too. */
    private restore;
    /** The newest first. Deletes the ones that nobody came back for. */
    private abandoned;
}
//# sourceMappingURL=documentWork.d.ts.map