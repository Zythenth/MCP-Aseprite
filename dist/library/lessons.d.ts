import { type ImageBuffer } from "../image/png.js";
import { type CorrectionAnswer, type CorrectionCard, type FeedbackCard, type LessonCard, type LessonPicture, type Subject } from "./cards.js";
import type { ArtLibrary, FeedbackEntry, ItemEntry, LibraryProblem, VersionEntry } from "./library.js";
/**
 * Worked out from the files, like the state of a version. `approved` is a press of the person. `approved_in_chat` is what
 * an agent reported, with their words and where they are, in a library whose owner lets that count. `said_approved` is the
 * same report where it does not count, so it goes on waiting for the press.
 */
export type CorrectionState = "waiting" | "better" | "said_approved" | "approved_in_chat" | "approved" | "refused" | "changes" | "altered";
export interface CorrectionEntry {
    number: number;
    folder: string;
    state: CorrectionState;
    card: CorrectionCard;
    hash: string;
    /** The press that is in force. A refusal said after it ends it, and then they can press again. */
    answer: CorrectionAnswer | null;
    /** The report that gave it this state, when no press did. */
    said: FeedbackEntry | null;
    /** Everything that they were reported to say of it, in order. */
    reports: FeedbackEntry[];
    presses: number;
    detail?: string;
}
/** `withdrawn` by the person, or `replaced` by a lesson that reads the same criticism better. */
export type LessonState = "open" | "withdrawn" | "replaced" | "altered";
export interface LessonEntry {
    id: string;
    folder: string;
    state: LessonState;
    card: LessonCard;
    hash: string;
    corrections: CorrectionEntry[];
    detail?: string;
}
export interface NewLessonPicture {
    image: ImageBuffer;
    region?: LessonPicture["region"];
}
export type NewLesson = Pick<LessonCard, "id" | "from" | "excerpt" | "aspects" | "traits" | "diagnosis" | "principle" | "lookFor" | "over" | "replaces"> & {
    anyDrawing?: boolean;
    subject?: Subject;
    picture: NewLessonPicture;
};
export interface NewCorrection {
    lesson: string;
    change: string;
    picture: NewLessonPicture;
    shown?: CorrectionCard["shown"];
}
/** Of the real art. An enlarged picture hides how it reads at its size. */
export declare const LARGEST_PICTURE = 512;
export declare const isGoodExample: (state: CorrectionState) => boolean;
type ReadCard = <T>(schema: {
    _output: T;
} & Record<string, any>, file: string) => {
    value: T;
    hash: string;
} | null;
/** They did not take it, for good or as it is. */
export declare const isNo: (said: CorrectionState | FeedbackCard["verdict"]) => boolean;
interface Press {
    answer: "approved" | "refused";
    answeredAt: string;
}
type Settled<P extends Press> = Pick<CorrectionEntry, "state" | "said"> & {
    answer: P | null;
};
/**
 * Goes through what they pressed and were reported to say, in the order of time. A refusal always counts, and at the same
 * instant it goes last. After it, only an approval brings the correction back: praise does not, and neither does the press
 * that came before. What they refused by a press is not changed by any report. It is the same for a version and a correction.
 */
export declare function settle<P extends Press>(answers: readonly P[], reports: readonly FeedbackEntry[], chatApprovals: boolean): Settled<P>;
/** Every lesson with its corrections. What cannot be read is told in `problems` and stays out. */
export declare function readLessons(library: ArtLibrary, read: ReadCard, feedback: readonly FeedbackEntry[], problems: LibraryProblem[]): LessonEntry[];
/** The correction to show: the last one that they took as good, or the last one tried. */
export declare const bestCorrection: ({ corrections }: LessonEntry) => CorrectionEntry | null;
/** What was learned from art that a person criticized. It adds files and never changes the ones that are there. */
export declare class ArtLessons {
    private readonly library;
    private readonly now;
    constructor(library: ArtLibrary, now?: () => Date);
    /** Files what the agent understood of a criticism that is already in the library. */
    add({ picture, anyDrawing, subject, ...input }: NewLesson): Promise<LessonEntry>;
    /** Files one try at solving the problem. It waits for the person, whatever the agent thinks of it. */
    addCorrection({ lesson: id, change, picture, shown }: NewCorrection): Promise<CorrectionEntry>;
    /** Writes what a person pressed. As with decisions, no tool leads here. */
    recordPersonAnswer(id: string, number: number, choice: {
        answer: CorrectionAnswer["answer"];
        correctionHash: string;
        comment?: string | null;
    }): Promise<CorrectionEntry>;
    /** The picture of a lesson or of a correction, or why it cannot be shown. */
    inspect({ card, folder }: {
        card: {
            picture: LessonPicture;
        };
        folder: string;
    }): string | null;
    picture({ card, folder }: {
        card: {
            picture: LessonPicture;
        };
        folder: string;
    }): ImageBuffer;
    /** A better reading of the same criticism, and not a way to put another one in its place. */
    private checkReplaced;
    /** The lessons that this one took the place of, one after the other. A better reading keeps the criticism, and does not end what the earlier ones pointed at. */
    replacedBy(lesson: LessonEntry): LessonEntry[];
    private require;
    private frozen;
}
/** Clocks differ by this much. Later than that, an approval could go ahead of a refusal that is still to come. */
export declare const CLOCK_SLACK_MS: number;
/** What has to be true before the words of a person about a correction are filed. Gives back the hash of what they saw. */
export declare function checkSaidOfLesson(lessons: readonly LessonEntry[], { lesson, verdict, saidAt }: Pick<FeedbackCard, "lesson" | "verdict" | "saidAt">, inspect: (entry: CorrectionEntry) => string | null): string | undefined;
/** The same for one version of a piece. Gives back the hash of what they saw. */
export declare function checkSaidOfVersion(item: ItemEntry | null, { item: about, saidAt, shown }: Pick<FeedbackCard, "item" | "saidAt" | "shown">, inspect: (entry: VersionEntry) => string | null, now: Date): string;
/** What the search asks about: what will be drawn, and what it has. */
export interface LessonTopic extends Subject {
    traits?: string[];
}
export interface FoundLesson {
    entry: LessonEntry;
    why: string;
}
/** With too little in common to be asked about, and enough to be named. */
export interface HeldLesson {
    entry: LessonEntry;
    shares: string[];
}
export declare const sameWord: (left: string, right: string) => boolean;
/** The lessons for what will be drawn, the closest first, and the newest criticism first among equals. */
export declare function findLessons({ lessons, feedback }: {
    lessons: readonly LessonEntry[];
    feedback: readonly FeedbackEntry[];
}, topic: LessonTopic): {
    found: FoundLesson[];
    held: HeldLesson[];
    others: LessonEntry[];
};
/** The other lessons that criticize this very picture: the correction of one problem can be where the next one shows. */
export declare const criticizedIn: (lessons: readonly LessonEntry[], correction: CorrectionEntry) => string[];
/**
 * Whether a newer one of these lessons starts from the correction of this one, in the same place: the same part of the same
 * drawing, criticized again. Another problem of that drawing, or one of all of it, is a story of its own.
 */
export declare function goesOn(lessons: readonly LessonEntry[], entry: LessonEntry, among: readonly string[]): boolean;
/** Said the same everywhere, so that a report is never read as a press. */
export declare function describeCorrection({ state, said, answer }: CorrectionEntry): string;
export {};
//# sourceMappingURL=lessons.d.ts.map