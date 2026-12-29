import { anchorPositions, isAnchor } from "../export/anchors.js";
import { checkAgainstProfile } from "../project-profile/check.js";
import { eventsOf } from "./animationSelection.js";
/** The slices that work as anchors, or the ones that were asked for, with their place in every frame. */
export async function readAnchors(dispatcher, frames, wanted) {
    const { slices = [] } = await dispatcher.send("list_slices", { withKeys: true }, 30_000);
    return anchorsOf(slices, frames, wanted);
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