import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { issueText, plainIssues } from "../schemaIssues.js";
export const LIBRARY_FORMAT = 1;
export const LIBRARY_CONFIG_NAME = "library.json";
export const DEFAULT_REJECTION_REASONS = [
    "silhouette", "proportion", "palette", "outline", "weight", "facing", "detail", "motion", "other",
];
/** Names that become folders and files. Short, plain and valid on every system. */
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const RESERVED_NAMES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
export const nameSchema = z.string().regex(NAME_PATTERN, "Use letters, digits, '-' and '_', starting with a letter or digit, up to 80 characters.")
    .refine((value) => !RESERVED_NAMES.test(value), "This name is reserved by Windows.");
export const SUBJECT_FIELDS = ["project", "faction", "type", "group", "entity", "animation", "category"];
const TEMPLATE_FIELDS = [...SUBJECT_FIELDS, "assetId"];
/** A folder inside the library, such as "art/{faction}/{entity}". */
const folderSchema = z.string().min(1).max(300).superRefine((value, context) => {
    for (const part of value.split("/")) {
        const fields = [...part.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]);
        const unknown = fields.find((field) => !TEMPLATE_FIELDS.includes(field));
        if (unknown !== undefined)
            context.addIssue({ code: "custom", message: `Unknown field {${unknown}}. Known fields: ${TEMPLATE_FIELDS.join(", ")}.` });
        else if (!nameSchema.safeParse(part.replace(/\{[^{}]*\}/g, "x")).success) {
            context.addIssue({ code: "custom", message: `'${part}' is not a valid folder name. Use '/' between folders and no '..'.` });
        }
    }
});
const plainFolderSchema = folderSchema.refine((value) => !value.includes("{"), "This folder cannot have fields.");
export const libraryConfigSchema = z.object({
    format: z.literal(LIBRARY_FORMAT),
    project: nameSchema,
    paths: z.object({
        references: plainFolderSchema.default("references"),
        standards: plainFolderSchema.default("standards"),
        /** Trial pieces live apart and are never sent to the official folder. */
        trials: plainFolderSchema.default("trials"),
        /** What the project needs and who is making it. */
        production: plainFolderSchema.default("production"),
        /** What people said about the art and the way of making it. It decides nothing. */
        feedback: plainFolderSchema.default("feedback"),
        /** What was learned from art that a person refused, with pictures of before and after. */
        lessons: plainFolderSchema.default("lessons"),
        /** What a review of art did not see, as questions for the next ones. */
        reviewGaps: plainFolderSchema.default("review-gaps"),
        /** Summary for people and other programs. It is rebuilt from the cards and nothing is decided from it. */
        index: z.string().regex(/^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,79}\/)*[A-Za-z0-9][A-Za-z0-9_-]{0,79}\.json$/, "Use a relative path that ends in .json.").default("library-index.json"),
        items: folderSchema.default("items/{faction}/{type}/{entity}/{assetId}")
            .refine((value) => value.split("/").at(-1).includes("{assetId}"), "The last folder must contain {assetId}, so that every item has its own."),
    }).strict().prefault({}),
    /** When a list is given, other values are refused. */
    vocabulary: z.object({
        faction: z.array(nameSchema).max(200).optional(),
        type: z.array(nameSchema).max(200).default(["unit", "structure", "effect", "other"]),
        category: z.array(nameSchema).max(200).optional(),
    }).strict().prefault({}),
    /** Name of the animation that holds the reference pose of an entity. */
    basePose: nameSchema.default("base"),
    /** Items that a person chose as examples to follow. */
    models: z.array(nameSchema).max(500).default([]),
    /** Which entity another one evolves from, as { "veteran": "recruit" }. */
    ancestors: z.record(nameSchema, nameSchema).default({}),
    assetIdPattern: z.string().max(300).optional().superRefine((value, context) => {
        if (value === undefined)
            return;
        try {
            new RegExp(value);
        }
        catch {
            context.addIssue({ code: "custom", message: "This is not a valid regular expression." });
        }
    }),
    rejectionReasons: z.array(nameSchema).min(1).max(40).default([...DEFAULT_REJECTION_REASONS]),
    /**
     * For who approves in a chat and never sees the window of the editor. With true, a version or a correction whose approval
     * an agent reports, with the words and where they were said, counts. It is still told apart from a press.
     */
    chatApprovals: z.boolean().default(false),
    /** Outside references to look at before every drawing, whatever it is of. */
    alwaysConsult: z.array(nameSchema).max(12).default([]),
    /** With "asked", the pictures of lessons only come in mode detail, so that a refused drawing does not lead the next one. */
    lessonPictures: z.enum(["shown", "asked"]).default("shown"),
    /** With "required", a version only goes to the person after somebody who did not make it looked at it, with record_art_review. */
    outsideReview: z.enum(["told", "required"]).default("told"),
}).strict().superRefine((config, context) => {
    const fixed = [config.paths.references, config.paths.standards, config.paths.trials, config.paths.production, config.paths.feedback, config.paths.lessons, config.paths.reviewGaps].map((folder) => folder.toLowerCase());
    const itemsRoot = config.paths.items.toLowerCase().split("{")[0];
    const clash = fixed.find((folder, index) => fixed.some((other, position) => position !== index && `${other}/`.startsWith(`${folder}/`))
        || itemsRoot.startsWith(`${folder}/`));
    if (clash)
        context.addIssue({ code: "custom", path: ["paths"], message: `'${clash}' is inside or equal to another folder of the library.` });
});
export class LibraryError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
        this.name = "LibraryError";
    }
}
export function describeIssues(error) {
    return plainIssues(error.issues).slice(0, 5).map((issue) => `${issue.path.join(".") || "file"}: ${issueText(issue)}`).join("; ");
}
/** The library folder comes only from the environment, so no tool call can point it somewhere else. */
export function resolveLibraryRoot(raw = process.env.ASEPRITE_LIBRARY_ROOT) {
    const value = raw?.trim();
    if (!value)
        return null;
    if (!path.isAbsolute(value))
        throw new LibraryError("LIBRARY_CONFIG", "ASEPRITE_LIBRARY_ROOT must be an absolute path.");
    let root;
    try {
        root = fs.realpathSync(value);
    }
    catch {
        throw new LibraryError("LIBRARY_CONFIG", "The folder in ASEPRITE_LIBRARY_ROOT does not exist.");
    }
    if (!fs.statSync(root).isDirectory())
        throw new LibraryError("LIBRARY_CONFIG", "ASEPRITE_LIBRARY_ROOT is not a folder.");
    if (path.parse(root).root === root)
        throw new LibraryError("LIBRARY_CONFIG", "ASEPRITE_LIBRARY_ROOT cannot be the root of a disk.");
    return root;
}
export function loadLibraryConfig(root) {
    let text;
    try {
        text = fs.readFileSync(path.join(root, LIBRARY_CONFIG_NAME), "utf8");
    }
    catch {
        throw new LibraryError("LIBRARY_CONFIG", `The library folder has no ${LIBRARY_CONFIG_NAME}. Copy examples/library.json there and adjust it.`);
    }
    let value;
    try {
        value = JSON.parse(text);
    }
    catch {
        throw new LibraryError("LIBRARY_CONFIG", `${LIBRARY_CONFIG_NAME} is not valid JSON.`);
    }
    const parsed = libraryConfigSchema.safeParse(value);
    if (!parsed.success)
        throw new LibraryError("LIBRARY_CONFIG", `${LIBRARY_CONFIG_NAME} has a problem. ${describeIssues(parsed.error)}`);
    return parsed.data;
}
//# sourceMappingURL=libraryConfig.js.map