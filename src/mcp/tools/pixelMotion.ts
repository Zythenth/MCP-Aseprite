import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { frameDuration, layerName, layerIndex } from "../parameters.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
import { buildClusterTween, buildSmearFrame, type PixelGrid } from "../../image/pixelMotion.js";
import { changedPixels, runTogether, type Step } from "./common.js";
import { holesWarning, proposalOr, type ProposedFrame } from "./proposal.js";

const MAX_GENERATED_FRAMES = 16;
const MAX_GENERATED_PIXELS = 100_000;
const INSTEAD = "Make each frame with duplicate_frame from the key pose before it, and then change it a part at a time, with observe_painting and paint_intervention.";

type LayerSelector = { layerName?: string; layerIndex?: number };

function selectors(params: LayerSelector): LayerSelector {
  if (params.layerName !== undefined && params.layerIndex !== undefined) {
    throw new Error("Provide either layerName or layerIndex, not both.");
  }
  return params.layerName !== undefined ? { layerName: params.layerName } : params.layerIndex !== undefined ? { layerIndex: params.layerIndex } : {};
}

function validateGrid(result: unknown): PixelGrid {
  if (!result || typeof result !== "object") throw new Error("Aseprite did not return a pixel grid.");
  const candidate = result as { width?: unknown; height?: unknown; grid?: unknown };
  const width = candidate.width;
  const height = candidate.height;
  if (typeof width !== "number" || typeof height !== "number" || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error("Aseprite returned invalid pixel-grid dimensions.");
  }
  if (width * height > MAX_GENERATED_PIXELS) {
    throw new Error(`Pixel-motion generation is limited to ${MAX_GENERATED_PIXELS.toLocaleString()} pixels per frame.`);
  }
  if (!Array.isArray(candidate.grid) || candidate.grid.length !== height || candidate.grid.some((row) => !Array.isArray(row) || row.length !== width || row.some((color) => typeof color !== "string"))) {
    throw new Error("Aseprite returned an invalid hexadecimal pixel grid.");
  }
  return candidate.grid as PixelGrid;
}

async function loadKeyGrid(dispatcher: CommandDispatcher, frameNumber: number, layer: LayerSelector): Promise<PixelGrid> {
  const result = await dispatcher.send<unknown>("get_pixel_grid", { frameNumber: frameNumber, format: "hex", ...selectors(layer) });
  return validateGrid(result);
}

/** Steps that make the frame `frameNumber`: a copy of `sourceFrame`, which has `source`, with the pixels of `grid`. */
function insertFrame(source: PixelGrid, sourceFrame: number, frameNumber: number, durationMs: number, layer: LayerSelector, grid: PixelGrid): Step[] {
  const pixels = changedPixels(source, grid);
  return [
    { command: "create_frame", params: { afterFrame: frameNumber - 1, duration: durationMs, copyFrom: sourceFrame, keepTags: true } },
    ...(pixels.length === 0 ? [] : [{ command: "set_pixels", params: { frameNumber, pixels, ...selectors(layer) } }]),
  ];
}

export function registerPixelMotionTools(server: McpServer, dispatcher: CommandDispatcher, state: BridgeState): void {
  const layerSchema = {
    layerName: layerName().optional(),
    layerIndex: layerIndex().optional(),
    region: z.object({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().positive(), height: z.number().int().positive() })
      .optional().describe("Where the moving piece is, in both poses. The rest stays as in fromFrame. Default: all of the layer"),
  };

  server.tool(
    "create_pixel_art_tween",
    "Inserts crisp in-between frames between two key poses on one image layer. It only slides same-color shapes, so it is good for a rigid piece, such as a floating blade or a door, and opens holes in a body that bends: newHoles says how many. For a pose, use duplicate_frame and draw over it.",
    {
      fromFrame: z.number().int().positive(),
      toFrame: z.number().int().positive(),
      inBetweenFrames: z.number().int().min(1).max(MAX_GENERATED_FRAMES),
      durationMs: frameDuration().optional().default(100),
      easing: z.enum(["linear", "ease_in_out"]).optional().default("ease_in_out"),
      ...layerSchema,
    },
    async (params) => {
      const proposed: ProposedFrame[] = [];
      try {
        if (params.fromFrame >= params.toFrame) throw new Error("fromFrame must precede toFrame.");
        const layer = selectors(params);
        const source = await loadKeyGrid(dispatcher, params.fromFrame, layer);
        const target = await loadKeyGrid(dispatcher, params.toFrame, layer);
        const steps: Step[] = [];
        const generated: Array<{ frameNumber: number; movedClusters: number; unmatchedClusters: number; newHoles: number }> = [];
        for (let index = 1; index <= params.inBetweenFrames; index += 1) {
          const frameNumber = params.fromFrame + index;
          const tween = buildClusterTween(source, target, index / (params.inBetweenFrames + 1), params.easing, params.region);
          steps.push(...insertFrame(source, params.fromFrame, frameNumber, params.durationMs, layer, tween.grid));
          proposed.push({ frameNumber, layers: [tween.grid], newHoles: tween.newHoles });
          generated.push({ frameNumber, movedClusters: tween.movedClusters, unmatchedClusters: tween.unmatchedClusters, newHoles: tween.newHoles });
        }
        await runTogether(dispatcher, "tween", steps);
        return { content: [{ type: "text" as const, text: JSON.stringify({
          success: true,
          generatedFrames: generated,
          targetFrameAfterInsertion: params.toFrame + params.inBetweenFrames,
          algorithm: "whole same-color 4-connected clusters with crisp half-way shape handoff",
          reviewRequired: true,
          warnings: holesWarning(generated),
          nextSteps: ["get_canvas for every generated frame", "render_animation_preview", "analyze_animation_temporal"],
          revision: state.getRevision(),
        }, null, 2) }] };
      } catch (error) {
        return proposalOr(error, proposed, INSTEAD);
      }
    }
  );

  server.tool(
    "create_smear_frame",
    "Inserts one smear frame between two key poses: the piece half way, with a trail of its own colors behind it, without the outline. Both key poses stay as they are. Give the region of the piece that is fast, such as the blade; a smear of the whole body is rarely what you want.",
    {
      fromFrame: z.number().int().positive(),
      toFrame: z.number().int().positive(),
      stretch: z.number().int().min(1).max(32).optional().default(6).describe("Length of the trail in pixels"),
      durationMs: frameDuration().optional().default(50),
      ...layerSchema,
    },
    async (params) => {
      const proposed: ProposedFrame[] = [];
      try {
        if (params.fromFrame >= params.toFrame) throw new Error("fromFrame must precede toFrame.");
        const layer = selectors(params);
        const source = await loadKeyGrid(dispatcher, params.fromFrame, layer);
        const target = await loadKeyGrid(dispatcher, params.toFrame, layer);
        const smear = buildSmearFrame(source, target, params.stretch, params.region);
        const frameNumber = params.fromFrame + 1;
        proposed.push({ frameNumber, layers: [smear.grid] });
        await runTogether(dispatcher, "smear frame", insertFrame(source, params.fromFrame, frameNumber, params.durationMs, layer, smear.grid));
        return { content: [{ type: "text" as const, text: JSON.stringify({
          success: true,
          frameNumber,
          targetFrameAfterInsertion: params.toFrame + 1,
          motion: smear.motion,
          stretch: params.stretch,
          trailPixels: smear.trailPixels,
          keyframesPreserved: true,
          reviewRequired: true,
          revision: state.getRevision(),
        }, null, 2) }] };
      } catch (error) {
        return proposalOr(error, proposed, INSTEAD);
      }
    }
  );
}
