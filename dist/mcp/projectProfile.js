import { anchorPositions, isAnchor } from "../export/anchors.js";
import { checkAgainstProfile } from "../project-profile/check.js";
/** The slices that work as anchors, or the ones that were asked for, with their place in every frame. */
export async function readAnchors(dispatcher, frames, wanted) {
    const { slices = [] } = await dispatcher.send("list_slices", { withKeys: true }, 30_000);
    const unknown = wanted?.find((name) => !slices.some((slice) => slice.name === name));
    if (unknown !== undefined)
        throw new Error(`There is no slice '${unknown}'.`);
    return slices.filter((slice) => wanted ? wanted.includes(slice.name) : isAnchor(slice)).map((slice) => ({ name: slice.name, positions: anchorPositions(slice, frames) }));
}
/** Compares the sprite of the editor, whose frames were already read, with the profile. */
export async function checkSprite(dispatcher, profile, { inspection, frames, ...about }) {
    return checkAgainstProfile(profile, {
        ...about, frames, width: inspection.width, height: inspection.height,
        tags: inspection.tags.map(({ name, from, to, repeats }) => ({ name, from, to, loops: !repeats })),
        anchors: await readAnchors(dispatcher, frames.length),
    });
}
//# sourceMappingURL=projectProfile.js.map