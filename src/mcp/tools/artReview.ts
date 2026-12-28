import { randomBytes } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import { buildReviewSheet } from "../../image/artReviewSheet.js";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
import { hashPixels } from "../../image/pixelHash.js";
import { encodeRgbaToPngBase64 } from "../../image/png.js";
import type { PixelRegion } from "../../image/spriteMap.js";
import type { ReviewState } from "../reviewState.js";
import { bridgeToolError, bridgeToolResult } from "./common.js";

const pixel = () => z.array(z.number().int().nonnegative()).length(2);
const OPINION = "This is your opinion of your own art. It approves nothing: only the user does.";

const covers = (bounds: PixelRegion, region: PixelRegion): boolean =>
  bounds.x < region.x + region.width && region.x < bounds.x + bounds.width && bounds.y < region.y + region.height && region.y < bounds.y + bounds.height;

/** What was said when this part was painted, to hold against what is there. */
async function claims(dispatcher: CommandDispatcher, frameNumber: number): Promise<Array<{ bounds: PixelRegion; intention: string; evaluation?: string }>> {
  try {
    const { interventions = [] } = await dispatcher.send<any>("get_painting_log", { limit: 200 });
    return interventions.filter((one: any) => one.bounds && one.intention && one.frameNumber === frameNumber && !one.undone);
  } catch { return []; }
}

export function registerArtReviewTools(server: McpServer, dispatcher: CommandDispatcher, reviews: ReviewState): void {
  server.tool(
    "review_artwork",
    "Look at finished art one aspect at a time: where parts meet, light, volume, anatomy, coherence. Each brings an enlarged picture, what was measured and a question. Call it before a drawing is called done, then again with an answer to each point.",
    {
      frameNumber: z.number().int().positive().optional(),
      lights: z.array(pixel()).max(2).optional().describe("A pixel [x, y] of each thing drawn that gives light"),
      reviewId: z.string().max(64).optional().describe("With answers: the review that they answer"),
      answers: z.array(z.object({
        point: z.string().max(32).describe("Its id"),
        verdict: z.enum(["right", "fix", "intended"]).describe("'intended': odd, but on purpose"),
        seen: z.string().max(600).describe("What the picture shows there. Not what was meant"),
        at: pixel().optional().describe("Pixel [x, y]. Needed by 'fix'"),
      }).strict()).min(1).max(16).optional().describe("One for each point"),
    },
    async ({ frameNumber, lights = [], reviewId, answers }) => {
      try {
        const known = answers && reviewId ? reviews.art.find(reviewId) : undefined;
        if (answers && !known) throw new Error("This review is not known. Call review_artwork without answers for a new one.");
        const canvas = await dispatcher.send<any>("get_canvas", { frameNumber: known?.frameNumber ?? frameNumber });
        const image = decodeBridgeCanvas(canvas), imageHash = hashPixels(image);
        if (answers && known) {
          if (known.imageHash !== imageHash) throw new Error("The drawing changed after this review. Call review_artwork without answers and look at it as it is now.");
          for (const { point, at } of answers) if (at && (at[0] >= image.width || at[1] >= image.height)) throw new Error(`Point ${point}: ${at.join(",")} is outside the drawing.`);
          const { answers: taken, points } = reviews.art.answer(known.id, answers), toFix = taken.filter(({ verdict }) => verdict === "fix");
          const setAside = taken.filter(({ point, verdict }) => verdict !== "fix" && points.find(({ id }) => id === point)!.doubt).map(({ point }) => point);
          return bridgeToolResult({
            success: true, reviewId: known.id, documentId: canvas.documentId, revision: canvas.revision, frameNumber: known.frameNumber, toFix: toFix.map(({ point, seen, at }) => ({ point, at, seen })),
            ...(setAside.length ? { doubtsSetAside: setAside, seenByUser: "Whoever approves reads that these were measured and that you kept them." } : {}),
            next: `${toFix.length ? "Fix these one at a time, and review the result." : "Nothing left to fix by your own eyes."} ${OPINION}`,
          });
        }
        const outside = lights.find(([x, y]) => x >= image.width || y >= image.height || image.data[(y * image.width + x) * 4 + 3] === 0);
        if (outside) throw new Error(`There is nothing drawn at ${outside.join(",")}. Give a pixel of the thing that shines.`);
        const { pictures, points, questions, possibleLights, moreMeetings } = buildReviewSheet(image, { lights: lights.map(([x, y]) => ({ x, y })) });
        if (points.length === 0) throw new Error("There is nothing drawn in this frame.");
        const id = randomBytes(4).toString("hex"), log = await claims(dispatcher, canvas.frameNumber);
        reviews.art.open({ id, frameNumber: canvas.frameNumber, imageHash, points: points.map(({ id: point, aspect, region, doubt }) => ({ id: point, aspect, region, doubt })) });
        const said = (region?: PixelRegion) => {
          const one = region && log.filter(({ bounds }) => covers(bounds, region)).sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height)[0];
          return one ? { youMeant: one.intention.slice(0, 160), ...(one.evaluation ? { andSaid: one.evaluation.slice(0, 160) } : {}) } : {};
        };
        return {
          content: [
            ...pictures.map(({ image: { data, width, height } }) => ({ type: "image" as const, data: encodeRgbaToPngBase64(data, width, height).base64, mimeType: "image/png" })),
            { type: "text" as const, text: JSON.stringify({
              reviewId: id, documentId: canvas.documentId, revision: canvas.revision, frameNumber: canvas.frameNumber, questions,
              pictures: pictures.map(({ shows, crop, scale }, index) => ({ n: index + 1, shows, from: crop && `${crop.x},${crop.y}`, scale })),
              points: points.map(({ region, aspect: _aspect, ...point }) => ({ ...point, ...(point.id.startsWith("contact") || point.id.startsWith("light") ? said(region) : {}) })),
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
