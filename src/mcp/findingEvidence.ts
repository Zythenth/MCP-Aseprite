import { composeEvidence, joinRegions } from "../image/evidence.js";
import type { PixelArtFinding } from "../image/pixelLint.js";
import { encodeRgbaToPngBase64, type ImageBuffer } from "../image/png.js";
import type { PixelRegion } from "../image/spriteMap.js";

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
