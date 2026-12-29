import { type ImageBuffer } from "../image/png.js";
import { type Artwork } from "./artHash.js";
import { type CandidateCard, type FeedbackCard, type Markers, type DecisionCard, type ReferenceCard, type StandardAnswer, type StandardCard, type Subject } from "./cards.js";
import { type LibraryConfig } from "./libraryConfig.js";
import { type LessonEntry } from "./lessons.js";
import { type StandardEntry } from "./standards.js";
import { LibraryStorage } from "./storage.js";
/**
 * Always worked out from the files. `approved` is a press of the person. `approved_in_chat` is what an agent reported, with
 * their words and where they are, in a library whose owner lets that count. Where it does not, the version goes on waiting.
 */
export type VersionState = "candidate" | "changes_requested" | "rejected" | "approved" | "approved_in_chat" | "superseded" | "conflict" | "altered";
/** How the approval in force was given. */
export interface Approval {
    at: string;
    by: "press" | "chat";
    in?: string;
}
export type OfficialState = "none" | "ok" | "missing" | "outdated" | "altered";
export interface VersionEntry {
    version: number;
    folder: string;
    state: VersionState;
    card: CandidateCard | null;
    candidateHash: string | null;
    decision: DecisionCard | null;
    /** Null once they said no after it. */
    approval: Approval | null;
    /** The report that gave it this state, when no press did, and everything that was reported of it, in order. */
    said: FeedbackEntry | null;
    reports: FeedbackEntry[];
    /** Why the version is altered or in conflict. */
    detail?: string;
}
export interface ItemEntry {
    assetId: string;
    folder: string;
    trial: boolean;
    versions: VersionEntry[];
    /** The version in force: the last one a person approved. */
    current: VersionEntry | null;
}
/** Why they did not take a version, with their words, whichever way they said it. */
export declare function whyNot({ decision, said }: Pick<VersionEntry, "decision" | "said">): {
    at: string;
    category: string;
    text: string;
} | null;
export declare const isApproved: ({ state }: Pick<VersionEntry, "state">) => boolean;
/** Said the same everywhere, so that a report is never read as a press. */
export declare function describeApproval({ approval }: Pick<VersionEntry, "approval">): string | undefined;
/** What the agent wrote down from the words of a person. Only a verdict about one version or correction changes a state. */
export interface FeedbackEntry {
    id: string;
    folder: string;
    card: FeedbackCard;
}
export interface ReferenceEntry {
    id: string;
    folder: string;
    card: ReferenceCard;
}
export interface LibraryProblem {
    code: string;
    path: string;
    detail: string;
}
export interface LibraryContents {
    items: ItemEntry[];
    references: ReferenceEntry[];
    standards: StandardEntry[];
    feedback: FeedbackEntry[];
    lessons: LessonEntry[];
    problems: LibraryProblem[];
}
export interface NewReference {
    id: string;
    title: string;
    author?: string;
    sourceUrl?: string;
    license?: string;
    allowedUse?: ReferenceCard["allowedUse"];
    subject?: Subject;
    tags?: string[];
    note?: string;
    bytes: Uint8Array;
    extension: string;
    width?: number;
    height?: number;
    /** The decoded image. Without it the reference is filed, but cannot be shown. */
    image?: ImageBuffer;
}
export interface NewVersion extends Artwork {
    assetId: string;
    subject: Subject;
    trial?: boolean;
    artFile: {
        extension: string;
        bytes: Uint8Array;
    };
    markers?: Markers;
    consulted?: CandidateCard["consulted"];
    measured?: Record<string, unknown>;
    agentOpinion?: string | null;
    selfReview?: CandidateCard["selfReview"];
    outsideReview?: CandidateCard["outsideReview"];
    pointedOut?: CandidateCard["pointedOut"];
}
export type NewFeedback = Pick<FeedbackCard, "id" | "target" | "keepMethod" | "referenceTags" | "verdict" | "saidIn" | "shown" | "points" | "quote" | "saidAt"> & {
    lesson?: Omit<NonNullable<FeedbackCard["lesson"]>, "hash">;
    subject?: Subject;
    item?: Omit<NonNullable<FeedbackCard["item"]>, "hash">;
};
export type NewStandard = Pick<StandardCard, "id" | "rule" | "source" | "limit" | "replaces"> & {
    subject?: Subject;
};
export interface PersonDecision {
    decision: DecisionCard["decision"];
    reason?: DecisionCard["reason"];
    comment?: string | null;
    shown: DecisionCard["shown"];
    /** What the window showed. The decision is refused when the version is no longer that one. */
    artHash: string;
    candidateHash: string;
}
/** "failed" means that the decision is registered and only the official copy is missing. */
export interface Publication {
    state: OfficialState | "trial" | "failed";
    files: string[];
    detail?: string;
}
export declare class ArtLibrary {
    readonly root: string;
    readonly config: LibraryConfig;
    private readonly now;
    readonly storage: LibraryStorage;
    private readonly cache;
    constructor(root: string, config?: LibraryConfig, now?: () => Date);
    /** Reads every card. Works from the files each time, so what another program or machine wrote is seen at once. */
    scan(): LibraryContents;
    /** Compares the files of a version with its card, pixel by pixel. Returns null when everything matches. */
    inspectVersion(entry: VersionEntry): string | null;
    /** Frames of an intact version, read from its sheet. */
    readFrames({ card, folder }: VersionEntry): ImageBuffer[];
    readReferencePreview({ card, folder }: ReferenceEntry): ImageBuffer | null;
    inspectReference({ card, folder }: ReferenceEntry): string | null;
    /** Whether the official copy is the version in force. */
    inspectOfficial(item: ItemEntry): OfficialState;
    /** Files an outside image. It is always "license not confirmed": only a person changes that, by editing the card. */
    addReference(input: NewReference): Promise<ReferenceEntry>;
    /** Freezes the art as a new version, waiting for a person. Two agents at once get two different numbers. */
    submit(input: NewVersion): Promise<VersionEntry>;
    /**
     * Writes what a person chose in the approval window. No tool gives this a decision: the only caller is the code
     * that receives the click.
     */
    recordPersonDecision(assetId: string, version: number, choice: PersonDecision, trial?: boolean): Promise<{
        entry: VersionEntry;
        publication: Publication;
    }>;
    /** Files a rule or a preference that waits for a person. It is not followed until then. */
    proposeStandard(input: NewStandard): Promise<StandardEntry>;
    /**
     * Files what a person said about art or about the way of making it, as the agent heard it. It is a record to look at
     * before the next drawing. What they decided of one version, or of the correction of a lesson, is kept as a report too,
     * and is told apart from a press everywhere: an approval only counts where library.json lets it, and a refusal always does.
     */
    addFeedback(input: NewFeedback): Promise<FeedbackEntry & {
        publication?: Publication;
    }>;
    /** Writes what a person answered to a proposed rule. As with decisions, no tool leads here. */
    recordPersonStandard(id: string, choice: {
        answer: StandardAnswer["answer"];
        proposalHash: string;
        comment?: string | null;
    }): Promise<StandardEntry>;
    /** The decision is already on disk, so a copy that fails must not look like a decision that failed. */
    private tryToPublish;
    /**
     * Copies the version in force to the official place. It can be repeated. A copy that somebody edited is never
     * written over, because those changes exist nowhere else.
     */
    publish(assetId: string, trial?: boolean): Promise<Publication>;
    /** Reads everything and compares it with the cards. With repair, rebuilds the index and the official copies and clears cut writes. */
    verify({ repair }?: {
        repair?: boolean;
    }): Promise<{
        checked: {
            versions: number;
            references: number;
        };
        problems: LibraryProblem[];
        repaired: string[];
    }>;
    /** Summary that depends only on the cards: the same library always gives the same text. */
    indexText({ items, references, standards, feedback, lessons }: LibraryContents): string;
    findItem({ items }: LibraryContents, assetId: string, trial?: boolean): ItemEntry | null;
    private requireItem;
    private problem;
    parseCard<T>(schema: {
        safeParse(value: unknown): {
            success: true;
            data: T;
        } | {
            success: false;
            error: any;
        };
    }, value: unknown): T;
    /** Reads a card, or takes the last reading when the file is still the same one. */
    private card;
    /** Every folder that holds versions, and whether it is a trial one. */
    private itemFolders;
    private readFeedback;
    private readStandards;
    private versionNumbers;
    private readItem;
    /** A version newer than the one that would rule, that may have been approved: its files are there and say nothing that can be read. */
    private lostApproval;
    /**
     * `sameArt` has the other versions with the very same drawing: a no to one of them is a no to all. `pressedNo` says until when a pressed
     * one counts against a report that they approved this version: for ever, when the markers are the same too and so nothing was corrected.
     */
    private readVersion;
    /** What a piece needs for being submitted later, without writing anything. Gives back its subject. */
    checkNewItem(assetId: string, subject: Subject): Subject;
    private checkAssetId;
    checkSubject(subject: Subject): Subject;
    private checkConsulted;
    private itemFolder;
    private describeSameArt;
    private officialFiles;
    /** The version that the official copy names, when nothing says that a person approves it. */
    private undecidedOfficial;
    private officialVersion;
    private belongsToAnOlderVersion;
    private readIndex;
    /** The index is only a summary, so failing to write it does not undo what was registered. verify points it out. */
    refreshIndex(): Promise<void>;
}
//# sourceMappingURL=library.d.ts.map