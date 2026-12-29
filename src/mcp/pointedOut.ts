import { createHash } from "node:crypto";
import type { ImageBuffer } from "../image/png.js";
import type { PixelRegion } from "../image/spriteMap.js";
import { joinRegions } from "../image/evidence.js";

/** Where a person criticized an earlier version of this very drawing, and what they said. */
export interface Criticized { lesson: string; quoted: string; region: PixelRegion }
/** The same, in one drawing: `pixels` says what is there now. While that stays, what was said of it stays too. */
export interface PointedOut extends Criticized { pixels: string }
/** Something that stays as it is, where the person had already criticized. They have to know, whoever thinks that it is small. */
export interface StillThere { aspect: string; seen: string; lesson: string; quoted: string }

/** Of what is painted in one or in the other, how much has to be the same for them to be two versions of one drawing. */
const SAME_DRAWING = 0.5;

/** Two versions of one drawing have most pixels in common, whatever part was painted again. */
export function isVersionOf(one: ImageBuffer, other: ImageBuffer): boolean {
  if (one.width !== other.width || one.height !== other.height) return false;
  let painted = 0, same = 0;
  for (let at = 0; at < one.data.length; at += 4) {
    if (one.data[at + 3] === 0 && other.data[at + 3] === 0) continue;
    painted++;
    if ([0, 1, 2, 3].every((channel) => one.data[at + channel] === other.data[at + channel])) same++;
  }
  return painted > 0 && same >= painted * SAME_DRAWING;
}

export const area = ({ width, height }: PixelRegion): number => width * height;
export function sharedArea(a: PixelRegion, b: PixelRegion): number {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}
const inside = (part: PixelRegion, whole: PixelRegion): boolean => sharedArea(part, whole) === area(part);

/** What is drawn there, whatever changed elsewhere. */
export function pixelsAt({ width, height, data }: ImageBuffer, region: PixelRegion): string {
  const hash = createHash("sha256").update(JSON.stringify([region.x, region.y, region.width, region.height]));
  for (let y = Math.max(0, region.y); y < Math.min(height, region.y + region.height); y++) for (let x = Math.max(0, region.x); x < Math.min(width, region.x + region.width); x++) {
    const at = (y * width + x) * 4;
    hash.update(data[at + 3] === 0 ? Uint8Array.of(0, 0, 0, 0) : data.subarray(at, at + 4));
  }
  return hash.digest("hex");
}

/** What is right beside a place is still about it. */
const BESIDE = 2;
const around = ({ x, y, width, height }: PixelRegion): PixelRegion => ({ x: x - BESIDE, y: y - BESIDE, width: width + 2 * BESIDE, height: height + 2 * BESIDE });
/** Is something seen in `region` about this place? Half of the smaller one has to be in the other. */
export const isAbout = (region: PixelRegion, place: PixelRegion): boolean => sharedArea(region, around(place)) * 2 >= Math.min(area(region), area(place));

/** What covers more than this of the drawing is about how it is as a whole, and not a place in it. */
const LARGEST_PLACE = 1 / 4;
export const isPlaceIn = (region: PixelRegion, painted: PixelRegion): boolean => sharedArea(region, painted) <= area(painted) * LARGEST_PLACE;

/** The places to look at from close that none of `parts` shows yet. Those that overlap are one, unless together they are no place any more. */
export function placesToShow(pointed: ReadonlyArray<Pick<Criticized, "region">>, parts: readonly PixelRegion[], painted: PixelRegion): PixelRegion[] {
  const places: PixelRegion[] = [];
  for (const { region } of pointed) {
    if ([...parts, ...places].some((shown) => inside(region, shown))) continue;
    const near = places.findIndex((other) => sharedArea(other, region) > 0 && isPlaceIn(joinRegions([other, region]), painted));
    if (near < 0) places.push(region); else places[near] = joinRegions([places[near], region]);
  }
  return places.slice(0, MOST_PLACES);
}
const MOST_PLACES = 3;

/** The smallest region with everything that is drawn, in any of the frames. Null when nothing is. */
export function paintedRegion(images: readonly ImageBuffer[]): PixelRegion | null {
  const found = images.flatMap(({ width, height, data }) => {
    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 0) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
    return right < 0 ? [] : [{ x: left, y: top, width: right - left + 1, height: bottom - top + 1 }];
  });
  return found.length === 0 ? null : joinRegions(found);
}
