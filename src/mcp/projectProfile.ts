import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { anchorPositions, isAnchor, type SliceWithKeys } from "../export/anchors.js";
import { isNineSlice, regionPlaces, type RegionTrack } from "../export/regions.js";
import type { ImageBuffer } from "../image/png.js";
import type { Subject } from "../library/cards.js";
import { checkAgainstProfile, type Deviation } from "../project-profile/check.js";
import type { ProjectProfile } from "../project-profile/profile.js";
import { eventsOf, type AnimationInspection } from "./animationSelection.js";

export interface AnchorTrack { name: string; positions: ReturnType<typeof anchorPositions> }

/** The slices that work as anchors, or the ones that were asked for, with their place in every frame. */
export async function readAnchors(dispatcher: CommandDispatcher, frames: number, wanted?: readonly string[]): Promise<AnchorTrack[]> {
  return anchorsOf(await readSlices(dispatcher), frames, wanted);
}
export async function readSlices(dispatcher: CommandDispatcher): Promise<SliceWithKeys[]> {
  return (await dispatcher.send<{ slices?: SliceWithKeys[] }>("list_slices", { withKeys: true }, 30_000)).slices ?? [];
}
/** The slices that go as named pieces of the art: the ones that were asked for, or the ones divided in nine. Of these, one that cannot go only gives a warning. */
export function regionsOf(slices: readonly SliceWithKeys[], frames: number, canvas: { width: number; height: number }, wanted?: readonly string[]): { regions: RegionTrack[]; leftOut: string[] } {
  const unknown = wanted?.find((name) => !slices.some((slice) => slice.name === name));
  if (unknown !== undefined) throw new Error(`There is no slice '${unknown}'.`);
  const found = slices.filter((slice) => wanted ? wanted.includes(slice.name) : isNineSlice(slice)), regions: RegionTrack[] = [], leftOut = new Set<string>();
  for (const slice of found) {
    try {
      if (!slice.name.trim()) throw new Error("There is a slice with a center and without a name.");
      const same = found.filter(({ name }) => name === slice.name).length;
      if (same > 1) throw new Error(`There are ${same} slices named '${slice.name}'.`);
      regions.push(regionPlaces(slice, frames, canvas));
    } catch (error) {
      if (wanted) throw error;
      leftOut.add(`${(error as Error).message} It did not go as a region.`);
    }
  }
  return { regions, leftOut: [...leftOut] };
}
export function anchorsOf(slices: readonly SliceWithKeys[], frames: number, wanted?: readonly string[]): AnchorTrack[] {
  const unknown = wanted?.find((name) => !slices.some((slice) => slice.name === name));
  if (unknown !== undefined) throw new Error(`There is no slice '${unknown}'.`);
  const found = slices.filter((slice) => wanted ? wanted.includes(slice.name) : isAnchor(slice));
  if (found.some(({ name }) => !name.trim())) throw new Error("There is an anchor without a name. Give a name to each slice that has a pivot, in Aseprite.");
  return found.map((slice) => ({ name: slice.name, positions: anchorPositions(slice, frames) }));
}

/** Compares the sprite of the editor, whose frames were already read, with the profile. */
export async function checkSprite(dispatcher: CommandDispatcher, profile: ProjectProfile, { inspection, frames, events, ...about }: {
  inspection: AnimationInspection; frames: readonly ImageBuffer[]; assetId?: string; subject: Subject; events?: ReadonlyArray<{ name: string; frameNumber: number }>; anchors?: AnchorTrack[];
}): Promise<Deviation[]> {
  const known = eventsOf(inspection.tags, events);
  return checkAgainstProfile(profile, {
    events: known.length ? known : events,
    anchors: await readAnchors(dispatcher, frames.length), ...about, frames, width: inspection.width, height: inspection.height,
    tags: inspection.tags.map(({ name, from, to, repeats }) => ({ name, from, to, loops: !repeats })),
  });
}
