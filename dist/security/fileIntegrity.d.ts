export interface FileSummary {
    format: "aseprite" | "png" | "gif" | "text";
    sizeBytes: number;
    width?: number;
    height?: number;
    frames?: number;
}
/** Reads a file back from the disk and refuses it unless it is whole and matches what was asked. */
export declare function checkWrittenFile(file: string, expected?: {
    width?: number;
    height?: number;
    frames?: number;
}): FileSummary;
/**
 * Refuses a sprite that the editor could only open in part. It would show a window about it, and
 * nothing else would work until the user closed that window.
 */
export declare function checkBeforeOpening(file: string): void;
//# sourceMappingURL=fileIntegrity.d.ts.map