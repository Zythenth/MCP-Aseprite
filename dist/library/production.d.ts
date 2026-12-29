import { type Subject } from "./cards.js";
import { type ArtLibrary, type LibraryProblem } from "./library.js";
/** After this, a piece that somebody took and never submitted goes to whoever asks. */
export declare const ABANDONED_AFTER_MS: number;
export type ProductionState = "expected" | "in_progress" | "submitted" | "returned" | "approved" | "set_aside";
export declare const PRODUCTION_STATES: readonly ProductionState[];
export interface ProductionEntry {
    assetId: string;
    subject: Subject;
    note?: string;
    state: ProductionState;
    /** The version that waits or is in force, or the one to be made. */
    version: number;
    worker?: string;
    since?: string;
    /** Why it came back or was put aside. */
    because?: string;
}
export interface NewExpected {
    assetId: string;
    subject: Subject;
    note?: string;
}
/**
 * The pieces that a project needs and how far each one is. Everything is read from the files each time, so a program
 * that was cut in any place goes on from what is on the disk.
 */
export declare class ArtProduction {
    private readonly library;
    private readonly now;
    constructor(library: ArtLibrary, now?: () => Date);
    private get folder();
    /** One entity after the other, in the same order as the queue of decisions. */
    list(problems?: LibraryProblem[]): ProductionEntry[];
    /** `cards` is how many the piece had for its next version. A new one takes the number after it, or fails. */
    private read;
    /** Either every piece is good and all are written, or none is. After a cut, the same list goes on from where it stopped. */
    expect(pieces: readonly NewExpected[]): Promise<{
        added: number;
        already: number;
    }>;
    /**
     * What this worker does now: what it had already taken and did not submit, or else the next piece that is free. Two
     * workers never get the same one, because only one of them can create the card.
     */
    take(worker: string, { assetId, ...subject }?: Subject & {
        assetId?: string;
    }): {
        entry: ProductionEntry;
        resumed: boolean;
    } | null;
    /** For a piece that cannot be made now, so that it does not come back at every request. Whoever names it takes it again. */
    setAside(worker: string, assetId: string, why: string): void;
    /** The cards of one version have numbers, and nobody writes over one. False when somebody else took the number first. */
    private write;
    private workFile;
    private workCards;
    private stateOf;
}
/** How many pieces of each state there are, in all and in each entity that is not finished. */
export declare function countProduction(entries: readonly ProductionEntry[]): {
    total: Record<string, number>;
    entities: Array<{
        entity: string;
    } & Record<string, unknown>>;
    finished: number;
};
//# sourceMappingURL=production.d.ts.map