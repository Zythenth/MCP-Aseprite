import { type FileSummary } from "./fileIntegrity.js";
export interface WriteTarget {
    /** Final path, already validated against the allowed folders. */
    path: string;
    overwrite: boolean;
    /** Only the art library writes over what it keeps. */
    byLibrary?: boolean;
}
export type ExpectedContent = {
    width?: number;
    height?: number;
    frames?: number;
};
export declare class FileWriteError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
/**
 * Writes files through temporary ones. `write` receives one temporary path for each target and
 * says what each file must contain. Every file is read back and checked before any target
 * changes, so a full disk, a cut file or an error in the middle leaves the previous files as
 * they were.
 */
export declare function writeFilesSafely<T>(targets: WriteTarget[], write: (temporaries: string[]) => Promise<T>, expected?: (result: T, index: number) => ExpectedContent, 
/** Called when every file is whole and none has taken its place yet. */
ready?: (temporaries: string[], result: T) => void): Promise<{
    result: T;
    files: FileSummary[];
}>;
/** A text file, with the same guarantees. */
export declare function writeTextSafely(target: WriteTarget, text: string): Promise<void>;
//# sourceMappingURL=safeWrite.d.ts.map