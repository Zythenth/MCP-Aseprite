import { anchorPositions, isAnchor } from "../export/anchors.js";
import { isNineSlice, regionPlaces } from "../export/regions.js";
import { checkAgainstProfile } from "../project-profile/check.js";
import { eventsOf } from "./animationSelection.js";
/** The slices that work as anchors, or the ones that were asked for, with their place in every frame. */
export async function readAnchors(dispatcher, frames, wanted) {
    return anchorsOf(await readSlices(dispatcher), frames, wanted);
}
export async function readSlices(dispatcher) {
    return (await dispatcher.send("list_slices", { withKeys: true }, 30_000)).slices ?? [];
}
/** The slices that go as named pieces of the art: the ones that were asked for, or the ones divided in nine. Of these, one that cannot go only gives a warning. */
export function regionsOf(slices, frames, canvas, wanted) {
    const unknown = wanted?.find((name) => !slices.some((slice) => slice.name === name));
    if (unknown !== undefined)
        throw new Error(`There is no slice '${unknown}'.`);
    const found = slices.filter((slice) => wanted ? wanted.includes(slice.name) : isNineSlice(slice)), regions = [], leftOut = new Set();
    for (const slice of found) {
        try {
            if (!slice.name.trim())
                throw new Error("There is a slice with a center and without a name.");
            const same = found.filter(({ name }) => name === slice.name).length;
            if (same > 1)
                throw new Error(`There are ${same} slices named '${slice.name}'.`);
            regions.push(regionPlaces(slice, frames, canvas));
        }
        catch (error) {
            if (wanted)
                throw error;
            leftOut.add(`${error.message} It did not go as a region.`);
        }
    }
    return { regions, leftOut: [...leftOut] };
}
export function anchorsOf(slices, frames, wanted) {
    const unknown = wanted?.find((name) => !slices.some((slice) => slice.name === name));
    if (unknown !== undefined)
        throw new Error(`There is no slice '${unknown}'.`);
    const found = slices.filter((slice) => wanted ? wanted.includes(slice.name) : isAnchor(slice));
    if (found.some(({ name }) => !name.trim()))
        throw new Error("There is an anchor without a name. Give a name to each slice that has a pivot, in Aseprite.");
    return found.map((slice) => ({ name: slice.name, positions: anchorPositions(slice, frames) }));
}
/** Compares the sprite of the editor, whose frames were already read, with the profile. */
export async function checkSprite(dispatcher, profile, { inspection, frames, events, ...about }) {
    const known = eventsOf(inspection.tags, events);
    return checkAgainstProfile(profile, {
        events: known.length ? known : events,
        anchors: await readAnchors(dispatcher, frames.length), ...about, frames, width: inspection.width, height: inspection.height,
        tags: inspection.tags.map(({ name, from, to, repeats }) => ({ name, from, to, loops: !repeats })),
    });
}
//# sourceMappingURL=projectProfile.js.map