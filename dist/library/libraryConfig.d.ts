import { z } from "zod";
export declare const LIBRARY_FORMAT = 1;
export declare const LIBRARY_CONFIG_NAME = "library.json";
export declare const DEFAULT_REJECTION_REASONS: readonly ["silhouette", "proportion", "palette", "outline", "weight", "facing", "detail", "motion", "other"];
export declare const nameSchema: z.ZodEffects<z.ZodString, string, string>;
export declare const SUBJECT_FIELDS: readonly ["project", "faction", "type", "group", "entity", "animation", "category"];
export type SubjectField = (typeof SUBJECT_FIELDS)[number];
export declare const libraryConfigSchema: z.ZodEffects<z.ZodObject<{
    format: z.ZodLiteral<1>;
    project: z.ZodEffects<z.ZodString, string, string>;
    paths: z.ZodDefault<z.ZodObject<{
        references: z.ZodDefault<z.ZodEffects<z.ZodEffects<z.ZodString, string, string>, string, string>>;
        standards: z.ZodDefault<z.ZodEffects<z.ZodEffects<z.ZodString, string, string>, string, string>>;
        /** Trial pieces live apart and are never sent to the official folder. */
        trials: z.ZodDefault<z.ZodEffects<z.ZodEffects<z.ZodString, string, string>, string, string>>;
        /** What the project needs and who is making it. */
        production: z.ZodDefault<z.ZodEffects<z.ZodEffects<z.ZodString, string, string>, string, string>>;
        /** Summary for people and other programs. It is rebuilt from the cards and nothing is decided from it. */
        index: z.ZodDefault<z.ZodString>;
        items: z.ZodEffects<z.ZodDefault<z.ZodEffects<z.ZodString, string, string>>, string, string | undefined>;
    }, "strict", z.ZodTypeAny, {
        index: string;
        references: string;
        standards: string;
        trials: string;
        production: string;
        items: string;
    }, {
        index?: string | undefined;
        references?: string | undefined;
        standards?: string | undefined;
        trials?: string | undefined;
        production?: string | undefined;
        items?: string | undefined;
    }>>;
    /** When a list is given, other values are refused. */
    vocabulary: z.ZodDefault<z.ZodObject<{
        faction: z.ZodOptional<z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">>;
        type: z.ZodDefault<z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">>;
        category: z.ZodOptional<z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">>;
    }, "strict", z.ZodTypeAny, {
        type: string[];
        faction?: string[] | undefined;
        category?: string[] | undefined;
    }, {
        type?: string[] | undefined;
        faction?: string[] | undefined;
        category?: string[] | undefined;
    }>>;
    /** Name of the animation that holds the reference pose of an entity. */
    basePose: z.ZodDefault<z.ZodEffects<z.ZodString, string, string>>;
    /** Items that a person chose as examples to follow. */
    models: z.ZodDefault<z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">>;
    /** Which entity another one evolves from, as { "veteran": "recruit" }. */
    ancestors: z.ZodDefault<z.ZodRecord<z.ZodEffects<z.ZodString, string, string>, z.ZodEffects<z.ZodString, string, string>>>;
    assetIdPattern: z.ZodEffects<z.ZodOptional<z.ZodString>, string | undefined, string | undefined>;
    rejectionReasons: z.ZodDefault<z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">>;
}, "strict", z.ZodTypeAny, {
    format: 1;
    project: string;
    paths: {
        index: string;
        references: string;
        standards: string;
        trials: string;
        production: string;
        items: string;
    };
    vocabulary: {
        type: string[];
        faction?: string[] | undefined;
        category?: string[] | undefined;
    };
    basePose: string;
    models: string[];
    ancestors: Record<string, string>;
    rejectionReasons: string[];
    assetIdPattern?: string | undefined;
}, {
    format: 1;
    project: string;
    paths?: {
        index?: string | undefined;
        references?: string | undefined;
        standards?: string | undefined;
        trials?: string | undefined;
        production?: string | undefined;
        items?: string | undefined;
    } | undefined;
    vocabulary?: {
        type?: string[] | undefined;
        faction?: string[] | undefined;
        category?: string[] | undefined;
    } | undefined;
    basePose?: string | undefined;
    models?: string[] | undefined;
    ancestors?: Record<string, string> | undefined;
    assetIdPattern?: string | undefined;
    rejectionReasons?: string[] | undefined;
}>, {
    format: 1;
    project: string;
    paths: {
        index: string;
        references: string;
        standards: string;
        trials: string;
        production: string;
        items: string;
    };
    vocabulary: {
        type: string[];
        faction?: string[] | undefined;
        category?: string[] | undefined;
    };
    basePose: string;
    models: string[];
    ancestors: Record<string, string>;
    rejectionReasons: string[];
    assetIdPattern?: string | undefined;
}, {
    format: 1;
    project: string;
    paths?: {
        index?: string | undefined;
        references?: string | undefined;
        standards?: string | undefined;
        trials?: string | undefined;
        production?: string | undefined;
        items?: string | undefined;
    } | undefined;
    vocabulary?: {
        type?: string[] | undefined;
        faction?: string[] | undefined;
        category?: string[] | undefined;
    } | undefined;
    basePose?: string | undefined;
    models?: string[] | undefined;
    ancestors?: Record<string, string> | undefined;
    assetIdPattern?: string | undefined;
    rejectionReasons?: string[] | undefined;
}>;
export type LibraryConfig = z.infer<typeof libraryConfigSchema>;
export declare class LibraryError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
export declare function describeIssues(error: z.ZodError): string;
/** The library folder comes only from the environment, so no tool call can point it somewhere else. */
export declare function resolveLibraryRoot(raw?: string | undefined): string | null;
export declare function loadLibraryConfig(root: string): LibraryConfig;
//# sourceMappingURL=libraryConfig.d.ts.map