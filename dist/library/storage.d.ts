import type { z } from "zod";
export declare const TEMPORARY_PREFIX = ".incomplete-";
export declare const sha256: (bytes: Uint8Array | string) => string;
export declare const cardText: (card: unknown) => string;
export declare function syncClashes(file: string): string[];
/** Reads and writes inside one folder and refuses to leave it, also through links. */
export declare class LibraryStorage {
    readonly root: string;
    constructor(root: string);
    /** Absolute path of something in the library. The part that already exists must be inside it for real. */
    resolve(...parts: string[]): string;
    relative(absolute: string): string;
    folders(folder: string): string[];
    /** Everything in a folder, apart from hidden files, cut writes and what systems leave behind. */
    names(folder: string): string[];
    isFile(...parts: string[]): boolean;
    read(...parts: string[]): Buffer;
    /** A card that is missing gives null. One that is cut, edited wrongly or too large is an error with its reason. */
    readCard<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, ...parts: string[]): T | null;
    /**
     * Creates a folder with all its files at once. The files are written beside it, read back and compared;
     * only then the folder takes its final name. Returns false when that name is already taken.
     */
    createFolder(folder: string, files: ReadonlyArray<{
        name: string;
        bytes: Uint8Array | string;
    }>, { readOnly }?: {
        readOnly?: boolean;
    }): Promise<boolean>;
    /** Creates one file as a whole, and returns false when it already exists. */
    createFile(file: string, text: string): boolean;
    /** Replaces files that can be made again, such as the index and the official copies. None changes before all are written and checked. */
    replaceFiles(files: ReadonlyArray<{
        path: string;
        bytes: string | Uint8Array;
    }>): Promise<void>;
    private writeWhole;
    /** Leftovers of writes that were cut, anywhere in the library. Folders that are links are not followed. */
    leftovers(minimumAgeMs?: number): string[];
}
//# sourceMappingURL=storage.d.ts.map