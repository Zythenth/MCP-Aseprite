import { z } from "zod";
import type { ArtLibrary } from "./library.js";
import { LIBRARY_FORMAT, nameSchema } from "./libraryConfig.js";
import { cardText } from "./storage.js";

/** Something that an outside look did not see and the artist did. The question goes to the reviews that come after, of any drawing. */
const reviewGapSchema = z.object({
  format: z.literal(LIBRARY_FORMAT), kind: z.literal("review_gap"), id: nameSchema, aspect: z.string().max(40),
  /** How it could be missed. */
  why: z.string().min(1).max(600), ask: z.string().min(1).max(300), review: z.string().max(40), writtenBy: z.literal("agent"), addedAt: z.string().datetime(),
}).strict();
export type ReviewGap = z.infer<typeof reviewGapSchema>;

const MOST_ASKED = 6;

export function readReviewGaps(library: ArtLibrary): ReviewGap[] {
  const { storage, config: { paths } } = library;
  return storage.folders(paths.reviewGaps).flatMap((id) => {
    try { return storage.readCard(reviewGapSchema, paths.reviewGaps, id, "gap.json") ?? []; } catch { return []; }
  }).sort((left, right) => Date.parse(right.addedAt) - Date.parse(left.addedAt));
}

/** The newest ones, without repeating a question. */
export const questionsOfGaps = (library: ArtLibrary): string[] => [...new Set(readReviewGaps(library).map(({ ask }) => ask))].slice(0, MOST_ASKED);

export async function addReviewGap(library: ArtLibrary, gap: Pick<ReviewGap, "id" | "aspect" | "why" | "ask" | "review">, now = new Date()): Promise<boolean> {
  const card = library.parseCard(reviewGapSchema, { format: LIBRARY_FORMAT, kind: "review_gap", ...gap, writtenBy: "agent", addedAt: now.toISOString() });
  return library.storage.createFolder(`${library.config.paths.reviewGaps}/${card.id}`, [{ name: "gap.json", bytes: cardText(card) }], { readOnly: true });
}
