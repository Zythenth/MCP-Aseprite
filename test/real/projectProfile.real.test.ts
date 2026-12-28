import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRealEditor, hasScreen, RealEditor } from "./harness/editor.js";
import { Person } from "./harness/person.js";

const EIGHT = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

describe.skipIf(!hasRealEditor)("the example profile with the real editor", () => {
  let editor: RealEditor, client: Client;
  beforeAll(async () => {
    editor = await RealEditor.start();
    client = await editor.connectClient({ ASEPRITE_PROJECT_PROFILE: path.resolve("examples/project-profile.json") });
    await editor.waitConnected(client);
  });
  afterAll(async () => { await editor?.stop(); });

  /** A walk of 4 frames in each of 8 directions, in one flat color, with the foot in every frame. */
  const draw = (color: string, more = ""): Promise<string> => editor.lua(`
    local sprite = Sprite(32, 32)
    for number = 2, 32 do sprite:newEmptyFrame(number) end
    for number = 1, 32 do
      local image = Image(12, 20)
      image:clear(Color{ r = ${Number.parseInt(color.slice(1, 3), 16)}, g = ${Number.parseInt(color.slice(3, 5), 16)}, b = ${Number.parseInt(color.slice(5, 7), 16)} })
      sprite:newCel(sprite.layers[1], number, image, Point(8 + number % 4, 8))
    end
    for index, name in ipairs{ ${EIGHT.map((name) => `"${name}"`).join(", ")} } do sprite:newTag(index * 4 - 3, index * 4).name = "walk_" .. name end
    local foot = sprite:newSlice(Rectangle(10, 27, 1, 1))
    foot.name, foot.data = "foot", "1:12,27"
    ${more}
    app.sprite = sprite
    return "ok"`);
  const check = async (faction: string): Promise<any> => editor.ok("check_project_profile", {
    assetId: "crab-walk", faction, type: "unit", category: "ground", animation: "walk", events: EIGHT.map((_, index) => ({ frameNumber: index * 4 + 2, name: "step" })),
  }, client);

  it("accepts the art of three factions, and refuses each one the colors of the others", async () => {
    const colors: Record<string, string> = { coral: "#EF7D57", moss: "#38B764", kelp: "#41A6F6" };
    for (const [owner, color] of Object.entries(colors)) {
      await draw(color);
      for (const faction of Object.keys(colors)) {
        const { deviations } = await check(faction);
        if (faction === owner) expect(deviations, `${owner} in ${faction}`).toEqual([]);
        else expect(deviations, `${owner} in ${faction}`).toEqual([expect.objectContaining({ rule: "color", says: `${color} is not in the colors of the faction. Frame(s) 1-32. 7680 pixel(s), the first at 9,8.` })]);
      }
    }
  });

  it("looks at what the editor shows, and leaves the sprite as it was", async () => {
    await draw("#EF7D57", `
      local hidden, ghost = sprite:newLayer(), sprite:newLayer()
      hidden.isVisible = false
      sprite:newCel(hidden, 3, Image(32, 32)).image:clear(Color{ r = 1, g = 2, b = 3 })
      local spot = Image(1, 1) spot:clear(Color{ r = 239, g = 125, b = 87, a = 128 })
      sprite:newCel(ghost, 6, spot, Point(2, 3))
      sprite.tags[1].repeats = 1
      sprite.slices[1].data = "5:12,27"`);
    const { revision } = await editor.ok("aseprite_status", {}, client), history = await editor.history();
    const { deviations } = await check("coral");
    expect(deviations.map(({ says }: any) => says)).toEqual([
      "These pixels are partly transparent. Frame(s) 6. 1 pixel(s), the first at 2,3.",
      "The anchor 'foot' is missing. Frame(s) 1-4.",
      "The tag 'walk_N' plays once, and it should repeat. Frame(s) 1-4.",
    ]);
    expect([(await editor.ok("aseprite_status", {}, client)).revision, await editor.history()]).toEqual([revision, history]);
  });

  it("goes with the version to the library", async () => {
    const root = path.join(editor.workspace, "library");
    fs.mkdirSync(root);
    fs.copyFileSync("examples/library.json", path.join(root, "library.json"));
    const both = await editor.connectClient({ ASEPRITE_PROJECT_PROFILE: path.resolve("examples/project-profile.json"), ASEPRITE_LIBRARY_ROOT: root });
    await editor.waitConnected(both);
    await draw("#38B764");
    const about = { assetId: "crab-walk", faction: "coral", type: "unit", entity: "crab", animation: "walk", category: "ground", events: EIGHT.map((_, index) => ({ frameNumber: index * 4 + 2, name: "step" })) };
    expect((await editor.ok("library_submit", about, both)).measured.outsideProfile).toMatchObject([{ rule: "color", count: 7680 }]);
    expect(await editor.ok("library_verify", {}, both)).toMatchObject({ ok: false, problems: [], outsideProfile: [{ item: "crab-walk v1", state: "candidate" }] });
  });

  it.runIf(hasScreen)("takes the art to the game only after a real click, and another program rebuilds it from there", async () => {
    const root = path.join(editor.workspace, "studio");
    fs.mkdirSync(root);
    fs.copyFileSync("examples/library.json", path.join(root, "library.json"));
    const both = await editor.connectClient({ ASEPRITE_PROJECT_PROFILE: path.resolve("examples/project-profile.json"), ASEPRITE_LIBRARY_ROOT: root });
    await editor.waitConnected(both);
    await draw("#38B764");
    const step = { frameNumber: 2, name: "step" }, about = { assetId: "snail-walk", faction: "moss", type: "unit", entity: "snail", animation: "walk", category: "ground" };
    await editor.ok("library_submit", { ...about, events: [step] }, both);
    const image = path.join(editor.workspace, "art/moss/unit/snail-walk.png"), person = new Person(editor);
    const decide = async (act: () => Promise<void>): Promise<any> => {
      const asked = editor.call("library_request_decision", { assetId: "snail-walk" }, both);
      asked.catch(() => undefined);
      await act();
      return (await asked).json;
    };
    await decide(() => person.pressX());
    expect(fs.existsSync(image), "the window was closed without a decision").toBe(false);
    const { decided } = await decide(async () => { await person.waitWindow(); await person.press(3, 4); });
    expect(decided).toEqual([{ item: "snail-walk v1", decision: "approved", officialCopy: "ok", projectCopy: { state: "ok", files: ["art/moss/unit/snail-walk.png", "art/moss/unit/snail-walk.json"] } }]);

    const story = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("harness/rebuild.mjs", import.meta.url)), image.replace(/png$/, "json"), path.join(editor.workspace, "rebuilt")], { encoding: "utf8" }));
    expect(story.map(({ action, direction, steps }: any) => [action, direction, steps.length])).toEqual(EIGHT.map((direction) => ["walk", direction, 4]));
    expect(story[0].steps[1]).toMatchObject({ anchors: { foot: { x: 12, y: 27 } }, events: ["step"] });
    for (const frame of [1, 18, 32]) {
      await editor.ok("export_png", { outputPath: `one-${frame}.png`, frameNumber: frame }, both);
      const [left, right] = [path.join(editor.workspace, `one-${frame}.png`), path.join(editor.workspace, `rebuilt/${frame - 1}.png`)].map((file) => PNG.sync.read(fs.readFileSync(file)));
      expect(left.data.equals(right.data), `frame ${frame}`).toBe(true);
    }
    expect((await editor.ok("library_verify", {}, both)).problems).toEqual([]);
  });
});
