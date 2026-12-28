export function forgetIdentifiers(items) {
    for (const { layer } of items)
        if (layer)
            layer.layerId = "";
}
export function isSameLayer(known, other) {
    if (!other)
        return false;
    return known.layerId === "" ? known.name === other.name && known.layerIndex === other.layerIndex : known.layerId === other.layerId;
}
/** The layer as it is in the sprite now. */
export async function findLayer(dispatcher, wanted) {
    const { layers } = await dispatcher.send("list_layers", {}, 5_000);
    const name = typeof wanted === "string" ? wanted : wanted.name;
    const identifier = typeof wanted === "string" ? wanted : wanted.layerId;
    const named = layers.filter((layer) => layer.name === name);
    const found = layers.find((layer) => layer.layerId === identifier)
        ?? (typeof wanted === "string" ? undefined : named.find((layer) => layer.layerIndex === wanted.layerIndex))
        ?? (named.length === 1 ? named[0] : undefined);
    if (!found)
        throw new Error(named.length > 1 ? `Ambiguous layer name '${name}'. Use the layerId of one of them.` : `Layer '${name}' is not in the sprite.`);
    return { layerId: found.layerId, name: found.name, layerIndex: found.layerIndex };
}
//# sourceMappingURL=knownLayer.js.map