import type { ReviewAspect } from "../image/artReview.js";
import type { ReviewPoint } from "../image/artReviewSheet.js";
import type { PointedOut } from "./pointedOut.js";

/** What is measured or asked in every drawing, and what was learned from earlier ones. */
/** `own` is what the artist sees as weak and no question asked. */
export type AskedAspect = ReviewAspect | "lesson" | "own";
/** Two lessons are two things to answer for, so each one goes by its name. */
interface Asked { aspect: AskedAspect; lesson?: string; place?: string }
const about = ({ aspect, lesson, place }: Asked): Asked => ({ aspect, ...(lesson === undefined ? {} : { lesson }), ...(place === undefined ? {} : { place }) });
const keyOf = ({ aspect, lesson, place }: Asked): string => [aspect, lesson, place].filter((part) => part !== undefined).join(" ");
/** `limit`: weak, and trying showed that it does not get better here, or only by losing something else, or the user wants that part as it is. */
export type ReviewVerdict = "right" | "fix" | "intended" | "limit";
export interface ReviewAnswer { point: string; verdict: ReviewVerdict; seen: string; at?: number[]; tried?: string }
export interface StoredReview {
  id: string;
  frameNumber: number;
  /** Pixels that were looked at. Another drawing needs another review. */
  imageHash: string;
  points: Array<Pick<ReviewPoint, "id" | "region" | "doubt"> & Asked>;
  answers: ReviewAnswer[];
  /** Where the person criticized an earlier version of this drawing. Missing in older ones. */
  pointedOut?: PointedOut[];
  /** When it was answered. */
  at?: number;
  /** What an earlier review of these same pixels said to fix. It stands: looking again does not correct a drawing. */
  saidToFix: EarlierAnswer[];
  /** What was left as it is in earlier reviews of these same pixels. The person hears of it where they had criticized. Missing in older ones. */
  leftBefore?: LeftAsIs[];
  /** What was measured in these same pixels in an earlier review. A light is only measured when it is named, and leaving it out does not settle it. */
  doubted: EarlierAnswer[];
}
/** A weak thing that stays: `limit`, or odd on purpose. */
export interface LeftAsIs extends Asked { seen: string; at?: number[] }
interface EarlierAnswer extends Asked { seen: string; verdict: ReviewVerdict; at?: number[] }

const MAX_REVIEWS = 200;
const SHORTEST_ANSWER = 25;
/** What the artist sees as weak besides what was asked. */
const OWN_POINT = /^weak-\d{1,2}$/;

/** What the agent saw in its own art, aspect by aspect. It is an opinion: nothing here approves anything. */
export class ArtReviews {
  private reviews: StoredReview[] = [];

  public isEmpty(): boolean { return this.reviews.length === 0; }
  public snapshot(): StoredReview[] { return this.reviews; }
  public restore(data: unknown): void { this.reviews = Array.isArray(data) ? data as StoredReview[] : []; }

  public open(review: Omit<StoredReview, "answers" | "saidToFix" | "leftBefore" | "doubted">): void {
    // What was answered about these pixels counts until this one is answered too.
    this.reviews = [...this.reviews.filter((other) => other.imageHash !== review.imageHash || other.answers.length > 0), { ...review, answers: [], saidToFix: [], doubted: [] }].slice(-MAX_REVIEWS);
  }

  public find(id: string): StoredReview | undefined { return this.reviews.find((review) => review.id === id); }

  /** Takes the answers to all the points at once, so that none is left out in silence. */
  public answer(id: string, answers: readonly ReviewAnswer[], nothingElseWeak = true): StoredReview {
    const review = this.find(id);
    if (!review) throw new Error("This review is not known. Call review_artwork without answers for a new one.");
    const missing = review.points.filter(({ id: point }) => !answers.some((answer) => answer.point === point)).map(({ id: point }) => point);
    const own = answers.filter(({ point }) => OWN_POINT.test(point)), unknown = answers.filter(({ point }) => !OWN_POINT.test(point) && !review.points.some((other) => other.id === point)).map(({ point }) => point);
    if (missing.length || unknown.length || new Set(answers.map(({ point }) => point)).size !== answers.length) {
      throw new Error(`Answer each point once.${missing.length ? ` Missing: ${missing.join(", ")}.` : ""}${unknown.length ? ` Not in this review: ${unknown.join(", ")}.` : ""}`);
    }
    // What is told to the user as weak after a review without it would have been left out of the review.
    if (own.length === 0 && !nothingElseWeak) throw new Error("Is anything else weak, that you would tell the user? Answer it too, as point weak-1, weak-2, or say nothingElseWeak: true.");
    for (const { point, seen, verdict, at, tried } of answers) {
      if (seen.trim().length < SHORTEST_ANSWER) throw new Error(`Point ${point}: say what the picture shows there, not only the verdict.`);
      if ((verdict === "fix" || verdict === "limit" || OWN_POINT.test(point)) && !at) throw new Error(`Point ${point}: give in 'at' the pixel [x, y] where it is.`);
      if (verdict === "limit" && (tried ?? "").trim().length < SHORTEST_ANSWER) throw new Error(`Point ${point}: a limit is known by trying. Say in 'tried' what you tried and what it cost, or that the user asked to keep this part as it is. Otherwise answer 'fix'.`);
      if (verdict === "intended" && !at && review.pointedOut?.length) throw new Error(`Point ${point}: the person criticized a place of this drawing. Give in 'at' the pixel [x, y] of what is on purpose.`);
      if (verdict === "right" && OWN_POINT.test(point)) throw new Error(`Point ${point}: this is for what is weak. Answer 'fix', 'limit' or 'intended'.`);
    }
    if (answers.some((one, index) => answers.some((other, position) => position > index && one.seen.trim() === other.seen.trim()))) throw new Error("Two points have the same text. Look at each picture and say what it shows.");
    const before = this.of(review.imageHash);
    if (before) {
      const said = before.answers.map(({ point, seen, verdict, at }) => ({ ...about(pointOf(before, point)), seen, verdict, at, doubt: pointOf(before, point).doubt }));
      const kept = (some: typeof said): EarlierAnswer[] => some.map(({ seen, verdict, at, ...one }) => ({ ...about(one), seen, verdict, ...(at ? { at } : {}) }));
      review.saidToFix = withoutEqual([...before.saidToFix, ...kept(said.filter(({ verdict }) => verdict === "fix"))]);
      review.leftBefore = leftAsIs(before);
      review.doubted = withoutEqual([...before.doubted, ...kept(said.filter(({ doubt }) => doubt))]);
    }
    review.at = Date.now();
    review.answers = answers.map((answer) => ({ ...answer, seen: answer.seen.trim() }));
    this.reviews = this.reviews.filter((other) => other === review || other.imageHash !== review.imageHash);
    return review;
  }

  /** What the last answered review of this frame said to fix, when the drawing is another one now: what was corrected since. */
  public toFixBefore(frameNumber: number, imageHash: string): Array<ReviewAnswer & Asked> {
    const last = this.reviews.filter((review) => review.frameNumber === frameNumber && review.answers.length > 0).at(-1);
    return !last || last.imageHash === imageHash ? [] : last.answers.filter(({ verdict }) => verdict === "fix").map((answer) => ({ ...answer, ...about(pointOf(last, answer.point)) }));
  }

  /** What the artist sees as weak in exactly these pixels, for somebody else to compare. */
  public defectsOf(imageHash: string): Array<{ aspect: string; at?: number[]; seen: string; verdict: "fix" | "limit" | "intended"; tried?: string }> {
    const review = this.of(imageHash);
    return (review?.answers ?? []).flatMap(({ point, verdict, at, seen, tried }) => {
      const { aspect, doubt } = pointOf(review!, point);
      return verdict === "right" || (verdict === "intended" && aspect !== "own" && !doubt) ? [] : [{ aspect, at, seen, verdict, tried }];
    });
  }

  /** The review of exactly these pixels, when it was answered. */
  public of(imageHash: string): StoredReview | undefined { return this.reviews.find((review) => review.imageHash === imageHash && review.answers.length > 0); }
}

/** All that the artist left as it is in these pixels, in this review of them and in the ones before. Looking again does not correct a drawing. */
export function leftAsIs(review: StoredReview): LeftAsIs[] {
  const now = review.answers.filter(({ verdict }) => verdict === "limit" || verdict === "intended").map(({ point, seen, at }): LeftAsIs => ({ ...about(pointOf(review, point)), seen, ...(at ? { at } : {}) }));
  return [...review.leftBefore ?? [], ...now].filter((one, index, all) => all.findIndex((other) => other.seen === one.seen && keyOf(other) === keyOf(one) && String(other.at) === String(one.at)) === index);
}

const pointOf = (review: StoredReview, point: string): StoredReview["points"][number] =>
  review.points.find(({ id }) => id === point) ?? { id: point, aspect: "own", place: review.answers.find((answer) => answer.point === point)?.at?.join(",") };
/** Two places where parts meet are two things to answer for, although both are about the same aspect. */
const NEAR = 8;
const isNear = (a?: number[], b?: number[]): boolean => !a || !b || Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) <= NEAR;
const withoutEqual = (said: EarlierAnswer[]): EarlierAnswer[] => said.filter((one, index) => said.findIndex((other) => keyOf(other) === keyOf(one) && other.seen === one.seen) === index);

interface Said extends Asked { frame: number; seen: string }
export interface ReviewSummary {
  frames: number;
  reviewed: number;
  toFix: Said[];
  /** Said to be fixed, and later said to be right, with the same pixels. */
  takenBack: Said[];
  /** Weak, and tried without getting better. */
  limits: Array<Said & { tried: string }>;
  /** The program measured a doubt, and the agent answered that it is right or on purpose. */
  doubtsSetAside: Array<Said & { verdict: "right" | "intended" }>;
  /** Aspects of a frame that the program doubted, whatever was answered. */
  doubts: number;
}

/** What the reviews say of the frames of a sprite, for whoever decides. */
export function summarizeReviews(reviews: ArtReviews, hashes: readonly string[]): ReviewSummary {
  const summary: ReviewSummary = { frames: hashes.length, reviewed: 0, toFix: [], takenBack: [], limits: [], doubtsSetAside: [], doubts: 0 };
  hashes.forEach((hash, index) => {
    const review = reviews.of(hash), frame = index + 1;
    if (!review) return;
    summary.reviewed++;
    const open = new Set<string>(), doubted = new Set<AskedAspect>();
    for (const { point, verdict, seen, tried } of review.answers) {
      const asked = pointOf(review, point);
      if (asked.doubt) doubted.add(asked.aspect);
      if (verdict === "fix") { summary.toFix.push({ frame, ...about(asked), seen }); open.add(keyOf(asked)); }
      else if (verdict === "limit") { summary.limits.push({ frame, ...about(asked), seen, tried: tried! }); open.add(keyOf(asked)); }
      else if (asked.doubt) summary.doubtsSetAside.push({ frame, ...about(asked), seen, verdict });
    }
    // Doubted before and not measured this time: it is as open as it was, unless it is to be fixed.
    for (const { aspect, seen, verdict } of review.doubted) {
      if (!open.has(aspect) && !doubted.has(aspect)) summary.doubtsSetAside.push({ frame, aspect, seen, verdict: verdict === "intended" ? "intended" : "right" });
    }
    summary.doubts += new Set([...doubted, ...review.doubted.map(({ aspect }) => aspect)]).size;
    summary.takenBack.push(...review.saidToFix.filter((one) => !review.answers.some(({ point, verdict, at }) => (verdict === "fix" || verdict === "limit") && keyOf(pointOf(review, point)) === keyOf(one) && isNear(at, one.at))).map((one) => ({ frame, ...about(one), seen: one.seen })));
  });
  return summary;
}
