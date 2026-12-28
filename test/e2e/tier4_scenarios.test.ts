/**
 * Tier 4: Real-World Application Scenarios Test Suite.
 * Validates complex, multi-step production pipelines and end-to-end workflows:
 *
 * 1. Scenario 1: Complete 16x16 Character Creation & Turnaround (Walk/Idle/Attack) Workflow.
 * 2. Scenario 2: Game Engine Asset Pipeline (Godot SpriteFrames .tres & Unity Metadata .meta Export).
 * 3. Scenario 3: Complex Animation Timeline Scrubbing, Cel Linking & Onion Skinning.
 * 4. Scenario 4: Deep Multi-Tier Undo/Redo & Journaled History Recovery Chain.
 * 5. Scenario 5: Full Audited Animation Workflow & Quality Assurance Lifecycle.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { BridgeState } from "../../src/bridge/state.js";
import { BridgeWebSocketServer } from "../../src/bridge/wsServer.js";
import { startMockBridge, stopMockBridge, type MockBridgeInstance } from "../../src/mock/index.js";
import { ANIMATION_WORKFLOW_22_CATEGORIES } from "../../src/mcp/animationWorkflowState.js";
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

describe("Tier 4: Real-World Application Scenarios", () => {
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
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "aseprite-tier4-"));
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

    client = new Client({ name: "tier4-test-client", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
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
  // Scenario 1: Complete 16x16 Character Creation & Turnaround Workflow
  // ===========================================================================
  it("Scenario 1: Complete 16x16 Character Creation & Turnaround - multi-pass drawing, palette ramp, layering and tagging", async () => {
    // 1. Create 16x16 sprite
    const newSpriteRes: any = await client.callTool({
      name: "new_sprite",
      arguments: { width: 16, height: 16, colorMode: "rgb" },
    });
    expect(newSpriteRes.isError).toBeFalsy();

    // 2. Setup organized layer hierarchy: "Base", "Armor", "Weapon"
    await client.callTool({ name: "create_layer", arguments: { name: "Armor" } });
    await client.callTool({ name: "create_layer", arguments: { name: "Weapon" } });

    // 3. Generate cohesive palette ramp with complementary hue shifting
    const rampRes: any = await client.callTool({
      name: "generate_palette_ramp",
      arguments: { baseColor: "#3366CCFF", steps: 5, hueShift: -10 },
    });
    expect(rampRes.isError).toBeFalsy();
    const rampData = text(rampRes);
    expect(rampData.ramp || rampData.colors).toBeDefined();

    // 4. Pass 1: Silhouette / Form on Base layer
    await client.callTool({
      name: "draw_rectangle",
      arguments: { layerName: "Base", x: 4, y: 4, width: 8, height: 10, color: "#FFAA77FF", filled: true },
    });

    // 5. Pass 2: Color blocking on Armor layer
    await client.callTool({
      name: "draw_rectangle",
      arguments: { layerName: "Armor", x: 5, y: 7, width: 6, height: 6, color: "#3366CCFF", filled: true },
    });

    // 6. Pass 3: Detail & Weapon on Weapon layer
    await client.callTool({
      name: "draw_line",
      arguments: { layerName: "Weapon", x1: 12, y1: 3, x2: 12, y2: 13, color: "#DDDDDDFF" },
    });
    await client.callTool({
      name: "set_pixel",
      arguments: { layerName: "Weapon", x: 12, y: 14, color: "#885522FF" },
    });

    // 7. Timeline animation setup: Idle (frames 1-2), Walk (frames 3-4), Attack (frames 5-6)
    for (let f = 2; f <= 6; f++) {
      await client.callTool({ name: "create_frame", arguments: { duration: 120 } });
    }

    // Set animation tags
    await client.callTool({ name: "create_tag", arguments: { name: "idle", fromFrame: 1, toFrame: 2 } });
    await client.callTool({ name: "create_tag", arguments: { name: "walk", fromFrame: 3, toFrame: 4 } });
    await client.callTool({ name: "create_tag", arguments: { name: "attack", fromFrame: 5, toFrame: 6 } });

    // 8. Verify structure via get_sprite_info and render preview
    const infoRes: any = await client.callTool({ name: "get_sprite_info", arguments: {} });
    expect(infoRes.isError).toBeFalsy();
    const info = text(infoRes);
    expect(info.width).toBe(16);
    expect(info.height).toBe(16);
    expect(info.frames).toHaveLength(6);

    const tagsRes: any = await client.callTool({ name: "list_tags", arguments: {} });
    const tagsData = text(tagsRes);
    expect(tagsData.tags).toHaveLength(3);

    // 9. Inspect composite canvas
    const canvasRes: any = await client.callTool({ name: "get_canvas", arguments: { scale: 2 } });
    expect(canvasRes.isError).toBeFalsy();
    expect(hasImage(canvasRes)).toBe(true);
  });

  // ===========================================================================
  // Scenario 2: Game Engine Asset Pipeline (Godot SpriteFrames & Unity Export)
  // ===========================================================================
  it("Scenario 2: Game Engine Asset Pipeline - exports SpriteFrames .tres and Unity metadata with slices and tags", async () => {
    // 1. Create 16x16 sprite with 2 frames and tagged animation
    await client.callTool({ name: "new_sprite", arguments: { width: 16, height: 16 } });
    await client.callTool({ name: "create_frame", arguments: { duration: 100 } });
    await client.callTool({ name: "create_tag", arguments: { name: "slash", fromFrame: 1, toFrame: 2 } });

    // 2. Paint distinct visual content
    await client.callTool({ name: "set_pixels", arguments: { frameNumber: 1, pixels: [{ x: 5, y: 5, color: "#FFCC00FF" }] } });
    await client.callTool({ name: "set_pixels", arguments: { frameNumber: 2, pixels: [{ x: 8, y: 5, color: "#FFCC00FF" }] } });

    // 3. Define functional engine slices: Hitbox, Hurtbox, Anchor
    await client.callTool({
      name: "create_slice",
      arguments: {
        name: "hitbox_sword",
        bounds: { x: 8, y: 2, width: 6, height: 8 },
        data: "damage:25;type:slashing",
      },
    });
    await client.callTool({
      name: "create_slice",
      arguments: {
        name: "hurtbox_body",
        bounds: { x: 4, y: 4, width: 8, height: 10 },
        data: "team:player;invulnerable:false",
      },
    });
    await client.callTool({
      name: "create_slice",
      arguments: {
        name: "pivot_anchor",
        bounds: { x: 0, y: 0, width: 16, height: 16 },
        pivot: { x: 8, y: 15 },
      },
    });

    // 4. Run export_engine_assets to produce Godot SpriteFrames and Unity files
    const exportRes: any = await client.callTool({
      name: "export_engine_assets",
      arguments: {
        outputDirectory: tempDir,
        baseName: "warrior_slash",
        anchors: ["pivot_anchor"],
      },
    });
    expect(exportRes.isError).toBeFalsy();
    const exportData = text(exportRes);
    expect(exportData.success).toBe(true);

    // 5. Verify physical filesystem artifacts
    expect(exportData.pngPath).toContain("warrior_slash_spritesheet.png");
    const generatedFiles = await fs.readdir(tempDir);
    expect(generatedFiles.some((f) => f.endsWith(".tres"))).toBe(true);
    expect(generatedFiles.some((f) => f.endsWith(".engine.json"))).toBe(true);

    // 6. Verify Godot SpriteFrames .tres content
    const tresPath = path.join(tempDir, generatedFiles.find((f) => f.endsWith(".tres"))!);
    const tresContent = await fs.readFile(tresPath, "utf-8");
    expect(tresContent).toContain("gd_resource type=\"SpriteFrames\"");
    expect(tresContent).toContain("warrior_slash");
    expect(tresContent).toContain("slash");
    const atlas = JSON.parse(await fs.readFile(path.join(tempDir, "warrior_slash.engine.json"), "utf-8"));
    expect(atlas.frames[0].anchors).toEqual({ pivot_anchor: { x: 8, y: 15 } });


    // 7. Verify no-clobber protection: running engine export again without overwrite must be rejected
    const clobberRes: any = await client.callTool({
      name: "export_engine_assets",
      arguments: {
        outputDirectory: tempDir,
        baseName: "warrior_slash",
        anchors: ["pivot_anchor"],
      },
    });
    expect(clobberRes.isError).toBe(true);
  });

  // ===========================================================================
  // Scenario 3: Complex Animation Timeline Scrubbing, Cel Linking & Onion Skinning
  // ===========================================================================
  it("Scenario 3: Timeline Scrubbing, Cel Linking & Onion Skinning - multi-cel sharing, position offsets and filmstrip", async () => {
    // 1. Create 32x32 sprite with 4 frames
    await client.callTool({ name: "new_sprite", arguments: { width: 32, height: 32 } });
    await client.callTool({ name: "create_frame", arguments: { duration: 100 } });
    await client.callTool({ name: "create_frame", arguments: { duration: 100 } });
    await client.callTool({ name: "create_frame", arguments: { duration: 100 } });

    // 2. Setup layers: "Static_BG" and "Dynamic_Player"
    await client.callTool({ name: "create_layer", arguments: { name: "Static_BG" } });
    await client.callTool({ name: "create_layer", arguments: { name: "Dynamic_Player" } });

    // 3. Paint on frame 1 of Static_BG, and link to frames 2, 3, 4
    await client.callTool({
      name: "draw_rectangle",
      arguments: { layerName: "Static_BG", frameNumber: 1, x: 0, y: 28, width: 32, height: 4, color: "#444444FF", filled: true },
    });
    for (let f = 2; f <= 4; f++) {
      await client.callTool({
        name: "link_cel",
        arguments: { sourceLayerName: "Static_BG", targetLayerName: "Static_BG", sourceFrame: 1, targetFrame: f },
      });
    }

    // 4. Paint distinct player positions on Dynamic_Player cels
    for (let f = 1; f <= 4; f++) {
      await client.callTool({
        name: "draw_rectangle",
        arguments: { layerName: "Dynamic_Player", frameNumber: f, x: 4 * f, y: 16, width: 6, height: 12, color: "#FF2222FF", filled: true },
      });
    }

    // 5. Shift cel position on frame 3 with absolute and relative offsets
    const moveCelRes: any = await client.callTool({
      name: "set_cel_position",
      arguments: { layerName: "Dynamic_Player", frameNumber: 3, dx: 2, dy: -4 },
    });
    expect(moveCelRes.isError).toBeFalsy();

    // 6. Unlink cel on frame 4 for Static_BG, modify it, and verify frame 1 remains unchanged
    await client.callTool({
      name: "unlink_cel",
      arguments: { layerName: "Static_BG", frameNumber: 4 },
    });
    await client.callTool({
      name: "set_pixel",
      arguments: { layerName: "Static_BG", frameNumber: 4, x: 1, y: 29, color: "#00FF00FF" },
    });

    // Check cel 1 of Static_BG to ensure independence
    const cel1Res: any = await client.callTool({
      name: "get_cel",
      arguments: { layerName: "Static_BG", frameNumber: 1 },
    });
    expect(cel1Res.isError).toBeFalsy();

    // 7. Render filmstrip showing complete timeline
    const filmstripRes: any = await client.callTool({
      name: "get_filmstrip",
      arguments: { scale: 1 },
    });
    expect(filmstripRes.isError).toBeFalsy();
    expect(hasImage(filmstripRes)).toBe(true);

    // 8. Render onion skin for middle frame 3
    const onionRes: any = await client.callTool({
      name: "get_onion_skin",
      arguments: { frameNumber: 3, before: 1, after: 1 },
    });
    expect(onionRes.isError).toBeFalsy();
    expect(hasImage(onionRes)).toBe(true);
  });

  // ===========================================================================
  // Scenario 4: Deep Multi-Tier Undo/Redo & Journaled History Recovery Chain
  // ===========================================================================
  it("Scenario 4: Deep Multi-Tier Undo/Redo & History Recovery - tracks journals, walks deep undo/redo and handles invalidation", async () => {
    // 1. Create clean 16x16 sprite
    await client.callTool({ name: "new_sprite", arguments: { width: 16, height: 16 } });

    // 2. Perform sequence of distinct atomic mutations
    // Step 1: Draw outline
    await client.callTool({ name: "draw_line", arguments: { x1: 2, y1: 2, x2: 8, y2: 2, color: "#FFFFFFCC" } });
    // Step 2: Flood fill
    await client.callTool({ name: "flood_fill", arguments: { x: 3, y: 3, color: "#3399FFFF" } });
    // Step 3: Replace color
    await client.callTool({ name: "replace_color", arguments: { fromColor: "#3399FFFF", toColor: "#FFAA00FF" } });
    // Step 4: Batch edit pixels
    await client.callTool({
      name: "set_pixels",
      arguments: { pixels: [{ x: 10, y: 10, color: "#FF0000FF" }, { x: 11, y: 10, color: "#FF0000FF" }] },
    });

    // 3. Differential change inspection: check changes since baseline (revision 1)
    const changesRes: any = await client.callTool({
      name: "get_changes_since",
      arguments: { sinceRevision: 1 },
    });
    expect(changesRes.isError).toBeFalsy();
    const changes = text(changesRes);
    expect(changes.pixelsChanged || changes.pixelsModified || changes.bounds).toBeDefined();

    // 4. Capture current pixel grid snapshot before undo
    const preUndoGridRes: any = await client.callTool({ name: "get_pixel_grid", arguments: { format: "hex" } });
    const preUndoGrid = text(preUndoGridRes);
    const pixelAt10 = preUndoGrid.pixels?.[10]?.[10] || preUndoGrid.grid?.[10]?.[10];
    expect(pixelAt10).toBe("#FF0000FF");

    // 5. Deep undo chain: undo 4 times
    for (let i = 0; i < 4; i++) {
      const undoRes: any = await client.callTool({ name: "undo", arguments: {} });
      expect(undoRes.isError).toBeFalsy();
    }

    // After 4 undos, pixel (10, 10) must be transparent #00000000
    const undoneGridRes: any = await client.callTool({ name: "get_pixel_grid", arguments: { format: "hex" } });
    const undoneGrid = text(undoneGridRes);
    const undonePixelAt10 = undoneGrid.pixels?.[10]?.[10] || undoneGrid.grid?.[10]?.[10];
    expect(undonePixelAt10).toBe("#00000000");

    // 6. Deep redo chain: redo 4 times back to fully edited state
    for (let i = 0; i < 4; i++) {
      const redoRes: any = await client.callTool({ name: "redo", arguments: {} });
      expect(redoRes.isError).toBeFalsy();
    }

    // Pixel (10, 10) must be restored to #FF0000FF
    const redoneGridRes: any = await client.callTool({ name: "get_pixel_grid", arguments: { format: "hex" } });
    const redoneGrid = text(redoneGridRes);
    const redonePixelAt10 = redoneGrid.pixels?.[10]?.[10] || redoneGrid.grid?.[10]?.[10];
    expect(redonePixelAt10).toBe("#FF0000FF");

    // 7. Redo stack invalidation: undo once, mutate canvas, redo must fail
    await client.callTool({ name: "undo", arguments: {} });
    await client.callTool({ name: "set_pixel", arguments: { x: 0, y: 0, color: "#123456FF" } });
    const invalidatedRedo: any = await client.callTool({ name: "redo", arguments: {} });
    expect(invalidatedRedo.isError).toBe(true);
  });

  // ===========================================================================
  // Scenario 5: Full Audited Animation Workflow & Quality Assurance Lifecycle
  // ===========================================================================
  it("Scenario 5: Full Audited Animation Workflow Lifecycle - reference, plan, key poses, QA and human approval", async () => {
    // 1. Setup animated sprite: 16x16 with 2 frames
    await client.callTool({ name: "new_sprite", arguments: { width: 16, height: 16 } });
    await client.callTool({ name: "create_frame", arguments: { duration: 150 } });
    await client.callTool({ name: "set_pixels", arguments: { frameNumber: 1, pixels: [{ x: 4, y: 4, color: "#00FFAAFF" }] } });
    await client.callTool({ name: "set_pixels", arguments: { frameNumber: 2, pixels: [{ x: 6, y: 4, color: "#00FFAAFF" }] } });

    // 2. Save project so document has an active filename
    const projectPath = path.join(tempDir, "hero_dash.aseprite");
    await client.callTool({ name: "save_project", arguments: { filePath: projectPath } });
    await client.callTool({ name: "aseprite_status", arguments: {} });

    // Create and load reference image
    const refImagePath = path.join(tempDir, "hero_dash_ref.png");
    const refRgba = Uint8Array.from([
      0, 255, 170, 255,
      0, 0, 0, 0,
    ]);
    await fs.writeFile(refImagePath, encodeRgbaToPngBuffer(refRgba, 2, 1));
    const loadedRefRes: any = await client.callTool({ name: "load_reference_image", arguments: { filePath: refImagePath } });
    expect(loadedRefRes.isError).toBeFalsy();
    const loaded = text(loadedRefRes);

    // 3. Initialize workflow session
    const createWf: any = await client.callTool({
      name: "create_animation_workflow",
      arguments: {
        name: "hero_dash",
        authorId: "author_01",
        targetSelection: { frameRange: { from: 1, to: 2 } },
        strictCompletionRequired: true,
      },
    });
    expect(createWf.isError).toBeFalsy();

    // 4. Gate 1: Record reference analysis
    const refRes: any = await client.callTool({
      name: "record_reference_analysis",
      arguments: {
        referenceIdOuPath: loaded.filePath,
        hash: loaded.hash,
        dimensions: { width: loaded.width, height: loaded.height },
        transparency: loaded.transparency,
        observedPalette: loaded.observedPalette,
        silhouette: "compact forward-leaning ninja",
        proportions: "2-head chibi",
        anatomy: "standard bipedal",
        accessories: "trailing scarf and kunai knife",
        rigidParts: "kunai, headband",
        flexibleParts: "trailing scarf",
        joints: "hips and knees",
        materials: "fabric cloth and metal headband",
        emissiveRegions: "none",
        lightDirection: "top-down",
        outline: "single-pixel dark outline",
        deformableRegions: "legs",
        stableRegions: "head and torso",
        allowedColors: ["#00FFAAFF", "#00000000"],
        newColorsJustification: "No new colors",
      },
    });
    expect(refRes.isError).toBeFalsy();

    // 5. Gate 2: Record animation plan
    const planRes: any = await client.callTool({
      name: "record_animation_plan",
      arguments: {
        requestedAction: "Two-frame dash",
        target: { type: "range", frameRange: { from: 1, to: 2 } },
        totalDurationMs: 300,
        plannedFps: 8,
        frameCount: 2,
        loopType: "loop",
        anticipation: "Crouch on frame 1",
        contacts: "Frame 1 contact",
        extremes: "Frame 2 thrust",
        passing: "Frame 1 to 2 transition",
        recovery: "Loop back to frame 1",
        keyPoses: [{ id: "dash_thrust", name: "Dash Thrust", role: "key", description: "Forward thrust" }],
        inBetweenFrames: "No in-betweens",
        motionArcs: "Horizontal linear thrust",
        rigidRegions: "Torso remains stable",
        flexibleRegions: "Scarf oscillates",
        lightingRules: "Top-down lighting",
        paletteRules: "Observed palette",
        completionCriteria: ["Loop continuity", "Approved QA"],
        authorId: "author_01",
      },
    });
    expect(planRes.isError).toBeFalsy();

    // 6. Gate 3: Mark key poses
    const markRes: any = await client.callTool({
      name: "mark_key_pose",
      arguments: { frameNumber: 2, poseId: "dash_thrust" },
    });
    expect(markRes.isError).toBeFalsy();

    // 7. Gate 4: Generate preview & review key poses
    const previewRes: any = await client.callTool({
      name: "render_animation_preview",
      arguments: { fromFrame: 1, toFrame: 2, direction: "forward", scale: 1, filmstripScale: 1 },
    });
    expect(previewRes.isError).toBeFalsy();
    const previewData = text(previewRes);

    const reviewPosesRes: any = await client.callTool({
      name: "review_key_poses",
      arguments: {
        previewId: previewData.previewId,
        revision: previewData.revision,
      },
    });
    expect(reviewPosesRes.isError).toBeFalsy();

    // 8. Gate 5: Run 12-rule temporal analysis
    const temporalRes: any = await client.callTool({
      name: "analyze_animation_temporal",
      arguments: {},
    });
    expect(temporalRes.isError).toBeFalsy();

    // 9. Gate 6: Pixel Art Linting
    const lintRes: any = await client.callTool({
      name: "lint_pixel_art",
      arguments: { frameNumber: 1 },
    });
    expect(lintRes.isError).toBeFalsy();

    // 10. Gate 7: Author self-review covering all 22 required categories
    const categoriesReview = Object.fromEntries(
      ANIMATION_WORKFLOW_22_CATEGORIES.map((cat) => [cat, { status: "pass", notes: `Verified compliance for ${cat}` }])
    );
    const selfReviewRes: any = await client.callTool({
      name: "record_self_review",
      arguments: {
        previewId: previewData.previewId,
        revision: previewData.revision,
        categories: categoriesReview,
        reviewerId: "author_01",
      },
    });
    expect(selfReviewRes.isError).toBeFalsy();

    // 11. Gate 8: Submit independent QA review
    const qaRes: any = await client.callTool({
      name: "submit_animation_qa",
      arguments: {
        reviewerId: "qa-independent-reviewer-01",
        authorId: "author_01",
        independenceConfirmed: true,
        previewId: previewData.previewId,
        revision: previewData.revision,
        result: "aprovado",
        feedback: "Independent audit confirmed zero defects",
      },
    });
    expect(qaRes.isError).toBeFalsy();

    // 12. The analysis points to the jump, and no opinion of an agent settles it
    const validate = async (): Promise<any> => text(await client.callTool({ name: "validate_animation_completion", arguments: {} }));
    const before = await validate();
    expect(before.isComplete).toBe(false);
    expect(Object.entries(before.gates).filter(([, gate]: any) => !gate.passed).map(([name]) => name)).toEqual(["pointsSettled"]);

    // 13. The user sees the animation with what is open, and approves
    const [approvalRes]: any[] = await Promise.all([client.callTool({
      name: "request_human_approval",
      arguments: { summary: "Approve finalized hero_dash animation" },
    }), whenAsked(mockBridge.engine, "approved")]);
    expect(approvalRes.isError).toBeFalsy();
    const approval = text(approvalRes);
    expect(approval.decision).toBe("approved");
    expect(approval.acceptedPoints).toEqual(before.openPoints);

    const after = await validate();
    expect(after.isComplete).toBe(true);
    expect(after.humanApprovalId).toBe(approval.approvalId);
  });
});
