import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { anchorPositions, isAnchor, type SliceWithKeys } from "../export/anchors.js";
import type { ImageBuffer } from "../image/png.js";
import type { Subject } from "../library/cards.js";
import { checkAgainstProfile, type Deviation } from "../project-profile/check.js";
import type { ProjectProfile } from "../project-profile/profile.js";
import { eventsOf, type AnimationInspection } from "./animationSelection.js";

export interface AnchorTrack { name: string; positions: ReturnType<typeof anchorPositions> }

/** The slices that work as anchors, or the ones that were asked for, with their place in every frame. */
export async function readAnchors(dispatcher: CommandDispatcher, frames: number, wanted?: readonly string[]): Promise<AnchorTrack[]> {
  const { slices = [] } = await dispatcher.send<{ slices?: SliceWithKeys[] }>("list_slices", { withKeys: true }, 30_000);
  return anchorsOf(slices, frames, wanted);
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
