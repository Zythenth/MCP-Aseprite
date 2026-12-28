import { z } from "zod";
/** The places of one color, or of what is erased. */
export declare const rowsText: () => z.ZodString;
/** The places of each color, as get_pixel_grid and inspect_sprite give them. */
export declare const rowsByColor: () => z.ZodRecord<z.ZodString, z.ZodString>;
type Pixel = {
    x: number;
    y: number;
};
/** `already` is how many pixels the same call has before these. */
export declare function coloredPixels<T extends Pixel & {
    color: string;
}>({ pixels, rows }: {
    pixels?: T[];
    rows?: Record<string, string>;
}, already?: number): Array<Pixel & {
    color: string;
}>;
export declare function plainPixels({ pixels, rows }: {
    pixels?: Pixel[];
    rows?: string;
}, already?: number): Pixel[];
export {};
//# sourceMappingURL=pixelInput.d.ts.map