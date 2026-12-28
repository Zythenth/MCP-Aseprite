type Point = [number, number];
/**
 * Reads what `write` writes. It says which part it did not understand, and stops before `limit`
 * pixels are passed, counting the ones that the same call already has.
 */
export declare function pixelsOfRows(text: string, already?: number, limit?: number): Point[];
export interface PixelText {
    /** Each color, and where it is. */
    rows?: Record<string, string>;
    /** When that is shorter: a letter for each pixel, after the number of the row. */
    legend?: Record<string, string>;
    grid?: string[];
    firstColumn?: number;
}
/** What the bridge answers to get_pixel_grid in the compact format: colors as #RRGGBBAA, and the index of one for each pixel. */
export interface IndexedGrid {
    width: number;
    height: number;
    palette: string[];
    grid: number[][];
    origin?: {
        x: number;
        y: number;
    };
}
/** Every pixel, in as little text as they take. The transparent ones are left out. */
export declare function pixelText({ width, height, palette, grid, origin }: IndexedGrid): PixelText;
export {};
//# sourceMappingURL=pixelRows.d.ts.map