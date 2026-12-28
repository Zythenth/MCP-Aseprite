/** What the simulated editor leaves on the disk: whole files with the right size, not the artwork. */
export interface MockFile {
    width: number;
    height: number;
    frames: number;
    /** Pixels of a PNG, when the caller has them. */
    pixels?: Uint32Array;
}
/** Paths of folders that do not exist are only remembered by the engine: many tests use made-up ones. */
export declare function writeMockFile(file: string, content: MockFile): void;
//# sourceMappingURL=mockFiles.d.ts.map