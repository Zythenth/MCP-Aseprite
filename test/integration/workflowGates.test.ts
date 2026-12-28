import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { BridgeState } from "../../src/bridge/state.js";
import { BridgeWebSocketServer } from "../../src/bridge/wsServer.js";
import { ANIMATION_WORKFLOW_22_CATEGORIES } from "../../src/mcp/animationWorkflowState.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { startMockBridge, type MockBridgeInstance } from "../../src/mock/index.js";
import { whenAsked } from "../harness/person.js";

const COLORS = ["#FF0000FF", "#00FF00FF", "#0000FFFF", "#FFFF00FF"];

describe("an animation that is complete only on paper", () => {
  let folder: string, bridge: BridgeWebSocketServer, mock: MockBridgeInstance, server: ReturnType<typeof createMcpServer>, client: Client;
  const environment = { ...process.env };
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const result: any = await client.callTool({ name, arguments: args });
    const text = result.content.find((item: any) => item.type === "text").text;
    try { return { failed: Boolean(result.isError), ...JSON.parse(text) }; } catch { return { failed: Boolean(result.isError), text }; }
  };
  const failing = async (): Promise<string[]> => Object.entries<any>((await call("validate_animation_completion")).gates).filter(([, gate]) => !gate.passed).map(([name]) => name);

  beforeEach(async () => {
    folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gates-")));
    process.env.ASEPRITE_ALLOWED_PATHS = process.env.ASEPRITE_PROJECT_ROOT = folder;
    const dispatcher = new CommandDispatcher(), state = new BridgeState();
    dispatcher.on("bridge_event", ({ event, data }) => state.handleBridgeEvent(event, data));
    bridge = new BridgeWebSocketServer(dispatcher, state, { host: "127.0.0.1", port: 0 });
    await bridge.start();
    mock = await startMockBridge({ host: "127.0.0.1", port: bridge.getPort() });
    server = createMcpServer(dispatcher, state);
    client = new Client({ name: "test", version: "1" });
    const [left, right] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(right), client.connect(left)]);

    await call("new_sprite", { width: 32, height: 32 });
    for (let frame = 2; frame <= 4; frame++) await call("create_frame", {});
    for (let frame = 1; frame <= 4; frame++) await call("draw_rectangle", { frameNumber: frame, x: 3 * frame, y: 2 * frame, width: 5 * frame, height: 4 * frame, color: COLORS[frame - 1], filled: true });
    await call("create_tag", { name: "walk", fromFrame: 1, toFrame: 4 });
    await call("save_project", { filePath: path.join(folder, "walk.aseprite") });
    await call("create_animation_workflow", { name: "w", authorId: "agent", targetSelection: { tagName: "walk" } });
  });
  afterEach(async () => {
    await client.close();
    await server.close();
    await mock.stop();
    await bridge.close();
    process.env = { ...environment };
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const plan = (frameCount: number) => call("record_animation_plan", {
    requestedAction: "x", target: { type: "tag", tagName: "walk" }, totalDurationMs: 400, plannedFps: 10, frameCount, loopType: "loop",
    keyPoses: ["a", "b"].map((id) => ({ id, name: "x", role: "key", description: "x" })),
  });
  /** Everything that the agent only declares, always in favor of itself. */
  const praise = async (status = "pass"): Promise<void> => {
    const { previewId, revision } = await call("render_animation_preview", { tagName: "walk" });
    await call("review_key_poses", { previewId, revision });
    expect((await call("record_self_review", { previewId, revision, reviewerId: "agent", categories: Object.fromEntries(ANIMATION_WORKFLOW_22_CATEGORIES.map((name) => [name, { status, notes: "x" }])) })).failed).toBe(false);
    expect((await call("submit_animation_qa", { reviewerId: "other", authorId: "agent", independenceConfirmed: true, previewId, revision, result: "aprovado", feedback: "ok" })).failed).toBe(false);
  };

  it("is not complete for four unrelated rectangles, however much the agent declares", async () => {
    await plan(999);
    await call("mark_key_pose", { poseId: "a", frameNumber: 1 });
    await call("mark_key_pose", { poseId: "b", frameNumber: 1 });
    await praise("attention_needed");
    expect(await failing()).toEqual(["planMatchesArt", "keyPosesMapped", "motionAnalyzed", "pointsSettled"]);

    await call("analyze_animation_temporal", { tagName: "walk" });
    const refused = await call("export_animation", { format: "sprite_sheet", outputPath: "walk.png", tagName: "walk", final: true, humanApprovalId: "11111111-1111-4111-8111-111111111111" });
    expect(refused).toMatchObject({ failed: true, code: "WORKFLOW_COMPLETION_REQUIRED", failedGateNames: ["planMatchesArt", "keyPosesMapped"] });

    await plan(4);
    await call("mark_key_pose", { poseId: "a", frameNumber: 1 });
    await call("mark_key_pose", { poseId: "b", frameNumber: 3 });
    const warned = (await call("validate_animation_completion")).openPoints.filter(({ from }: any) => from === "program");
    // Limits that see nothing wrong, and then the opinions.
    const blind = await call("analyze_animation_temporal", { tagName: "walk", pixelDiffThreshold: 255, maxAdjacentChangeRatio: 1, maxCenterShift: 999, maxAreaChangeRatio: 1, maxCelPositionJump: 999, rigidTolerance: 1, checkLoopContinuity: false });
    expect(blind.summary.warningCount).toBeLessThan(warned.length);
    expect((await call("validate_animation_completion")).openPoints.filter(({ from }: any) => from === "program")).toEqual(expect.arrayContaining(warned));
    // The agent takes everything back, and the art is the same.
    await praise("pass");
    expect(await failing()).toEqual(["pointsSettled"]);
    const { openPoints } = await call("validate_animation_completion");
    expect(openPoints.filter(({ from }: any) => from === "program").length).toBeGreaterThan(0);
    expect(openPoints.filter(({ from }: any) => from === "agent")).toHaveLength(ANIMATION_WORKFLOW_22_CATEGORIES.length);
  });

  it("counts the measure of the order in which the file plays, whatever the agent asks to look at", async () => {
    // Twelve frames, with one that shrinks and colors that change, as in a long walk.
    await call("new_sprite", { width: 32, height: 32 });
    for (let frame = 2; frame <= 12; frame++) await call("create_frame", {});
    for (let frame = 1; frame <= 12; frame++) await call("draw_rectangle", { frameNumber: frame, x: 2, y: 2, width: 16 + frame % 3, height: frame === 7 ? 11 : 20, color: COLORS[frame % 4], filled: true });
    await call("create_tag", { name: "run", fromFrame: 1, toFrame: 12 });
    await call("create_animation_workflow", { name: "w", authorId: "agent", targetSelection: { tagName: "run" } });
    const accused = async (args: object): Promise<string[]> => {
      expect((await call("analyze_animation_temporal", { tagName: "run", ...args })).failed).toBe(false);
      return (await call("validate_animation_completion")).openPoints.map(({ text }: any) => text);
    };
    const standard = await accused({});
    expect(standard.length).toBeGreaterThan(1);
    for (const direction of ["forward", "reverse", "pingpong", "pingpong_reverse"]) expect(await accused({ direction }), direction).toEqual(standard);
    const rigidRegions = Array.from({ length: 16 }, (_, index) => ({ id: `r${index}`, x: 2 + index % 4, y: 2 + (index >> 2), width: 1, height: 1 }));
    const crowded = await call("analyze_animation_temporal", { tagName: "run", rigidRegions });
    expect(crowded.summary.truncated).toBe(true);
    expect(await accused({ rigidRegions })).toEqual(expect.arrayContaining(standard));
    expect(await accused({ rigidRegions, rigidTolerance: 1 })).toEqual(standard);

    // Work about something else, or no work at all, hides nothing from the person.
    const seen = async (): Promise<string> => (await Promise.all([call("request_human_approval", { tagNames: ["run"] }), whenAsked(mock.engine, "changes_requested")]))[1].facts.join("\n");
    await call("create_animation_workflow", { name: "other", authorId: "agent", targetSelection: { frameRange: { from: 1, to: 2 } } });
    expect(await seen()).toContain(`O programa aponta: ${standard[0]}`);
    await call("reset_animation_workflow", {});
    await call("analyze_animation_temporal", { tagName: "run" });
    expect(await seen()).toContain(`O programa aponta: ${standard[0]}`);
  });

  it("is final only with a person who saw what is open, and a draft says that it is one", async () => {
    await plan(4);
    await call("mark_key_pose", { poseId: "a", frameNumber: 1 });
    await call("mark_key_pose", { poseId: "b", frameNumber: 3 });
    await praise();
    const early = (await Promise.all([call("request_human_approval", { tagNames: ["walk"] }), whenAsked(mock.engine, "approved")]))[0];
    await call("analyze_animation_temporal", { tagName: "walk" });

    const exported = { format: "sprite_sheet", outputPath: "walk.png", tagName: "walk", overwrite: true };
    const engine = { outputDirectory: ".", baseName: "walk", overwrite: true };
    expect(await call("export_animation", exported)).toMatchObject({ failed: false, delivery: "draft" });
    expect(await call("export_png", { outputPath: "one.png" })).toMatchObject({ failed: false, delivery: "draft" });
    expect(await call("export_sprite_sheet", { outputPath: "sheet.png" })).toMatchObject({ failed: false, delivery: "draft" });
    expect(await call("export_engine_assets", engine)).toMatchObject({ failed: false, delivery: "draft" });
    const metadata = (): any => JSON.parse(fs.readFileSync(path.join(folder, "walk.engine.json"), "utf8"));
    expect(metadata().delivery).toBe("draft");

    // That approval came before the analysis, so nobody saw its warnings.
    expect(await call("export_animation", { ...exported, final: true, humanApprovalId: early.approvalId })).toMatchObject({ failed: true, failedGateNames: ["pointsSettled"] });
    let answer: any;
    do answer = (await Promise.all([call("request_human_approval", { tagNames: ["walk"] }), whenAsked(mock.engine, "approved")]))[0]; while (answer.pointsNotShown);
    expect(answer.acceptedPoints.length).toBeGreaterThan(0);
    expect(await failing()).toEqual([]);
    expect(await call("export_animation", { ...exported, final: true, humanApprovalId: answer.approvalId })).toMatchObject({ failed: false, delivery: "final", completionEvidence: { isComplete: true } });
    expect(await call("export_engine_assets", { ...engine, humanApprovalId: answer.approvalId })).toMatchObject({ failed: false, delivery: "final" });
    expect(JSON.stringify(metadata().humanApproval)).not.toContain(path.basename(folder));
    expect(metadata()).toMatchObject({ delivery: "final", humanApproval: { approvalId: answer.approvalId, decision: "approved" } });

    await call("set_pixels", { frameNumber: 2, pixels: [{ x: 0, y: 31, color: "#FFFFFFFF" }] });
    expect(await failing()).toEqual(expect.arrayContaining(["planMatchesArt", "previewCurrent", "motionAnalyzed"]));
    expect(await call("export_engine_assets", { ...engine, humanApprovalId: answer.approvalId })).toMatchObject({ failed: true, code: "APPROVAL_STALE" });
  });
});
