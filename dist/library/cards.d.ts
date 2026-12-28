import { z } from "zod";
/** What a drawing is about. Every field is optional except where the operation asks for it. */
export declare const subjectSchema: z.ZodObject<{
    project: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    faction: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    type: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    group: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    entity: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    animation: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    category: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
}, "strict", z.ZodTypeAny, {
    animation?: string | undefined;
    group?: string | undefined;
    type?: string | undefined;
    project?: string | undefined;
    faction?: string | undefined;
    entity?: string | undefined;
    category?: string | undefined;
}, {
    animation?: string | undefined;
    group?: string | undefined;
    type?: string | undefined;
    project?: string | undefined;
    faction?: string | undefined;
    entity?: string | undefined;
    category?: string | undefined;
}>;
export type Subject = z.infer<typeof subjectSchema>;
/** An image that came from outside. It never becomes an original or an approved one. */
export declare const referenceCardSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"external_reference">;
    id: z.ZodEffects<z.ZodString, string, string>;
    title: z.ZodString;
    author: z.ZodOptional<z.ZodString>;
    sourceUrl: z.ZodOptional<z.ZodString>;
    license: z.ZodOptional<z.ZodString>;
    /** Only a person confirms a license, by editing this file. Tools always write false. */
    licenseConfirmed: z.ZodBoolean;
    allowedUse: z.ZodEnum<["consult", "palette", "none"]>;
    subject: z.ZodObject<{
        project: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        faction: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        type: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        group: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        entity: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        animation: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        category: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    }, {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    }>;
    tags: z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">;
    note: z.ZodOptional<z.ZodString>;
    file: z.ZodObject<{
        name: z.ZodString;
        sha256: z.ZodString;
        width: z.ZodOptional<z.ZodNumber>;
        height: z.ZodOptional<z.ZodNumber>;
    }, "strict", z.ZodTypeAny, {
        name: string;
        sha256: string;
        width?: number | undefined;
        height?: number | undefined;
    }, {
        name: string;
        sha256: string;
        width?: number | undefined;
        height?: number | undefined;
    }>;
    /** Smaller PNG made when the image was filed. JPEG and WebP can only be shown through it. */
    preview: z.ZodOptional<z.ZodObject<{
        name: z.ZodLiteral<"preview.png">;
        sha256: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        name: "preview.png";
        sha256: string;
    }, {
        name: "preview.png";
        sha256: string;
    }>>;
    addedAt: z.ZodString;
}, "strict", z.ZodTypeAny, {
    id: string;
    file: {
        name: string;
        sha256: string;
        width?: number | undefined;
        height?: number | undefined;
    };
    format: 1;
    tags: string[];
    title: string;
    kind: "external_reference";
    licenseConfirmed: boolean;
    allowedUse: "palette" | "none" | "consult";
    subject: {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    };
    addedAt: string;
    preview?: {
        name: "preview.png";
        sha256: string;
    } | undefined;
    author?: string | undefined;
    sourceUrl?: string | undefined;
    license?: string | undefined;
    note?: string | undefined;
}, {
    id: string;
    file: {
        name: string;
        sha256: string;
        width?: number | undefined;
        height?: number | undefined;
    };
    format: 1;
    tags: string[];
    title: string;
    kind: "external_reference";
    licenseConfirmed: boolean;
    allowedUse: "palette" | "none" | "consult";
    subject: {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    };
    addedAt: string;
    preview?: {
        name: "preview.png";
        sha256: string;
    } | undefined;
    author?: string | undefined;
    sourceUrl?: string | undefined;
    license?: string | undefined;
    note?: string | undefined;
}>;
export type ReferenceCard = z.infer<typeof referenceCardSchema>;
export declare const frameTagSchema: z.ZodObject<{
    name: z.ZodString;
    from: z.ZodNumber;
    to: z.ZodNumber;
    direction: z.ZodEnum<["forward", "reverse", "pingpong", "pingpong_reverse"]>;
    repeats: z.ZodNumber;
}, "strict", z.ZodTypeAny, {
    name: string;
    direction: "reverse" | "forward" | "pingpong" | "pingpong_reverse";
    repeats: number;
    from: number;
    to: number;
}, {
    name: string;
    direction: "reverse" | "forward" | "pingpong" | "pingpong_reverse";
    repeats: number;
    from: number;
    to: number;
}>;
export type FrameTag = z.infer<typeof frameTagSchema>;
export declare const consultedSchema: z.ZodObject<{
    id: z.ZodEffects<z.ZodString, string, string>;
    version: z.ZodOptional<z.ZodNumber>;
}, "strict", z.ZodTypeAny, {
    id: string;
    version?: number | undefined;
}, {
    id: string;
    version?: number | undefined;
}>;
export declare const markersSchema: z.ZodObject<{
    anchors: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        positions: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        name: string;
        positions: string;
    }, {
        name: string;
        positions: string;
    }>, "many">;
    events: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        frameNumber: z.ZodNumber;
        payload: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        frameNumber: number;
        name: string;
        payload?: string | undefined;
    }, {
        frameNumber: number;
        name: string;
        payload?: string | undefined;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    anchors: {
        name: string;
        positions: string;
    }[];
    events: {
        frameNumber: number;
        name: string;
        payload?: string | undefined;
    }[];
}, {
    anchors: {
        name: string;
        positions: string;
    }[];
    events: {
        frameNumber: number;
        name: string;
        payload?: string | undefined;
    }[];
}>;
export type Markers = z.infer<typeof markersSchema>;
/** A frozen version. It says what was submitted and never whether it was approved. */
export declare const candidateCardSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"candidate">;
    assetId: z.ZodEffects<z.ZodString, string, string>;
    version: z.ZodNumber;
    basedOn: z.ZodNullable<z.ZodNumber>;
    origin: z.ZodLiteral<"original">;
    /** Trial pieces are never sent to the official folder. */
    trial: z.ZodBoolean;
    subject: z.ZodObject<{
        project: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        faction: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        type: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        group: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        entity: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        animation: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        category: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    }, {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    }>;
    artHash: z.ZodString;
    frames: z.ZodObject<{
        count: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
        durationsMs: z.ZodArray<z.ZodNumber, "many">;
        tags: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            from: z.ZodNumber;
            to: z.ZodNumber;
            direction: z.ZodEnum<["forward", "reverse", "pingpong", "pingpong_reverse"]>;
            repeats: z.ZodNumber;
        }, "strict", z.ZodTypeAny, {
            name: string;
            direction: "reverse" | "forward" | "pingpong" | "pingpong_reverse";
            repeats: number;
            from: number;
            to: number;
        }, {
            name: string;
            direction: "reverse" | "forward" | "pingpong" | "pingpong_reverse";
            repeats: number;
            from: number;
            to: number;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        width: number;
        height: number;
        count: number;
        tags: {
            name: string;
            direction: "reverse" | "forward" | "pingpong" | "pingpong_reverse";
            repeats: number;
            from: number;
            to: number;
        }[];
        durationsMs: number[];
    }, {
        width: number;
        height: number;
        count: number;
        tags: {
            name: string;
            direction: "reverse" | "forward" | "pingpong" | "pingpong_reverse";
            repeats: number;
            from: number;
            to: number;
        }[];
        durationsMs: number[];
    }>;
    sheet: z.ZodObject<{
        file: z.ZodString;
        sha256: z.ZodString;
        columns: z.ZodNumber;
        rows: z.ZodNumber;
    }, "strict", z.ZodTypeAny, {
        file: string;
        columns: number;
        rows: number;
        sha256: string;
    }, {
        file: string;
        columns: number;
        rows: number;
        sha256: string;
    }>;
    art: z.ZodObject<{
        file: z.ZodString;
        sha256: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        file: string;
        sha256: string;
    }, {
        file: string;
        sha256: string;
    }>;
    /** What the game reads besides the pixels. The decision of the person is about this too. */
    markers: z.ZodOptional<z.ZodObject<{
        anchors: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            positions: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            name: string;
            positions: string;
        }, {
            name: string;
            positions: string;
        }>, "many">;
        events: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            frameNumber: z.ZodNumber;
            payload: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            frameNumber: number;
            name: string;
            payload?: string | undefined;
        }, {
            frameNumber: number;
            name: string;
            payload?: string | undefined;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        anchors: {
            name: string;
            positions: string;
        }[];
        events: {
            frameNumber: number;
            name: string;
            payload?: string | undefined;
        }[];
    }, {
        anchors: {
            name: string;
            positions: string;
        }[];
        events: {
            frameNumber: number;
            name: string;
            payload?: string | undefined;
        }[];
    }>>;
    consulted: z.ZodArray<z.ZodObject<{
        id: z.ZodEffects<z.ZodString, string, string>;
        version: z.ZodOptional<z.ZodNumber>;
    }, "strict", z.ZodTypeAny, {
        id: string;
        version?: number | undefined;
    }, {
        id: string;
        version?: number | undefined;
    }>, "many">;
    /** Measured by the server. */
    measured: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    /** Written by the agent. It is an opinion and never changes the state of the version. */
    agentOpinion: z.ZodNullable<z.ZodObject<{
        author: z.ZodLiteral<"agent">;
        text: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        text: string;
        author: "agent";
    }, {
        text: string;
        author: "agent";
    }>>;
    createdAt: z.ZodString;
}, "strict", z.ZodTypeAny, {
    frames: {
        width: number;
        height: number;
        count: number;
        tags: {
            name: string;
            direction: "reverse" | "forward" | "pingpong" | "pingpong_reverse";
            repeats: number;
            from: number;
            to: number;
        }[];
        durationsMs: number[];
    };
    format: 1;
    origin: "original";
    version: number;
    kind: "candidate";
    assetId: string;
    subject: {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    };
    basedOn: number | null;
    trial: boolean;
    artHash: string;
    sheet: {
        file: string;
        columns: number;
        rows: number;
        sha256: string;
    };
    art: {
        file: string;
        sha256: string;
    };
    consulted: {
        id: string;
        version?: number | undefined;
    }[];
    measured: Record<string, unknown>;
    agentOpinion: {
        text: string;
        author: "agent";
    } | null;
    createdAt: string;
    markers?: {
        anchors: {
            name: string;
            positions: string;
        }[];
        events: {
            frameNumber: number;
            name: string;
            payload?: string | undefined;
        }[];
    } | undefined;
}, {
    frames: {
        width: number;
        height: number;
        count: number;
        tags: {
            name: string;
            direction: "reverse" | "forward" | "pingpong" | "pingpong_reverse";
            repeats: number;
            from: number;
            to: number;
        }[];
        durationsMs: number[];
    };
    format: 1;
    origin: "original";
    version: number;
    kind: "candidate";
    assetId: string;
    subject: {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    };
    basedOn: number | null;
    trial: boolean;
    artHash: string;
    sheet: {
        file: string;
        columns: number;
        rows: number;
        sha256: string;
    };
    art: {
        file: string;
        sha256: string;
    };
    consulted: {
        id: string;
        version?: number | undefined;
    }[];
    measured: Record<string, unknown>;
    agentOpinion: {
        text: string;
        author: "agent";
    } | null;
    createdAt: string;
    markers?: {
        anchors: {
            name: string;
            positions: string;
        }[];
        events: {
            frameNumber: number;
            name: string;
            payload?: string | undefined;
        }[];
    } | undefined;
}>;
export type CandidateCard = z.infer<typeof candidateCardSchema>;
/** Written once, from a click of the person in the editor window. */
export declare const decisionCardSchema: z.ZodEffects<z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"decision">;
    assetId: z.ZodEffects<z.ZodString, string, string>;
    version: z.ZodNumber;
    artHash: z.ZodString;
    /** Hash of candidate.json as it was shown, so the decision also covers the files that card names. */
    candidateHash: z.ZodString;
    decision: z.ZodEnum<["approved", "rejected", "changes_requested"]>;
    reason: z.ZodNullable<z.ZodObject<{
        category: z.ZodEffects<z.ZodString, string, string>;
        text: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        text: string;
        category: string;
    }, {
        text: string;
        category: string;
    }>>;
    comment: z.ZodNullable<z.ZodString>;
    shown: z.ZodObject<{
        tags: z.ZodArray<z.ZodString, "many">;
        frames: z.ZodNumber;
        scale: z.ZodNumber;
    }, "strict", z.ZodTypeAny, {
        frames: number;
        tags: string[];
        scale: number;
    }, {
        frames: number;
        tags: string[];
        scale: number;
    }>;
    decidedAt: z.ZodString;
    /** Kept for a signed decision, which is not in use. */
    signature: z.ZodNullable<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    reason: {
        text: string;
        category: string;
    } | null;
    format: 1;
    decision: "approved" | "rejected" | "changes_requested";
    version: number;
    kind: "decision";
    assetId: string;
    artHash: string;
    candidateHash: string;
    comment: string | null;
    shown: {
        frames: number;
        tags: string[];
        scale: number;
    };
    decidedAt: string;
    signature: string | null;
}, {
    reason: {
        text: string;
        category: string;
    } | null;
    format: 1;
    decision: "approved" | "rejected" | "changes_requested";
    version: number;
    kind: "decision";
    assetId: string;
    artHash: string;
    candidateHash: string;
    comment: string | null;
    shown: {
        frames: number;
        tags: string[];
        scale: number;
    };
    decidedAt: string;
    signature: string | null;
}>, {
    reason: {
        text: string;
        category: string;
    } | null;
    format: 1;
    decision: "approved" | "rejected" | "changes_requested";
    version: number;
    kind: "decision";
    assetId: string;
    artHash: string;
    candidateHash: string;
    comment: string | null;
    shown: {
        frames: number;
        tags: string[];
        scale: number;
    };
    decidedAt: string;
    signature: string | null;
}, {
    reason: {
        text: string;
        category: string;
    } | null;
    format: 1;
    decision: "approved" | "rejected" | "changes_requested";
    version: number;
    kind: "decision";
    assetId: string;
    artHash: string;
    candidateHash: string;
    comment: string | null;
    shown: {
        frames: number;
        tags: string[];
        scale: number;
    };
    decidedAt: string;
    signature: string | null;
}>;
export type DecisionCard = z.infer<typeof decisionCardSchema>;
export declare const MEASURES: readonly ["canvasWidth", "canvasHeight", "figureWidth", "figureHeight", "colors", "frames"];
export type Measure = (typeof MEASURES)[number];
export declare const limitSchema: z.ZodEffects<z.ZodObject<{
    measure: z.ZodEnum<["canvasWidth", "canvasHeight", "figureWidth", "figureHeight", "colors", "frames"]>;
    min: z.ZodOptional<z.ZodNumber>;
    max: z.ZodOptional<z.ZodNumber>;
}, "strict", z.ZodTypeAny, {
    measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
    min?: number | undefined;
    max?: number | undefined;
}, {
    measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
    min?: number | undefined;
    max?: number | undefined;
}>, {
    measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
    min?: number | undefined;
    max?: number | undefined;
}, {
    measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
    min?: number | undefined;
    max?: number | undefined;
}>;
export type Limit = z.infer<typeof limitSchema>;
/** A rule or a preference that somebody proposed. It says nothing about being accepted: that is in the answer of a person. */
export declare const standardCardSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"standard">;
    id: z.ZodEffects<z.ZodString, string, string>;
    rule: z.ZodString;
    /** What it applies to. An empty subject is the whole project. */
    subject: z.ZodObject<{
        project: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        faction: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        type: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        group: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        entity: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        animation: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        category: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    }, {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    }>;
    source: z.ZodObject<{
        kind: z.ZodEnum<["document", "person", "approved_art"]>;
        text: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        text: string;
        kind: "document" | "person" | "approved_art";
    }, {
        text: string;
        kind: "document" | "person" | "approved_art";
    }>;
    limit: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        measure: z.ZodEnum<["canvasWidth", "canvasHeight", "figureWidth", "figureHeight", "colors", "frames"]>;
        min: z.ZodOptional<z.ZodNumber>;
        max: z.ZodOptional<z.ZodNumber>;
    }, "strict", z.ZodTypeAny, {
        measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
        min?: number | undefined;
        max?: number | undefined;
    }, {
        measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
        min?: number | undefined;
        max?: number | undefined;
    }>, {
        measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
        min?: number | undefined;
        max?: number | undefined;
    }, {
        measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
        min?: number | undefined;
        max?: number | undefined;
    }>>;
    /** The rule that this one takes the place of, once it is confirmed. */
    replaces: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    proposedAt: z.ZodString;
}, "strict", z.ZodTypeAny, {
    id: string;
    format: 1;
    rule: string;
    kind: "standard";
    subject: {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    };
    source: {
        text: string;
        kind: "document" | "person" | "approved_art";
    };
    proposedAt: string;
    limit?: {
        measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
        min?: number | undefined;
        max?: number | undefined;
    } | undefined;
    replaces?: string | undefined;
}, {
    id: string;
    format: 1;
    rule: string;
    kind: "standard";
    subject: {
        animation?: string | undefined;
        group?: string | undefined;
        type?: string | undefined;
        project?: string | undefined;
        faction?: string | undefined;
        entity?: string | undefined;
        category?: string | undefined;
    };
    source: {
        text: string;
        kind: "document" | "person" | "approved_art";
    };
    proposedAt: string;
    limit?: {
        measure: "frames" | "colors" | "canvasWidth" | "canvasHeight" | "figureWidth" | "figureHeight";
        min?: number | undefined;
        max?: number | undefined;
    } | undefined;
    replaces?: string | undefined;
}>;
export type StandardCard = z.infer<typeof standardCardSchema>;
/** Written once, from a click of the person, like a decision. */
export declare const standardAnswerSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"standard_answer">;
    id: z.ZodEffects<z.ZodString, string, string>;
    /** Hash of the proposal as it was shown. */
    proposalHash: z.ZodString;
    answer: z.ZodEnum<["confirmed", "refused"]>;
    /** Copied from the proposal, so that the old rule stays replaced whatever happens to the new one. */
    replaces: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    comment: z.ZodNullable<z.ZodString>;
    answeredAt: z.ZodString;
    signature: z.ZodNullable<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    id: string;
    format: 1;
    kind: "standard_answer";
    comment: string | null;
    signature: string | null;
    proposalHash: string;
    answer: "confirmed" | "refused";
    answeredAt: string;
    replaces?: string | undefined;
}, {
    id: string;
    format: 1;
    kind: "standard_answer";
    comment: string | null;
    signature: string | null;
    proposalHash: string;
    answer: "confirmed" | "refused";
    answeredAt: string;
    replaces?: string | undefined;
}>;
export type StandardAnswer = z.infer<typeof standardAnswerSchema>;
//# sourceMappingURL=cards.d.ts.map