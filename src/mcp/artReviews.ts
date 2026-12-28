import type { ReviewAspect } from "../image/artReview.js";
import type { ReviewPoint } from "../image/artReviewSheet.js";

export type ReviewVerdict = "right" | "fix" | "intended";
export interface ReviewAnswer { point: string; verdict: ReviewVerdict; seen: string; at?: number[] }
export interface StoredReview {
  id: string;
  frameNumber: number;
  /** Pixels that were looked at. Another drawing needs another review. */
  imageHash: string;
  points: Array<Pick<ReviewPoint, "id" | "aspect" | "region" | "doubt">>;
  answers: ReviewAnswer[];
  /** What an earlier review of these same pixels said to fix. It stands: looking again does not correct a drawing. */
  saidToFix: EarlierAnswer[];
  /** What was measured in these same pixels in an earlier review. A light is only measured when it is named, and leaving it out does not settle it. */
  doubted: EarlierAnswer[];
}
interface EarlierAnswer { aspect: ReviewAspect; seen: string; verdict: ReviewVerdict }

const MAX_REVIEWS = 200;
const SHORTEST_ANSWER = 25;

/** What the agent saw in its own art, aspect by aspect. It is an opinion: nothing here approves anything. */
export class ArtReviews {
  private reviews: StoredReview[] = [];

  public isEmpty(): boolean { return this.reviews.length === 0; }
  public snapshot(): StoredReview[] { return this.reviews; }
  public restore(data: unknown): void { this.reviews = Array.isArray(data) ? data as StoredReview[] : []; }

  public open(review: Omit<StoredReview, "answers" | "saidToFix" | "doubted">): void {
    // What was answered about these pixels counts until this one is answered too.
    this.reviews = [...this.reviews.filter((other) => other.imageHash !== review.imageHash || other.answers.length > 0), { ...review, answers: [], saidToFix: [], doubted: [] }].slice(-MAX_REVIEWS);
  }

  public find(id: string): StoredReview | undefined { return this.reviews.find((review) => review.id === id); }

  /** Takes the answers to all the points at once, so that none is left out in silence. */
  public answer(id: string, answers: readonly ReviewAnswer[]): StoredReview {
    const review = this.find(id);
    if (!review) throw new Error("This review is not known. Call review_artwork without answers for a new one.");
    const missing = review.points.filter(({ id: point }) => !answers.some((answer) => answer.point === point)).map(({ id: point }) => point);
    const unknown = answers.filter(({ point }) => !review.points.some((other) => other.id === point)).map(({ point }) => point);
    if (missing.length || unknown.length || new Set(answers.map(({ point }) => point)).size !== answers.length) {
      throw new Error(`Answer each point once.${missing.length ? ` Missing: ${missing.join(", ")}.` : ""}${unknown.length ? ` Not in this review: ${unknown.join(", ")}.` : ""}`);
    }
    for (const { point, seen, verdict, at } of answers) {
      if (seen.trim().length < SHORTEST_ANSWER) throw new Error(`Point ${point}: say what the picture shows there, not only the verdict.`);
      if (verdict === "fix" && !at) throw new Error(`Point ${point}: give in 'at' the pixel [x, y] where the correction goes.`);
    }
    if (answers.some((one, index) => answers.some((other, position) => position > index && one.seen.trim() === other.seen.trim()))) throw new Error("Two points have the same text. Look at each picture and say what it shows.");
    const before = this.of(review.imageHash);
    if (before) {
      const said = before.answers.map(({ point, seen, verdict }) => ({ aspect: pointOf(before, point).aspect, seen, verdict, doubt: pointOf(before, point).doubt }));
      const kept = (some: typeof said): EarlierAnswer[] => some.map(({ aspect, seen, verdict }) => ({ aspect, seen, verdict }));
      review.saidToFix = withoutEqual([...before.saidToFix, ...kept(said.filter(({ verdict }) => verdict === "fix"))]);
      review.doubted = withoutEqual([...before.doubted, ...kept(said.filter(({ doubt }) => doubt))]);
    }
    review.answers = answers.map((answer) => ({ ...answer, seen: answer.seen.trim() }));
    this.reviews = this.reviews.filter((other) => other === review || other.imageHash !== review.imageHash);
    return review;
  }

  /** The review of exactly these pixels, when it was answered. */
  public of(imageHash: string): StoredReview | undefined { return this.reviews.find((review) => review.imageHash === imageHash && review.answers.length > 0); }
}

const pointOf = (review: StoredReview, point: string): StoredReview["points"][number] => review.points.find(({ id }) => id === point)!;
const withoutEqual = (said: EarlierAnswer[]): EarlierAnswer[] => said.filter(({ aspect, seen }, index) => said.findIndex((other) => other.aspect === aspect && other.seen === seen) === index);

interface Said { frame: number; aspect: ReviewAspect; seen: string }
export interface ReviewSummary {
  frames: number;
  reviewed: number;
  toFix: Said[];
  /** Said to be fixed, and later said to be right, with the same pixels. */
  takenBack: Said[];
  /** The program measured a doubt, and the agent answered that it is right or on purpose. */
  doubtsSetAside: Array<Said & { verdict: "right" | "intended" }>;
  /** Aspects of a frame that the program doubted, whatever was answered. */
  doubts: number;
}

/** What the reviews say of the frames of a sprite, for whoever decides. */
export function summarizeReviews(reviews: ArtReviews, hashes: readonly string[]): ReviewSummary {
  const summary: ReviewSummary = { frames: hashes.length, reviewed: 0, toFix: [], takenBack: [], doubtsSetAside: [], doubts: 0 };
  hashes.forEach((hash, index) => {
    const review = reviews.of(hash), frame = index + 1;
    if (!review) return;
    summary.reviewed++;
    const open = new Set<ReviewAspect>(), doubted = new Set<ReviewAspect>();
    for (const { point, verdict, seen } of review.answers) {
      const { aspect, doubt } = pointOf(review, point);
      if (doubt) doubted.add(aspect);
      if (verdict === "fix") { summary.toFix.push({ frame, aspect, seen }); open.add(aspect); }
      else if (doubt) summary.doubtsSetAside.push({ frame, aspect, seen, verdict });
    }
    // Doubted before and not measured this time: it is as open as it was, unless it is to be fixed.
    for (const { aspect, seen, verdict } of review.doubted) {
      if (!open.has(aspect) && !doubted.has(aspect)) summary.doubtsSetAside.push({ frame, aspect, seen, verdict: verdict === "intended" ? "intended" : "right" });
    }
    summary.doubts += new Set([...doubted, ...review.doubted.map(({ aspect }) => aspect)]).size;
    summary.takenBack.push(...review.saidToFix.filter(({ aspect }) => !open.has(aspect)).map(({ aspect, seen }) => ({ frame, aspect, seen })));
  });
  return summary;
}
