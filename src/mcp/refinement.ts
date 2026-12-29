import type { HeldCause } from "../approval/labels.js";
import { hashPixels } from "../image/pixelHash.js";
import type { ImageBuffer } from "../image/png.js";
import type { PixelRegion } from "../image/spriteMap.js";
import { ArtReviewFolder, type Finding, type ReviewStatus } from "./independentReview.js";
import type { LessonsInUse } from "./lessonsInUse.js";
import { area, isAbout, isPlaceIn, type PointedOut, type StillThere } from "./pointedOut.js";
import type { ReviewState } from "./reviewState.js";
import { leftAsIs, summarizeReviews } from "./artReviews.js";

/** After this many different drawings of a frame with something to fix, since the user last answered, they see it as it is, with what is still open. Otherwise it could go on for ever. */
export const MOST_ROUNDS = 5;

export class StillToFix extends Error {
  public readonly code = "STILL_TO_FIX";
}

type Left = Pick<Finding, "severity" | "seen"> & { aspect: string };
export interface Shown { frameNumber: number; hash: string; /** Where the person criticized an earlier version of it, as it is now. */ pointedOut?: readonly PointedOut[] }

const read = (folder: string): ReviewStatus | null => { try { return ArtReviewFolder.open(folder).status(); } catch { return null; } };

/** What was written down by whoever looked from outside at any of these pixels, the newest first. */
export function outsideLooks(reviews: ReviewState, hashes: readonly string[]): ReviewStatus[] {
  return [...reviews.outside].reverse().filter(({ imageHashes }) => imageHashes.some((hash) => hashes.includes(hash))).flatMap(({ folder }) => { const status = read(folder); return status?.reviewer ? [status] : []; });
}

/** What a look leaves for the next one: to be fixed, not answered, or not seen by who looked. */
const leftBy = ({ toFix, open, missed, disputed }: ReviewStatus): Left[] =>
  [...toFix, ...open, ...[...missed, ...disputed.filter(({ accepted }) => accepted === null)].map(({ defect: { aspect, seen } }) => ({ aspect, severity: "medium" as const, seen }))].map(({ aspect, severity, seen }) => ({ aspect, severity, seen }));

interface Before { /** Still open, from looks at other drawings of this frame. */ left: Left[]; /** What the artist answered there and did not change. */ aside: Left[]; /** Folders that are gone or were changed. */ lost: number }

/**
 * What the looks at this frame left, from the newest back to the last one that is worth something: that one settles what came
 * before it. A look that nobody finished settles nothing, and neither does one that is gone: nobody knows what it had.
 */
function leftBefore(reviews: ReviewState, { frameNumber, hash }: Shown): Before {
  const found: Before = { left: [], aside: [], lost: 0 };
  let settled: string | null = null;
  for (const { folder, frames, imageHashes } of [...reviews.outside].reverse()) {
    const drawing = imageHashes[frames.indexOf(frameNumber)];
    // Of several looks at the drawing that was settled, a kinder one takes nothing back.
    if (drawing === undefined || (settled !== null && drawing !== settled)) continue;
    const status = read(folder);
    if (status === null) { if (settled === null) found.lost++; continue; }
    if (!status.reviewer || status.own) continue;
    if (drawing !== hash) {
      found.left.push(...leftBy(status));
      if (settled !== hash) found.aside.push(...[...status.disagreed, ...status.limits].map(({ finding: { aspect, severity, seen } }) => ({ aspect, severity, seen })));
    }
    if (status.satisfactory) settled = drawing;
  }
  return found;
}

export interface OutsideTold extends Omit<ReviewStatus, "own"> { frames: number; framesLooked: number; earlier: Left[]; earlierAside: Left[]; lost: number }

/** Of every look at a version, what the person is told. A better look after a bad one takes its place, but what the other found stays: asking again does not correct a drawing. Null when nobody ever looked. */
export function outsideReviewOf(reviews: ReviewState, shown: readonly Shown[]): OutsideTold | null {
  const hashes = shown.map(({ hash }) => hash), all = outsideLooks(reviews, hashes), before = shown.map((frame) => leftBefore(reviews, frame));
  const earlier = before.flatMap(({ left }) => left), earlierAside = before.flatMap(({ aside }) => aside), lost = Math.max(0, ...before.map((one) => one.lost));
  const best = hashes.flatMap((hash) => { const looks = outsideLooks(reviews, [hash]); return looks.find(({ satisfactory }) => satisfactory) ?? looks[0] ?? []; });
  const told = best.find(({ satisfactory, missing }) => !satisfactory || missing.length > 0) ?? best[0];
  if (!told && earlier.length + earlierAside.length + lost === 0) return null;
  const base = told ?? { id: "", reviewer: null, blind: false, guided: false, satisfactory: false, missing: ["a look at this drawing by somebody who did not make it"], missed: [], missedSmall: [] };
  const { own: _own, ...rest } = base as ReviewStatus;
  return {
    ...rest, frames: hashes.length, framesLooked: best.length, earlier, earlierAside, lost, back: [...new Set(all.flatMap(({ back }) => back))], notMet: [...new Set(all.flatMap(({ notMet }) => notMet))],
    open: all.flatMap(({ open }) => open), toFix: all.flatMap(({ toFix }) => toFix), limits: all.flatMap(({ limits }) => limits), disagreed: all.flatMap(({ disagreed }) => disagreed), disputed: all.flatMap(({ disputed }) => disputed),
  };
}

/** The same, in the few words that a card and a window hold. */
export function tellOutside({ id, frames, framesLooked, reviewer, blind, guided, satisfactory, missing, back, notMet, missed, missedSmall, disputed, earlier, earlierAside, lost, toFix, open, limits, disagreed }: OutsideTold) {
  const brief = ({ aspect, severity, seen }: Left): Left => ({ aspect, severity, seen });
  return {
    id, frames, framesLooked, reviewer, blind, guided, satisfactory, missing, back: back.slice(0, 12), notMet: notMet.slice(0, 12), missed: missed.length, missedSmall: missedSmall.length, lost,
    disputed: disputed.slice(0, 24).map(({ defect: { aspect, seen }, why, accepted }) => ({ aspect, seen, why, accepted })), earlier: earlier.slice(0, 64), earlierAside: earlierAside.slice(0, 64), toFix: toFix.slice(0, 64).map(brief), open: open.slice(0, 64).map(brief),
    limits: limits.slice(0, 64).map(({ finding, why, tried, notTried }) => ({ ...brief(finding), why, tried, ...(notTried ? { notTried } : {}) })), disagreed: disagreed.slice(0, 64).map(({ finding, why }) => ({ ...brief(finding), why })),
  };
}

/** How many different drawings of this frame had something to fix since the person last answered. */
function rounds(reviews: ReviewState, frame: number): number {
  return reviews.art.snapshot().filter(({ frameNumber, imageHash, answers, saidToFix, at = 0 }) => frameNumber === frame && at > reviews.answeredAt
    && (answers.some(({ verdict }) => verdict === "fix") || saidToFix.length > 0 || outsideLooks(reviews, [imageHash]).some(({ toFix, missed }) => toFix.length + missed.length > 0))).length;
}

/**
 * What the artist and who looked from outside leave as it is, in a place that the person had already pointed at. That all of
 * them find it small says nothing of what the person finds: they were the ones who did not. It counts while the pixels of
 * that place are the ones that it was said of, whatever changed elsewhere and whatever was answered later.
 */
export function stillThere(reviews: ReviewState, frames: readonly Shown[]): StillThere[] {
  const found: StillThere[] = [], answered = reviews.art.snapshot().filter(({ answers }) => answers.length > 0), looks = reviews.outside.map(({ folder, imageHashes }) => ({ imageHashes, status: read(folder) }));
  for (const { hash, pointedOut = [] } of frames) {
    /** Of these places, the ones that are the same in another drawing. The smallest first: its words are the closest. */
    const sameIn = (other: string): PointedOut[] => (other === hash ? [...pointedOut] : pointedOut.filter(({ pixels }) => answered.some(({ imageHash, pointedOut: then }) => imageHash === other && then?.some((one) => one.pixels === pixels)))).sort((a, b) => area(a.region) - area(b.region));
    const add = ({ aspect, seen, lesson }: { aspect: string; seen: string; lesson?: string }, region: PixelRegion | null, places: readonly PointedOut[], here: boolean): void => {
      const place = places.find((one) => one.lesson === lesson) ?? places.find((one) => region && isAbout(region, one.region));
      const said = place ?? (lesson === undefined || !here ? undefined : { lesson, quoted: reviews.lessonsInUse()?.find(({ id }) => id === lesson)?.quoted ?? "" });
      if (said && !found.some((one) => one.seen === seen)) found.push({ aspect, seen, lesson: said.lesson, quoted: said.quoted });
    };
    for (const review of answered) {
      const here = review.imageHash === hash, places = sameIn(review.imageHash);
      if (here || places.length) for (const { at, ...left } of leftAsIs(review)) add(left, at ? { x: at[0], y: at[1], width: 1, height: 1 } : null, places, here);
    }
    for (const { imageHashes, status } of looks) {
      if (!status?.reviewer || status.own) continue;
      const here = imageHashes.includes(hash), places = here ? sameIn(hash) : imageHashes.flatMap(sameIn), [x, y, width, height] = status.painted;
      if (here || places.length) for (const { finding, lesson } of [...status.limits, ...status.disagreed]) {
        const region = { x: finding.region[0], y: finding.region[1], width: finding.region[2], height: finding.region[3] };
        // What is about most of the drawing covers every place, and is about none of them.
        add({ aspect: finding.aspect, seen: finding.seen, lesson }, isPlaceIn(region, { x, y, width, height }) ? region : null, places, here);
      }
    }
  }
  return found;
}

/** Frames that had something to fix, were changed, and were not looked at again. */
export const notLookedAgain = (reviews: ReviewState, frames: readonly Shown[]): number[] => frames.filter(({ frameNumber, hash }) => !reviews.art.of(hash) && reviews.art.toFixBefore(frameNumber, hash).length > 0).map(({ frameNumber }) => frameNumber);

export interface Held { causes: HeldCause[]; message: string }

/** Why these frames do not go to the user yet, or null. Each frame has its own rounds, so one that took too many frees no other. */
export function heldBack(reviews: ReviewState, frames: readonly Shown[], { alone = false }: { /** Only what the artist can settle alone, before somebody else is asked to look. */ alone?: boolean } = {}): Held | null {
  const held = frames.filter(({ frameNumber }) => rounds(reviews, frameNumber) < MOST_ROUNDS), hashes = held.map(({ hash }) => hash), looks = outsideLooks(reviews, hashes), own = summarizeReviews(reviews.art, hashes);
  const toFix = [...new Set([...own.toFix, ...looks.flatMap((look) => look.toFix)].map(({ seen }) => seen))], { takenBack } = own, again = notLookedAgain(reviews, held);
  const waiting = alone ? [] : looks.flatMap(({ open, disputed }) => [...open, ...disputed.filter(({ accepted }) => accepted === null).map(({ defect }) => defect)]);
  // A look that missed something is no look, and neither is one at the drawing from before the correction.
  const before = alone ? [] : held.map((frame) => leftBefore(reviews, frame)), lost = before.some((one) => one.lost > 0);
  const another = alone ? [] : [...before.flatMap(({ left }) => left), ...hashes.flatMap((hash) => { const here = outsideLooks(reviews, [hash]).filter((look) => !look.own); return here.some(({ satisfactory }) => satisfactory) ? [] : here.flatMap(({ missed }) => missed.map(({ defect }) => defect)); })];
  // Whoever painted cannot settle this alone, and asking somebody else to look does not settle it either.
  const there = alone ? [] : stillThere(reviews, held);
  const some = (seen: ReadonlyArray<string | { seen: string }>): string => seen.slice(0, 3).map((one) => `"${(typeof one === "string" ? one : one.seen).slice(0, 100)}"`).join("; ");
  const why: Array<[HeldCause, string]> = [
    ...(toFix.length ? [["to_fix", `${toFix.length} thing(s) are still to fix: ${some(toFix)}. Go on refining, and review again. When one of them does not get better, answer 'limit' and say what you tried.`] as [HeldCause, string]] : []),
    ...(takenBack.length ? [["taken_back", `You said to fix ${takenBack.length} thing(s), and then said nothing or that they are right, with the same drawing: ${some(takenBack)}. Correct the drawing, or review again and answer 'limit' for each, at the same place, with what you tried or why it was a mistake in 'tried'.`] as [HeldCause, string]] : []),
    ...(waiting.length ? [["not_answered", `${waiting.length} thing(s) of the look from outside wait for the answer of the artist, in record_art_review: ${some(waiting)}.`] as [HeldCause, string]] : []),
    ...(again.length ? [["not_looked_again", `Frame ${again.join(", ")} had something to fix and is another drawing now. Look at it again with review_artwork.`] as [HeldCause, string]] : []),
    ...(another.length || lost ? [["needs_another_look", `${another.length ? `The last look from outside left ${another.length} thing(s) open: ${some(another)}.` : ""}${another.length && lost ? " " : ""}${lost ? "A review from outside of this drawing is gone or was changed, and nobody knows what it left open." : ""} Your own eyes do not close that: have somebody else look at the drawing as it is now, with prepare_art_review.`] as [HeldCause, string]] : []),
    ...(there.length ? [["pointed_out_before", `The person already criticized this place of the drawing${there[0].quoted ? ` ("${there[0].quoted.slice(0, 160)}")` : ""}, and ${there.length} thing(s) there stay as they are: ${some(there)}. That it is small, on purpose or a limit is theirs to say. Go on refining it. When nothing better is left to try, ask with asIs, and say in it what is still there and what you tried.`] as [HeldCause, string]] : []),
  ];
  return why.length ? { causes: why.map(([cause]) => cause), message: why.map(([, text]) => text).join(" ") } : null;
}

export const shownFrames = (frames: ReadonlyArray<{ frameNumber: number; image: ImageBuffer }>, lessons?: LessonsInUse): Shown[] => frames.map(({ frameNumber, image }) => ({ frameNumber, hash: hashPixels(image), ...(lessons ? { pointedOut: lessons.pointedOut(image) } : {}) }));
