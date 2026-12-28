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
    const memory = (): number => Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${editor.aseprite.pid}/status`, "utf8"))![1]) / 1024;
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
