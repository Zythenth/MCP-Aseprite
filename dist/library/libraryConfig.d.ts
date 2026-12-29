import { z } from "zod";
export declare const LIBRARY_FORMAT = 1;
export declare const LIBRARY_CONFIG_NAME = "library.json";
export declare const DEFAULT_REJECTION_REASONS: readonly ["silhouette", "proportion", "palette", "outline", "weight", "facing", "detail", "motion", "other"];
export declare const nameSchema: z.ZodString;
export declare const SUBJECT_FIELDS: readonly ["project", "faction", "type", "group", "entity", "animation", "category"];
export type SubjectField = (typeof SUBJECT_FIELDS)[number];
export declare const libraryConfigSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    project: z.ZodString;
    paths: z.ZodPrefault<z.ZodObject<{
        references: z.ZodDefault<z.ZodString>;
        standards: z.ZodDefault<z.ZodString>;
        trials: z.ZodDefault<z.ZodString>;
        production: z.ZodDefault<z.ZodString>;
        feedback: z.ZodDefault<z.ZodString>;
        lessons: z.ZodDefault<z.ZodString>;
        reviewGaps: z.ZodDefault<z.ZodString>;
        index: z.ZodDefault<z.ZodString>;
        items: z.ZodDefault<z.ZodString>;
    }, z.core.$strict>>;
    vocabulary: z.ZodPrefault<z.ZodObject<{
        faction: z.ZodOptional<z.ZodArray<z.ZodString>>;
        type: z.ZodDefault<z.ZodArray<z.ZodString>>;
        category: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>;
    basePose: z.ZodDefault<z.ZodString>;
    models: z.ZodDefault<z.ZodArray<z.ZodString>>;
    ancestors: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodString>>;
    assetIdPattern: z.ZodOptional<z.ZodString>;
    rejectionReasons: z.ZodDefault<z.ZodArray<z.ZodString>>;
    chatApprovals: z.ZodDefault<z.ZodBoolean>;
    alwaysConsult: z.ZodDefault<z.ZodArray<z.ZodString>>;
    lessonPictures: z.ZodDefault<z.ZodEnum<{
        shown: "shown";
        asked: "asked";
    }>>;
    outsideReview: z.ZodDefault<z.ZodEnum<{
        told: "told";
        required: "required";
    }>>;
}, z.core.$strict>;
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