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
//# sourceMappingURL=fileIntegrity.d.ts.map