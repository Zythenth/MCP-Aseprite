import { z } from "zod";
import type { ReviewView } from "../image/reviewPictures.js";
import type { LessonNote } from "./reviewState.js";
export declare const PICTURES = "pictures";
/** What a drawing of any kind is looked at for. */
export declare const LOOKED_AT: {
    readonly reading: "At real size, before you open anything enlarged: what is it, what is it doing, and in which order do you read its parts? Write what you see, and not what it may be meant to be.";
    readonly parts: "Still at real size: name each main part and say where it is. One that you cannot tell there, or took for something else at first, is a finding, even if it is clear when enlarged.";
    readonly anatomy: "Follow each limb or piece from where it starts to its tip. How does each joint bend, and which piece shows it? Can it work?";
    readonly proportion: "Beside the others, is each part of the right size, length and thickness?";
    readonly posture: "Where does each part of a limb point, up to the tip, and what gesture do they make together? A change of direction may be meant, but tell it. What is it ready to do, by its pose alone?";
    readonly overlap: "Where one part passes in front of another, is it clear which one is in front, and where each of them ends?";
    readonly readability: "At real size and as a shape, what cannot be recognized, or is taken for something else? Does it get lost on one of the grounds?";
    readonly coherence: "Does every part belong to the same thing: material, joints, line, detail and light? Is there a piece that nothing explains?";
    readonly how_much_it_harms: "Weigh a finding by what it does to how the drawing reads, not by how large the place is. High: at real size or in the shape alone, a main part or the whole reads as something else, or as nothing, also when that is on only one of the grounds. Medium: the part is recognized, but looks loose, broken, without a use, or unlike the rest. Low: it is seen only when enlarged, and nothing is understood differently. One cause is one finding, with the weight of all that it does. A few pixels can harm a whole part, as where two parts join, unless being thin is the idea there.";
    readonly before_you_write: "What is good only when enlarged is not yet good at real size: say in which picture you see it. See that each doubt of your first impression became a finding or got an answer. When a big problem is found, look for the smaller ones in the same place too.";
};
export declare const REVIEW_ASPECTS: readonly ["anatomy", "proportion", "posture", "overlap", "readability", "coherence"];
export declare const KNEW: readonly ["nothing", "another_version", "the_request", "earlier_criticism", "artist_reasons"];
export declare const SEVERITIES: readonly ["high", "medium", "low"];
declare const defect: z.ZodObject<{
    id: z.ZodString;
    aspect: z.ZodString;
    at: z.ZodOptional<z.ZodArray<z.ZodNumber>>;
    seen: z.ZodString;
    verdict: z.ZodEnum<{
        limit: "limit";
        intended: "intended";
        fix: "fix";
    }>;
    tried: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type ArtistDefect = z.infer<typeof defect>;
declare const packetSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"art_review">;
    id: z.ZodString;
    createdAt: z.ZodString;
    width: z.ZodNumber;
    height: z.ZodNumber;
    painted: z.ZodArray<z.ZodNumber>;
    frames: z.ZodArray<z.ZodNumber>;
    imageHashes: z.ZodArray<z.ZodString>;
    pictures: z.ZodArray<z.ZodObject<{
        file: z.ZodString;
        shows: z.ZodString;
        sha256: z.ZodString;
        check: z.ZodString;
    }, z.core.$strict>>;
    questions: z.ZodRecord<z.ZodString, z.ZodString>;
    alsoLookFor: z.ZodArray<z.ZodString>;
    artistSealed: z.ZodString;
}, z.core.$strict>;
export type ReviewPacket = z.infer<typeof packetSchema>;
declare const artistSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"artist_view">;
    id: z.ZodString;
    drawing: z.ZodString;
    parts: z.ZodArray<z.ZodArray<z.ZodNumber>>;
    asked: z.ZodArray<z.ZodString>;
    defects: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        aspect: z.ZodString;
        at: z.ZodOptional<z.ZodArray<z.ZodNumber>>;
        seen: z.ZodString;
        verdict: z.ZodEnum<{
            limit: "limit";
            intended: "intended";
            fix: "fix";
        }>;
        tried: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    lessons: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        aspects: z.ZodArray<z.ZodString>;
        quoted: z.ZodString;
        lookFor: z.ZodString;
    }, z.core.$strict>>;
    round: z.ZodNumber;
}, z.core.$strict>;
export type ArtistView = z.infer<typeof artistSchema>;
export declare const findingInput: z.ZodObject<{
    aspect: z.ZodEnum<{
        anatomy: "anatomy";
        proportion: "proportion";
        coherence: "coherence";
        posture: "posture";
        overlap: "overlap";
        readability: "readability";
    }>;
    severity: z.ZodEnum<{
        low: "low";
        medium: "medium";
        high: "high";
    }>;
    picture: z.ZodString;
    region: z.ZodArray<z.ZodNumber>;
    seen: z.ZodString;
    problem: z.ZodString;
}, z.core.$strict>;
declare const firstSchema: z.ZodObject<{
    reviewer: z.ZodObject<{
        role: z.ZodEnum<{
            person: "person";
            other_agent: "other_agent";
            artist: "artist";
        }>;
        knew: z.ZodArray<z.ZodEnum<{
            artist_reasons: "artist_reasons";
            nothing: "nothing";
            another_version: "another_version";
            the_request: "the_request";
            earlier_criticism: "earlier_criticism";
        }>>;
    }, z.core.$strict>;
    opened: z.ZodArray<z.ZodString>;
    reading: z.ZodString;
    parts: z.ZodArray<z.ZodObject<{
        part: z.ZodString;
        region: z.ZodArray<z.ZodNumber>;
        told: z.ZodBoolean;
        finding: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    aspects: z.ZodRecord<z.ZodEnum<{
        anatomy: "anatomy";
        proportion: "proportion";
        coherence: "coherence";
        posture: "posture";
        overlap: "overlap";
        readability: "readability";
    }> & z.core.$partial, z.ZodString>;
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"first_look">;
    id: z.ZodString;
    packet: z.ZodString;
    findings: z.ZodArray<z.ZodObject<{
        aspect: z.ZodEnum<{
            anatomy: "anatomy";
            proportion: "proportion";
            coherence: "coherence";
            posture: "posture";
            overlap: "overlap";
            readability: "readability";
        }>;
        severity: z.ZodEnum<{
            low: "low";
            medium: "medium";
            high: "high";
        }>;
        picture: z.ZodString;
        region: z.ZodArray<z.ZodNumber>;
        seen: z.ZodString;
        problem: z.ZodString;
        id: z.ZodString;
    }, z.core.$strict>>;
    recordedAt: z.ZodString;
}, z.core.$strict>;
export type FirstLook = z.infer<typeof firstSchema>;
export type Finding = FirstLook["findings"][number];
declare const askedSchema: z.ZodObject<{
    asked: z.ZodArray<z.ZodObject<{
        item: z.ZodNumber;
        met: z.ZodEnum<{
            yes: "yes";
            no: "no";
            partly: "partly";
        }>;
        finding: z.ZodOptional<z.ZodString>;
        seen: z.ZodString;
    }, z.core.$strict>>;
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"asked">;
    id: z.ZodString;
    firstLook: z.ZodString;
    findings: z.ZodArray<z.ZodObject<{
        aspect: z.ZodEnum<{
            anatomy: "anatomy";
            proportion: "proportion";
            coherence: "coherence";
            posture: "posture";
            overlap: "overlap";
            readability: "readability";
        }>;
        severity: z.ZodEnum<{
            low: "low";
            medium: "medium";
            high: "high";
        }>;
        picture: z.ZodString;
        region: z.ZodArray<z.ZodNumber>;
        seen: z.ZodString;
        problem: z.ZodString;
        id: z.ZodString;
    }, z.core.$strict>>;
    recordedAt: z.ZodString;
}, z.core.$strict>;
export type Asked = z.infer<typeof askedSchema>;
declare const comparedSchema: z.ZodObject<{
    lessons: z.ZodArray<z.ZodObject<{
        lesson: z.ZodString;
        back: z.ZodBoolean;
        finding: z.ZodOptional<z.ZodString>;
        seen: z.ZodString;
    }, z.core.$strict>>;
    artist: z.ZodArray<z.ZodObject<{
        defect: z.ZodString;
        result: z.ZodEnum<{
            missed: "missed";
            same: "same";
            disagree: "disagree";
        }>;
        finding: z.ZodOptional<z.ZodString>;
        seen: z.ZodString;
        severity: z.ZodOptional<z.ZodEnum<{
            low: "low";
            medium: "medium";
            high: "high";
        }>>;
        why: z.ZodOptional<z.ZodString>;
        askNextTime: z.ZodOptional<z.ZodString>;
        notTried: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"compared">;
    id: z.ZodString;
    after: z.ZodString;
    findings: z.ZodArray<z.ZodObject<{
        aspect: z.ZodEnum<{
            anatomy: "anatomy";
            proportion: "proportion";
            coherence: "coherence";
            posture: "posture";
            overlap: "overlap";
            readability: "readability";
        }>;
        severity: z.ZodEnum<{
            low: "low";
            medium: "medium";
            high: "high";
        }>;
        picture: z.ZodString;
        region: z.ZodArray<z.ZodNumber>;
        seen: z.ZodString;
        problem: z.ZodString;
        id: z.ZodString;
    }, z.core.$strict>>;
    recordedAt: z.ZodString;
}, z.core.$strict>;
export type Compared = z.infer<typeof comparedSchema>;
declare const answersSchema: z.ZodObject<{
    matters: z.ZodArray<z.ZodString>;
    answers: z.ZodArray<z.ZodObject<{
        finding: z.ZodString;
        verdict: z.ZodEnum<{
            limit: "limit";
            fix: "fix";
            disagree: "disagree";
        }>;
        why: z.ZodString;
        tried: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"answers">;
    id: z.ZodString;
    compared: z.ZodString;
    recordedAt: z.ZodString;
}, z.core.$strict>;
export type ArtistAnswers = z.infer<typeof answersSchema>;
export interface ReviewStatus {
    id: string;
    /** Everything that is drawn: [x, y, width, height]. */
    painted: readonly number[];
    reviewer: FirstLook["reviewer"] | null;
    /** Whoever looked made the drawing, or knew the reasons of who did. */
    own: boolean;
    /** Nobody told the reviewer anything about this drawing. */
    blind: boolean;
    /** The packet had questions that came from what earlier looks did not see. */
    guided: boolean;
    /** Somebody else looked, saw what the artist saw, and there is nothing left to investigate. */
    satisfactory: boolean;
    /** What is missing before it is shown to the person who approves. Empty when it is ready. */
    missing: string[];
    /** What makes this look not worth: the reviewer did not find it, and it harms the drawing. */
    missed: Array<{
        defect: ArtistDefect;
        why: string;
    }>;
    /** Not found either, and small, for the reviewer and for the artist. */
    missedSmall: Array<{
        defect: ArtistDefect;
        why: string;
    }>;
    /** For the reviewer they are no defects. The artist accepts that, or says that they matter, which makes them missed. Null while they did not say. */
    disputed: Array<{
        defect: ArtistDefect;
        why: string;
        accepted: true | null;
    }>;
    /** What was asked for, and is not all there. */
    notMet: string[];
    back: string[];
    open: Finding[];
    toFix: Finding[];
    limits: Array<{
        finding: Finding;
        why: string;
        tried?: string; /** What the reviewer said that was left to try, before the artist answered. */
        notTried?: string; /** Of the library, when the reviewer says that this is it again. */
        lesson?: string;
    }>;
    disagreed: Array<{
        finding: Finding;
        why: string;
        lesson?: string;
    }>;
}
export declare class ArtReviewFolder {
    readonly folder: string;
    readonly packet: ReviewPacket;
    private readonly packetHash;
    private constructor();
    static create(folder: string, { drawing, width, height, frames, painted, imageHashes, views, parts, asked, defects, lessons, alsoLookFor, round, now }: {
        drawing: string;
        width: number;
        height: number;
        frames: number[];
        painted: number[];
        imageHashes: string[];
        views: readonly ReviewView[];
        parts: number[][];
        asked: string[];
        defects: ArtistDefect[];
        lessons: LessonNote[];
        alsoLookFor: string[];
        round: number;
        now?: Date;
    }): ArtReviewFolder;
    static open(folder: string): ArtReviewFolder;
    private read;
    /** Sealed when the review was prepared, so that nobody writes in it what the reviewer found. */
    artist(): ArtistView;
    /** The steps so far. Each one holds the hash of the one before it, so what was changed after the next one was written is found out here. */
    private steps;
    firstLook(): FirstLook | null;
    /** A criticism points to a picture and to a place in the drawing. */
    private checkEvidence;
    private checkRegions;
    /** What covers most of the drawing says that something is wrong, and not that this very thing was seen. */
    private coversMost;
    /** Every finding, from the step that it came in. The number goes on from one step to the next. */
    findings(): Finding[];
    private numbered;
    recordFirstLook(input: unknown, now?: Date): FirstLook;
    /** What was asked for says what the drawing is for, and some defects are only seen by who knows it. It comes after the first look, and before what the artist thinks. */
    recordAsked(input: unknown, now?: Date): Asked;
    recordComparison(input: unknown, now?: Date): Compared;
    recordAnswers(input: unknown, now?: Date): ArtistAnswers;
    status(): ReviewStatus;
}
export {};
//# sourceMappingURL=independentReview.d.ts.map