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
//# sourceMappingURL=findingEvidence.js.map