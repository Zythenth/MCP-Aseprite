import { questionsFor } from "../image/artReviewSheet.js";
import { decodeBridgeCanvas } from "../image/bridgeCanvas.js";
import { paintingView } from "../image/paintingView.js";
/** Pixels of the largest drawing where the question comes in time. In a larger one, review_artwork asks it. */
const LARGEST_ASKED = 384 * 256;
/** When this much of the canvas was there before, the first intervention changes a drawing instead of starting one. */
const ALREADY_DRAWN = 1 / 12;
const IN_THE_WHOLE = "This changes one part of a drawing. Look now at the whole picture, and not at the part: beside the others, is it of the right size, does it leave from the right place, does it reach as far as it should, and is the space around it natural? The cause of a problem may be in what holds the part.";
/** What to look at in this result, once for each doubt. The same doubt is not asked at every stroke near it. */
export class Questions {
    lessons;
    asked = new Set();
    /** The places that were asked about, seen against the whole. */
    inTheWhole = new Map();
    correcting = new Set();
    constructor(lessons = () => null) {
        this.lessons = lessons;
    }
    /** The agent said that what comes next corrects a part. After a review found it wrong, the places that were asked about before are asked again. */
    correctsNext(document, reviewed = false) {
        this.correcting.add(document);
        if (reviewed)
            this.inTheWhole.set(document, []);
    }
    next(document, image, bounds, pass) {
        if (image.width * image.height > LARGEST_ASKED || bounds.width < 1 || bounds.height < 1)
            return null;
        this.notice(document, image, bounds);
        const question = questionsFor(image, bounds, { pass }).find(({ text }) => !this.asked.has(`${document} ${text}`));
        if (question) {
            this.asked.add(`${document} ${question.text}`);
            return question;
        }
        // What was measured in this result comes first.
        if (this.isCorrection(document, image, bounds))
            return { text: IN_THE_WHOLE };
        const lesson = this.lessons(document, image, pass);
        return lesson === null ? null : { text: lesson };
    }
    /** The first result of a sprite says whether there was a drawing before it. */
    notice(document, image, bounds) {
        if (this.inTheWhole.has(document))
            return;
        this.inTheWhole.set(document, []);
        const { inside, all } = painted(image, bounds);
        if (all - inside >= image.width * image.height * ALREADY_DRAWN)
            this.correctsNext(document);
    }
    /** Once for each place. A change of nearly the whole drawing was already looked at as a whole. */
    isCorrection(document, image, bounds) {
        if (!this.correcting.delete(document))
            return false;
        const places = this.inTheWhole.get(document), { inside, all } = painted(image, bounds);
        if (inside > all / 2 || places.some((place) => nearlyTheSame(place, bounds)))
            return false;
        places.push(bounds);
        return true;
    }
}
/** Half of what the two cover is in both. A small part inside a large one is another place. */
function nearlyTheSame(a, b) {
    const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    if (width <= 0 || height <= 0)
        return false;
    return width * height * 2 >= a.width * a.height + b.width * b.height - width * height;
}
function painted({ data, width, height }, { x, y, width: across, height: down }) {
    let inside = 0, all = 0;
    for (let row = 0; row < height; row++)
        for (let column = 0; column < width; column++) {
            if (data[(row * width + column) * 4 + 3] === 0)
                continue;
            all++;
            if (column >= x && column < x + across && row >= y && row < y + down)
                inside++;
        }
    return { inside, all };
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