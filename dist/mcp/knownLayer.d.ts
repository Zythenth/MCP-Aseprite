import type { CommandDispatcher } from "../bridge/dispatcher.js";
/** A layer that something was recorded about. Its identifier changes when the file is opened again. */
export interface KnownLayer {
    /** Empty after the sprite was opened again, until the layer is found by its name and its place. */
    layerId: string;
    name: string;
    layerIndex: number;
}
export declare function forgetIdentifiers(items: Iterable<{
    layer?: KnownLayer;
}>): void;
export declare function isSameLayer(known: KnownLayer, other: KnownLayer | undefined): boolean;
/** The layer as it is in the sprite now. */
export declare function findLayer(dispatcher: CommandDispatcher, wanted: string | KnownLayer): Promise<KnownLayer>;
//# sourceMappingURL=knownLayer.d.ts.map