import { SUBJECT_FIELDS } from "./libraryConfig.js";
/** Fewer pieces than this show a coincidence, not a habit. */
const PIECES_FOR_A_HABIT = 3;
const SUGGESTED = ["canvasWidth", "canvasHeight", "figureHeight", "colors"];
const sameSubject = (left, right) => SUBJECT_FIELDS.every((field) => left[field] === right[field]);
/** Whether something about this subject has to follow the rule. */
export const appliesTo = ({ subject: scope }, subject) => SUBJECT_FIELDS.every((field) => scope[field] === undefined || scope[field] === subject[field]);
export function limitText({ measure, min, max }) {
    return `${measure} ${min === undefined ? `up to ${max}` : max === undefined ? `${min} or more` : min === max ? min : `${min} to ${max}`}`;
}
/** Smallest and largest value of a measure in one version. Null when it was not measured. */
export function valueOf(measure, frames, measured) {
    if (measure === "canvasWidth")
        return [frames.width, frames.width];
    if (measure === "canvasHeight")
        return [frames.height, frames.height];
    if (measure === "frames")
        return [frames.count, frames.count];
    const found = /^(\d+)(?:-(\d+))?$/.exec(String(measured[measure] ?? ""));
    return found ? [Number(found[1]), Number(found[2] ?? found[1])] : null;
}
/** Compares a version with the confirmed limits. It informs the person and refuses nothing. */
export function compareWithStandards(standards, subject, frames, measured) {
    const result = { followed: [], outside: [], notMeasured: [] };
    const limits = standards.filter(({ state, card }) => state === "confirmed" && card.limit && appliesTo(card, subject));
    for (const { id, card } of limits) {
        const limit = card.limit, value = valueOf(limit.measure, frames, measured);
        if (!value)
            result.notMeasured.push(id);
        else if (value[0] < (limit.min ?? 0) || value[1] > (limit.max ?? Infinity))
            result.outside.push(`${id}: ${value[0] === value[1] ? value[0] : value.join("-")}, and the rule is ${limitText(limit)}`);
        else
            result.followed.push(id);
    }
    return limits.length ? result : null;
}
/**
 * Habits seen in the art that a person approved. They are never rules: they are worked out again each time, are written
 * nowhere, and one that a person already answered is not offered again.
 */
export function suggestStandards(items, standards, subject) {
    const scope = Object.fromEntries(["faction", "type"].flatMap((field) => subject[field] === undefined ? [] : [[field, subject[field]]]));
    const cards = items.flatMap((item) => !item.trial && item.current?.card && SUBJECT_FIELDS.every((field) => scope[field] === undefined || scope[field] === item.current.card.subject[field]) ? [item.current.card] : []);
    if (cards.length < PIECES_FOR_A_HABIT)
        return [];
    return SUGGESTED.flatMap((measure) => {
        if (standards.some(({ state, card }) => state !== "superseded" && card.limit?.measure === measure && (sameSubject(card.subject, scope) || state === "confirmed" && appliesTo(card, scope))))
            return [];
        const values = cards.flatMap((card) => { const value = valueOf(measure, card.frames, card.measured); return value ? [value] : []; });
        if (values.length < PIECES_FOR_A_HABIT)
            return [];
        const min = Math.min(...values.map(([low]) => low)), max = Math.max(...values.map(([, high]) => high));
        // Values that are all over the place say nothing about how the art is made.
        return max > Math.max(min * 1.5, min + 3) ? [] : [{ limit: { measure, min, max }, pieces: values.length, scope }];
    });
}
//# sourceMappingURL=standards.js.map