import type { HeldCause } from "../approval/labels.js";
import type { CandidateCard } from "./cards.js";

/** Something that a version still had open when it was submitted: what it was, and what the agent does about it. */
export interface OpenPoint { cause: HeldCause; what: string; todo: string }

const first = (seen: ReadonlyArray<{ seen: string }>): string => `"${seen[0].seen.slice(0, 100)}"`;

/** Read from the card alone, so that it says the same before the person is asked and after they answered. */
export function openPoints({ selfReview: own, outsideReview: look, pointedOut }: Pick<CandidateCard, "selfReview" | "outsideReview" | "pointedOut">): OpenPoint[] {
  const toFix = [...(own?.toFix ?? []), ...(look?.toFix ?? [])], back = own?.takenBack ?? [], again = own?.notLookedAgain ?? [], waits = [...(look?.open ?? []), ...(look?.disputed ?? []).filter(({ accepted }) => accepted === null)], earlier = look?.earlier ?? [];
  const missed = Boolean(look && look.missed > 0 && !look.satisfactory);
  return [
    ...(toFix.length ? [{ cause: "to_fix" as const, what: `${toFix.length} thing(s) were still to fix: ${first(toFix)}.`, todo: "Go on refining." }] : []),
    ...(back.length ? [{ cause: "taken_back" as const, what: `you said to fix ${back.length} thing(s) and then took it back, with the same drawing: ${first(back)}.`, todo: "Correct it, or answer 'limit' with the reason." }] : []),
    ...(waits.length ? [{ cause: "not_answered" as const, what: `${waits.length} thing(s) of the look from outside waited for the answer of the artist: ${first(waits)}.`, todo: "" }] : []),
    ...(again.length ? [{ cause: "not_looked_again" as const, what: `frame ${again.join(", ")} had something to fix, and you did not look at the new drawing with review_artwork.`, todo: "" }] : []),
    ...(earlier.length || missed || look?.lost ? [{ cause: "needs_another_look" as const, what: `the last look from outside ${earlier.length ? `was at another drawing, and left this open: ${first(earlier)}` : missed ? "missed something that the artist saw" : "is gone or was changed, and nobody knows what it left open"}.`, todo: "Have somebody else look at it as it is now, with prepare_art_review." }] : []),
    ...(pointedOut?.length ? [{ cause: "pointed_out_before" as const, what: `the person had already criticized this place, and this was left there: ${first(pointedOut)}.`, todo: "That it is small, on purpose or a limit is theirs to say. Go on refining it, or say in asIs what is still there and what you tried." }] : []),
  ];
}

/** That somebody who did not make it looked at it, where the project asks for that. */
export function missingLook({ outsideReview: look }: Pick<CandidateCard, "outsideReview">): OpenPoint {
  return { cause: "no_outside_look", what: "it needs the look of somebody who did not make it, and this project asks for it.", todo: look?.missing.length ? `Missing: ${look.missing.join("; ")}.` : "Start with prepare_art_review." };
}

/** What nobody but the agent knew when the person approved it in a chat, or undefined when nothing was open. */
export function openWhenApproved(card: CandidateCard, asked: boolean): string[] | undefined {
  const open = [...openPoints(card), ...(asked && !(card.outsideReview?.satisfactory && card.outsideReview.missing.length === 0) ? [missingLook(card)] : [])].map(({ what }) => what);
  return open.length ? open : undefined;
}
