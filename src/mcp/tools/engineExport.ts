import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SHEET_LIMITS } from "../../bridge/contracts/commands.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
import { getAllowedRoots, resolveProjectRoot, validateDirectoryPath, validateExportPngPath, validateSaveAsPath } from "../../security/fileAccess.js";
import { eventsOf, requireTagNames, resolveAnimationPlayback, type AnimationInspection } from "../animationSelection.js";
import { loadProfile } from "../../project-profile/profile.js";
import { anchorsOf, readSlices, regionsOf } from "../projectProfile.js";
import type { ApprovalState } from "../approvalState.js";
import { approvalFailure, documentOf, readFrames } from "./approval.js";
import { DRAFT } from "./common.js";
import { frameEvent } from "../parameters.js";
import { writeEngineFiles } from "../engineFiles.js";

function fileStem(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value)) throw new Error("baseName must contain only letters, digits, dots, dashes, and underscores.");
  return value;
}

export function registerEngineExportTools(server: McpServer, dispatcher: CommandDispatcher, state: BridgeState, approvals?: ApprovalState): void {
  server.tool(
    "export_engine_assets",
    "Exports the sprite for a game: a sheet, an atlas (.engine.json) with the region, duration, anchors and events of each frame and the order of each tag, and a Godot 4 SpriteFrames, which holds no anchors or events. Anchors are slices with a pivot, such as a foot or a muzzle: a person moves them frame by frame in the editor, and you write the other frames in the data of the slice, as in \"1:12,20 5:13,20\", each position holding until the next.",
    {
      outputDirectory: z.string().min(1),
      baseName: z.string().min(1).max(120),
      columns: z.number().int().min(1).max(SHEET_LIMITS.columns).optional().describe("Default: one row for each tag when all have the same length, and otherwise a grid"),
      spacing: z.number().int().min(0).max(64).default(0),
      scale: z.number().int().min(1).max(8).default(1),
      id: z.string().min(1).max(128).optional().describe("Name of the art inside the atlas. Default: baseName"),
      anchors: z.array(z.string().min(1).max(128)).max(32).optional().describe("Slices to export as anchors. Default: every one with a pivot or with positions in its data"),
      godotTexturePath: z.string().min(1).max(512).optional().describe("res:// path used by the generated .tres; default assumes the PNG is at the Godot project root"),
      events: z.array(frameEvent()).max(256).default([]).describe("Added to the ones that the tags have, from update_tag"),
      regions: z.array(z.string().min(1).max(128)).max(256).optional().describe("Slices that go in the atlas as named pieces, such as buttons. Default: the ones with a center, which are nine slices"),
      godotTileSet: z.boolean().default(false).describe("Also a TileSet with one tile for each frame, for a TileMapLayer"),
      godotPieces: z.boolean().default(false).describe("Also a file for each region in each frame: a StyleBoxTexture for nine slices, and an AtlasTexture for the others"),
      trim: z.boolean().default(false).describe("Cuts the empty margins of each frame, for a smaller texture. The atlas says where each part goes, and in Godot nothing changes"),
      onlyTagged: z.boolean().default(false).describe("Leaves out the frames that are in no tag, such as one with a base drawing"),
      overwrite: z.boolean().default(false),
      humanApprovalId: z.string().uuid().optional().describe("Approval of every tag and frame of the sprite. With it, the metadata says that this is final art; without it, a draft"),
    },
    async (args) => {
      try {
        const roots = getAllowedRoots();
        const projectRoot = resolveProjectRoot(undefined, roots);
        const outputDirectory = validateDirectoryPath(args.outputDirectory, roots, true, projectRoot);
        const baseName = fileStem(args.baseName);
        const inspection = await dispatcher.send<AnimationInspection>("inspect_animation", {});
        if (!inspection.frames.length) throw new Error("The active sprite has no frames.");
        requireTagNames(inspection.tags);
        for (const event of args.events) {
          if (!inspection.frames.some((frame) => frame.frameNumber === event.frameNumber)) throw new Error(`Event '${event.name}' targets missing frame ${event.frameNumber}.`);
        }
        const events = eventsOf(inspection.tags, args.events), all = inspection.frames.map((frame) => frame.frameNumber);
        const receipt = args.humanApprovalId && approvals ? approvals.requireApproved(args.humanApprovalId, {
          document: documentOf(state, inspection), frames: await readFrames(dispatcher, inspection, all),
          sequences: inspection.tags.length ? inspection.tags.map((tag) => resolveAnimationPlayback(inspection, { tagName: tag.name }).frameNumbers) : [all],
        }) : null;
        // The file goes to other people, so it does not tell where the sprite is on this computer.
        const delivery = receipt ? { delivery: "final" as const, humanApproval: { approvalId: receipt.approvalId, decision: "approved" as const, decidedAt: receipt.decidedAt, contentHash: receipt.contentHash } } : DRAFT;
        const profile = loadProfile(), slices = await readSlices(dispatcher), anchors = anchorsOf(slices, inspection.frames.length, args.anchors), { regions, leftOut } = regionsOf(slices, inspection.frames.length, inspection, args.regions);
        const pngPath = validateExportPngPath(path.join(outputDirectory, `${baseName}_spritesheet.png`), args.overwrite, roots, true, projectRoot);
        const godotPath = validateSaveAsPath(path.join(outputDirectory, `${baseName}.tres`), args.overwrite, [".tres"], roots, true, projectRoot);
        const metadataPath = validateSaveAsPath(path.join(outputDirectory, `${baseName}.engine.json`), args.overwrite, [".json"], roots, true, projectRoot);
        const { exported, columns, frames, events: went, warnings, outsideProfile, trimmed, resources } = await writeEngineFiles(dispatcher, { inspection, anchors, events, regions, leftOut }, {
          files: { png: { path: pngPath, overwrite: args.overwrite }, godot: { path: godotPath, overwrite: args.overwrite }, atlas: { path: metadataPath, overwrite: args.overwrite } },
          id: args.id ?? baseName, assetId: args.id, delivery, profile, onlyTagged: args.onlyTagged, trim: args.trim, columns: args.columns, spacing: args.spacing, scale: args.scale,
          texturePath: args.godotTexturePath ?? `res://${path.basename(pngPath)}`,
          more: { tileSet: args.godotTileSet, pieces: args.godotPieces, target: (ending) => ({ path: validateSaveAsPath(path.join(outputDirectory, `${baseName}.${ending}.tres`), args.overwrite, [".tres"], roots, true, projectRoot), overwrite: args.overwrite }) },
          sheet: (params) => ({ command: "export_sprite_sheet", params: { ...params, layout: "grid" } }),
        });
        return { content: [{ type: "text", text: JSON.stringify({
          success: true, ...(outsideProfile.length ? { outsideProfile } : {}), ...(warnings.length ? { warnings } : {}), ...delivery, pngPath, godotPath, metadataPath, frames, columns,
          tags: inspection.tags.map((tag) => tag.name), anchors: anchors.map(({ name }) => name), events: went, ...(regions.length ? { regions: regions.map(({ name }) => name) } : {}), ...(resources.length ? { godotResources: resources } : {}), ...(trimmed ? { trimmed } : {}), bridgeResult: exported,
        }) }] };
      } catch (error) {
        return approvalFailure(error);
      }
    }
  );
}
