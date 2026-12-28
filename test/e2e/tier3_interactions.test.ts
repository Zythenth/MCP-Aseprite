/**
 * Tier 3: Cross-Feature Interactions Test Suite.
 * Validates pairwise and multi-feature combinatorial capabilities:
 *
 * 1. Layers + Slices: Multi-layer composite, 9-patch slice bounds, layer reordering.
 * 2. Slices + Engine Export: Sliced sprite sheet exported with Godot SpriteFrames (.tres) and Unity metadata (.meta).
 * 3. Palettes + Color Replacement + Dithering: Palette modifications, global color replacement, Bayer ordered dithering.
 * 4. Frames / Tags + Cels + Onion Skinning: Cel linking, tag ranges, tinted onion skin preview generation.
 * 5. Live Painting + Checkpoints + Rollback: Staged live painting, review checkpoints, atomic stage undo and checkpoint diffing.
 * 6. Tilemaps + Tilesets + Layer Operations: Tileset creation, tile painting, tilemap layer in hierarchy, flip flags.
 * 7. Directional Actions + Timeline + Mirroring + QA: Directional timeline generation, mirrorability assessment, East-to-West mirroring, directional QA.
 * 8. Batch Animation Edits + Pixel Motion Tweens + Smears: Atomic batch operations, in-between cluster tweens, directional smears.
 * 9. Path Containment Security + File Operations: Traversal rejection, no-clobber overwrite protection, allowed root enforcement.
 * 10. Animation Workflow Gates + Review Checkpoints + Lint Waivers + Human Approval: Audited workflow lifecycle, lint waivers, approval gate.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { BridgeState } from "../../src/bridge/state.js";
import { BridgeWebSocketServer } from "../../src/bridge/wsServer.js";
import { startMockBridge, stopMockBridge, type MockBridgeInstance } from "../../src/mock/index.js";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { encodeRgbaToPngBuffer } from "../../src/image/png.js";
import { whenAsked } from "../harness/person.js";

function text(result: any): any {
  if (!result || !result.content) return undefined;
  const entry = [...result.content].reverse().find((c: any) => c.type === "text");
  if (!entry) return undefined;
  try {
    return JSON.parse(entry.text);
  } catch {
    return entry.text;
  }
}

function hasImage(result: any): boolean {
  return Boolean(result?.content?.some((c: any) => c.type === "image" && c.data));
}

describe("Tier 3: Cross-Feature Interactions", () => {
  let dispatcher: CommandDispatcher;
  let state: BridgeState;
  let wsServer: BridgeWebSocketServer;
  let mockBridge: MockBridgeInstance | null = null;
  let client: Client;
  let server: ReturnType<typeof createMcpServer>;
  let tempDir: string;
  let prevAllowed: string | undefined;
  let prevProjectRoot: string | undefined;

  beforeEach(async () => {
    prevAllowed = process.env.ASEPRITE_ALLOWED_PATHS;
    prevProjectRoot = process.env.ASEPRITE_PROJECT_ROOT;
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "aseprite-tier3-"));
    process.env.ASEPRITE_ALLOWED_PATHS = tempDir;
    process.env.ASEPRITE_PROJECT_ROOT = tempDir;

    dispatcher = new CommandDispatcher();
    state = new BridgeState();
    dispatcher.on("bridge_event", ({ event, data }) => state.handleBridgeEvent(event, data));

    wsServer = new BridgeWebSocketServer(dispatcher, state, { host: "127.0.0.1", port: 0 });
    await wsServer.start();

    mockBridge = await startMockBridge({ host: "127.0.0.1", port: wsServer.getPort() });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    server = createMcpServer(dispatcher, state);
    await server.connect(serverTransport);

    client = new Client({ name: "tier3-test-client", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);

    // Initialize clean working sprite 16x16
    await client.callTool({ name: "new_sprite", arguments: { width: 16, height: 16 } });
  });

  afterEach(async () => {
    await client.close();
    await server.close();
    if (mockBridge) await mockBridge.stop();
    await stopMockBridge();
    await wsServer.close();

    if (prevAllowed === undefined) delete process.env.ASEPRITE_ALLOWED_PATHS;
    else process.env.ASEPRITE_ALLOWED_PATHS = prevAllowed;
    if (prevProjectRoot === undefined) delete process.env.ASEPRITE_PROJECT_ROOT;
    else process.env.ASEPRITE_PROJECT_ROOT = prevProjectRoot;

    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  // ===========================================================================
  // Interaction 1: Layers + Slices
  // ===========================================================================
  it("Interaction 1: Layers + Slices - manages 9-patch slices on composite layers through layer reordering", async () => {
    // 1. Create Background and Character layers
    await client.callTool({ name: "create_layer", arguments: { name: "Background" } });
    await client.callTool({ name: "create_layer", arguments: { name: "Character" } });

    // 2. Paint on both layers
    await client.callTool({
      name: "draw_rectangle",
      arguments: { layerName: "Background", x: 0, y: 0, width: 16, height: 16, color: "#222222FF", filled: true },
    });
    await client.callTool({
      name: "set_pixels",
      arguments: { layerName: "Character", pixels: [{ x: 8, y: 8, color: "#FF0000FF" }, { x: 8, y: 9, color: "#FF0000FF" }] },
    });

    // 3. Create slice over character bounding area with 9-patch center and pivot
    const sliceRes: any = await client.callTool({
      name: "create_slice",
      arguments: {
        name: "char_hitbox",
        bounds: { x: 6, y: 6, width: 6, height: 6 },
        center: { x: 1, y: 1, width: 4, height: 4 },
        pivot: { x: 2, y: 3 },
        data: "player_collision_v1",
      },
    });
    expect(sliceRes.isError).toBeFalsy();

    // 4. Verify slice details
    const getSlice: any = await client.callTool({ name: "get_slice", arguments: { name: "char_hitbox" } });
    const sliceData = text(getSlice);
    expect(sliceData.slice.name).toBe("char_hitbox");
    expect(sliceData.slice.bounds).toEqual({ x: 6, y: 6, width: 6, height: 6 });
    expect(sliceData.slice.pivot).toEqual({ x: 2, y: 3 });

    // 5. Reorder layers: move Character layer to bottom stack index
    const moveRes: any = await client.callTool({ name: "move_layer", arguments: { name: "Character", targetIndex: 1 } });
    expect(moveRes.isError).toBeFalsy();

    // 6. Slice remains unchanged and active
    const slicesList: any = await client.callTool({ name: "list_slices", arguments: {} });
    const listData = text(slicesList);
    const found = listData.slices.find((s: any) => s.name === "char_hitbox");
    expect(found).toBeDefined();
    expect(found.bounds.width).toBe(6);

    // 7. Select active layer via select_layer tool
    const selRes: any = await client.callTool({ name: "select_layer", arguments: { name: "Character" } });
    expect(selRes.isError).toBeFalsy();
    const selData = text(selRes);
    expect(selData.activeLayer).toBe("Character");
  });

  // ===========================================================================
  // Interaction 2: Slices + Engine Export (Godot / Unity)
  // ===========================================================================
  it("Interaction 2: Slices + Engine Export - preserves slice pivot and tags across Godot and Unity export", async () => {
    // 1. Create 2 animation frames and tag "idle"
    await client.callTool({ name: "create_frame", arguments: { duration: 150 } });
    await client.callTool({ name: "create_tag", arguments: { name: "idle", fromFrame: 1, toFrame: 2 } });

    // Paint distinctive pixels
    await client.callTool({ name: "set_pixel", arguments: { frameNumber: 1, x: 2, y: 2, color: "#FF00FFFF" } });
    await client.callTool({ name: "set_pixel", arguments: { frameNumber: 2, x: 2, y: 3, color: "#FF00FFFF" } });

    // 2. Create slice with pivot point
    await client.callTool({
      name: "create_slice",
      arguments: {
        name: "origin_pivot",
        bounds: { x: 0, y: 0, width: 16, height: 16 },
        pivot: { x: 8, y: 15 },
      },
    });

    // 3. Export engine assets into temp directory
    const exportRes: any = await client.callTool({
      name: "export_engine_assets",
      arguments: {
        outputDirectory: tempDir,
        baseName: "hero_export",
        anchors: ["origin_pivot"],
      },
    });
    expect(exportRes.isError).toBeFalsy();
    const exportData = text(exportRes);
    expect(exportData.success).toBe(true);
    expect(exportData.godotPath).toBeDefined();
    expect(exportData.pngPath).toBeDefined();

    // 4. Verify Godot SpriteFrames file has the tag, and the atlas has the anchor
    const files = await fs.readdir(tempDir);
    expect(files.some((f) => f.endsWith(".tres"))).toBe(true);
    const tresFile = files.find((f) => f.endsWith(".tres"))!;
    const tresContent = await fs.readFile(path.join(tempDir, tresFile), "utf-8");
    expect(tresContent).toContain("hero_export");
    expect(tresContent).toContain("idle");
    expect(JSON.parse(await fs.readFile(path.join(tempDir, "hero_export.engine.json"), "utf-8")).frames[0].anchors).toEqual({ origin_pivot: { x: 8, y: 15 } });
  });

  // ===========================================================================
  // Interaction 3: Palettes + Color Replacement + Ordered Dithering
  // ===========================================================================
  it("Interaction 3: Palettes + Replace Color + Dithering - applies palette updates, color shifts and ordered dithering", async () => {
    // 1. Set palette color at index 10 to #FF5500FF
    const palRes: any = await client.callTool({
      name: "set_palette_color",
      arguments: { index: 10, color: "#FF5500FF" },
    });
    expect(palRes.isError).toBeFalsy();

    // 2. Draw solid block using that color
    await client.callTool({
      name: "draw_rectangle",
      arguments: { x: 0, y: 0, width: 8, height: 8, color: "#FF5500FF", filled: true },
    });

    // 3. Replace color from #FF5500FF to #00AAFFFF across cel
    const replaceRes: any = await client.callTool({
      name: "replace_color",
      arguments: { fromColor: "#FF5500FF", toColor: "#00AAFFFF" },
    });
    expect(replaceRes.isError).toBeFalsy();

    // 4. Apply ordered Bayer dithering between #00AAFFFF and #FFFFFFCC
    const ditherRes: any = await client.callTool({
      name: "apply_ordered_dither",
      arguments: {
        colorA: "#00AAFFFF",
        colorB: "#FFFFFFCC",
        matrixSize: 2,
        region: { x: 0, y: 0, width: 4, height: 4 },
      },
    });
    expect(ditherRes.isError).toBeFalsy();

    // 5. Query pixel grid to confirm dithered pixels exist
    const gridRes: any = await client.callTool({ name: "get_pixel_grid", arguments: { format: "hex" } });
    const grid = text(gridRes);
    const subRegionColors = new Set<string>();
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        subRegionColors.add(grid.pixels?.[y]?.[x] || grid.grid?.[y]?.[x]);
      }
    }
    // Dithering must produce multiple distinct colors in the 4x4 patch
    expect(subRegionColors.size).toBeGreaterThanOrEqual(2);

    // 6. Analyze rendered palette distribution
    const palAnalysisRes: any = await client.callTool({
      name: "analyze_palette",
      arguments: { frameNumber: 1, nearDuplicateThreshold: 3 },
    });
    expect(palAnalysisRes.isError).toBeFalsy();
    const palData = text(palAnalysisRes);
    expect(typeof palData.colorCount).toBe("number");
    expect(Array.isArray(palData.colors)).toBe(true);

    // 7. Find nearest perceptual palette color using CIEDE2000
    const findColorRes: any = await client.callTool({
      name: "find_perceptual_palette_color",
      arguments: { color: "#FF5500FF", includeTransparent: false },
    });
    expect(findColorRes.isError).toBeFalsy();
    const colorData = text(findColorRes);
    expect(colorData.match.hex).toBeDefined();
    expect(typeof colorData.match.deltaE).toBe("number");
  });

  // ===========================================================================
  // Interaction 4: Frames / Tags + Cels + Onion Skinning
  // ===========================================================================
  it("Interaction 4: Frames / Tags + Cels + Onion Skinning - manages linked cels across tagged frames and renders onion skins", async () => {
    // 1. Create 3 frames total with 100ms duration
    await client.callTool({ name: "create_frame", arguments: { duration: 100 } });
    await client.callTool({ name: "create_frame", arguments: { duration: 100 } });
    await client.callTool({ name: "create_tag", arguments: { name: "run", fromFrame: 1, toFrame: 3 } });

    // 2. Add an overlay layer
    await client.callTool({ name: "create_layer", arguments: { name: "Overlay" } });

    // 3. Paint on frame 1 and link cel to frame 3
    await client.callTool({ name: "set_pixel", arguments: { layerName: "Overlay", frameNumber: 1, x: 5, y: 5, color: "#FFAA00FF" } });
    const linkRes: any = await client.callTool({
      name: "link_cel",
      arguments: { sourceLayerName: "Overlay", targetLayerName: "Overlay", sourceFrame: 1, targetFrame: 3 },
    });
    expect(linkRes.isError).toBeFalsy();

    // 4. Verify frame 3 cel shares data with frame 1
    const cel3: any = await client.callTool({ name: "get_cel", arguments: { layerName: "Overlay", frameNumber: 3 } });
    const cel3Data = text(cel3);
    expect(cel3Data.cel?.linkedFrames ?? cel3Data.linkedFrames).toBeDefined();

    // 5. Paint unique pixel on frame 2
    await client.callTool({ name: "set_pixel", arguments: { layerName: "Overlay", frameNumber: 2, x: 8, y: 8, color: "#00FFAAFF" } });

    // 6. Request onion skin for frame 2 with previous & next tints
    const onionRes: any = await client.callTool({
      name: "get_onion_skin",
      arguments: {
        frameNumber: 2,
        before: 1,
        after: 1,
      },
    });
    expect(onionRes.isError).toBeFalsy();
    expect(hasImage(onionRes)).toBe(true);

    // 7. Compare frames between frame 1 and frame 2
    const cmpRes: any = await client.callTool({
      name: "compare_frames",
      arguments: { frameA: 1, frameB: 2, threshold: 0, scale: 2 },
    });
    expect(cmpRes.isError).toBeFalsy();
    expect(hasImage(cmpRes)).toBe(true);
    const cmpData = text(cmpRes);
    expect(cmpData.frameA).toBe(1);
    expect(cmpData.frameB).toBe(2);
    expect(typeof cmpData.changedPixels).toBe("number");
  });

  // ===========================================================================
  // Interaction 5: Live Painting + Checkpoints + Rollback
  // ===========================================================================
  it("Interaction 5: Live Painting + Checkpoints + Rollback - checkpoints visual state and undoes live painting stage", async () => {
    // 1. Create baseline checkpoint before live painting
    const cpBefore: any = await client.callTool({
      name: "create_review_checkpoint",
      arguments: { label: "Baseline_Empty" },
    });
    expect(cpBefore.isError).toBeFalsy();

    // 2. Start live painting session
    const startRes: any = await client.callTool({
      name: "start_live_painting",
      arguments: { title: "Character Sketch", speed: "fast", stages: ["sketch", "line"] },
    });
    expect(startRes.isError).toBeFalsy();

    // Query live painting status
    const statusRes: any = await client.callTool({ name: "get_live_painting_status", arguments: {} });
    expect(statusRes.isError).toBeFalsy();
    const statusData = text(statusRes);
    expect(statusData.active).toBe(true);
    expect(statusData.livePainting.speed).toBe("fast");

    // Change live painting speed
    const speedRes: any = await client.callTool({ name: "set_live_painting_speed", arguments: { speed: "slow" } });
    expect(speedRes.isError).toBeFalsy();
    const speedData = text(speedRes);
    expect(speedData.livePainting.speed).toBe("slow");
    expect(speedData.livePainting.recommendedDelayMs).toBe(900);

    // 3. Mutate stage 1
    await client.callTool({ name: "begin_live_painting_stage", arguments: { stage: "sketch", description: "Rough sketch" } });
    await client.callTool({ name: "draw_line", arguments: { x1: 2, y1: 2, x2: 14, y2: 2, color: "#FFFFFFFF" } });
    await client.callTool({ name: "complete_live_painting_stage", arguments: {} });

    // List live painting snapshots and fetch single snapshot
    const listSnapshotsRes: any = await client.callTool({ name: "list_live_painting_snapshots", arguments: {} });
    expect(listSnapshotsRes.isError).toBeFalsy();
    const listSnapData = text(listSnapshotsRes);
    expect(Array.isArray(listSnapData.snapshots)).toBe(true);
    expect(listSnapData.snapshots.length).toBeGreaterThanOrEqual(2);

    const snapId = listSnapData.snapshots[0].id;
    const getSnapRes: any = await client.callTool({
      name: "get_live_painting_snapshot",
      arguments: { snapshotId: snapId },
    });
    expect(getSnapRes.isError).toBeFalsy();
    expect(hasImage(getSnapRes)).toBe(true);
    const snapData = text(getSnapRes);
    expect(snapData.id).toBe(snapId);

    // 4. Create checkpoint of drawn line
    const cpLine: any = await client.callTool({
      name: "create_review_checkpoint",
      arguments: { label: "Checkpoint_Line" },
    });
    expect(cpLine.isError).toBeFalsy();
    const cpLineData = text(cpLine);

    // 5. Compare line checkpoint with current canvas
    const compareRes: any = await client.callTool({
      name: "compare_review_checkpoint",
      arguments: { checkpointId: cpLineData.id },
    });
    expect(compareRes.isError).toBeFalsy();
    const diffData = text(compareRes);
    expect(diffData.changedPixels !== undefined).toBe(true);

    // List review checkpoints
    const listCpRes: any = await client.callTool({ name: "list_review_checkpoints", arguments: {} });
    expect(listCpRes.isError).toBeFalsy();
    const listCpData = text(listCpRes);
    expect(Array.isArray(listCpData.checkpoints)).toBe(true);
    expect(listCpData.checkpoints.length).toBeGreaterThanOrEqual(2);

    // Delete review checkpoint
    const delCpRes: any = await client.callTool({
      name: "delete_review_checkpoint",
      arguments: { checkpointId: cpLineData.id, confirm: true },
    });
    expect(delCpRes.isError).toBeFalsy();
    expect(text(delCpRes).success).toBe(true);

    // 6. Undo the live painting stage
    const undoStageRes: any = await client.callTool({ name: "undo_live_painting_stage", arguments: { confirm: true } });
    expect(undoStageRes.isError).toBeFalsy();

    // 7. Finish/cancel live painting
    await client.callTool({ name: "cancel_live_painting", arguments: { confirm: true } });
  });

  // ===========================================================================
  // Interaction 6: Tilemaps + Tilesets + Layer Operations
  // ===========================================================================
  it("Interaction 6: Tilemaps + Tilesets + Layer Groups - paints tiles, creates tilemap layer and reads cel references", async () => {
    // 1. Create 8x8 tileset with 4 tiles
    const tilesetRes: any = await client.callTool({
      name: "create_tileset",
      arguments: { name: "TerrainTiles", tileWidth: 8, tileHeight: 8, tileCount: 4, baseIndex: 1 },
    });
    expect(tilesetRes.isError).toBeFalsy();

    // List tilesets
    const listTsRes: any = await client.callTool({ name: "list_tilesets", arguments: {} });
    expect(listTsRes.isError).toBeFalsy();
    const listTsData = text(listTsRes);
    expect(Array.isArray(listTsData.tilesets)).toBe(true);
    expect(listTsData.tilesets.length).toBeGreaterThanOrEqual(1);
    expect(listTsData.tilesets[0].name).toBe("TerrainTiles");

    // 2. Paint pixels on tile 1
    const paintTileRes: any = await client.callTool({
      name: "set_tile_pixels",
      arguments: {
        tilesetIndex: 0,
        tileIndex: 1,
        pixels: [
          { x: 0, y: 0, color: "#33AA33FF" },
          { x: 1, y: 0, color: "#33AA33FF" },
          { x: 0, y: 1, color: "#228822FF" },
          { x: 1, y: 1, color: "#228822FF" },
        ],
      },
    });
    expect(paintTileRes.isError).toBeFalsy();

    // 3. Create tilemap layer linked to tileset 0
    const tmLayerRes: any = await client.callTool({
      name: "create_tilemap_layer",
      arguments: { name: "WorldMap", tilesetIndex: 0 },
    });
    expect(tmLayerRes.isError).toBeFalsy();

    // 4. Place tiles with flip flags
    const setTilesRes: any = await client.callTool({
      name: "set_tiles",
      arguments: {
        layerName: "WorldMap",
        tiles: [
          { x: 0, y: 0, tileIndex: 1, xFlip: false, yFlip: false },
          { x: 1, y: 0, tileIndex: 1, xFlip: true, yFlip: false },
        ],
      },
    });
    expect(setTilesRes.isError).toBeFalsy();

    // 5. Read back tilemap structure without expanding to pixels
    const tmDataRes: any = await client.callTool({
      name: "get_tilemap",
      arguments: { layerName: "WorldMap" },
    });
    expect(tmDataRes.isError).toBeFalsy();
    const tmData = text(tmDataRes);
    expect(tmData.tiles || tmData.entries || tmData.values).toBeDefined();

    // 6. Move tilemap into group
    await client.callTool({ name: "create_group", arguments: { name: "Environment" } });
    const moveRes: any = await client.callTool({
      name: "move_layer_to_group",
      arguments: { name: "WorldMap", parentGroup: "Environment" },
    });
    expect(moveRes.isError).toBeFalsy();
  });

  // ===========================================================================
  // Interaction 7: Directional Actions + Timeline + Mirroring + QA Analysis
  // ===========================================================================
  it("Interaction 7: Directional Actions + Timeline + Mirroring + QA - builds 4-dir timeline, mirrors and audits QA", async () => {
    // 1. Paint distinct directional feature on frame 1
    await client.callTool({ name: "set_pixels", arguments: { frameNumber: 1, pixels: [{ x: 4, y: 4, color: "#FF8800FF" }, { x: 5, y: 4, color: "#FF8800FF" }] } });

    // Plan directional animation
    const planRes: any = await client.callTool({
      name: "plan_directional_animation",
      arguments: {
        action: "walk",
        directions: 4,
        frames: 4,
        fps: 8,
        stridePx: 2,
        style: "compact",
        tagPrefix: "char_walk",
      },
    });
    expect(planRes.isError).toBeFalsy();
    const planData = text(planRes);
    expect(planData.plan.tags).toHaveLength(4);
    expect(planData.plan.poseSequence).toContain("left contact");

    // 2. Create directional timeline for action 'walk', 4 directions, 4 frames each
    const createRes: any = await client.callTool({
      name: "create_directional_animation_timeline",
      arguments: {
        action: "walk",
        directions: 4,
        frames: 4,
        fps: 8,
        stridePx: 2,
        style: "compact",
        tagPrefix: "char_walk",
        sourceFrame: 1,
      },
    });
    expect(createRes.isError).toBeFalsy();
    const createData = text(createRes);
    expect(createData.createdTags).toHaveLength(4);

    // 3. Assess mirrorability between East and West
    const mirrorAssess: any = await client.callTool({
      name: "assess_directional_mirroring",
      arguments: {
        hasHandedWeapon: false,
        hasReadableText: false,
        hasAsymmetricScars: false,
        hasAsymmetricLighting: false,
        hasAsymmetricEquipment: false,
        declaredNonMirrorable: false,
      },
    });
    expect(mirrorAssess.isError).toBeFalsy();
    const assessData = text(mirrorAssess);
    expect(assessData.decision.mirrorable).toBe(true);

    // 4. Mirror East tag to create West mirrored tag
    const mirrorRes: any = await client.callTool({
      name: "mirror_directional_animation",
      arguments: {
        sourceTagName: "char_walk_e",
        targetTagName: "char_walk_w_mirrored",
        confirm: true,
      },
    });
    expect(mirrorRes.isError).toBeFalsy();

    // 5. Run directional QA analysis across all directions
    const qaRes: any = await client.callTool({
      name: "analyze_directional_animation",
      arguments: {
        action: "walk",
        directions: 4,
        frames: 4,
        fps: 8,
        stridePx: 2,
        style: "compact",
        tagPrefix: "char_walk",
      },
    });
    expect(qaRes.isError).toBeFalsy();
    const qaData = text(qaRes);
    expect(qaData.success).toBe(true);
  });

  // ===========================================================================
  // Interaction 8: Batch Animation Edits + Pixel Motion Tweens + Smear Frames
  // ===========================================================================
  it("Interaction 8: Batch Animation Edits + Tweens + Smears - generates in-between clusters and motion vector smears", async () => {
    // 1. Paint cluster on Frame 1
    await client.callTool({
      name: "set_pixels",
      arguments: { frameNumber: 1, pixels: [{ x: 1, y: 1, color: "#FF0055FF" }, { x: 2, y: 1, color: "#FF0055FF" }] },
    });

    // 2. Create frame 2 and paint target cluster at (9, 1)
    await client.callTool({ name: "create_frame", arguments: { afterFrame: 1 } });
    await client.callTool({
      name: "set_pixels",
      arguments: { frameNumber: 2, pixels: [{ x: 9, y: 1, color: "#FF0055FF" }, { x: 10, y: 1, color: "#FF0055FF" }] },
    });

    // 3. Create pixel art in-between tween frame
    const tweenRes: any = await client.callTool({
      name: "create_pixel_art_tween",
      arguments: { fromFrame: 1, toFrame: 2, inBetweenFrames: 1, easing: "linear" },
    });
    expect(tweenRes.isError).toBeFalsy();
    const tweenData = text(tweenRes);
    expect(tweenData.targetFrameAfterInsertion).toBe(3);

    // 4. Create directional smear between keyframe 1 and newly inserted tween frame
    const smearRes: any = await client.callTool({
      name: "create_smear_frame",
      arguments: { fromFrame: 1, toFrame: 2, stretch: 3 },
    });
    expect(smearRes.isError).toBeFalsy();
    const smearData = text(smearRes);
    expect(smearData.keyframesPreserved).toBe(true);

    // 5. Total frames in timeline expanded cleanly
    const framesRes: any = await client.callTool({ name: "list_frames", arguments: {} });
    const framesData = text(framesRes);
    expect(framesData.totalFrames || framesData.frames?.length).toBeGreaterThanOrEqual(4);
  });

  // ===========================================================================
  // Interaction 9: Path Containment Security + File Operations
  // ===========================================================================
  it("Interaction 9: Path Containment Security + File Operations - rejects path traversal and enforces no-clobber rules", async () => {
    // 1. Directory traversal attempt must fail
    const traversalPath = path.join(tempDir, "..", "escape_attempt.png");
    const traversalRes: any = await client.callTool({
      name: "export_png",
      arguments: { outputPath: traversalPath },
    });
    expect(traversalRes.isError).toBe(true);

    // 2. Valid path inside allowed root succeeds
    const validPng = path.join(tempDir, "character_frame.png");
    const saveRes: any = await client.callTool({
      name: "export_png",
      arguments: { outputPath: validPng },
    });
    expect(saveRes.isError).toBeFalsy();

    // 3. Attempting to export to existing path without overwrite must fail (no-clobber)
    const overwriteFail: any = await client.callTool({
      name: "export_png",
      arguments: { outputPath: validPng, overwrite: false },
    });
    expect(overwriteFail.isError).toBe(true);

    // 4. Export with overwrite = true succeeds
    const overwriteOk: any = await client.callTool({
      name: "export_png",
      arguments: { outputPath: validPng, overwrite: true },
    });
    expect(overwriteOk.isError).toBeFalsy();
  });

  // ===========================================================================
  // Interaction 10: Animation Workflow Gates + Checkpoints + Lint Waivers + Approval
  // ===========================================================================
  it("Interaction 10: Animation Workflow Gates + Checkpoints + Lint Waivers + Approval - runs audited lifecycle", async () => {
    // 0. Save project so document has an active filename inside tempDir and create frame 2
    const projectPath = path.join(tempDir, "hero_slash.aseprite");
    await client.callTool({ name: "save_project", arguments: { filePath: projectPath } });
    await client.callTool({ name: "create_frame", arguments: { duration: 100 } });
    await client.callTool({ name: "aseprite_status", arguments: {} });

    // Create and load reference image
    const refImagePath = path.join(tempDir, "hero_ref.png");
    const refRgba = Uint8Array.from([
      255, 0, 0, 255,
      0, 0, 0, 0,
    ]);
    await fs.writeFile(refImagePath, encodeRgbaToPngBuffer(refRgba, 2, 1));
    const loadedRefRes: any = await client.callTool({ name: "load_reference_image", arguments: { filePath: refImagePath } });
    expect(loadedRefRes.isError).toBeFalsy();
    const loaded = text(loadedRefRes);

    // 1. Create animation workflow session
    const wfRes: any = await client.callTool({
      name: "create_animation_workflow",
      arguments: {
        name: "hero_slash",
        authorId: "author_01",
        targetSelection: { frameRange: { from: 1, to: 2 } },
        strictCompletionRequired: false,
      },
    });
    expect(wfRes.isError).toBeFalsy();

    // 2. Record character design reference analysis
    const refRes: any = await client.callTool({
      name: "record_reference_analysis",
      arguments: {
        referenceIdOuPath: loaded.filePath,
        hash: loaded.hash,
        dimensions: { width: loaded.width, height: loaded.height },
        transparency: loaded.transparency,
        observedPalette: loaded.observedPalette,
        silhouette: "medium athletic swordfighter",
        proportions: "3-head chibi warrior",
        anatomy: "standard bipedal",
        accessories: "winged helmet and broadsword",
        rigidParts: "helmet, blade",
        flexibleParts: "scarf",
        joints: "shoulders, elbows, knees",
        materials: "metallic sword and leather boots",
        emissiveRegions: "none",
        lightDirection: "top-left keylight",
        outline: "dark outline",
        deformableRegions: "scarf, tunic",
        stableRegions: "helmet, sword",
        allowedColors: ["#FF0000FF", "#00000000"],
        newColorsJustification: "No new colors",
      },
    });
    expect(refRes.isError).toBeFalsy();

    // 3. Add explicit lint waiver for styling choice
    const waiverRes: any = await client.callTool({
      name: "add_lint_waiver",
      arguments: {
        rule: "orphan_pixel",
        frameNumber: 1,
        reason: "Intentional sword sparkle highlight on leading edge",
      },
    });
    expect(waiverRes.isError).toBeFalsy();

    // 4. List lint waivers to verify active record
    const waiversList: any = await client.callTool({ name: "list_lint_waivers", arguments: {} });
    const waiversData = text(waiversList);
    expect(waiversData.waivers).toHaveLength(1);
    expect(waiversData.waivers[0].rule).toBe("orphan_pixel");

    // Delete lint waiver via delete_lint_waiver tool
    const delWaiverRes: any = await client.callTool({
      name: "delete_lint_waiver",
      arguments: { waiverId: waiversData.waivers[0].id, confirm: true },
    });
    expect(delWaiverRes.isError).toBeFalsy();
    expect(text(delWaiverRes).success).toBe(true);

    // 5. Request native human approval
    const [approvalRes]: any[] = await Promise.all([client.callTool({
      name: "request_human_approval",
      arguments: { summary: "Approve sword sparkle design choice", frameNumber: 1 },
    }), whenAsked(mockBridge.engine, "approved")]);
    expect(approvalRes.isError).toBeFalsy();
    const approvalData = text(approvalRes);
    expect(approvalData.decision).toBe("approved");

    // 6. Query workflow state confirming progress
    const getWf: any = await client.callTool({ name: "get_animation_workflow", arguments: {} });
    expect(getWf.isError).toBeFalsy();
    const wfData = text(getWf);
    expect(wfData.name || wfData.workflow?.name || wfData.active || wfData.workflowId).toBeDefined();

    // 7. Render animation preview to register preview for targetSelection (frames 1..2)
    const prevRes: any = await client.callTool({
      name: "render_animation_preview",
      arguments: { fromFrame: 1, toFrame: 2 },
    });
    expect(prevRes.isError).toBeFalsy();
    const prevData = text(prevRes);
    expect(prevData.previewId).toBeDefined();

    // 8. Submit animation QA with structured finding
    const qaRes: any = await client.callTool({
      name: "submit_animation_qa",
      arguments: {
        reviewerId: "qa_expert",
        authorId: "author_01",
        independenceConfirmed: true,
        previewId: prevData.previewId,
        revision: prevData.revision,
        result: "aprovado_com_ressalvas",
        feedback: "Slight foot displacement",
        findings: [{
          id: "finding_slip_01",
          category: "timing",
          severity: "medium",
          frameOrRange: 1,
          description: "1px foot displacement",
          evidence: "Foot shifts at frame 1",
          suggestion: "Lock foot X coordinate",
        }],
      },
    });
    expect(qaRes.isError).toBeFalsy();

    // 9. Resolve animation finding via resolve_animation_finding tool
    const resolveRes: any = await client.callTool({
      name: "resolve_animation_finding",
      arguments: {
        findingId: "finding_slip_01",
        status: "resolved",
        reason: "Adjusted foot cel position to lock baseline coordinate",
      },
    });
    expect(resolveRes.isError).toBeFalsy();
    const resolveData = text(resolveRes);
    expect(resolveData.success).toBe(true);
    expect(resolveData.status).toBe("resolved");
  });
});
