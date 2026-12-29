import { z } from "zod";
import type { ArtLibrary } from "./library.js";
/** Something that an outside look did not see and the artist did. The question goes to the reviews that come after, of any drawing. */
declare const reviewGapSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    kind: z.ZodLiteral<"review_gap">;
    id: z.ZodString;
    aspect: z.ZodString;
    why: z.ZodString;
    ask: z.ZodString;
    review: z.ZodString;
    writtenBy: z.ZodLiteral<"agent">;
    addedAt: z.ZodString;
}, z.core.$strict>;
export type ReviewGap = z.infer<typeof reviewGapSchema>;
export declare function readReviewGaps(library: ArtLibrary): ReviewGap[];
/** The newest ones, without repeating a question. */
export declare const questionsOfGaps: (library: ArtLibrary) => string[];
export declare function addReviewGap(library: ArtLibrary, gap: Pick<ReviewGap, "id" | "aspect" | "why" | "ask" | "review">, now?: Date): Promise<boolean>;
export {};
//# sourceMappingURL=reviewGaps.d.ts.map