import type { SpriteMap } from "./spriteMap.js";
/** Smaller than this, the texture inside a tile says too little of what is usual in it. */
export declare const SMALLEST_TILE = 8;
/** How different two lines are: pixel by pixel, in the stretch where they differ the most, and in their mean color. */
interface Step {
    mean: number;
    worst: number;
    tone: number;
}
export interface TileJoin {
    /** Null when the lines that meet have almost no art, as in a tile that is a diamond: nothing was compared. */
    joins: boolean | null;
    /** The measure that is the farthest from what was expected. */
    of: keyof Step;
    step: number;
    expected: number;
}
/**
 * Says whether two tiles join where they meet. The first one is on the left, or above when `vertical`, and all have the
 * same size. The same number twice is the tile repeated beside itself, and it is compared with the steps between its own
 * lines. Two different ones join when the step is as small as the ones inside them, or when the edge of one is like the
 * edge that the other has there when it is repeated.
 */
export declare function tileJoiner(tiles: readonly SpriteMap[]): (first: number, second: number, vertical: boolean) => TileJoin;
export {};
//# sourceMappingURL=tileJoins.d.ts.map