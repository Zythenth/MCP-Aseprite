import { z } from "zod";
/** What a drawing is about. Every field is optional except where the operation asks for it. */
export declare const subjectSchema: z.ZodObject<{
    project: z.ZodOptional<z.ZodString>;
    faction: z.ZodOptional<z.ZodString>;
    type: z.ZodOptional<z.ZodString>;
    group: z.ZodOptional<z.ZodString>;
    entity: z.ZodOptional<z.ZodString>;
    animation: z.ZodOptional<z.ZodString>;
    category: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type Subject = z.infer<typeof subjectSchema>;
/** An image that came from outside. It never becomes an original or an approved one. */
export declare const referenceCardSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"external_reference">;
    id: z.ZodString;
    title: z.ZodString;
    author: z.ZodOptional<z.ZodString>;
    sourceUrl: z.ZodOptional<z.ZodString>;
    license: z.ZodOptional<z.ZodString>;
    licenseConfirmed: z.ZodBoolean;
    allowedUse: z.ZodEnum<{
        palette: "palette";
        none: "none";
        consult: "consult";
    }>;
    subject: z.ZodObject<{
        project: z.ZodOptional<z.ZodString>;
        faction: z.ZodOptional<z.ZodString>;
        type: z.ZodOptional<z.ZodString>;
        group: z.ZodOptional<z.ZodString>;
        entity: z.ZodOptional<z.ZodString>;
        animation: z.ZodOptional<z.ZodString>;
        category: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    tags: z.ZodArray<z.ZodString>;
    note: z.ZodOptional<z.ZodString>;
    file: z.ZodObject<{
        name: z.ZodString;
        sha256: z.ZodString;
        width: z.ZodOptional<z.ZodNumber>;
        height: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    preview: z.ZodOptional<z.ZodObject<{
        name: z.ZodLiteral<"preview.png">;
        sha256: z.ZodString;
    }, z.core.$strict>>;
    addedAt: z.ZodString;
}, z.core.$strict>;
export type ReferenceCard = z.infer<typeof referenceCardSchema>;
export declare const frameTagSchema: z.ZodObject<{
    name: z.ZodString;
    from: z.ZodNumber;
    to: z.ZodNumber;
    direction: z.ZodEnum<{
        reverse: "reverse";
        forward: "forward";
        pingpong: "pingpong";
        pingpong_reverse: "pingpong_reverse";
    }>;
    repeats: z.ZodNumber;
}, z.core.$strict>;
export type FrameTag = z.infer<typeof frameTagSchema>;
export declare const consultedSchema: z.ZodObject<{
    id: z.ZodString;
    version: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export declare const markersSchema: z.ZodObject<{
    anchors: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        positions: z.ZodString;
    }, z.core.$strict>>;
    events: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        frameNumber: z.ZodNumber;
        payload: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type Markers = z.infer<typeof markersSchema>;
/** A frozen version. It says what was submitted and never whether it was approved. */
export declare const candidateCardSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"candidate">;
    assetId: z.ZodString;
    version: z.ZodNumber;
    basedOn: z.ZodNullable<z.ZodNumber>;
    origin: z.ZodLiteral<"original">;
    trial: z.ZodBoolean;
    subject: z.ZodObject<{
        project: z.ZodOptional<z.ZodString>;
        faction: z.ZodOptional<z.ZodString>;
        type: z.ZodOptional<z.ZodString>;
        group: z.ZodOptional<z.ZodString>;
        entity: z.ZodOptional<z.ZodString>;
        animation: z.ZodOptional<z.ZodString>;
        category: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    artHash: z.ZodString;
    frames: z.ZodObject<{
        count: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
        durationsMs: z.ZodArray<z.ZodNumber>;
        tags: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            from: z.ZodNumber;
            to: z.ZodNumber;
            direction: z.ZodEnum<{
                reverse: "reverse";
                forward: "forward";
                pingpong: "pingpong";
                pingpong_reverse: "pingpong_reverse";
            }>;
            repeats: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    sheet: z.ZodObject<{
        file: z.ZodString;
        sha256: z.ZodString;
        columns: z.ZodNumber;
        rows: z.ZodNumber;
    }, z.core.$strict>;
    art: z.ZodObject<{
        file: z.ZodString;
        sha256: z.ZodString;
    }, z.core.$strict>;
    markers: z.ZodOptional<z.ZodObject<{
        anchors: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            positions: z.ZodString;
        }, z.core.$strict>>;
        events: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            frameNumber: z.ZodNumber;
            payload: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    consulted: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        version: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>;
    measured: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    agentOpinion: z.ZodNullable<z.ZodObject<{
        author: z.ZodLiteral<"agent">;
        text: z.ZodString;
    }, z.core.$strict>>;
    selfReview: z.ZodOptional<z.ZodObject<{
        frames: z.ZodNumber;
        reviewed: z.ZodNumber;
        toFix: z.ZodArray<z.ZodObject<{
            frame: z.ZodNumber;
            aspect: z.ZodString;
            seen: z.ZodString;
        }, z.core.$strict>>;
        takenBack: z.ZodArray<z.ZodObject<{
            frame: z.ZodNumber;
            aspect: z.ZodString;
            seen: z.ZodString;
        }, z.core.$strict>>;
        doubtsSetAside: z.ZodArray<z.ZodObject<{
            verdict: z.ZodEnum<{
                right: "right";
                intended: "intended";
            }>;
            frame: z.ZodNumber;
            aspect: z.ZodString;
            seen: z.ZodString;
        }, z.core.$strict>>;
        doubts: z.ZodNumber;
    }, z.core.$strict>>;
    createdAt: z.ZodString;
}, z.core.$strict>;
export type CandidateCard = z.infer<typeof candidateCardSchema>;
/** Written once, from a click of the person in the editor window. */
export declare const decisionCardSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"decision">;
    assetId: z.ZodString;
    version: z.ZodNumber;
    artHash: z.ZodString;
    candidateHash: z.ZodString;
    decision: z.ZodEnum<{
        approved: "approved";
        rejected: "rejected";
        changes_requested: "changes_requested";
    }>;
    reason: z.ZodNullable<z.ZodObject<{
        category: z.ZodString;
        text: z.ZodString;
    }, z.core.$strict>>;
    comment: z.ZodNullable<z.ZodString>;
    shown: z.ZodObject<{
        tags: z.ZodArray<z.ZodString>;
        frames: z.ZodNumber;
        scale: z.ZodNumber;
    }, z.core.$strict>;
    decidedAt: z.ZodString;
    signature: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export type DecisionCard = z.infer<typeof decisionCardSchema>;
export declare const MEASURES: readonly ["canvasWidth", "canvasHeight", "figureWidth", "figureHeight", "colors", "frames"];
export type Measure = (typeof MEASURES)[number];
export declare const limitSchema: z.ZodObject<{
    measure: z.ZodEnum<{
        frames: "frames";
        colors: "colors";
        canvasWidth: "canvasWidth";
        canvasHeight: "canvasHeight";
        figureWidth: "figureWidth";
        figureHeight: "figureHeight";
    }>;
    min: z.ZodOptional<z.ZodNumber>;
    max: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type Limit = z.infer<typeof limitSchema>;
/** A rule or a preference that somebody proposed. It says nothing about being accepted: that is in the answer of a person. */
export declare const standardCardSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"standard">;
    id: z.ZodString;
    rule: z.ZodString;
    subject: z.ZodObject<{
        project: z.ZodOptional<z.ZodString>;
        faction: z.ZodOptional<z.ZodString>;
        type: z.ZodOptional<z.ZodString>;
        group: z.ZodOptional<z.ZodString>;
        entity: z.ZodOptional<z.ZodString>;
        animation: z.ZodOptional<z.ZodString>;
        category: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    source: z.ZodObject<{
        kind: z.ZodEnum<{
            document: "document";
            person: "person";
            approved_art: "approved_art";
        }>;
        text: z.ZodString;
    }, z.core.$strict>;
    limit: z.ZodOptional<z.ZodObject<{
        measure: z.ZodEnum<{
            frames: "frames";
            colors: "colors";
            canvasWidth: "canvasWidth";
            canvasHeight: "canvasHeight";
            figureWidth: "figureWidth";
            figureHeight: "figureHeight";
        }>;
        min: z.ZodOptional<z.ZodNumber>;
        max: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>;
    replaces: z.ZodOptional<z.ZodString>;
    proposedAt: z.ZodString;
}, z.core.$strict>;
export type StandardCard = z.infer<typeof standardCardSchema>;
/** Written once, from a click of the person, like a decision. */
export declare const standardAnswerSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"standard_answer">;
    id: z.ZodString;
    proposalHash: z.ZodString;
    answer: z.ZodEnum<{
        confirmed: "confirmed";
        refused: "refused";
    }>;
    replaces: z.ZodOptional<z.ZodString>;
    comment: z.ZodNullable<z.ZodString>;
    answeredAt: z.ZodString;
    signature: z.ZodNullable<z.ZodString>;
}, z.core.$strict>;
export type StandardAnswer = z.infer<typeof standardAnswerSchema>;
export declare const FEEDBACK_ASPECTS: readonly ["contact", "anatomy", "proportion", "silhouette", "light", "shade", "volume", "palette", "outline", "detail", "coherence", "motion", "process", "other"];
/**
 * What a person said about art, or about the way of painting it, outside of the decision window. The agent wrote it down,
 * so it proves nothing: `target` keeps a method that pleased apart from art that did not, and art is only approved by a press.
 * A `style` is what they like in outside references, as a set: a direction to follow, and no approval of any picture in it.
 */
export declare const feedbackCardSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"feedback">;
    id: z.ZodString;
    target: z.ZodEnum<{
        method: "method";
        style: "style";
        art: "art";
    }>;
    keepMethod: z.ZodOptional<z.ZodBoolean>;
    referenceTags: z.ZodOptional<z.ZodArray<z.ZodString>>;
    subject: z.ZodObject<{
        project: z.ZodOptional<z.ZodString>;
        faction: z.ZodOptional<z.ZodString>;
        type: z.ZodOptional<z.ZodString>;
        group: z.ZodOptional<z.ZodString>;
        entity: z.ZodOptional<z.ZodString>;
        animation: z.ZodOptional<z.ZodString>;
        category: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    item: z.ZodOptional<z.ZodObject<{
        assetId: z.ZodString;
        version: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>;
    points: z.ZodArray<z.ZodObject<{
        aspect: z.ZodEnum<{
            palette: "palette";
            light: "light";
            contact: "contact";
            volume: "volume";
            anatomy: "anatomy";
            coherence: "coherence";
            other: "other";
            outline: "outline";
            silhouette: "silhouette";
            proportion: "proportion";
            detail: "detail";
            motion: "motion";
            shade: "shade";
            process: "process";
        }>;
        text: z.ZodString;
    }, z.core.$strict>>;
    quote: z.ZodString;
    saidAt: z.ZodString;
    reportedBy: z.ZodLiteral<"agent">;
    addedAt: z.ZodString;
}, z.core.$strict>;
export type FeedbackCard = z.infer<typeof feedbackCardSchema>;
//# sourceMappingURL=cards.d.ts.map