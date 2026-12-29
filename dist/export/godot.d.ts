import type { Atlas } from "./atlas.js";
import type { SheetLayout } from "./sheetLayout.js";
/** The same regions and animations as in the atlas, as a resource that Godot 4 opens by itself. */
export declare function godotSpriteFrames({ frames, animations, canvas }: Pick<Atlas, "frames" | "animations" | "canvas">, texturePath: string): string;
/** One piece of one frame, by itself: with nine slices, as the box that a panel or a button stretches, and without them as a texture. */
export declare function godotPiece({ frames, regions }: Pick<Atlas, "frames" | "regions">, name: string, frame: number, texturePath: string): string;
/** Every frame as a tile, to paint a TileMapLayer with. A tile is known by its column and row in the sheet. */
export declare function godotTileSet(count: number, { columns, spacing, frameWidth, frameHeight }: SheetLayout, texturePath: string): string;
//# sourceMappingURL=godot.d.ts.map