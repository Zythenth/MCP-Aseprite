import { randomBytes } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import { buildReviewSheet } from "../../image/artReviewSheet.js";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
import { hashPixels } from "../../image/pixelHash.js";
import { encodeRgbaToPngBase64, type ImageBuffer } from "../../image/png.js";
import { atRealSize } from "../../image/reviewPictures.js";
import { composeEvidence, joinRegions } from "../../image/evidence.js";
import type { PixelRegion } from "../../image/spriteMap.js";
import { nobodyLooked, type LessonsInUse } from "../lessonsInUse.js";
import type { ReviewState } from "../reviewState.js";
import { bridgeToolError, bridgeToolResult } from "./common.js";

const pixel = () => z.array(z.number().int().nonnegative()).length(2);
const LESSON_QUESTION = "Its picture is of an earlier drawing, not of yours. Find in yours what does the same job, and say whether the same problem is there. The shape may be another one. When nothing in yours is like it, say so and answer 'right'.";
const OPINION = "This is your opinion of your own art. It approves nothing: only the user does.";

const LARGEST_CORRECTED = 4;

const covers = (bounds: PixelRegion, region: PixelRegion): boolean =>
  bounds.x < region.x + region.width && region.x < bounds.x + bounds.width && bounds.y < region.y + region.height && region.y < bounds.y + bounds.height;

/** Where the interventions of this sprite were, unless that is most of the drawing. */
function workedOn(log: Awaited<ReturnType<typeof claims>>, { width, height }: ImageBuffer): PixelRegion | null {
  if (log.length === 0) return null;
  const all = joinRegions(log.map(({ bounds }) => bounds));
  return all.width * all.height * 2 > width * height ? null : all;
}

/** What was said when this part was painted, to hold against what is there. */
async function claims(dispatcher: CommandDispatcher, frameNumber: number): Promise<Array<{ bounds: PixelRegion; intention: string; evaluation?: string }>> {
  try {
    const { interventions = [] } = await dispatcher.send<any>("get_painting_log", { limit: 200 });
    return interventions.filter((one: any) => one.bounds && one.intention && one.frameNumber === frameNumber && !one.undone);
  } catch { return []; }
}

export function registerArtReviewTools(server: McpServer, dispatcher: CommandDispatcher, reviews: ReviewState, lessons?: LessonsInUse): void {
  server.tool(
    "review_artwork",
    "Look at finished art one aspect at a time, such as light, volume and anatomy. Each brings a picture, what was measured and a question. Call it before a drawing is done, then again with the answers.",
    {
      frameNumber: z.number().int().positive().optional(),
      lights: z.array(pixel()).max(2).optional().describe("A pixel [x, y] of each thing that gives light"),
      reviewId: z.string().max(64).optional().describe("Which review"),
      answers: z.array(z.object({
        point: z.string().max(32).describe("Its id, or weak-1, weak-2 for more"),
        verdict: z.enum(["right", "fix", "intended", "limit"]).describe("'intended': odd on purpose. 'limit': trying did not help"),
        seen: z.string().max(600).describe("What the picture shows there. Not what was meant"),
        at: pixel().optional().describe("Pixel [x, y]. For 'fix' and 'limit'"),
        tried: z.string().max(600).optional().describe("For 'limit': what, or who wants it kept"),
      }).strict()).min(1).max(24).optional().describe("One for each"),
      nothingElseWeak: z.boolean().optional().describe("If no weak-1"),
    },
    async ({ frameNumber, lights = [], reviewId, answers, nothingElseWeak = false }) => {
      try {
        const known = answers && reviewId ? reviews.art.find(reviewId) : undefined;
        if (answers && !known) throw new Error("This review is not known. Call review_artwork without answers for a new one.");
        const canvas = await dispatcher.send<any>("get_canvas", { frameNumber: known?.frameNumber ?? frameNumber });
        const image = decodeBridgeCanvas(canvas), imageHash = hashPixels(image);
        if (answers && known) {
          if (known.imageHash !== imageHash) throw new Error("The drawing changed after this review. Call review_artwork without answers and look at it as it is now.");
          for (const { point, at } of answers) if (at && (at[0] >= image.width || at[1] >= image.height)) throw new Error(`Point ${point}: ${at.join(",")} is outside the drawing.`);
          const { answers: taken, points } = reviews.art.answer(known.id, answers, nothingElseWeak), toFix = taken.filter(({ verdict }) => verdict === "fix");
          const setAside = taken.filter(({ point, verdict }) => ["right", "intended"].includes(verdict) && points.find(({ id }) => id === point)?.doubt).map(({ point }) => point);
          return bridgeToolResult({
            success: true, reviewId: known.id, documentId: canvas.documentId, revision: canvas.revision, frameNumber: known.frameNumber, toFix: toFix.map(({ point, seen, at }) => ({ point, at, seen })),
            ...(setAside.length ? { doubtsSetAside: setAside, seenByUser: "Whoever approves reads that these were measured and that you kept them." } : {}),
            next: `${toFix.length ? "Go on with these before you show it to the user: one at a time, and review the result." : "Nothing left to fix by your own eyes."} ${OPINION}`,
          });
        }
        const outside = lights.find(([x, y]) => x >= image.width || y >= image.height || image.data[(y * image.width + x) * 4 + 3] === 0);
        if (outside) throw new Error(`There is nothing drawn at ${outside.join(",")}. Give a pixel of the thing that shines.`);
        const { pictures, points, questions, possibleLights, moreMeetings } = buildReviewSheet(image, { lights: lights.map(([x, y]) => ({ x, y })) });
        if (points.length === 0) throw new Error("There is nothing drawn in this frame.");
        // At real size, and what was painted from close: the crops of the points go where parts meet, which may be somewhere else.
        const log = await claims(dispatcher, canvas.frameNumber), worked = workedOn(log, image);
        const more: Array<{ image: ImageBuffer; shows: string; crop?: PixelRegion; scale: number }> = [{ image: atRealSize([image]), shows: "real size, over three grounds and as a shape", scale: 1 }];
        if (worked) { const { crop, scale, ...picture } = composeEvidence([image], worked, []); more.push({ image: picture, shows: "what was painted", crop, scale }); }
        for (const point of points) if (["proportion", "coherence"].includes(point.aspect)) point.pictures = [...more.map((_, index) => pictures.length + index + 1), ...point.pictures];
        pictures.push(...more);
        const learned = (lessons?.ofSprite() ?? []).map((lesson, index, all) => ({ lesson, point: `lesson-${index + 1}`, compared: lessons?.source?.compare(lesson.id, all.map(({ id }) => id)) ?? null })), unknown = lessons?.neverLookedUp() ?? 0;
        const corrected = reviews.art.toFixBefore(canvas.frameNumber, imageHash).slice(0, LARGEST_CORRECTED).map(({ at, seen }) => `${at?.join(",")}: ${seen.slice(0, 160)}`);
        const id = randomBytes(4).toString("hex");
        const pointedOut = lessons?.pointedOut(image) ?? [];
        reviews.art.open({ id, frameNumber: canvas.frameNumber, imageHash, ...(pointedOut.length ? { pointedOut } : {}), points: [...points.map(({ id: point, aspect, region, doubt }) => ({ id: point, aspect, region, doubt })), ...learned.map(({ lesson, point }) => ({ id: point, aspect: "lesson" as const, lesson: lesson.id }))] });
        const withPicture = learned.filter(({ compared }) => compared).map(({ point }) => point), pictureOf = (point: string): number | undefined => withPicture.includes(point) ? pictures.length + withPicture.indexOf(point) + 1 : undefined;
        const said = (region?: PixelRegion) => {
          const one = region && log.filter(({ bounds }) => covers(bounds, region)).sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height)[0];
          return one ? { youMeant: one.intention.slice(0, 160), ...(one.evaluation ? { andSaid: one.evaluation.slice(0, 160) } : {}) } : {};
        };
        return {
          content: [
            ...[...pictures, ...learned.flatMap(({ compared }) => compared ?? [])].map(({ image: { data, width, height } }) => ({ type: "image" as const, data: encodeRgbaToPngBase64(data, width, height).base64, mimeType: "image/png" })),
            { type: "text" as const, text: JSON.stringify({
              reviewId: id, documentId: canvas.documentId, revision: canvas.revision, frameNumber: canvas.frameNumber, questions: { ...questions, ...(learned.length ? { lesson: LESSON_QUESTION } : {}) },
              pictures: pictures.map(({ shows, crop, scale }, index) => ({ n: index + 1, shows, from: crop && `${crop.x},${crop.y}`, scale })).concat(learned.flatMap(({ lesson, point, compared }) => compared ? [{ n: pictureOf(point)!, shows: `an earlier drawing, for '${lesson.id}': ${compared.panels.join("; ")}` } as any] : [])),
              ...(unknown ? { lessons: nobodyLooked(unknown) } : {}),
              points: [...points.map(({ region, aspect: _aspect, ...point }) => ({ ...point, ...(point.id.startsWith("contact") || point.id.startsWith("light") ? said(region) : {}), ...(point.id.startsWith("proportion") && corrected.length ? { correctedSinceTheLastReview: corrected } : {}) })), ...learned.map(({ lesson, point }) => ({
                id: point, ...(pictureOf(point) ? { pictures: [pictureOf(point)] } : {}), lesson: lesson.id, pointedOut: lesson.quoted, lookFor: lesson.lookFor,
              }))],
              ...(pointedOut.length ? { theyPointedHere: pointedOut.map(({ lesson, quoted, region: { x, y, width, height } }) => ({ lesson, at: `${x},${y} ${width}x${height}`, said: quoted })), inThosePlaces: "They said this of an earlier version of this very drawing. What stays as it is there is not yours to call a limit: they are asked about it." } : {}),
              ...(possibleLights.length ? { mayGiveLight: possibleLights.map(({ x, y, width, height }) => `${x},${y} ${width}x${height}`) } : {}),
              ...(moreMeetings ? { moreDoubts: `${moreMeetings} more place(s) where parts do not hold each other. Fix these and review again to see them.` } : {}),
              next: "Look at each picture, then call again with reviewId and an answer to every point. A 'doubt' was measured and may be on purpose. What has no doubt was not approved by any measurement.",
            }) },
          ],
        };
      } catch (error) { return bridgeToolError(error); }
    }
  );
}
