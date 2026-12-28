import { composeEvidence, joinRegions } from "../image/evidence.js";
import type { PixelArtFinding } from "../image/pixelLint.js";
import { encodeRgbaToPngBase64, type ImageBuffer } from "../image/png.js";
import type { PixelRegion } from "../image/spriteMap.js";
import type { TemporalAnalysisFinding } from "../image/temporalAnalysis.js";

export const MAX_EVIDENCE_IMAGES = 3;

type ImageBlock = { type: "image"; data: string; mimeType: "image/png" };
export interface EvidenceNote {
  /** Position of the image in the response, starting at one. */
  image: number;
  /** What the panels show, from left to right. */
  panels: string[];
  crop: PixelRegion;
  scale: number;
  findings: string[];
}

const near = (left: PixelRegion, right: PixelRegion): boolean =>
  left.x <= right.x + right.width + 4 && right.x <= left.x + left.width + 4
  && left.y <= right.y + right.height + 4 && right.y <= left.y + left.height + 4;

/** Enlarged crops of the areas that the warnings point at, with close findings sharing one crop. */
export function buildLintEvidence(image: ImageBuffer, findings: readonly PixelArtFinding[]): { images: ImageBlock[]; notes: EvidenceNote[] } {
  const groups: Array<{ region: PixelRegion; rules: Set<string> }> = [];
  for (const finding of findings) {
    if (finding.severity !== "warning" || !finding.region) continue;
    const group = groups.find((candidate) => near(candidate.region, finding.region!));
    if (group) { group.region = joinRegions([group.region, finding.region]); group.rules.add(finding.rule); }
    else groups.push({ region: finding.region, rules: new Set([finding.rule]) });
  }
  const images: ImageBlock[] = [], notes: EvidenceNote[] = [];
  for (const { region, rules } of groups.slice(0, MAX_EVIDENCE_IMAGES)) {
    const evidence = composeEvidence([image], region);
    images.push({ type: "image", data: encodeRgbaToPngBase64(evidence.data, evidence.width, evidence.height).base64, mimeType: "image/png" });
    notes.push({ image: images.length, panels: ["current"], crop: evidence.crop, scale: evidence.scale, findings: [...rules] });
  }
  return { images, notes };
}

/** The frame with the finding between its neighbors, all cropped to the same area. */
export function buildTemporalEvidence(
  frameNumbers: readonly number[],
  frames: readonly ImageBuffer[],
  loops: boolean,
  findings: readonly TemporalAnalysisFinding[]
): { images: ImageBlock[]; notes: EvidenceNote[] } {
  const confidence = { high: 0, medium: 1, low: 2 } as const;
  const groups = new Map<string, { steps: number[]; regions: PixelRegion[]; ids: string[] }>();
  for (const finding of [...findings].sort((a, b) => confidence[a.confidence] - confidence[b.confidence])) {
    if (finding.severity !== "warning" || !finding.region) continue;
    const known = finding.affectedFrames.map((frame) => frameNumbers.indexOf(frame)).filter((step) => step >= 0);
    if (known.length === 0) continue;
    // Two frames in a row are shown together. Anything longer starts at its first frame.
    const isPair = known.length === 2 && (known[1] === known[0] + 1 || loops && known[1] === (known[0] + 1) % frames.length);
    const steps = isPair ? known : known.slice(0, 1);
    const group = groups.get(steps.join()) ?? { steps, regions: [], ids: [] };
    group.regions.push(finding.region);
    group.ids.push(finding.id);
    groups.set(steps.join(), group);
  }
  const images: ImageBlock[] = [], notes: EvidenceNote[] = [];
  const count = frames.length;
  for (const { steps, regions, ids } of [...groups.values()].slice(0, MAX_EVIDENCE_IMAGES)) {
    const [first] = steps, last = steps.at(-1)!;
    const before = first > 0 ? first - 1 : loops && count > steps.length ? count - 1 : null;
    const after = last < count - 1 ? last + 1 : loops && count > steps.length ? 0 : null;
    const shown = [...new Set([before, ...steps, after])].filter((value): value is number => value !== null);
    const evidence = composeEvidence(shown.map((value) => frames[value]), joinRegions(regions), steps.map((step) => shown.indexOf(step)));
    images.push({ type: "image", data: encodeRgbaToPngBase64(evidence.data, evidence.width, evidence.height).base64, mimeType: "image/png" });
    notes.push({ image: images.length, panels: shown.map((value) => `frame ${frameNumbers[value]}`), crop: evidence.crop, scale: evidence.scale, findings: ids });
  }
  return { images, notes };
}
