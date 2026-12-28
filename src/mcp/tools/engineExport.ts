import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SHEET_LIMITS } from "../../bridge/contracts/commands.js";
import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
import { atlasProblems, buildAtlas, writeAtlas, type Atlas } from "../../export/atlas.js";
import { layOutSheet } from "../../export/sheetLayout.js";
import { decodePngBufferSync } from "../../image/png.js";
import { getAllowedRoots, resolveProjectRoot, validateDirectoryPath, validateExportPngPath, validateSaveAsPath } from "../../security/fileAccess.js";
import { requireTagNames, resolveAnimationPlayback, type AnimationInspection } from "../animationSelection.js";
import { checkAgainstProfile, describeDeviation } from "../../project-profile/check.js";
import { loadProfile, readTagName } from "../../project-profile/profile.js";
import { readAnchors } from "../projectProfile.js";
import type { ApprovalState } from "../approvalState.js";
import { approvalFailure, documentOf, readFrames } from "./approval.js";
import { DRAFT } from "./common.js";
import { exportFromEditor } from "../editorFiles.js";

function fileStem(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value)) throw new Error("baseName must contain only letters, digits, dots, dashes, and underscores.");
  return value;
}

function godotString(value: string): string {
  return JSON.stringify(value).replace(/^"|"$/g, "");
}

/** The same regions and animations as in the atlas, as a resource that Godot 4 opens by itself. */
function godotSpriteFrames({ frames, animations }: Pick<Atlas, "frames" | "animations">, texturePath: string): string {
  const regions = frames.map(({ x, y, width, height }, index) => `[sub_resource type="AtlasTexture" id="AtlasTexture_${index + 1}"]\natlas = ExtResource("1_texture")\nregion = Rect2(${x}, ${y}, ${width}, ${height})`);
  // With a speed of 1, the duration of a frame is in seconds.
  const played = animations.map((animation) => `{
"frames": [${animation.frames.map((frame) => `{
"duration": ${frames[frame].durationMs / 1000},
"texture": SubResource("AtlasTexture_${frame + 1}")
}`).join(", ")}],
"loop": ${animation.loop},
"name": &"${godotString(animation.name)}",
"speed": 1.0
}`);
  return `[gd_resource type="SpriteFrames" load_steps=${frames.length + 2} format=3]\n\n[ext_resource type="Texture2D" path="${godotString(texturePath)}" id="1_texture"]\n\n${regions.join("\n\n")}\n\n[resource]\nanimations = [${played.join(", ")}]\n`;
}

export function registerEngineExportTools(server: McpServer, dispatcher: CommandDispatcher, state: BridgeState, approvals?: ApprovalState): void {
  server.tool(
    "export_engine_assets",
    "Exports the whole sprite for a game: a sheet, an atlas (.engine.json) with the region, duration, anchors and events of each frame and the order of each tag, and the same regions as a Godot 4 SpriteFrames, which holds no anchors or events. Anchors are slices with a pivot, such as a foot or a muzzle: a person moves them frame by frame in the editor, and you write the other frames in the data of the slice, as in \"1:12,20 5:13,20\", each position holding until the next.",
    {
      outputDirectory: z.string().min(1),
      baseName: z.string().min(1).max(120),
      columns: z.number().int().min(1).max(SHEET_LIMITS.columns).optional().describe("Default: one row for each tag when all have the same length, and otherwise a grid"),
      spacing: z.number().int().min(0).max(64).default(0),
      scale: z.number().int().min(1).max(8).default(1),
      id: z.string().min(1).max(128).optional().describe("Name of the art inside the atlas. Default: baseName"),
      anchors: z.array(z.string().min(1).max(128)).max(32).optional().describe("Slices to export as anchors. Default: every one with a pivot or with positions in its data"),
      godotTexturePath: z.string().min(1).max(512).optional().describe("res:// path used by the generated .tres; default assumes the PNG is at the Godot project root"),
      events: z.array(z.object({ frameNumber: z.number().int().positive(), name: z.string().min(1).max(128), payload: z.string().max(1024).optional() }).strict()).max(256).default([]),
      overwrite: z.boolean().default(false),
      humanApprovalId: z.string().uuid().optional().describe("Approval of every tag and frame of the sprite. With it, the metadata says that this is final art; without it, a draft"),
    },
    async (args) => {
      try {
        const roots = getAllowedRoots();
        const projectRoot = resolveProjectRoot(undefined, roots);
        const outputDirectory = validateDirectoryPath(args.outputDirectory, roots, true, projectRoot);
        const baseName = fileStem(args.baseName);
        const inspection = await dispatcher.send<AnimationInspection>("inspect_animation", {}, 10_000);
        if (!inspection.frames.length) throw new Error("The active sprite has no frames.");
        requireTagNames(inspection.tags);
        for (const event of args.events) {
          if (!inspection.frames.some((frame) => frame.frameNumber === event.frameNumber)) throw new Error(`Event '${event.name}' targets missing frame ${event.frameNumber}.`);
        }
        const all = inspection.frames.map((frame) => frame.frameNumber);
        const receipt = args.humanApprovalId && approvals ? approvals.requireApproved(args.humanApprovalId, {
          document: documentOf(state, inspection), frames: await readFrames(dispatcher, inspection, all),
          sequences: inspection.tags.length ? inspection.tags.map((tag) => resolveAnimationPlayback(inspection, { tagName: tag.name }).frameNumbers) : [all],
        }) : null;
        // The file goes to other people, so it does not tell where the sprite is on this computer.
        const delivery = receipt ? { delivery: "final" as const, humanApproval: { approvalId: receipt.approvalId, decision: "approved" as const, decidedAt: receipt.decidedAt, contentHash: receipt.contentHash } } : DRAFT;
        const profile = loadProfile(), anchors = await readAnchors(dispatcher, inspection.frames.length, args.anchors);
        const animations = (inspection.tags.length ? inspection.tags.map(({ name }) => name) : [null]).map((name) => {
          const playback = resolveAnimationPlayback(inspection, { tagName: name ?? undefined });
          return { name: name ?? "default", loop: playback.loopsContinuously, frameNumbers: playback.frameNumbers };
        });
        const layout = layOutSheet(inspection, args);
        const pngPath = validateExportPngPath(path.join(outputDirectory, `${baseName}_spritesheet.png`), args.overwrite, roots, true, projectRoot);
        const godotPath = validateSaveAsPath(path.join(outputDirectory, `${baseName}.tres`), args.overwrite, [".tres"], roots, true, projectRoot);
        const metadataPath = validateSaveAsPath(path.join(outputDirectory, `${baseName}.engine.json`), args.overwrite, [".json"], roots, true, projectRoot);
        let atlas: Atlas | undefined;
        /** From the sheet that was just written, so that the atlas is about those pixels. */
        const describe = (png: string): Atlas => {
          if (atlas) return atlas;
          const image = decodePngBufferSync(fs.readFileSync(png));
          const built = buildAtlas({
            id: args.id ?? baseName, delivery, file: path.basename(pngPath), image, scale: args.scale, layout,
            durationsMs: inspection.frames.map(({ durationMs }) => durationMs), anchors, events: args.events, animations,
            readName: profile ? (name) => readTagName(profile, name) ?? { action: name, direction: null } : undefined,
          });
          const problems = atlasProblems(built, image);
          if (problems.length) throw new Error(`The atlas would be wrong, so nothing was written: ${problems.slice(0, 5).join(" ")}`);
          return atlas = built;
        };
        const texturePath = args.godotTexturePath ?? `res://${path.basename(pngPath)}`;
        const [exported] = await exportFromEditor(dispatcher, [{ command: "export_sprite_sheet", target: { path: pngPath, overwrite: args.overwrite }, timeoutMs: 60_000, params: {
          frameNumbers: inspection.frames.map((frame) => frame.frameNumber),
          layout: "grid",
          columns: layout.columns,
          spacing: args.spacing,
          scale: args.scale,
        } }], [
          { target: { path: godotPath, overwrite: args.overwrite }, text: ([png]) => godotSpriteFrames(describe(png), texturePath) },
          { target: { path: metadataPath, overwrite: args.overwrite }, text: ([png]) => writeAtlas(describe(png)) },
        ]);
        // Only the names: what the piece is about is not known here.
        const outsideProfile = profile ? checkAgainstProfile({ ...profile, factions: undefined, types: undefined, categories: undefined }, { assetId: args.id, subject: {}, width: inspection.width, height: inspection.height, frames: [], tags: [], anchors, events: args.events }).map(describeDeviation) : [];
        return { content: [{ type: "text", text: JSON.stringify({ success: true, ...(outsideProfile.length ? { outsideProfile } : {}), ...delivery, pngPath, godotPath, metadataPath, frames: inspection.frames.length, columns: layout.columns, tags: inspection.tags.map((tag) => tag.name), anchors: anchors.map(({ name }) => name), events: args.events, bridgeResult: exported }, null, 2) }] };
      } catch (error) {
        return approvalFailure(error);
      }
    }
  );
}
