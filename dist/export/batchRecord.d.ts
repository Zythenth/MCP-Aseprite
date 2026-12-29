/** One file of a batch that was ready to take its place, so that a batch that was cut knows what it had already done. */
export interface WrittenFile {
    output: string;
    source: string;
    sourceHash: string;
    hash: string;
    frames: number;
    columns?: number; /** What the answer said of it, to say it again when the batch goes on. */
    told?: Record<string, unknown>;
}
export declare const hashFile: (file: string) => string;
/**
 * What a batch wrote, one line for each file, added right before the file appears. A file only counts as done when it
 * is there with the content that was written down, from a source that is still the same. Without a folder nothing is kept.
 */
export declare class BatchRecord {
    private readonly folder;
    private readonly file;
    private readonly written;
    private finished;
    /** `job` is everything that changes the files, so another job is another record. */
    constructor(folder: string | null, job: unknown);
    /** Whether the last run of this job went to its end. */
    get complete(): boolean;
    done(output: string, sourceHash: string): WrittenFile | null;
    /** Forgets everything, to do it all again. */
    restart(): void;
    add(entry: WrittenFile): void;
    finish(): void;
    private append;
    private clean;
}
//# sourceMappingURL=batchRecord.d.ts.map