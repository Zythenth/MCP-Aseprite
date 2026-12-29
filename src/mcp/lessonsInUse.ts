import type { FEEDBACK_ASPECTS } from "../library/cards.js";
import type { Subject } from "../library/cards.js";
import type { ImageBuffer } from "../image/png.js";
import { pixelsAt, type Criticized, type PointedOut } from "./pointedOut.js";
import type { LessonNote, ReviewState } from "./reviewState.js";

type Aspect = (typeof FEEDBACK_ASPECTS)[number];

/** When a problem of each kind can first be seen in a drawing that is being painted. */
const SEEN_IN: Record<string, readonly Aspect[]> = {
  sketch: ["silhouette", "proportion", "anatomy"], blocks: ["silhouette", "proportion", "anatomy", "contact"], silhouette: ["silhouette", "proportion", "anatomy", "contact", "outline"],
  line: ["outline", "contact", "anatomy"], base_colors: ["palette", "contact", "coherence"], shadows: ["light", "shade", "volume"],
  details: ["detail", "contact", "anatomy", "coherence"], polish: ["silhouette", "proportion", "anatomy", "contact", "outline", "palette", "light", "shade", "volume", "detail", "coherence", "other"],
};
/** Without a pass, there must be this much of the canvas painted for the question to make sense. */
const ENOUGH_PAINTED = 1 / 12;

/** What a search says of the drawing that will be made. */
export type DrawingInMind = Subject & { assetId?: string };

/** A type or a faction has many drawings, and these say which one. */
const NAMES_IT: ReadonlySet<keyof DrawingInMind> = new Set(["assetId", "entity", "group"] as const);

/** What the library tools offer to the ones that look at the art. */
export interface LessonSource {
  /** How many lessons the library has in use. */
  count(): number;
  /**
   * Before and after, or null when the lesson is not there any more, when its picture was changed, or when its correction is
   * what another of `asked` criticizes: then the picture of that one shows how the story went on.
   */
  compare(id: string, asked: readonly string[]): { image: ImageBuffer; panels: string[] } | null;
  /** The places that were criticized in earlier versions of this very drawing, looked up or not, while the person approved no correction of them. */
  pointedOut?(image: ImageBuffer): Criticized[];
  /** What earlier outside looks did not see, as questions for the next one. */
  questions?(): string[];
  /** Files one more of them. */
  missed?(gap: { id: string; aspect: string; why: string; ask: string; review: string }): Promise<boolean>;
}

/** For who reviews without having asked for the lessons of this drawing. */
export const nobodyLooked = (count: number): string => `The library has ${count} problem(s) that a person pointed out in earlier drawings, and nobody looked for the ones of this drawing. Call library_query with its subject and traits, and review again.`;

/**
 * The lessons that library_query brought. They go to the sprite that is painted or reviewed next and stay with it, also
 * after a restart. Asking again about the same drawing adds to them, and asking about another one starts over. They only ask: no answer stops the painting or the review.
 */
export class LessonsInUse {
  public source: LessonSource | null = null;
  private waiting: LessonNote[] | null = null;
  private about: DrawingInMind = {};
  private readonly asked = new Set<string>();

  public constructor(private readonly reviews: ReviewState) {}

  /** An empty search also counts: it says that nothing is known about this drawing. */
  public found(lessons: readonly LessonNote[], about: DrawingInMind = {}): void {
    const named = Object.entries(about).filter(([, value]) => value !== undefined) as Array<[keyof DrawingInMind, string]>;
    // Asking for more about the same drawing: nothing is named, or its name is there again and nothing else is different.
    const same = named.length === 0 || named.some(([field, value]) => NAMES_IT.has(field) && this.about[field] === value) && named.every(([field, value]) => (this.about[field] ?? value) === value);
    this.waiting = same ? together(lessons, this.waiting ?? []) : [...lessons];
    this.about = { ...(same ? this.about : {}), ...Object.fromEntries(named) };
  }

  /** Those of the active sprite. */
  public ofSprite(): readonly LessonNote[] {
    if (this.waiting) { this.reviews.useLessons(together(this.waiting, this.reviews.lessonsInUse() ?? [])); this.waiting = null; }
    return this.reviews.lessonsInUse() ?? [];
  }

  /** Where the person criticized an earlier version of this drawing, as it is in the library now. */
  public pointedOut(image: ImageBuffer): PointedOut[] {
    return (this.source?.pointedOut?.(image) ?? []).map((one) => ({ ...one, pixels: pixelsAt(image, one.region) }));
  }

  /** How many there are, when nobody looked for the ones of this sprite. */
  public neverLookedUp(): number {
    if (this.ofSprite().length > 0 || this.reviews.lessonsInUse() !== null) return 0;
    try { return this.source?.count() ?? 0; } catch { return 0; }
  }

  /** One of them, once for each sprite, when what was just painted lets it be seen. */
  public next(document: string, image: ImageBuffer, pass?: string): string | null {
    const kinds = pass === undefined ? null : SEEN_IN[pass] ?? [];
    const lesson = this.ofSprite().find(({ id, aspects }) => !this.asked.has(`${document} ${id}`) && (kinds === null ? painted(image) >= ENOUGH_PAINTED : aspects.some((aspect) => kinds.includes(aspect as Aspect))));
    if (!lesson) return null;
    this.asked.add(`${document} ${lesson.id}`);
    return `The person pointed out in an earlier drawing: "${lesson.quoted}" ${lesson.lookFor} If nothing here is like it, say so and go on.`;
  }
}

/** The newest search comes first. More than these would be a list to go through, and not something to look for. */
const MOST_IN_USE = 6;
const together = (newest: readonly LessonNote[], before: readonly LessonNote[]): LessonNote[] => [...newest, ...before.filter(({ id }) => !newest.some((one) => one.id === id))].slice(0, MOST_IN_USE);

function painted({ data, width, height }: ImageBuffer): number {
  let solid = 0;
  for (let at = 3; at < data.length; at += 4) if (data[at] > 0) solid++;
  return solid / Math.max(1, width * height);
}
