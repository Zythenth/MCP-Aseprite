export interface SheetLayout {
    columns: number;
    rows: number;
    spacing: number;
    frameWidth: number;
    frameHeight: number;
    width: number;
    height: number;
}
/**
 * Where each frame goes in the sheet of a whole sprite. With tags of the same length, one after the other, each tag is
 * a row, as in 8 directions of one action. Otherwise the sheet is as square as it can be.
 */
export declare function layOutSheet({ width, height, frames, tags }: {
    width: number;
    height: number;
    frames: readonly unknown[];
    tags: ReadonlyArray<{
        from: number;
        to: number;
    }>;
}, { scale, spacing, columns }: {
    scale: number;
    spacing: number;
    columns?: number;
}): SheetLayout;
export declare const regionOf: (index: number, { columns, spacing, frameWidth, frameHeight }: SheetLayout) => {
    x: number;
    y: number;
    width: number;
    height: number;
};
//# sourceMappingURL=sheetLayout.d.ts.map