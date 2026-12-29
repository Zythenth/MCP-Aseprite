import { questionsFor } from "../image/artReviewSheet.js";
import { decodeBridgeCanvas } from "../image/bridgeCanvas.js";
import { paintingView } from "../image/paintingView.js";
/** Pixels of the largest drawing where the question comes in time. In a larger one, review_artwork asks it. */
const LARGEST_ASKED = 384 * 256;
/** What to look at in this result, once for each doubt. The same doubt is not asked at every stroke near it. */
export class Questions {
    lessons;
    asked = new Set();
    constructor(lessons = () => null) {
        this.lessons = lessons;
    }
    next(document, image, bounds, pass) {
        if (image.width * image.height > LARGEST_ASKED || bounds.width < 1 || bounds.height < 1)
            return null;
        const question = questionsFor(image, bounds, { pass }).find(({ text }) => !this.asked.has(`${document} ${text}`));
        if (question) {
            this.asked.add(`${document} ${question.text}`);
            return question;
        }
        // What was measured in this result comes first.
        const lesson = this.lessons(document, image, pass);
        return lesson === null ? null : { text: lesson };
    }
}
/**
 * The picture of a result, with its number written in it and nowhere else. The next look asks for that
 * number, so an evaluation cannot be written by who did not get to see the picture.
 */
export function showPainted({ intervention, bounds, preview }, ask) {
    const { resultId, ...rest } = intervention;
    if (!preview)
        return { images: [], about: { intervention: { ...rest, next: "The picture did not come with this answer. Call observe_painting, which shows it with its number, or undo_intervention." } } };
    const image = decodeBridgeCanvas(preview), question = bounds && ask?.(image, bounds);
    const { images, view } = paintingView(image, question?.region ?? bounds, { label: resultId });
    return { images, about: { intervention: rest, view, ...(question ? { question: `${question.text} Answer it in 'evaluation'.` } : {}) } };
}
//# sourceMappingURL=paintingResult.js.map