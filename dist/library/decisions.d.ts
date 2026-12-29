import { type ApprovalWindow, type PersonAnswer, type Review, type WindowState } from "../approval/approvalWindow.js";
import type { Subject } from "./cards.js";
import type { ProjectCopy, ProjectDelivery } from "./delivery.js";
import { type CorrectionEntry, type LessonEntry } from "./lessons.js";
import type { ArtLibrary, ItemEntry, Publication, VersionEntry } from "./library.js";
import { LibraryError } from "./libraryConfig.js";
import type { StandardEntry } from "./standards.js";
export type Waiting = {
    kind: "version";
    item: ItemEntry;
    entry: VersionEntry;
} | {
    kind: "standard";
    entry: StandardEntry;
} | {
    kind: "correction";
    lesson: LessonEntry;
    entry: CorrectionEntry;
};
export interface Decided {
    what: Waiting;
    answer: PersonAnswer;
    publication?: Publication;
    projectCopy?: ProjectCopy;
}
export interface DecisionFilter extends Subject {
    assetId?: string;
    version?: number;
    standardId?: string;
    lessonId?: string;
    trial?: boolean;
}
declare const nameOf: (what: Waiting) => string;
/** What waits for a person, one entity after the other. Of each item, only the newest version that nobody has passed over. */
export declare function listWaiting(library: ArtLibrary, { assetId, version, standardId, lessonId, trial, ...subject }?: DecisionFilter): Waiting[];
/**
 * Puts one after the other on the screen until time is over, the person closes a window without deciding, or nothing
 * waits. This is the only place that takes an answer of a person to the library. One that cannot be judged is passed
 * over and told in `skipped`, so that it does not hold the others.
 */
export declare function decideWaiting(library: ArtLibrary, window: ApprovalWindow, waiting: readonly Waiting[], deadline: number, delivery?: ProjectDelivery | null, anyway?: (what: Waiting) => string | null): Promise<{
    decided: Decided[];
    skipped: Array<{
        what: Waiting;
        why: LibraryError;
    }>;
    stopped: WindowState["state"] | null;
    at: Waiting | null;
}>;
/** The decision is already on disk, so a copy that fails must not look like a decision that failed. */
export declare function tryToDeliver(delivery: ProjectDelivery, assetId: string): Promise<ProjectCopy>;
export declare function reviewVersion(library: ArtLibrary, item: ItemEntry, entry: VersionEntry): Review;
export declare function reviewStandard({ card, proposalHash }: StandardEntry): Review;
/** A correction beside what was criticized. What is approved is the example, and not the piece that it came from. */
export declare function reviewCorrection(library: ArtLibrary, lesson: LessonEntry, entry: CorrectionEntry): Review;
export { nameOf as nameWaiting };
//# sourceMappingURL=decisions.d.ts.map