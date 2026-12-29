const about = ({ aspect, lesson, place }) => ({ aspect, ...(lesson === undefined ? {} : { lesson }), ...(place === undefined ? {} : { place }) });
const keyOf = ({ aspect, lesson, place }) => [aspect, lesson, place].filter((part) => part !== undefined).join(" ");
const MAX_REVIEWS = 200;
const SHORTEST_ANSWER = 25;
/** What the artist sees as weak besides what was asked. */
const OWN_POINT = /^weak-\d{1,2}$/;
/** What the agent saw in its own art, aspect by aspect. It is an opinion: nothing here approves anything. */
export class ArtReviews {
    reviews = [];
    isEmpty() { return this.reviews.length === 0; }
    snapshot() { return this.reviews; }
    restore(data) { this.reviews = Array.isArray(data) ? data : []; }
    open(review) {
        // What was answered about these pixels counts until this one is answered too.
        this.reviews = [...this.reviews.filter((other) => other.imageHash !== review.imageHash || other.answers.length > 0), { ...review, answers: [], saidToFix: [], doubted: [] }].slice(-MAX_REVIEWS);
    }
    find(id) { return this.reviews.find((review) => review.id === id); }
    /** Takes the answers to all the points at once, so that none is left out in silence. */
    answer(id, answers, nothingElseWeak = true) {
        const review = this.find(id);
        if (!review)
            throw new Error("This review is not known. Call review_artwork without answers for a new one.");
        const missing = review.points.filter(({ id: point }) => !answers.some((answer) => answer.point === point)).map(({ id: point }) => point);
        const own = answers.filter(({ point }) => OWN_POINT.test(point)), unknown = answers.filter(({ point }) => !OWN_POINT.test(point) && !review.points.some((other) => other.id === point)).map(({ point }) => point);
        if (missing.length || unknown.length || new Set(answers.map(({ point }) => point)).size !== answers.length) {
            throw new Error(`Answer each point once.${missing.length ? ` Missing: ${missing.join(", ")}.` : ""}${unknown.length ? ` Not in this review: ${unknown.join(", ")}.` : ""}`);
        }
        // What is told to the user as weak after a review without it would have been left out of the review.
        if (own.length === 0 && !nothingElseWeak)
            throw new Error("Is anything else weak, that you would tell the user? Answer it too, as point weak-1, weak-2, or say nothingElseWeak: true.");
        for (const { point, seen, verdict, at, tried } of answers) {
            if (seen.trim().length < SHORTEST_ANSWER)
                throw new Error(`Point ${point}: say what the picture shows there, not only the verdict.`);
            if ((verdict === "fix" || verdict === "limit" || OWN_POINT.test(point)) && !at)
                throw new Error(`Point ${point}: give in 'at' the pixel [x, y] where it is.`);
            if (verdict === "limit" && (tried ?? "").trim().length < SHORTEST_ANSWER)
                throw new Error(`Point ${point}: a limit is known by trying. Say in 'tried' what you tried and what it cost, or that the user asked to keep this part as it is. Otherwise answer 'fix'.`);
            if (verdict === "intended" && !at && review.pointedOut?.length)
                throw new Error(`Point ${point}: the person criticized a place of this drawing. Give in 'at' the pixel [x, y] of what is on purpose.`);
            if (verdict === "right" && OWN_POINT.test(point))
                throw new Error(`Point ${point}: this is for what is weak. Answer 'fix', 'limit' or 'intended'.`);
        }
        if (answers.some((one, index) => answers.some((other, position) => position > index && one.seen.trim() === other.seen.trim())))
            throw new Error("Two points have the same text. Look at each picture and say what it shows.");
        const before = this.of(review.imageHash);
        if (before) {
            const said = before.answers.map(({ point, seen, verdict, at }) => ({ ...about(pointOf(before, point)), seen, verdict, at, doubt: pointOf(before, point).doubt }));
            const kept = (some) => some.map(({ seen, verdict, at, ...one }) => ({ ...about(one), seen, verdict, ...(at ? { at } : {}) }));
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
    toFixBefore(frameNumber, imageHash) {
        const last = this.reviews.filter((review) => review.frameNumber === frameNumber && review.answers.length > 0).at(-1);
        return !last || last.imageHash === imageHash ? [] : last.answers.filter(({ verdict }) => verdict === "fix").map((answer) => ({ ...answer, ...about(pointOf(last, answer.point)) }));
    }
    /** What the artist sees as weak in exactly these pixels, for somebody else to compare. */
    defectsOf(imageHash) {
        const review = this.of(imageHash);
        return (review?.answers ?? []).flatMap(({ point, verdict, at, seen, tried }) => {
            const { aspect, doubt } = pointOf(review, point);
            return verdict === "right" || (verdict === "intended" && aspect !== "own" && !doubt) ? [] : [{ aspect, at, seen, verdict, tried }];
        });
    }
    /** The review of exactly these pixels, when it was answered. */
    of(imageHash) { return this.reviews.find((review) => review.imageHash === imageHash && review.answers.length > 0); }
}
/** All that the artist left as it is in these pixels, in this review of them and in the ones before. Looking again does not correct a drawing. */
export function leftAsIs(review) {
    const now = review.answers.filter(({ verdict }) => verdict === "limit" || verdict === "intended").map(({ point, seen, at }) => ({ ...about(pointOf(review, point)), seen, ...(at ? { at } : {}) }));
    return [...review.leftBefore ?? [], ...now].filter((one, index, all) => all.findIndex((other) => other.seen === one.seen && keyOf(other) === keyOf(one) && String(other.at) === String(one.at)) === index);
}
const pointOf = (review, point) => review.points.find(({ id }) => id === point) ?? { id: point, aspect: "own", place: review.answers.find((answer) => answer.point === point)?.at?.join(",") };
/** Two places where parts meet are two things to answer for, although both are about the same aspect. */
const NEAR = 8;
const isNear = (a, b) => !a || !b || Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) <= NEAR;
const withoutEqual = (said) => said.filter((one, index) => said.findIndex((other) => keyOf(other) === keyOf(one) && other.seen === one.seen) === index);
/** What the reviews say of the frames of a sprite, for whoever decides. */
export function summarizeReviews(reviews, hashes) {
    const summary = { frames: hashes.length, reviewed: 0, toFix: [], takenBack: [], limits: [], doubtsSetAside: [], doubts: 0 };
    hashes.forEach((hash, index) => {
        const review = reviews.of(hash), frame = index + 1;
        if (!review)
            return;
        summary.reviewed++;
        const open = new Set(), doubted = new Set();
        for (const { point, verdict, seen, tried } of review.answers) {
            const asked = pointOf(review, point);
            if (asked.doubt)
                doubted.add(asked.aspect);
            if (verdict === "fix") {
                summary.toFix.push({ frame, ...about(asked), seen });
                open.add(keyOf(asked));
            }
            else if (verdict === "limit") {
                summary.limits.push({ frame, ...about(asked), seen, tried: tried });
                open.add(keyOf(asked));
            }
            else if (asked.doubt)
                summary.doubtsSetAside.push({ frame, ...about(asked), seen, verdict });
        }
        // Doubted before and not measured this time: it is as open as it was, unless it is to be fixed.
        for (const { aspect, seen, verdict } of review.doubted) {
            if (!open.has(aspect) && !doubted.has(aspect))
                summary.doubtsSetAside.push({ frame, aspect, seen, verdict: verdict === "intended" ? "intended" : "right" });
        }
        summary.doubts += new Set([...doubted, ...review.doubted.map(({ aspect }) => aspect)]).size;
        summary.takenBack.push(...review.saidToFix.filter((one) => !review.answers.some(({ point, verdict, at }) => (verdict === "fix" || verdict === "limit") && keyOf(pointOf(review, point)) === keyOf(one) && isNear(at, one.at))).map((one) => ({ frame, ...about(one), seen: one.seen })));
    });
    return summary;
}
//# sourceMappingURL=artReviews.js.map