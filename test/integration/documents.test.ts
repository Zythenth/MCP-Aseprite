/** Which sprite each tool call is for, as the client sees it. The editor side is in test/real/documents.real.test.ts. */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COMMAND_CONTRACTS, needsDocument } from "../../src/bridge/contracts/commands.js";
import { isBridgeRequestMessage } from "../../src/bridge/protocol.js";
import { TestHarness } from "../harness/mcpHarness.js";

const paint = { x: 1, y: 1, color: "#00FF00FF" };

describe("the sprite of each tool call", () => {
  let harness: TestHarness;
  beforeEach(async () => {
    harness = new TestHarness();
    await harness.setup();
  });
  afterEach(async () => { await harness.teardown(); });
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const { content } = await harness.callTool(name, args);
    return JSON.parse(content.filter((item) => item.type === "text").at(-1)!.text!);
  };
  const userEdits = (): void => { harness.bridge.engine.revision++; };

  it("every read answers with the sprite and its revision, also when the answer is an image", async () => {
    const { documentId } = harness.bridge.engine;
    for (const name of ["aseprite_status", "get_sprite_info", "get_canvas", "get_pixel_grid", "inspect_sprite", "list_layers", "get_palette", "get_filmstrip", "lint_pixel_art", "list_tilesets"]) {
      expect(await call(name), name).toMatchObject({ documentId, revision: 1 });
    }
  });

  it("two agents in the same server keep to their sprite when each one names it", async () => {
    const first = await call("get_canvas");
    await call("new_sprite", { width: 4, height: 4 });
    expect(await call("set_pixel", { ...paint, documentId: first.documentId })).toMatchObject({ success: false, code: "DOCUMENT_CLOSED" });
    expect(await call("set_pixel", { ...paint, documentId: randomUUID() })).toMatchObject({ code: "DOCUMENT_REQUIRED" });
    expect(await call("set_pixel", paint)).toMatchObject({ pixelsModified: 1 });
    expect(await call("set_pixel", { ...paint, expectedRevision: 1 })).toMatchObject({ code: "REVISION_CHANGED", error: expect.stringContaining("Nothing was done") });
  });

  it("changes sent together are done in turn, each one on what the one before it left", async () => {
    const seen = await call("get_canvas");
    const together = await Promise.all([1, 2, 3, 4, 5].map((x) => call("set_pixel", { ...paint, x })));
    expect(together.map(({ pixelsModified, revision }) => [pixelsModified, revision])).toEqual([1, 2, 3, 4, 5].map((step) => [1, seen.revision + step]));
    const strict = await Promise.all([6, 7].map((x) => call("set_pixel", { ...paint, x, expectedRevision: seen.revision + 5 })));
    expect(strict.map(({ code }) => code), "a revision in the call is kept to the letter").toEqual([undefined, "REVISION_CHANGED"]);
  });

  it("a click of the user on another layer or frame does not move the next change", async () => {
    const { engine } = harness.bridge;
    await call("create_layer", { name: "Mine" });
    await call("create_frame");
    await call("select_layer", { layerName: "Mine" });
    await call("select_frame", { frameNumber: 1 });
    Object.assign(engine, { activeLayerIndex: 0, activeFrameNumber: 2 });
    expect(await call("set_pixel", paint)).toMatchObject({ layer: "Mine", frameNumber: 1 });
    expect(engine).toMatchObject({ activeLayerIndex: 0, activeFrameNumber: 2 });
    expect(await call("get_canvas")).toMatchObject({ activeFrame: 2, warnings: [expect.stringContaining("another layer or frame")] });
    expect(await call("set_pixel", paint)).toMatchObject({ frameNumber: 2 });
  });

  it("get_changes_since is about the sprite of the last answer", async () => {
    await call("set_pixel", paint);
    expect(await call("get_changes_since", { sinceRevision: 1 })).toMatchObject({ changed: true, pixelsChanged: 1, resyncRequired: false });
    harness.bridge.engine.reset(8, 8);
    harness.bridge.engine.revision = 2;
    expect(await call("get_changes_since", { sinceRevision: 2 })).toMatchObject({ changed: true, resyncRequired: true, reason: "document_changed" });
  });

  it("a tool with several steps works on one revision, and stops when somebody changes it in the middle", async () => {
    await call("set_pixel", paint);
    await call("create_frame");
    const engine = harness.bridge.engine;
    const execute = engine.executeCommand.bind(engine);
    let steps = 0;
    engine.executeCommand = (command, params) => {
      const result = execute(command, params);
      if (++steps === 2) userEdits();
      return result;
    };
    expect(await call("create_pixel_art_tween", { fromFrame: 1, toFrame: 2, inBetweenFrames: 1 })).toMatchObject({ code: "REVISION_CHANGED" });
    engine.executeCommand = execute;
    expect(await call("set_pixel", paint), "the client has not seen what changed").toMatchObject({ code: "REVISION_CHANGED" });
    await call("get_canvas");
    expect((await call("set_pixel", { ...paint, x: 3 })).pixelsModified).toBe(1);
  });

  it("the names of the parameters are only of tools that change something", async () => {
    const { tools } = await harness.client.listTools();
    const taking = tools.filter((tool) => "expectedRevision" in (tool.inputSchema.properties ?? {})).map((tool) => tool.name);
    expect(taking).toEqual(expect.arrayContaining(["set_pixel", "save_sprite", "undo", "export_png", "select_layer", "undo_live_painting_stage"]));
    for (const name of ["get_canvas", "new_sprite", "open_sprite", "select_document", "aseprite_status"]) expect(taking).not.toContain(name);
  });

  it("the editor refuses any program that does not say which sprite it means", async () => {
    await expect(harness.dispatcher.send("set_pixel", paint)).rejects.toMatchObject({ code: "DOCUMENT_REQUIRED" });
    const free = Object.entries(COMMAND_CONTRACTS).filter(([name, { access }]) => access !== "read" && !needsDocument(name)).map(([name]) => name);
    expect(free.sort()).toEqual(["export_file", "mark_sprite_saved", "new_sprite", "open_sprite", "render_animation_gif", "select_document"]);
    for (const document of [null, "id", { id: 1 }, { id: "x".repeat(65) }, { id: "a", revision: "1" }]) {
      expect(isBridgeRequestMessage({ id: "1", command: "set_pixel", params: {}, document }), JSON.stringify(document)).toBe(false);
    }
  });
});
