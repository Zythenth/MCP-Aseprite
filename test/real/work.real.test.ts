/** Work in progress survives other sprites, previews, new file names and restarts. */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hasRealEditor, RealEditor, sleep } from "./harness/editor.js";

const RED = "#FF0000FF";

describe.skipIf(!hasRealEditor)("work in progress on a sprite", () => {
  let editor: RealEditor;
  let file: string;
  afterEach(async () => { await editor?.stop(); });

  /** Live painting with one stage done, a workflow and a checkpoint. */
  const begin = async (): Promise<string> => {
    editor = await RealEditor.start();
    file = path.join(editor.workspace, "hero.aseprite");
    await editor.ok("new_sprite", { width: 8, height: 8 });
    await editor.ok("create_frame");
    await editor.ok("save_sprite_as", { filePath: file });
    await editor.ok("create_animation_workflow", { name: "walk", authorId: "tester", targetSelection: { frameRange: { from: 1, to: 2 } } });
    await editor.ok("start_live_painting", { title: "hero", stages: ["sketch", "blocks"] });
    await editor.ok("begin_live_painting_stage", { stage: "sketch", description: "one" });
    await editor.ok("set_pixel", { x: 1, y: 1, color: RED, frameNumber: 1 });
    await editor.ok("complete_live_painting_stage", { frameNumber: 1 });
    await editor.ok("create_review_checkpoint", { label: "after sketch", frameNumber: 1 });
    return (await editor.ok("aseprite_status")).documentId;
  };
  const everything = async () => {
    const { livePainting } = await editor.ok("get_live_painting_status");
    const { snapshots } = await editor.ok("list_live_painting_snapshots");
    const { checkpoints } = await editor.ok("list_review_checkpoints");
    return {
      painting: livePainting && { title: livePainting.title, stages: livePainting.completedStages.length, status: livePainting.status },
      snapshots: snapshots.length, checkpoints: checkpoints.length, workflow: (await editor.ok("get_animation_workflow")).active,
    };
  };
  const COMPLETE = { painting: { title: "hero", stages: 1, status: "active" }, snapshots: 2, checkpoints: 1, workflow: true };
  const newServer = async (): Promise<void> => {
    await editor.client.close();
    editor.client = await editor.connectClient();
    await editor.waitConnected();
  };
  const crash = async (): Promise<void> => {
    const ended = new Promise((resolve) => editor.aseprite.once("exit", resolve));
    editor.aseprite.kill("SIGKILL");
    await ended;
    await sleep(200);
    editor.startAseprite();
    await editor.waitConnected();
  };

  it("a preview, a visit to another sprite and a new file name change nothing", async () => {
    const documentId = await begin();
    await editor.ok("render_animation_preview", { includeGif: true });
    expect(await everything()).toEqual(COMPLETE);

    await editor.lua(`local s=Sprite(4,4) s:saveAs(${JSON.stringify(path.join(editor.workspace, "other.aseprite"))})`);
    expect(await everything(), "the other sprite has nothing").toEqual({ painting: null, snapshots: 0, checkpoints: 0, workflow: false });
    expect((await editor.ok("get_live_painting_status")).suspended).toEqual([{ documentId, filename: file, livePainting: "hero", workflow: "walk" }]);
    expect((await editor.call("begin_live_painting_stage", { stage: "blocks", description: "two" })).json.error).toContain(`use select_document with ${documentId}`);
    await editor.ok("set_pixel", { x: 0, y: 0, color: RED });

    await editor.ok("select_document", { documentId });
    expect(await everything()).toEqual(COMPLETE);
    await editor.ok("begin_live_painting_stage", { stage: "blocks", description: "two" });
    await editor.ok("set_pixel", { x: 2, y: 1, color: RED, frameNumber: 1 });
    await editor.ok("complete_live_painting_stage", { frameNumber: 1 });
    await editor.ok("undo_live_painting_stage", { confirm: true });
    await editor.lua(`app.sprite.filename = ${JSON.stringify(path.join(editor.workspace, "renamed.aseprite"))}`);
    expect(await everything()).toEqual(COMPLETE);
  });

  it("a server that ends in the middle leaves the work to the next one, and nothing to one that runs beside it", async () => {
    await begin();
    const first = editor.client;
    editor.client = await editor.connectClient();
    await editor.waitConnected();
    expect((await everything()).painting, "the work of another conversation").toBeNull();
    await first.close();
    await editor.client.close();
    await newServer();
    expect(await everything()).toEqual(COMPLETE);
    const folder = path.join(editor.home, ".aseprite-mcp/work");
    expect(fs.readdirSync(folder)).toHaveLength(1);
    const [own] = fs.readdirSync(folder);
    if (process.platform !== "win32") expect(fs.statSync(path.join(folder, own, "work.json")).mode & 0o777).toBe(0o600);
  });

  it("the editor and the server end in the middle, and the work goes on with the saved file", async () => {
    const former = await begin();
    await editor.ok("begin_live_painting_stage", { stage: "blocks", description: "two" });
    await editor.ok("save_sprite");
    await crash();
    await newServer();
    expect((await editor.ok("open_sprite", { filePath: file })).documentId).not.toBe(former);
    expect(await everything()).toEqual({ ...COMPLETE, painting: { ...COMPLETE.painting, status: "paused" } });
    expect(await editor.ok("continue_live_painting")).toMatchObject({ matchesLastSnapshot: true });
    expect((await editor.call("undo_live_painting_stage", { confirm: true })).json.error).toContain("cannot be undone");
    const [checkpoint] = (await editor.ok("list_review_checkpoints")).checkpoints;
    expect(await editor.ok("compare_review_checkpoint", { checkpointId: checkpoint.id })).toMatchObject({ changedPixels: 0 });
    await editor.ok("begin_live_painting_stage", { stage: "blocks", description: "two" });
    await editor.ok("set_pixel", { x: 2, y: 1, color: RED, frameNumber: 1 });
    await editor.ok("complete_live_painting_stage", { frameNumber: 1 });
    await editor.ok("finish_live_painting");
  });

  it("a sprite that the user names and saves in the editor, and then closes with everything else, keeps its work", async () => {
    editor = await RealEditor.start();
    file = path.join(editor.workspace, "mine.aseprite");
    await editor.ok("new_sprite", { width: 8, height: 8 });
    await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
    await editor.ok("create_review_checkpoint", { label: "first", frameNumber: 1 });
    await editor.lua(`app.sprite:saveAs(${JSON.stringify(file)})`);
    await sleep(500);
    await crash();
    await newServer();
    await editor.ok("open_sprite", { filePath: file });
    expect((await editor.ok("list_review_checkpoints")).checkpoints).toMatchObject([{ label: "first" }]);
  });

  it("what was recorded about a layer still finds it after the file is opened again", async () => {
    await begin();
    await editor.ok("cancel_live_painting", { confirm: true });
    await editor.ok("create_layer", { name: "Ink" });
    const { layerId } = await editor.ok("create_layer", { name: "Ink" });
    await editor.ok("start_live_painting", { title: "ink", stages: ["blocks", "details"] });
    await editor.ok("begin_live_painting_stage", { stage: "blocks", description: "two" });
    await editor.ok("set_pixel", { x: 3, y: 3, color: RED, layerName: layerId, frameNumber: 1 });
    await editor.ok("complete_live_painting_stage", { frameNumber: 1, layerName: layerId });
    const { id } = await editor.ok("create_review_checkpoint", { label: "ink", frameNumber: 1, layerName: layerId });
    await editor.ok("add_lint_waiver", { rule: "orphan_pixel", reason: "a sparkle", layerName: layerId });
    const lint = async (): Promise<number> => (await editor.ok("lint_pixel_art", { frameNumber: 1, layerName: (await editor.ok("list_layers")).layers[2].layerId })).suppressedCount;
    expect(await lint()).toBe(1);
    await editor.lua("app.sprite:saveAs(app.sprite.filename) return ''");
    await crash();
    await newServer();
    await editor.ok("open_sprite", { filePath: file });
    expect((await editor.ok("list_layers")).layers[2].layerId, "the editor gives new identifiers").not.toBe(layerId);
    expect(await editor.ok("compare_review_checkpoint", { checkpointId: id })).toMatchObject({ changedPixels: 0, layer: { name: "Ink", layerIndex: 3 } });
    expect(await lint()).toBe(1);
    expect(await editor.ok("continue_live_painting")).toMatchObject({ matchesLastSnapshot: true });
    await editor.ok("pause_live_painting");
    await editor.lua("app.sprite:deleteLayer(app.sprite.layers[3]) app.sprite:deleteLayer(app.sprite.layers[2]) return ''");
    expect((await editor.call("continue_live_painting")).json.error).toContain("'Ink' is not in the sprite");
    expect((await editor.ok("get_live_painting_status")).livePainting.status, "a failure leaves it as it was").toBe("paused");
  });

  it("what was not saved is told, not hidden", async () => {
    await begin();
    await crash();
    await editor.ok("open_sprite", { filePath: file });
    expect(await everything()).toEqual({ ...COMPLETE, painting: { ...COMPLETE.painting, status: "paused" } });
    expect(await editor.ok("continue_live_painting")).toMatchObject({ matchesLastSnapshot: false, warnings: [expect.stringContaining("closed without saving")] });
  });
});
