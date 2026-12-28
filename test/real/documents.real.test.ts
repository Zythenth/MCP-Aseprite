/** Every change lands in the sprite, and in the revision of it, that the client read. */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { celPixels, hasRealEditor, RealEditor, sleep } from "./harness/editor.js";

const RED = "#FF0000FF";
const GREEN = "#00FF00FF";
const paint = { x: 1, y: 1, color: GREEN };
const USER_STROKE = `app.useTool{tool="pencil",color=Color{r=0,g=0,b=255},points={Point(3,3)}}`;

describe.skipIf(!hasRealEditor)("identity of each open sprite", () => {
  let editor: RealEditor;
  let first: { documentId: string; revision: number };
  beforeAll(async () => {
    editor = await RealEditor.start();
    editor.readsFirst = false;
  });
  afterAll(async () => { await editor?.stop(); });
  beforeEach(async () => {
    await editor.lua("while #app.sprites > 0 do app.sprites[1]:close() end");
    await editor.ok("new_sprite", { width: 8, height: 8 });
    first = await editor.ok("set_pixel", { x: 0, y: 0, color: RED });
  });
  /** Another sprite, opened by the user, with nothing painted. */
  const userOpensAnother = async (name = "other.aseprite"): Promise<string> => {
    const file = path.join(editor.workspace, name);
    await editor.lua(`local s=Sprite(20,20) s:saveAs(${JSON.stringify(file)})`);
    return file;
  };

  it("nothing is painted, changed or saved when the user goes to another sprite", async () => {
    const other = await userOpensAnother();
    const before = fs.readFileSync(other);
    const attempts: Array<[string, Record<string, unknown>]> = [
      ["set_pixel", paint], ["draw_line", { x1: 0, y1: 0, x2: 3, y2: 3, color: GREEN }], ["flood_fill", { x: 0, y: 0, color: GREEN }],
      ["batch_animation_edits", { operations: [{ op: "set_pixels", pixels: [paint] }] }], ["create_layer", { name: "New" }], ["create_frame", {}],
      ["resize_canvas", { width: 4, height: 4 }], ["select_layer", { layerName: "Layer 1" }], ["set_selection", { x: 0, y: 0, width: 2, height: 2 }], ["undo", {}],
      ["save_sprite", {}], ["save_sprite_as", { filePath: path.join(editor.workspace, "never.aseprite") }], ["export_png", { outputPath: path.join(editor.workspace, "never.png") }],
      ["export_engine_assets", { outputDirectory: editor.workspace, baseName: "never" }],
    ];
    const files = fs.readdirSync(editor.workspace);
    for (const [name, args] of attempts) {
      expect((await editor.call(name, args)).json, name).toMatchObject({ code: "DOCUMENT_NOT_ACTIVE", error: expect.stringContaining("other.aseprite") });
    }
    const untouched = await editor.sprite();
    expect(untouched.layers.map((layer) => layer.name)).toEqual(["Layer 1"]);
    expect(celPixels(untouched, "Layer 1")).toEqual({});
    expect(await editor.history()).toEqual({ undo: 0, redo: 0 });
    expect(fs.readFileSync(other).equals(before)).toBe(true);
    expect(fs.readdirSync(editor.workspace)).toEqual(files);

    // Reading again tells about the switch, and from then on the changes are for the other sprite.
    const seen = await editor.ok("get_canvas");
    expect(seen).toMatchObject({ width: 20, warnings: [expect.stringContaining("Another sprite is active")] });
    expect(seen.documentId).not.toBe(first.documentId);
    expect(await editor.ok("set_pixel", paint)).toMatchObject({ documentId: seen.documentId, pixelsModified: 1 });
    expect((await editor.call("set_pixel", { ...paint, documentId: first.documentId })).json.code).toBe("DOCUMENT_NOT_ACTIVE");
    expect(await editor.ok("select_document", { documentId: first.documentId })).toMatchObject({ width: 8, documentId: first.documentId });
    expect(await editor.ok("set_pixel", { ...paint, x: 5 })).toMatchObject({ documentId: first.documentId, revision: first.revision + 1 });
    expect(celPixels(await editor.sprite(), "Layer 1")).toEqual({ "0,0": RED, "5,1": GREEN });
  });

  it("a change of the user in the same sprite asks for a new look, and only once", async () => {
    await editor.lua(USER_STROKE);
    expect((await editor.call("set_pixel", paint)).json).toMatchObject({ code: "REVISION_CHANGED", details: { expectedRevision: first.revision, revision: first.revision + 1 } });
    expect((await editor.call("set_pixel", paint)).json.code, "a refusal is not a look").toBe("REVISION_CHANGED");
    expect(celPixels(await editor.sprite(), "Layer 1")).toEqual({ "0,0": RED, "3,3": "#0000FFFF" });
    const changes = await editor.ok("get_changes_since", { sinceRevision: first.revision });
    expect(changes).toMatchObject({ changed: true, fullRefreshRequired: true, revision: first.revision + 1 });
    await editor.ok("set_pixel", paint);
    await editor.lua("app.undo()");
    expect((await editor.call("set_pixel", { ...paint, x: 2 })).json.code).toBe("REVISION_CHANGED");
    expect((await editor.call("set_pixel", { ...paint, x: 2, expectedRevision: 1 })).json.code).toBe("REVISION_CHANGED");
  });

  it("changes that name no layer or frame go where the client saw, not where the user clicked", async () => {
    await editor.ok("create_layer", { name: "Mine" });
    await editor.ok("create_frame");
    await editor.ok("select_frame", { frameNumber: 1 });
    const click = (layer: string, frame: number): Promise<unknown> => editor.lua(`for _,l in ipairs(app.sprite.layers) do if l.name=="${layer}" then app.layer=l end end app.frame=${frame}`);
    await click("Layer 1", 2);
    expect(await editor.ok("set_pixel", paint)).toMatchObject({ layer: "Mine", frameNumber: 1 });
    expect(await editor.ok("draw_line", { x1: 2, y1: 2, x2: 3, y2: 2, color: GREEN })).toMatchObject({ layer: "Mine", frameNumber: 1 });
    await editor.ok("erase_pixels", { pixels: [{ x: 3, y: 2 }] });
    await editor.ok("batch_animation_edits", { operations: [{ op: "set_pixels", pixels: [{ x: 4, y: 4, color: GREEN }] }] });
    const sprite = await editor.sprite();
    expect(celPixels(sprite, "Mine", 1)).toEqual({ "1,1": GREEN, "2,2": GREEN, "4,4": GREEN });
    expect(celPixels(sprite, "Layer 1", 1), "the layer where the user is").toEqual({ "0,0": RED });
    expect(await editor.lua("return app.layer.name .. app.frame.frameNumber"), "the user stays there").toBe("Layer 12");

    // Reading tells where the user is, and from then on it is there.
    expect(await editor.ok("get_canvas")).toMatchObject({ frameNumber: 2, activeLayer: "Layer 1", activeFrame: 2, warnings: [expect.stringContaining("another layer or frame")] });
    expect(await editor.ok("get_canvas")).not.toHaveProperty("warnings");
    expect(await editor.ok("set_pixel", paint)).toMatchObject({ layer: "Layer 1", frameNumber: 2 });
    expect(await editor.ok("select_layer", { layerName: "Mine" })).toMatchObject({ activeLayer: "Mine" });
    expect(await editor.ok("set_pixel", paint)).toMatchObject({ layer: "Mine", frameNumber: 2 });
  });

  it("changes sent together are done one after the other, and a stroke of the user still stops the next ones", async () => {
    const together = await Promise.all([1, 2, 3, 4, 5].map((x) => editor.call("set_pixel", { x, y: 5, color: GREEN })));
    expect(together.map(({ json }) => json.pixelsModified)).toEqual([1, 1, 1, 1, 1]);
    expect(together.at(-1)!.json.revision).toBe(first.revision + 5);
    await editor.lua(USER_STROKE);
    const refused = await Promise.all([1, 2].map((x) => editor.call("set_pixel", { x, y: 6, color: GREEN })));
    expect(refused.map(({ json }) => json.code)).toEqual(["REVISION_CHANGED", "REVISION_CHANGED"]);
  });

  it("a layer that the user hides counts as a change, and one that the client hides does not stop it", async () => {
    await editor.ok("set_layer_visibility", { layerName: "Layer 1", visible: false });
    await editor.ok("set_layer_visibility", { layerName: "Layer 1", visible: true });
    await editor.lua("app.sprite.layers[1].isVisible = false");
    expect((await editor.call("set_pixel", paint)).json.code).toBe("REVISION_CHANGED");
    await editor.ok("get_canvas");
    await editor.ok("set_pixel", paint);
  });

  it("closing, reopening, creating and undoing never bring back an identity or a revision", async () => {
    const file = path.join(editor.workspace, "same.aseprite");
    const saved = await editor.ok("save_sprite_as", { filePath: file, overwrite: true });
    expect(saved.documentId, "a new name does not make another sprite").toBe(first.documentId);
    await editor.lua("app.sprite:close()");
    expect((await editor.call("set_pixel", paint)).json.code).toBe("DOCUMENT_CLOSED");
    await editor.lua(`app.open(${JSON.stringify(file)})`);
    expect((await editor.call("set_pixel", paint)).json.code, "the same file is another sprite now").toBe("DOCUMENT_CLOSED");
    expect((await editor.call("get_changes_since", { documentId: first.documentId, sinceRevision: 1 })).json).toMatchObject({ changed: true, resyncRequired: true, reason: "document_changed" });

    const seen = new Set([first.documentId]);
    for (const [name, args] of [["aseprite_status", {}], ["new_sprite", { width: 8, height: 8 }], ["new_sprite", { width: 8, height: 8 }]] as const) {
      const { documentId } = await editor.ok(name, args);
      expect(seen.has(documentId), name).toBe(false);
      seen.add(documentId);
    }
    let revision = 1;
    for (const [name, args] of [["set_pixel", paint], ["undo", {}], ["redo", {}], ["undo", {}], ["create_layer", { name: "A" }]] as const) {
      const answer = await editor.ok(name, args);
      expect(answer.revision, name).toBeGreaterThan(revision);
      revision = answer.revision;
    }
  });

  it("opening a file that is already open goes back to it, with the changes not saved yet", async () => {
    const file = path.join(editor.workspace, "open.aseprite");
    await editor.ok("save_sprite_as", { filePath: file, overwrite: true });
    await editor.ok("set_pixel", paint);
    await editor.ok("new_sprite", { width: 4, height: 4 });
    expect(await editor.ok("open_sprite", { filePath: file })).toMatchObject({ documentId: first.documentId, alreadyOpen: true, isModified: true });
    expect(await editor.lua("return tostring(#app.sprites)")).toBe("2");
    const { openDocuments, documentId } = await editor.ok("aseprite_status");
    expect(documentId).toBe(first.documentId);
    expect(openDocuments).toHaveLength(2);
    expect(openDocuments).toContainEqual({ documentId, filename: file, isModified: true, isActive: true });
  });

  it("the server knows the sprite and the revision of the editor without asking", async () => {
    await userOpensAnother("known.aseprite");
    await editor.ok("aseprite_status");
    await editor.ok("create_frame");
    await editor.ok("create_frame");
    // This tool answers from what the server knows, and used to need a call to aseprite_status first.
    const other = await editor.connectClient();
    const plan = { name: "walk", authorId: "tester", targetSelection: { frameRange: { from: 1, to: 3 } } };
    let created = await editor.call("create_animation_workflow", plan, other);
    for (let attempt = 0; attempt < 50 && created.text.includes("connected Aseprite bridge"); attempt++) {
      await sleep(50);
      created = await editor.call("create_animation_workflow", plan, other);
    }
    expect(created.json).toMatchObject({ success: true, sprite: path.join(editor.workspace, "known.aseprite") });
    const known = async () => (await editor.ok("get_animation_workflow", {}, other)).currentRevision;
    const real = async () => (await editor.ok("aseprite_status")).revision;
    expect(await known()).toBe(await real());
    await editor.ok("set_pixel", paint);
    expect(await known(), "a change of another client").toBe(await real());
    await editor.lua(USER_STROKE);
    const revision = await real();
    await expect.poll(known, { message: "a change of the user" }).toBe(revision);
    await editor.ok("render_animation_preview", { includeGif: true });
    expect(await known(), "a preview uses a temporary sprite").toBe(await real());
    expect(await editor.ok("get_animation_workflow", {}, other)).toMatchObject({ active: true });
  });

  it("of two clients that read the same revision, only the first one changes it", async () => {
    const other = await editor.connectClient();
    expect((await editor.call("set_pixel", paint, other)).json.code, "a client that read nothing").toBe("DOCUMENT_REQUIRED");
    await editor.waitConnected(other);
    await editor.ok("set_pixel", paint);
    expect((await editor.call("set_pixel", { ...paint, x: 6 }, other)).json.code).toBe("REVISION_CHANGED");
    await editor.ok("get_canvas", {}, other);
    await editor.ok("set_pixel", { ...paint, x: 6 }, other);
    expect(celPixels(await editor.sprite(), "Layer 1")).toEqual({ "0,0": RED, "1,1": GREEN, "6,1": GREEN });
  });
});
