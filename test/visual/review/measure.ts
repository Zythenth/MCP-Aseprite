import { createHash } from "node:crypto";
import type { PixelRegion } from "../../../src/image/spriteMap.js";
import type { Aspect, ReviewCase } from "./shapes.js";

export const ASPECTS: readonly Aspect[] = ["contact", "light", "volume"];
const MARGIN = 2;

export const fingerprint = ({ id, image, region }: ReviewCase): string =>
  createHash("sha256").update(JSON.stringify([id, region ?? null, image.width, image.height])).update(image.data).digest("hex");

export const touches = (a: PixelRegion, b: PixelRegion): boolean =>
  b.x <= a.x + a.width - 1 + MARGIN && b.x + b.width - 1 >= a.x - MARGIN && b.y <= a.y + a.height - 1 + MARGIN && b.y + b.height - 1 >= a.y - MARGIN;

export interface Score { defects: number; found: number; sound: number; alarmed: number; missed: string[]; alarms: string[] }

/** What was pointed at, against what was planted. Only what speaks of the aspect of the case counts. */
export function score(cases: readonly ReviewCase[], pointedAt: (entry: ReviewCase) => PixelRegion[]): Record<Aspect | "all", Score> {
  const result = Object.fromEntries([...ASPECTS, "all"].map((name) => [name, { defects: 0, found: 0, sound: 0, alarmed: 0, missed: [], alarms: [] }])) as unknown as Record<Aspect | "all", Score>;
  for (const entry of cases) {
    const regions = pointedAt(entry);
    for (const target of [result[entry.aspect], result.all]) {
      if (entry.verdict === "defect") {
        target.defects++;
        if (regions.some((region) => touches(entry.region!, region))) target.found++;
        else target.missed.push(entry.id);
      } else {
        target.sound++;
        if (regions.length > 0) { target.alarmed++; target.alarms.push(entry.id); }
      }
    }
  }
  return result;
}

export const describeScore = (title: string, result: Record<Aspect | "all", Score>, names = true): string => [title, ...[...ASPECTS, "all" as const].map((name) => {
  const { defects, found, sound, alarmed, missed, alarms } = result[name];
  return `${name.padEnd(9)} found ${found}/${defects}  false alarms ${alarmed}/${sound}${names && name !== "all" ? `  missed: ${missed.join(", ") || "none"}  alarms: ${alarms.join(", ") || "none"}` : ""}`;
})].join("\n");
