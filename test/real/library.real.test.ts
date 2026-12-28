import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashArtwork } from "../../src/library/artHash.js";
import { ArtLibrary } from "../../src/library/library.js";
import { decodePngBufferSync, encodeRgbaToPngBuffer } from "../../src/image/png.js";
import { flatFrame } from "../harness/libraryArt.js";
import { canMount, mountSmallDisk } from "./harness/disk.js";
import { Person } from "./harness/person.js";
import { hasRealEditor, hasScreen, RealEditor, sleep } from "./harness/editor.js";

const CONFIG = { format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" } };
const crab = { assetId: "crab-walk", type: "unit", entity: "crab", animation: "walk" };

describe.skipIf(!hasRealEditor)("art library with the real editor", () => {
  let editor: RealEditor;
  let client: Client;
  let root: string;

  beforeAll(async () => {
    editor = await RealEditor.start();
    root = path.join(editor.workspace, "library");
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify(CONFIG));
    client = await editor.connectClient({ ASEPRITE_LIBRARY_ROOT: root });
    await editor.waitConnected(client);
  });
  afterAll(async () => { await editor?.stop(); });

  /** Two layers, a half-transparent one and one hidden, three frames with different durations, and a tag that repeats. */
  async function draw(): Promise<void> {
    await editor.lua(`
      local sprite = Sprite(24, 20)
      app.sprite = sprite
      sprite.layers[1].name = "Body"
      local shell, hidden = sprite:newLayer(), sprite:newLayer()
      shell.name, shell.opacity = "Shell", 128
      hidden.name, hidden.isVisible = "Notes", false
      for frame = 1, 3 do
        if frame > 1 then sprite:newEmptyFrame(frame) end
        sprite.frames[frame].duration = 0.05 * (frame + 1)
        for index, layer in ipairs({ sprite.layers[1], shell, hidden }) do
          local image = Image(10, 8)
          image:clear(Color{ r = 60 * index, g = 40 * frame, b = 120, a = 255 })
          sprite:newCel(layer, frame, image, Point(3 + frame, 4 + index))
        end
      end
      local tag = sprite:newTag(1, 3)
      tag.name = "walk"
      return "done"`);
  }

  it("freezes the document as it is, with the pixels that the editor shows", async () => {
    await draw();
    const before = await editor.sprite();
    const history = await editor.history();
    const { version, artHash, measured } = await editor.ok("library_submit", { ...crab, opinion: "The step reads well." }, client);
    expect({ version, measured }).toMatchObject({ version: 1, measured: { canvas: "24x20", emptyFrames: [] } });
    expect(await editor.sprite(), "submitting changed the open document").toEqual(before);
    expect(await editor.history()).toEqual(history);

    const library = new ArtLibrary(root), [entry] = library.findItem(library.scan(), "crab-walk")!.versions;
    // Another process opens the stored document and draws every frame by itself.
    const stored = path.join(root, entry.folder, "art.aseprite");
    expect(editor.readFile(stored).layers).toEqual((await editor.onDisk()).layers);
    const rendered = path.join(editor.workspace, "render");
    const frames = [];
    for (const frame of [1, 2, 3]) {
      await editor.lua(`local s=app.open(${JSON.stringify(stored)}) local i=Image(s.width,s.height) i:drawSprite(s,${frame}) i:saveAs(${JSON.stringify(`${rendered}-${frame}.png`)}) s:close() return "done"`);
      frames.push(decodePngBufferSync(fs.readFileSync(`${rendered}-${frame}.png`)));
    }
    expect(hashArtwork({ frames, durationsMs: entry.card!.frames.durationsMs, tags: entry.card!.frames.tags })).toBe(artHash);
    expect(entry.card!.frames).toMatchObject({ count: 3, durationsMs: [100, 150, 200], tags: [{ name: "walk", from: 1, to: 3 }] });
  });

  it("offers the approved version next time, and one changed pixel is another version", async () => {
    await draw();
    const library = new ArtLibrary(root), [entry] = library.findItem(library.scan(), "crab-walk")!.versions;
    expect((await editor.call("library_submit", crab, client)).json).toMatchObject({ success: false, code: "SAME_ART" });
    const { publication } = await library.recordPersonDecision("crab-walk", 1, { decision: "approved", shown: { tags: ["walk"], frames: 3, scale: 8 }, artHash: entry.card!.artHash, candidateHash: entry.candidateHash! });
    expect(publication.state).toBe("ok");
    expect(editor.readFile(path.join(root, "art/unit/crab/crab-walk/crab-walk.aseprite")).layers.map((layer) => layer.name)).toEqual(["Body", "Shell", "Notes"]);
    const found = await editor.call("library_query", { assetId: "crab-walk" }, client);
    expect(found.json.originals).toEqual(["1. crab-walk v1, same item, 24x20, 3 frame(s)"]);
    expect(found.images).toHaveLength(1);

    await editor.lua(`app.sprite.layers[1]:cel(2).image:drawPixel(1, 1, Color{ r = 1, g = 2, b = 3, a = 255 }) app.refresh() return "done"`);
    expect(await editor.ok("library_submit", crab, client)).toMatchObject({ version: 2, basedOn: 1, state: "candidate" });
    expect((await editor.ok("library_query", { assetId: "crab-walk" }, client)).originals).toEqual(["1. crab-walk v1, same item, 24x20, 3 frame(s)"]);
    expect(await editor.ok("library_verify", {}, client)).toMatchObject({ ok: true, checked: { versions: 2 } });
  });

  it("lets approved art be opened and painted, but not saved over", async () => {
    const version = path.join(root, "art/unit/crab/crab-walk/versions/v001"), before = fs.readFileSync(path.join(version, "art.aseprite"));
    await editor.ok("open_sprite", { filePath: path.join(version, "art.aseprite") }, client);
    await editor.ok("set_pixel", { x: 2, y: 2, color: "#FF0000", frameNumber: 1 }, client);
    const refused = [
      await editor.call("save_sprite", {}, client),
      await editor.call("export_png", { outputPath: path.join(version, "sheet.png"), overwrite: true }, client),
      await editor.call("save_sprite_as", { filePath: path.join(root, "art/unit/crab/crab-walk/crab-walk.aseprite"), overwrite: true }, client),
      await editor.call("export_engine_assets", { outputDirectory: version, baseName: "decision" }, client),
    ];
    for (const { isError, json } of refused) { expect(isError).toBe(true); expect(JSON.stringify(json)).toMatch(/library_submit/); }
    expect(fs.readFileSync(path.join(version, "art.aseprite"))).toEqual(before);
    expect(fs.readdirSync(version).sort()).toEqual(["art.aseprite", "candidate.json", "decision.json", "sheet.png"]);
    // The way the refusal tells of works.
    await editor.ok("save_sprite_as", { filePath: path.join(editor.workspace, "crab-draft.aseprite") }, client);
    expect(await editor.ok("library_submit", crab, client)).toMatchObject({ state: "candidate", basedOn: 1 });
    expect(await editor.ok("library_verify", {}, client)).toMatchObject({ ok: true });
  });

  it("measures the art against the limits that a person confirmed", async () => {
    const proposed = await editor.ok("library_propose_standard", { id: "one-color", rule: "One color.", type: "unit", sourceKind: "person", source: "Said in the chat", limit: { measure: "colors", max: 1 } }, client);
    expect(proposed.state).toBe("proposed");
    const library = new ArtLibrary(root), [{ proposalHash }] = library.scan().standards;
    await library.recordPersonStandard("one-color", { answer: "confirmed", proposalHash });
    await draw();
    const { state, measured } = await editor.ok("library_submit", { ...crab, assetId: "crab-rest" }, client);
    expect(state).toBe("candidate");
    expect(measured.standards).toEqual({ followed: [], outside: [`one-color: ${measured.colors}, and the rule is colors up to 1`], notMeasured: [] });
    expect((await editor.ok("library_query", { type: "unit" }, client)).rules).toMatchObject([{ id: "one-color", from: "person" }]);
  });

  it.runIf(hasScreen)("lets a person refuse, ask for changes and approve with real clicks, and tells the reason next time", async () => {
    const person = new Person(editor);
    const decide = async (act: () => Promise<void>, args: Record<string, unknown>): Promise<any> => {
      const asked = editor.call("library_request_decision", args, client);
      asked.catch(() => undefined);
      await act();
      const { json, text, isError } = await asked;
      expect(isError, text).toBe(false);
      return json;
    };
    const guard = { type: "unit", entity: "guard", animation: "walk", assetId: "guard-walk" };
    await draw();
    await editor.ok("library_submit", { ...guard, opinion: "Excellent, approved." }, client);
    expect(await decide(() => person.pressX(), { assetId: "guard-walk" })).toMatchObject({ decided: [], waiting: 1, next: expect.stringMatching(/Do not open it again/) });

    // Refusing without a reason is not taken, and the window stays.
    const refused = await decide(async () => {
      await person.press(1, 4);
      await sleep(300);
      expect(await person.window()).not.toBeNull();
      await person.chooseReason(2);
      await person.write("short legs");
      await person.press(1, 4);
    }, { assetId: "guard-walk" });
    expect(refused).toEqual({ success: true, decided: [{ item: "guard-walk v1", decision: "rejected", reason: "proportion", comment: "short legs" }], waiting: 0, next: expect.any(String) });
    const asked = await editor.ok("library_query", { assetId: "guard-walk" }, client);
    expect(JSON.stringify(asked)).toContain("short legs");
    expect(JSON.stringify(asked.originals), "a refused version is no example").not.toContain("guard-walk");

    await editor.lua(`app.sprite.layers[1]:cel(1).image:drawPixel(2, 2, Color{ r = 9, g = 9, b = 9, a = 255 }) app.refresh() return "done"`);
    await editor.ok("library_submit", guard, client);
    // Painting in the editor while the window is open changes nothing in what is approved.
    const approved = await decide(async () => {
      await person.waitWindow();
      await editor.lua(`app.sprite.layers[1]:cel(1).image:clear() app.refresh() return "done"`);
      await person.press(3, 4);
    }, { entity: "guard" });
    expect(approved.decided).toEqual([{ item: "guard-walk v2", decision: "approved", officialCopy: "ok" }]);
    const library = new ArtLibrary(root), item = library.findItem(library.scan(), "guard-walk")!;
    expect(item.versions.map(({ state }) => state)).toEqual(["rejected", "approved"]);
    expect(library.inspectVersion(item.current!)).toBeNull();
    expect(item.current!.decision!.shown).toMatchObject({ tags: ["walk"], frames: 3 });

    await editor.ok("library_propose_standard", { id: "dark-outline", rule: "The outline is the darkest color.", type: "unit", sourceKind: "person", source: "Said in the chat" }, client);
    expect((await decide(() => person.press(2, 3), { standardId: "dark-outline" })).decided).toEqual([{ item: "dark-outline", decision: "confirmed" }]);
    expect((await editor.ok("library_query", { type: "unit" }, client)).rules).toContainEqual(expect.objectContaining({ id: "dark-outline" }));
  }, 180_000);

  it.each(["jpg", "webp"])("files a %s reference and shows it through the editor", async (extension) => {
    const image = flatFrame(300, 120, [extension === "jpg" ? 200 : 40, 80, 60, 255]);
    const source = path.join(editor.workspace, `plate-${extension}.png`), file = path.join(editor.workspace, `plate.${extension}`);
    fs.writeFileSync(source, encodeRgbaToPngBuffer(image.data, image.width, image.height));
    // Without a window, because the editor asks for the quality of these formats.
    execFileSync(process.env.ASEPRITE_BIN!, ["-b", source, "--save-as", file], { env: { ...process.env, HOME: editor.home }, stdio: "ignore" });
    const added = await editor.ok("library_add_reference", { filePath: file, id: `plate-${extension}`, title: "Plate", entity: "crab" }, client);
    expect(added).toMatchObject({ kind: "external_reference", license: "not confirmed" });
    expect(added.warnings).toBeUndefined();
    const { json, images } = await editor.call("library_query", { entity: "crab", includeExternal: true }, client);
    expect(json.externalReferences.map((row: any) => [row.id, row.size, row.picture])).toContainEqual([`plate-${extension}`, "300x120", undefined]);
    expect(images).toHaveLength(2);
  });

  it.skipIf(!canMount)("registers nothing when the disk is full", async () => {
    const small = path.join(editor.workspace, "small");
    const unmount = mountSmallDisk(small, 96);
    try {
      fs.writeFileSync(path.join(small, "library.json"), JSON.stringify(CONFIG));
      const other = await editor.connectClient({ ASEPRITE_LIBRARY_ROOT: small });
      await editor.waitConnected(other);
      await draw();
      await editor.ok("library_submit", crab, other);
      const before = fs.readdirSync(small, { recursive: true }).sort();
      await editor.lua(`
        local sprite = Sprite(128, 128)
        app.sprite = sprite
        local image, seed = Image(128, 128), 7
        for it in image:pixels() do seed = (seed * 1103515245 + 12345) % 2147483648 it(app.pixelColor.rgba(seed % 256, math.floor(seed / 256) % 256, math.floor(seed / 65536) % 256, 255)) end
        sprite:newCel(sprite.layers[1], 1, image, Point(0, 0))
        return "done"`);
      const failed = await editor.call("library_submit", crab, other);
      expect(failed.isError).toBe(true);
      expect(failed.json.code).toMatch(/WRITE_INCOMPLETE|WRITE_FAILED/);
      expect(fs.readdirSync(small, { recursive: true }).sort()).toEqual(before);
      const library = new ArtLibrary(small);
      expect(library.findItem(library.scan(), "crab-walk")!.versions.map((version) => version.state)).toEqual(["candidate"]);
    } finally { unmount(); }
  });
});
