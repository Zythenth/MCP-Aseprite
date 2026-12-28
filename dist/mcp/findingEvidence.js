import { composeEvidence, joinRegions } from "../image/evidence.js";
import { encodeRgbaToPngBase64 } from "../image/png.js";
export const MAX_EVIDENCE_IMAGES = 3;
const near = (left, right) => left.x <= right.x + right.width + 4 && right.x <= left.x + left.width + 4
    && left.y <= right.y + right.height + 4 && right.y <= left.y + left.height + 4;
/** Enlarged crops of the areas that the warnings point at, with close findings sharing one crop. */
export function buildLintEvidence(image, findings) {
    const groups = [];
    for (const finding of findings) {
        if (finding.severity !== "warning" || !finding.region)
            continue;
        const group = groups.find((candidate) => near(candidate.region, finding.region));
        if (group) {
            group.region = joinRegions([group.region, finding.region]);
            group.rules.add(finding.rule);
        }
        else
            groups.push({ region: finding.region, rules: new Set([finding.rule]) });
    }
    const images = [], notes = [];
    for (const { region, rules } of groups.slice(0, MAX_EVIDENCE_IMAGES)) {
        const evidence = composeEvidence([image], region);
        images.push({ type: "image", data: encodeRgbaToPngBase64(evidence.data, evidence.width, evidence.height).base64, mimeType: "image/png" });
        notes.push({ image: images.length, panels: ["current"], crop: evidence.crop, scale: evidence.scale, findings: [...rules] });
    }
    return { images, notes };
}
/** The frame with the finding between its neighbors, all cropped to the same area. */
export function buildTemporalEvidence(frameNumbers, frames, loops, findings) {
    const confidence = { high: 0, medium: 1, low: 2 };
    const groups = new Map();
    for (const finding of [...findings].sort((a, b) => confidence[a.confidence] - confidence[b.confidence])) {
        if (finding.severity !== "warning" || !finding.region)
            continue;
        const known = finding.affectedFrames.map((frame) => frameNumbers.indexOf(frame)).filter((step) => step >= 0);
        if (known.length === 0)
            continue;
        // Two frames in a row are shown together. Anything longer starts at its first frame.
        const isPair = known.length === 2 && (known[1] === known[0] + 1 || loops && known[1] === (known[0] + 1) % frames.length);
        const steps = isPair ? known : known.slice(0, 1);
        const group = groups.get(steps.join()) ?? { steps, regions: [], ids: [] };
        group.regions.push(finding.region);
        group.ids.push(finding.id);
        groups.set(steps.join(), group);
    }
    const images = [], notes = [];
    const count = frames.length;
    for (const { steps, regions, ids } of [...groups.values()].slice(0, MAX_EVIDENCE_IMAGES)) {
        const [first] = steps, last = steps.at(-1);
        const before = first > 0 ? first - 1 : loops && count > steps.length ? count - 1 : null;
        const after = last < count - 1 ? last + 1 : loops && count > steps.length ? 0 : null;
        const shown = [...new Set([before, ...steps, after])].filter((value) => value !== null);
        const evidence = composeEvidence(shown.map((value) => frames[value]), joinRegions(regions), steps.map((step) => shown.indexOf(step)));
        images.push({ type: "image", data: encodeRgbaToPngBase64(evidence.data, evidence.width, evidence.height).base64, mimeType: "image/png" });
        notes.push({ image: images.length, panels: shown.map((value) => `frame ${frameNumbers[value]}`), crop: evidence.crop, scale: evidence.scale, findings: ids });
    }
    return { images, notes };
}
//# sourceMappingURL=findingEvidence.js.map