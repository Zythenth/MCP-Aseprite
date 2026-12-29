/** Exporting a folder leaves the editor as the user had it. */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hasRealEditor, RealEditor, sleep } from "./harness/editor.js";

const RED = "#FF0000FF";
const VIEW = `local open = {} for _, s in ipairs(app.sprites) do table.insert(open, s.id .. s.filename .. tostring(s.isModified)) end
  return table.concat(open, ",") .. " | " .. (app.sprite and app.sprite.id .. app.layer.name .. app.frame.frameNumber .. app.image:getPixel(1, 1) or "none")`;

describe.skipIf(!hasRealEditor)("exporting many files", () => {
  let editor: RealEditor;
  let [input, output] = ["", ""];
  beforeAll(async () => { editor = await RealEditor.start(); });
  afterAll(async () => { await editor?.stop(); });
  beforeEach(async () => {
    [input, output] = ["in", "out"].map((name) => path.join(editor.workspace, name));
    for (const folder of [input, output]) {
      fs.rmSync(folder, { recursive: true, force: true });
      fs.mkdirSync(folder);
    }
    await editor.lua("while #app.sprites > 0 do app.sprites[1]:close() end");
  });
  const sources = async (count: number): Promise<void> => {
    await editor.lua(`for number = 1, ${count} do
      local s = Sprite(64, 48) s:newEmptyFrame() s:saveAs(string.format(${JSON.stringify(path.join(input, "art%02d.aseprite"))}, number)) s:close()
    end return ""`);
  };
  const batch = (args: Record<string, unknown> = {}) => editor.ok("batch_export_sprites", { inputDirectory: input, outputDirectory: output, ...args });

  it("keeps a sprite that was never saved, a change that was not saved, the tabs and the place of the user", async () => {
    await sources(3);
    await editor.ok("open_sprite", { filePath: path.join(input, "art01.aseprite") });
    await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
    for (const [active, warned] of [["a file with a change", true], ["a sprite without a file", true]] as const) {
      if (active === "a sprite without a file") {
        await editor.ok("new_sprite", { width: 8, height: 8 });
        await editor.ok("create_layer", { name: "Ink" });
        await editor.ok("create_frame", {});
        await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
        await editor.lua("app.frame = 1 app.layer = app.sprite.layers[1] app.cel.image:clear(Color{r=1,g=2,b=3}) return ''").catch(() => undefined);
      }
      const before = await editor.lua(VIEW);
      const { documentId } = await editor.ok("aseprite_status");
      const result = await batch({ overwrite: true, scales: [1, 2] });
      expect(result, active).toMatchObject({ success: true, filesProcessed: 3 });
      expect(result.warnings?.[0].includes("art01") ?? false, active).toBe(warned);
      expect(await editor.lua(VIEW), active).toBe(before);
      expect((await editor.ok("aseprite_status")).documentId, active).toBe(documentId);
    }
    expect(fs.readdirSync(output)).toHaveLength(6);
    expect(await editor.lua(`return Image{fromFile=${JSON.stringify(path.join(output, "art01.png"))}}:getPixel(1, 1)`), "what is on the disk").toBe("0");
  });

  it("works with nothing open, and stops before the first file when one is damaged", async () => {
    await sources(2);
    expect(await batch({ format: "spritesheet" })).toMatchObject({ outputs: [{ frames: 2 }, { frames: 2 }] });
    expect(await editor.lua(VIEW)).toBe(" | none");
    fs.writeFileSync(path.join(input, "zzz.aseprite"), fs.readFileSync(path.join(input, "art01.aseprite")).subarray(0, -30));
    expect((await editor.call("batch_export_sprites", { inputDirectory: input, outputDirectory: output, scales: [4] })).json.error).toContain("zzz.aseprite");
    expect(fs.readdirSync(output)).toHaveLength(2);
  });

  it("writes for each sprite what export_engine_assets does, and leaves out loose frames when asked", async () => {
    fs.mkdirSync(path.join(input, "units"));
    for (const [name, loose] of [["units/scout", 1], ["rock", 0]] as const) {
      await editor.ok("new_sprite", { width: 12, height: 10 });
      await editor.ok("set_pixels", { pixels: [{ x: 3 + loose, y: 3, color: RED }] });
      for (let frame = 1; frame <= 3 + loose; frame++) if (frame > 1) await editor.ok("duplicate_frame", { frameNumber: frame - 1 });
      await editor.ok("create_tag", { name: "fire", fromFrame: 1 + loose, toFrame: 3 + loose, repeats: 1 });
      await editor.ok("update_tag", { name: "fire", events: [{ frameNumber: 2 + loose, name: "shot" }] });
      await editor.ok("create_slice", { name: "muzzle", bounds: { x: 0, y: 0, width: 1, height: 1 }, data: `${1 + loose}:5,5 ${3 + loose}:7,5` });
      await editor.ok("save_sprite_as", { filePath: path.join(input, `${name}.aseprite`) });
    }
    const before = await editor.lua(VIEW), scout = path.join(output, "units/scout"), files = [`${scout}_spritesheet.png`, `${scout}.tres`, `${scout}.engine.json`];
    const args = { format: "engine", scales: [2], godotFolder: "res://art" }, at2 = files.map((file) => file.replace("scout", "scout@2x"));
    const { outputs } = await batch(args);
    expect(outputs).toEqual([
      expect.objectContaining({ godotPath: path.join(output, "rock@2x.tres"), frames: 3, tags: ["fire"], anchors: ["muzzle"], events: 1 }),
      expect.objectContaining({ godotPath: at2[1], frames: 4, warnings: [expect.stringContaining("Frame 1 is in no animation, and went in the sheet.")] }),
    ]);
    expect(await editor.lua(VIEW)).toBe(before);
    expect(fs.readFileSync(at2[1], "utf8")).toContain('path="res://art/units/scout@2x_spritesheet.png"');

    // The same as one by one, frame by frame.
    await editor.ok("open_sprite", { filePath: path.join(input, "units/scout.aseprite") });
    expect((await editor.ok("export_engine_assets", { outputDirectory: output, baseName: "alone", id: "scout", scale: 2 })).warnings).toEqual([expect.stringContaining("Frame 1")]);
    const atlas = (file: string): any => { const { image: { file: _name, ...image }, ...rest } = JSON.parse(fs.readFileSync(file, "utf8")); return { ...rest, image }; };
    expect(atlas(at2[2])).toEqual(atlas(path.join(output, "alone.engine.json")));

    // Only what is missing is done again.
    fs.rmSync(at2[1]);
    expect(await batch(args)).toMatchObject({ alreadyDone: 1, outputs: [{ alreadyDone: true, columns: 2, tags: ["fire"], events: 1 }, { frames: 4 }] });
    expect((await batch(args)).outputs[1]).toMatchObject({ alreadyDone: true, warnings: [expect.stringContaining("Frame 1")] });
    expect(files.map((file) => fs.existsSync(file.replace("scout", "scout@2x")))).toEqual([true, true, true]);
    fs.writeFileSync(at2[2], "of the user");
    expect((await editor.call("batch_export_sprites", { inputDirectory: input, outputDirectory: output, ...args })).text).toContain("Refusing to overwrite 1 existing");
    fs.rmSync(at2[2]);

    const [, tagged] = (await batch({ ...args, scales: [1], onlyTagged: true })).outputs;
    expect([tagged.frames, tagged.warnings]).toEqual([3, undefined]);
    const { frames, animations } = atlas(files[2]);
    expect(frames.map(({ anchors, events }: any) => [anchors.muzzle.x, events.map(({ name }: any) => name)])).toEqual([[5, []], [5, ["shot"]], [7, []]]);
    expect(animations).toMatchObject([{ name: "fire", loop: false, frames: [0, 1, 2] }]);
    expect(await editor.lua(`return Image{fromFile=${JSON.stringify(files[0])}}.width`)).toBe("24");

    const [, cut] = (await batch({ ...args, scales: [3], trim: true })).outputs;
    expect([cut.columns, cut.trimmed]).toEqual([undefined, { before: 4 * 12 * 10 * 9, after: expect.any(Number) }]);
    expect(atlas(files[2].replace("scout", "scout@3x"))).toMatchObject({ formatVersion: 3, canvas: { width: 36, height: 30 }, frames: Array(4).fill({ width: 3, height: 3, offset: { x: 12, y: 9 } }), regions: [] });
    expect((await batch({ ...args, scales: [3], trim: true })).outputs[1]).toMatchObject({ alreadyDone: true, trimmed: cut.trimmed });
  });

  it("a slice that cannot be a region is told, and stops nothing unless it was asked for", async () => {
    const problems = {
      outside: ["a.bounds = Rectangle(18, 10, 10, 8)", "The slice 'panel' goes out of the canvas in frame 1"],
      twice: ["local c = s:newSlice(Rectangle(3, 2, 10, 8)) c.name = 'panel' c.center = Rectangle(2, 2, 4, 4)", "There are 2 slices named 'panel'"],
      nameless: ["a.name = ''", "There is a slice with a center and without a name"],
      center: ["a.center = Rectangle(4, 4, 9, 9)", "The middle of the slice 'panel' goes out of it in frame 1"],
    };
    const folder = path.join(editor.workspace, "slices"), out = path.join(editor.workspace, "slices-out");
    for (const one of [folder, out]) fs.mkdirSync(one);
    for (const [name, [change, said]] of Object.entries(problems)) {
      await editor.lua(`local s = Sprite(24, 20) app.sprite = s
        for index, name in ipairs({ "panel", "button" }) do local a = s:newSlice(Rectangle(1, index * 4, 10, 8)) a.name = name a.center = Rectangle(2, 2, 4, 4) end
        local a = s.slices[1] if a.name ~= "panel" then a = s.slices[2] end ${change} s:saveCopyAs([[${path.join(folder, `${name}.aseprite`)}]])`);
      const alone = await editor.ok("export_engine_assets", { outputDirectory: ".", baseName: name });
      expect([alone.regions, alone.warnings], name).toEqual([["button"], [expect.stringContaining(said)]]);
      if (name !== "nameless") expect((await editor.call("export_engine_assets", { outputDirectory: ".", baseName: `${name}-asked`, regions: ["panel"] })).text).toContain(said);
      await editor.lua("app.sprite:close()");
    }
    const { outputs } = await editor.ok("batch_export_sprites", { inputDirectory: "slices", outputDirectory: "slices-out", format: "engine" });
    expect(outputs.map((output: { sourcePath: string; warnings: string[] }) => [path.basename(output.sourcePath, ".aseprite"), output.warnings])).toEqual(Object.entries(problems).sort().map(([name, [, said]]) => [name, [expect.stringContaining(said)]]));
  });

  it("refuses two sprites that would be the same file", async () => {
    await sources(1);
    for (const [other, scales] of [["art01.ase", [1]], ["art01@2x.aseprite", [1, 2]]] as const) {
      fs.copyFileSync(path.join(input, "art01.aseprite"), path.join(input, other));
      const { text } = await editor.call("batch_export_sprites", { inputDirectory: input, outputDirectory: output, format: "engine", scales, overwrite: true });
      expect(text).toMatch(/art01.*art01.* would both be written to/);
      fs.rmSync(path.join(input, other));
    }
    expect(fs.readdirSync(output)).toEqual([]);
  });

  it("goes on in another server when the first one is killed in the middle", async () => {
    await sources(40);
    const args = { inputDirectory: input, outputDirectory: output, scales: [1, 2] }, first = await editor.connectClient();
    await editor.waitConnected(first);
    const cut = editor.call("batch_export_sprites", args, first).catch(() => "cut");
    while (fs.readdirSync(output).length < 15) await sleep(5);
    process.kill((first.transport as any).pid, "SIGKILL");
    expect(await cut).toBe("cut");
    const written = (): Map<string, number> => new Map(fs.readdirSync(output).filter((name) => /^art/.test(name)).map((name) => [name, fs.statSync(path.join(output, name)).mtimeMs]));
    const before = written();
    expect(before.size).toBeLessThan(80);

    const second = await editor.connectClient();
    await editor.waitConnected(second);
    const result = await editor.ok("batch_export_sprites", args, second), after = written();
    expect(result).toMatchObject({ success: true, alreadyDone: before.size });
    expect([after.size, result.outputs.length]).toEqual([80, 80]);
    expect([...before].filter(([name, time]) => after.get(name) !== time), "files made twice").toEqual([]);
  });

  it("50 files leave the memory of the editor as it was", async () => {
    await sources(50);
    const memory = (): number => editor.memoryOf(editor.aseprite);
    await batch({ scales: [1] });
    const after: number[] = [];
    for (let round = 0; round < 3; round++) {
      await batch({ scales: [1], overwrite: true });
      after.push(memory());
    }
    console.info(`memory of the editor after 100, 150 and 200 files: ${after.map((value) => value.toFixed(0)).join(", ")} MB`);
    expect(after[2] - after[0]).toBeLessThan(20);
    expect(await editor.lua("return #app.sprites")).toBe("0");
  });
});
