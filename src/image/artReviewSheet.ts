import type { ArtPart, ArtParts } from "./artParts.js";
import { effectOf, reviewArt, sideOf, type ReviewAspect, type ReviewNote } from "./artReview.js";
import { composeEvidence, joinRegions } from "./evidence.js";
import { shrink } from "./scaling.js";
import { neutralBackground, onBackground, silhouetteOf } from "./looks.js";
import type { ImageBuffer } from "./png.js";
import type { PixelRegion, SpriteMap } from "./spriteMap.js";

export interface ReviewPoint {
  id: string;
  aspect: ReviewAspect;
  /** Position of its pictures in the answer, from 1. */
  pictures: number[];
  region?: PixelRegion;
  measured?: Record<string, unknown>;
  /** Measured as doubtful. It may still be on purpose. */
  doubt?: string;
}
export interface ReviewPicture { image: ImageBuffer; shows: string; crop?: PixelRegion; scale: number }
export interface ReviewSheet { pictures: ReviewPicture[]; points: ReviewPoint[]; questions: Partial<Record<ReviewAspect, string>>; possibleLights: PixelRegion[]; /** Doubts about meetings that are not among the points. */ moreMeetings: number; notes: ReviewNote[] }

const MAX_MEETINGS = 3;
const MAX_LIGHTS = 2;
const MAX_VOLUMES = 4;
/** Enough around a meeting to see both parts, and no more. */
const MEETING_SIDE = 14;
/** Of one picture, in pixels. Models pay for them by area. */
const LARGEST_SIDE = 256;

const QUESTIONS = {
  contact: "How does one part hold, touch or cover the other here? Name the pixels that do it. With only outline or nothing between them, they do not meet.",
  light: "Which surfaces face this light? The closest one should change the most, and less with distance. Is it at least as strong there as the main light is on the same parts?",
  noLight: "Where does the main light come from, and does every part agree? If something in the picture shines, call again with its pixel in 'lights'.",
  volume: "Without color, does each part go from light to dark as its form turns, down to its lowest rows? Is there shade under what covers or overhangs it? Lines one pixel wide are folds, not volume.",
  anatomy: "Follow each limb or piece from where it starts to its end, in the shape and mirrored: length, thickness, bend, and whether both sides match. What would you not recognize?",
  proportion: "Look at the whole, and not at one part. Beside the others, is each part of the right size, does it leave from the right place, does it reach as far as it should, and is the space around it natural? A part can be right alone and wrong here, and the cause may be in what holds it.",
  coherence: "Which part is less finished than the others, or drawn in another way: thickness of line, size of detail, number of tones? Do all read at real size?",
} as const;

const close = (a: PixelRegion, b: PixelRegion): boolean => a.x <= b.x + b.width + 2 && b.x <= a.x + a.width + 2 && a.y <= b.y + b.height + 2 && b.y <= a.y + a.height + 2;

/** Where a small part meets a larger one far from the middle: hands, feet, handles and tips, which is where contact goes wrong. */
function findMeetings({ map, outline, parts }: ArtParts, largest = 0.35): PixelRegion[] {
  const owner = new Map<number, ArtPart>();
  for (const part of parts) if (part.pixels.length >= 4) for (const index of part.pixels) owner.set(index, part);
  const pairs = new Map<string, { small: ArtPart; pixels: number[] }>(), ids = new Map(parts.map((part, index) => [part, index]));
  for (const [index, part] of owner) for (const step of [1, map.width]) {
    if (step === 1 && map.x(index) === map.width - 1) continue;
    let next = index + step;
    // A shared line is one pixel thick. Two are for the measurement to tell.
    if (outline && map.ids[next] === outline.ink) next += step;
    const other = owner.get(next);
    if (!other || other === part || (step === 1 && map.y(next) !== map.y(index))) continue;
    const [small, large] = part.pixels.length < other.pixels.length ? [part, other] : [other, part];
    if (small.pixels.length > large.pixels.length * largest) continue;
    const key = `${ids.get(small)} ${ids.get(large)}`, pair = pairs.get(key) ?? { small, pixels: [] };
    pair.pixels.push(index, next);
    pairs.set(key, pair);
  }
  const whole = map.regionOf(map.visible()), middle = { x: whole.x + whole.width / 2, y: whole.y + whole.height / 2 };
  const reach = ({ x, y, width, height }: PixelRegion): number => Math.hypot((x + width / 2 - middle.x) / whole.width, (y + height / 2 - middle.y) / whole.height);
  return [...pairs.values()].map(({ pixels }) => map.regionOf(pixels)).sort((a, b) => reach(b) - reach(a));
}

/** Only how light or dark each pixel is. Color hides a shade that is missing. */
function withoutColor(image: ImageBuffer, map: SpriteMap): ImageBuffer {
  const data = new Uint8Array(image.data);
  for (let index = 0; index < map.ids.length; index++) if (map.solid(index)) data.fill(Math.round(map.lightness(index) * 2.55), index * 4, index * 4 + 3);
  return { width: image.width, height: image.height, data };
}

function mirrored({ width, height, data }: ImageBuffer): ImageBuffer {
  const result = new Uint8Array(data.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) result.set(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4), (y * width + width - 1 - x) * 4);
  return { width, height, data: result };
}

/** The drawing seen in one way for each thing that has to be judged, and what to answer about it. */
export function buildReviewSheet(image: ImageBuffer, { lights: declared = [] }: { lights?: ReadonlyArray<{ x: number; y: number }> } = {}): ReviewSheet {
  const { parts, lights, notes } = reviewArt(image, { lights: declared }), { map } = parts;
  const pictures: ReviewPicture[] = [], points: ReviewPoint[] = [];
  if (map.area === 0) return { pictures, points, questions: {}, possibleLights: [], moreMeetings: 0, notes };
  const shown = onBackground(image, neutralBackground(image)), whole = map.regionOf(map.visible());
  const show = (images: readonly ImageBuffer[], region: PixelRegion, shows: string, smallestSide?: number): number => {
    const { crop, scale, ...picture } = composeEvidence(images, region, [], smallestSide);
    // A large drawing is shown smaller. Its details are in the pictures from close.
    const small = shrink(picture, LARGEST_SIDE * images.length);
    return pictures.push({ image: small, shows, crop, scale: Number((scale * small.width / picture.width).toFixed(2)) });
  };
  const doubtsOf = (aspect: ReviewAspect): ReviewNote[] => notes.filter((note) => note.aspect === aspect);

  const places: Array<{ region: PixelRegion; note?: ReviewNote }> = doubtsOf("contact").map((note) => ({ region: note.region, note }));
  const small = findMeetings(parts);
  for (const region of small.length ? small : findMeetings(parts, 1)) if (places.length < MAX_MEETINGS && !places.some((place) => close(place.region, region))) places.push({ region });
  places.slice(0, MAX_MEETINGS).forEach(({ region, note }, index) => points.push({
    id: `contact-${index + 1}`, aspect: "contact", region, pictures: [show([shown], region, `where two parts meet, at ${region.x},${region.y}`, MEETING_SIDE)],
    ...(note ? { doubt: note.message, measured: note.details } : {}),
  }));

  const given = lights.filter((light) => light.declared).slice(0, MAX_LIGHTS);
  given.forEach((light, index) => {
    const effect = effectOf(parts, light), region = effect ? joinRegions([light.region, map.regionOf(effect.near)]) : light.region;
    const note = doubtsOf("light").find(({ details }) => details.light === light.region);
    points.push({
      id: `light-${index + 1}`, aspect: "light", region, pictures: [show([shown], region, "a light and what is near it")],
      measured: effect ? { shareOfNearSurfaceInItsColor: Number(effect.colored.toFixed(2)) } : { nearSurfaces: 0 }, ...(note ? { doubt: note.message } : {}),
    });
  });
  if (given.length === 0) points.push({ id: "light-1", aspect: "light", pictures: [show([shown], whole, "the whole drawing")] });

  const large = [...parts.parts].filter(({ pixels }) => pixels.length >= Math.max(16, map.area * 0.05)).slice(0, MAX_VOLUMES), doubts = doubtsOf("volume");
  points.push({
    id: "volume-1", aspect: "volume", region: doubts[0]?.region, pictures: [show([onBackground(withoutColor(image, map), [96, 96, 160])], whole, "the drawing without color, over blue")],
    measured: { parts: large.map(({ region, tones, mainShare, light }) => ({ region: [region.x, region.y, region.width, region.height].join(","), tones, largestTone: Number(mainShare.toFixed(2)), lightFrom: light && light.strength >= 0.3 ? sideOf(light) : "no clear side" })) },
    ...(doubts.length ? { doubt: doubts.map(({ message }) => message).join(" ") } : {}),
  });

  points.push({ id: "anatomy-1", aspect: "anatomy", pictures: [show([silhouetteOf(image), mirrored(shown)], map.regionOf([0, map.ids.length - 1]), "left, only the shape; right, the drawing mirrored")] });
  points.push({ id: "proportion-1", aspect: "proportion", pictures: [show([shown], whole, "the whole drawing"), points.at(-1)!.pictures[0]] });
  points.push({ id: "coherence-1", aspect: "coherence", pictures: [show([shown], whole, "the whole drawing")] });
  const questions = Object.fromEntries([...new Set(points.map((point) => point.aspect))].map((aspect) => [aspect, aspect === "light" && !lights.some((light) => light.declared) ? QUESTIONS.noLight : QUESTIONS[aspect]]));
  return { pictures: withoutRepeats(pictures, points), points, questions, possibleLights: lights.filter((light) => !light.declared).map(({ region }) => region), moreMeetings: Math.max(0, doubtsOf("contact").length - MAX_MEETINGS), notes };
}

/** The same picture serves two questions, and is sent once. */
function withoutRepeats(pictures: ReviewPicture[], points: ReviewPoint[]): ReviewPicture[] {
  const kept: ReviewPicture[] = [], moved = new Map<number, number>();
  pictures.forEach((picture, index) => {
    const same = kept.findIndex(({ shows, crop }) => shows === picture.shows && JSON.stringify(crop) === JSON.stringify(picture.crop));
    moved.set(index + 1, same >= 0 ? same + 1 : kept.push(picture));
  });
  for (const point of points) point.pictures = point.pictures.map((number) => moved.get(number)!);
  return kept;
}

/**
 * What to ask about an intervention, from what was just painted and what it meets, the most particular first. It is empty
 * when there is nothing to ask. The region holds all that has to be seen for the answer.
 */
export function questionsFor(image: ImageBuffer, bounds: PixelRegion, { pass }: { pass?: string } = {}): Array<{ text: string; region?: PixelRegion }> {
  const questions: Array<{ text: string; region?: PixelRegion }> = reviewArt(image).notes
    .filter(({ aspect, region }) => aspect === "contact" && close(region, bounds))
    .map(({ message, region }) => ({ text: `${message} What should hold or cover what, around ${region.x},${region.y}?`, region: joinRegions([region, bounds]) }));
  if (pass === "shadows") questions.push({ text: "Does this shade or light fall where the source says, strongest where it is nearest, and does it turn the form instead of drawing lines on it?" });
  return questions;
}
