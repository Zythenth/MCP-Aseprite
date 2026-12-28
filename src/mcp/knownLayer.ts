import type { CommandDispatcher } from "../bridge/dispatcher.js";

/** A layer that something was recorded about. Its identifier changes when the file is opened again. */
export interface KnownLayer {
  /** Empty after the sprite was opened again, until the layer is found by its name and its place. */
  layerId: string;
  name: string;
  layerIndex: number;
}

export function forgetIdentifiers(items: Iterable<{ layer?: KnownLayer }>): void {
  for (const { layer } of items) if (layer) layer.layerId = "";
}

export function isSameLayer(known: KnownLayer, other: KnownLayer | undefined): boolean {
  if (!other) return false;
  return known.layerId === "" ? known.name === other.name && known.layerIndex === other.layerIndex : known.layerId === other.layerId;
}

/** The layer as it is in the sprite now. */
export async function findLayer(dispatcher: CommandDispatcher, wanted: string | KnownLayer): Promise<KnownLayer> {
  const { layers } = await dispatcher.send<{ layers: KnownLayer[] }>("list_layers", {}, 5_000);
  const name = typeof wanted === "string" ? wanted : wanted.name;
  const identifier = typeof wanted === "string" ? wanted : wanted.layerId;
  const named = layers.filter((layer) => layer.name === name);
  const found = layers.find((layer) => layer.layerId === identifier)
    ?? (typeof wanted === "string" ? undefined : named.find((layer) => layer.layerIndex === wanted.layerIndex))
    ?? (named.length === 1 ? named[0] : undefined);
  if (!found) throw new Error(named.length > 1 ? `Ambiguous layer name '${name}'. Use the layerId of one of them.` : `Layer '${name}' is not in the sprite.`);
  return { layerId: found.layerId, name: found.name, layerIndex: found.layerIndex };
}
