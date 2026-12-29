import { type ProjectProfile } from "../project-profile/profile.js";
import type { Subject } from "./cards.js";
import { type ArtLibrary, type ItemEntry } from "./library.js";
/** With a second dot, so that it is not the official copy of any item. */
export declare const PROJECT_COPY_RECORD = "project.copy.json";
export interface ProjectCopy {
    /** "none": nothing is approved, or it is a trial piece. "not_approved": what was sent is still there, and the person no longer approves it. "altered": a file there is not from the library, and it is never written over. */
    state: "none" | "ok" | "missing" | "outdated" | "altered" | "failed" | "not_approved";
    files: string[];
    /** Files beside them that a program that syncs folders seems to have left. */
    clashes?: string[];
    detail?: string;
}
type Delivery = NonNullable<ProjectProfile["delivery"]>;
/**
 * Takes the version that a person approved to the folders of the project, as its profile says. Each file has the exact
 * content that was approved, and what is there is always compared by hash.
 */
export declare class ProjectDelivery {
    private readonly library;
    private readonly profile;
    private readonly projectRoot;
    private readonly roots;
    private readonly delivery;
    constructor(library: ArtLibrary, profile: ProjectProfile & {
        delivery: Delivery;
    }, projectRoot: string, roots: string[]);
    /** Where the files of a piece go. Fails when the subject lacks something that the path needs. */
    plan(assetId: string, subject: Subject): Record<keyof Delivery, string | undefined>;
    inspect(item: ItemEntry): ProjectCopy;
    /** Nothing is in force any more, and what had been sent still says that it is approved. A game may use it, so only a person takes it away. */
    private leftThere;
    /** Copies the approved version to the project. It can be repeated, and does nothing when everything is there. */
    deliver(assetId: string): Promise<ProjectCopy>;
    /** Two names can become the same path, as "{entity}-{assetId}" with "a-b" and "c", or with "a" and "b-c". */
    private explainForeign;
    private absolute;
    private hashOf;
    private recordOf;
    private sent;
    /** Only from the version in force, so the same version and profile always give the same bytes. */
    private filesOf;
}
export {};
//# sourceMappingURL=delivery.d.ts.map