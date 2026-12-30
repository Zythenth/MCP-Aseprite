import { createHash } from "node:crypto";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { celPixels, hasRealEditor, hasScreen, RealEditor, sleep, SLACK } from "./harness/editor.js";

const RED = "#FF0000FF", GREEN = "#00FF00FF", BLUE = "#0000FFFF";
const rows = (count: number, color = RED) => Array.from({ length: count }, (_, index) => ({ x: index % 30, y: Math.floor(index / 30), color }));

describe.skipIf(!hasRealEditor)("painting that the user sees, in the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start(); });
  afterAll(async () => { await editor?.stop(); });

  const pixels = async (sprite = "app.sprite") => celPixels(await editor.sprite(sprite), "Layer 1");
  const count = async (color: string, sprite?: string) => Object.values(await pixels(sprite)).filter((value) => value === color).length;
  /** A green pixel in the corner, and a cel of the size of the sprite. */
  const start = async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 });
    await editor.ok("set_pixel", { x: 31, y: 31, color: GREEN });
    await editor.lua("app.command.FitScreen() return ''");
  };
  const paint = (amount: number, color = RED) => {
    let ended = false;
    const answer = editor.call("set_pixels", { pixels: rows(amount, color) }).then(({ json }) => { ended = true; return json; });
    return { answer, ended: () => ended };
  };
  const command = async (code: string) => { await editor.lua(`${code} return ''`); };

  it.runIf(hasScreen)("shows the pixels one after the other, in the time asked, and leaves one step", async () => {
    await start();
    await sleep(300);
    const states = new Set<string>(), began = Date.now();
    const { answer, ended } = paint(300);
    while (!ended()) {
      const { data, stride, height } = editor.screen(), hash = createHash("md5");
      for (let y = 100; y < height - 60; y += 3) hash.update(data.subarray(y * stride + 200, (y + 1) * stride));
      states.add(hash.digest("hex"));
      await sleep(2);
    }
    const took = Date.now() - began;
    expect(await answer).toMatchObject({ success: true, pixelsModified: 300, bounds: { x: 0, y: 0, width: 30, height: 10 } });
    expect(states.size).toBeGreaterThanOrEqual(process.env.CI ? 100 : 270);
    expect(took).toBeGreaterThan(300 * 16 * 0.85);
    if (!process.env.CI) expect(took).toBeLessThan(300 * 16 * 1.15);
    expect(await editor.history()).toEqual({ undo: 2, redo: 0 });
    await editor.ok("undo");
    expect(await pixels()).toEqual({ "31,31": GREEN });
    await editor.ok("redo");
    expect(await count(RED)).toBe(300);
  });

  it.runIf(hasScreen)("the status bar tells how much is painted, and not the undoing behind it", async () => {
    await start();
    const bar = () => {
      const { data, stride, height } = editor.screen(), hash = createHash("md5");
      for (let y = height - 88; y < height - 66; y++) hash.update(data.subarray(y * stride + 64 * 4, y * stride + 500 * 4));
      return hash.digest("hex");
    };
    const shows = async (words: string) => { await command(`app.tip("${words}", 0.1)`); await sleep(200); return bar(); };
    const before = await shows("before");
    const seen = [before];
    const { answer, ended } = paint(64);
    while (!ended()) { if (bar() !== seen.at(-1)) seen.push(bar()); await sleep(2); }
    await answer;
    await sleep(100);
    if (bar() !== seen.at(-1)) seen.push(bar());

    // A state may be too short to be seen, and a busy computer paints more in each step.
    // All that was seen has to be a count, going up, and the last one is the end.
    const words = new Map([[await shows("MCP: painted 64 pixels"), 65]]);
    for (const done of new Set([16, 32, 48, 64, ...Array(64).keys()])) {
      if (!seen.slice(1).every((state) => words.has(state))) words.set(await shows(`MCP: painting, ${done} of 64 pixels`), done);
    }
    const counts = [...new Set(seen.slice(1))].map((state) => words.get(state) ?? "something else");
    expect(counts.length, "at least one of the painting, and the end").toBeGreaterThan(1);
    expect(counts).toEqual([...counts].sort((a, b) => Number(a) - Number(b)));
    expect(counts).not.toContain("something else");
    expect(counts.at(-1)).toBe(65);
  });

  it("the speed of the live painting is the speed on the screen", async () => {
    await start();
    await editor.ok("start_live_painting", { title: "Icon", stages: ["sketch", "blocks", "shadows", "details"], speed: "slow" });
    const times: number[] = [];
    for (const [stage, color, speed] of [["sketch", RED, "slow"], ["blocks", BLUE, "fast"], ["shadows", RED, "fast"], ["details", BLUE, "fast"]] as const) {
      await editor.ok("set_live_painting_speed", { speed });
      await editor.ok("begin_live_painting_stage", { stage, description: stage });
      const began = Date.now();
      await editor.ok("set_pixels", { pixels: rows(60, color) });
      times.push(Date.now() - began);
      await editor.ok("complete_live_painting_stage");
    }
    await editor.ok("finish_live_painting");
    expect(times[0]).toBeGreaterThan(60 * 48 * 0.85);
    if (!process.env.CI) expect(times[0]).toBeLessThan(60 * 48 * 1.15);
    // Without the wait, it is 12 times faster. The rest is what the computer takes. A shared one may stop for a while,
    // which only makes a painting slower, so the fastest of the three tells what the speed is.
    expect(Math.min(...times.slice(1)), `${times} ms`).toBeLessThan(times[0] / (SLACK === 1 ? 3 : 2));
  });

  // Windows has no signal that stops a program for a while.
  it.skipIf(process.platform === "win32")("catches up when the computer held it back", async () => {
    await start();
    const time = async (held: number): Promise<number> => {
      const began = Date.now(), { answer } = paint(300, held ? BLUE : RED);
      if (held) {
        await sleep(500);
        editor.aseprite.kill("SIGSTOP");
        try { await sleep(held); } finally { editor.aseprite.kill("SIGCONT"); }
      }
      expect(await answer).toMatchObject({ pixelsModified: 300 });
      return Date.now() - began;
    };
    const usual = await time(0), late = await time(2_500);
    expect(late, `usually ${usual} ms`).toBeLessThan(Math.max(usual, 3_000) + 1_900);
  });

  it("the editor goes on answering, and nobody else writes in the middle", async () => {
    await start();
    const other = await editor.connectClient();
    await editor.waitConnected(other);
    const { answer, ended } = paint(300);
    await sleep(100);
    const waits: number[] = [];
    // Few enough for the other calls to come while it still paints, also in a slow computer.
    while (!ended() && waits.length < 30) {
      const began = performance.now();
      await editor.ok("aseprite_status", {}, other);
      waits.push(performance.now() - began);
    }
    waits.sort((a, b) => a - b);
    if (!process.env.CI) expect(waits.at(-3)).toBeLessThan(50);
    for (const [tool, args] of [["set_pixel", { x: 5, y: 20, color: BLUE }], ["undo", {}], ["save_sprite_as", { filePath: path.join(editor.workspace, "middle.aseprite") }]] as const) {
      if (ended()) break;
      const { json } = await editor.call(tool, args, other);
      if (!ended()) expect(json, tool).toMatchObject({ code: "PAINTING", details: { total: 300 } });
    }
    await answer;
    expect(await count(RED)).toBe(300);
    expect(await editor.history()).toEqual({ undo: 2, redo: 0 });
  });

  it.runIf(hasScreen)("pauses, goes on and stops from its window, and stopping leaves nothing", async () => {
    await start();
    const click = (button: "pause" | "stop") => editor.input(button === "pause" ? "move 890 255" : "move 1060 255", "click");
    const { answer, ended } = paint(200);
    await sleep(400);
    click("pause");
    await sleep(100);
    const paused = await count(RED);
    await sleep(400);
    expect(ended()).toBe(false);
    expect(await count(RED)).toBe(paused);
    expect(paused).toBeGreaterThan(5);
    click("pause");
    await sleep(300);
    expect(await count(RED)).toBeGreaterThan(paused);
    click("stop");
    expect(await answer).toMatchObject({ code: "PAINTING_STOPPED", details: { takenBack: true, total: 200 } });
    expect(await pixels()).toEqual({ "31,31": GREEN });
    expect((await editor.history()).undo).toBe(1);
    await editor.ok("set_pixel", { x: 0, y: 0, color: BLUE });
  });

  it.runIf(hasScreen)("undoing in the middle stops it, and takes nothing else", async () => {
    await start();
    const { answer } = paint(200);
    await sleep(500);
    editor.input("combo Control_L z");
    expect(await answer).toMatchObject({ code: "PAINTING_STOPPED", error: expect.stringContaining("user") });
    expect(await pixels()).toEqual({ "31,31": GREEN });
  });

  it.runIf(hasScreen)("what the user draws in the middle stays, over and under the painting", async () => {
    await start();
    await command(`app.activeTool="pencil" app.fgColor=Color(0,0,255) app.activeBrush=Brush(1)`);
    const { answer } = paint(250);
    await sleep(600);
    editor.input("move 480 560", "down", "move 520 580", "move 560 600", "up");
    const json = await answer;
    expect(json).toMatchObject({ success: true, pixelsModified: 250, warnings: [expect.stringContaining("The user changed the sprite")] });
    const drawn = await count(BLUE);
    expect(drawn).toBeGreaterThan(1);
    expect(await count(RED)).toBe(250);
    const { undo } = await editor.history();
    expect(undo).toBeLessThan(25);
    for (let step = 0; step < undo; step++) await command("app.undo()");
    expect(await pixels()).toEqual({});
    for (let step = 0; step < undo; step++) await command("app.redo()");
    expect([await count(RED), await count(BLUE), await count(GREEN)]).toEqual([250, drawn, 1]);
  });

  it("another tab, another frame and another layer of the user are left where they are", async () => {
    await start();
    await command("_G.painted = app.sprite app.sprite:newEmptyFrame(2) app.sprite:newLayer().name = 'Mine' app.frame = 1 app.layer = app.sprite.layers[1]");
    await editor.ok("get_canvas");
    const first = paint(150);
    await sleep(300);
    await command("app.frame = 2 app.layer = app.sprite.layers[2]");
    expect(await first.answer).toMatchObject({ success: true, layer: "Layer 1", frameNumber: 1 });
    expect(await editor.lua("return app.layer.name .. app.frame.frameNumber")).toBe("Mine2");
    expect(await count(RED)).toBe(150);
    await command("app.layer = app.sprite.layers[1] app.frame = 1");
    await editor.ok("get_canvas");
    const second = paint(150, BLUE);
    await sleep(300);
    await command("Sprite(8, 8)");
    expect(await second.answer).toMatchObject({ success: true, pixelsModified: 150 });
    expect(await editor.lua("return app.sprite.width .. ' ' .. painted.undoHistory.undoSteps")).toBe("8 6");
    expect([await count(BLUE, "painted"), await count(GREEN, "painted")]).toEqual([150, 1]);
    expect((await editor.history()).undo).toBe(0);
    await command("app.sprite:close() app.sprite = painted");
  });

  it.runIf(hasScreen)("closing, saving and resizing in the middle lose nothing", async () => {
    const file = path.join(editor.workspace, "saved.aseprite");
    await start();
    await editor.ok("save_sprite_as", { filePath: file });
    await command("app.command.FitScreen()");
    const saving = paint(200);
    await sleep(400);
    editor.input("combo Control_L s");
    expect(await saving.answer).toMatchObject({ success: true, pixelsModified: 200 });
    await sleep(200);
    expect(await editor.lua("return tostring(app.sprite.isModified)")).toBe("false");
    expect(Object.values(celPixels(editor.readFile(file), "Layer 1")).filter((color) => color === RED)).toHaveLength(200);
    expect((await editor.history()).undo).toBe(2);

    await editor.ok("get_canvas");
    const resizing = paint(200, BLUE);
    await sleep(400);
    await command("app.command.CanvasSize{ ui = false, left = 2, top = 0, right = 0, bottom = 0 }");
    expect((await resizing.answer).pixelsModified).toBe(200);
    expect((await pixels())["2,0"]).toBe(BLUE);
    expect(await count(BLUE)).toBe(200);

    await editor.ok("get_canvas");
    const closing = paint(200, GREEN);
    await sleep(400);
    await command("app.sprite:close()");
    expect((await closing.answer).code).toBe("DOCUMENT_CLOSED");
    await start();
  });

  it("a full history loses its oldest steps, never what is painted", async () => {
    try {
      await editor.ok("new_sprite", { width: 512, height: 512 });
      await command("app.preferences.undo.size_limit = 1");
      const noise = (seed: number) => Array.from({ length: 512 }, (_, index) => ({ x: (index * 37 + seed * 11) % 512, y: (index * 101 + seed) % 512, color: index % 2 ? RED : BLUE }));
      for (let seed = 1; seed <= 2; seed++) {
        await editor.ok("draw_rectangle", { x: 0, y: 0, width: 512, height: 512, color: `#00FF0${seed}FF`, filled: true });
        const wanted = noise(seed), { warnings } = await editor.ok("set_pixels", { pixels: wanted });
        expect(warnings).toBeUndefined();
        const right = await editor.lua(`local image, right = app.cel.image, 0
          for index = 0, 511 do
            local color = Color(image:getPixel((index * 37 + ${seed * 11}) % 512, (index * 101 + ${seed}) % 512))
            if color.red == (index % 2) * 255 and color.blue == 255 - color.red and color.green == 0 then right = right + 1 end
          end
          return right`);
        expect(right).toBe("512");
      }
      await command("app.preferences.undo.allow_nonlinear_history = true");
      const before = await pixels(), { undo } = await editor.history();
      await editor.ok("set_pixels", { pixels: rows(100, GREEN) });
      expect((await editor.history()).undo).toBeLessThanOrEqual(undo + 1);
      await editor.ok("undo");
      expect(await pixels()).toEqual(before);
    } finally {
      await command("app.preferences.undo.size_limit = 0 app.preferences.undo.allow_nonlinear_history = false");
    }
  }, 60_000);

  it("the layer goes away in the middle: it says so and the editor goes on", async () => {
    await start();
    await command("app.sprite:newLayer().name = 'Other' app.layer = app.sprite.layers[1]");
    await editor.ok("get_canvas");
    const { answer } = paint(200);
    await sleep(400);
    await command("app.sprite:deleteLayer(app.sprite.layers[1])");
    expect((await answer).success).toBe(false);
    expect((await editor.sprite()).layers.map((layer: any) => layer.name)).toEqual(["Other"]);
    await editor.ok("get_canvas");
    await editor.ok("set_pixel", { x: 0, y: 0, color: BLUE });
  });

  it("the daemon falls in the middle: it is painted once, and the answer says it", async () => {
    await start();
    const { answer } = paint(200);
    await sleep(500);
    const ended = new Promise((resolve) => editor.daemon.once("exit", resolve));
    editor.daemon.kill("SIGKILL");
    await ended;
    await editor.startDaemon();
    expect(await answer).toMatchObject({ success: true, pixelsModified: 200 });
    await editor.waitConnected();
    expect(await count(RED)).toBe(200);
    expect((await editor.history()).undo).toBe(2);
  }, 60_000);

  it("the client gives up in the middle: it stops, and nothing is left", async () => {
    await start();
    const controller = new AbortController();
    const asked = editor.client.callTool({ name: "set_pixels", arguments: { pixels: rows(200) } }, undefined, { signal: controller.signal }).catch(() => undefined);
    await sleep(500);
    controller.abort();
    await asked;
    await expect.poll(pixels, { timeout: 5000 }).toEqual({ "31,31": GREEN });
    await sleep(300);
    expect(await pixels()).toEqual({ "31,31": GREEN });
    await editor.ok("get_canvas");
    await editor.ok("set_pixel", { x: 0, y: 0, color: BLUE });
  });

  it("erasing, shapes and fills are shown too, also in indexed color, and large ones take no more memory", async () => {
    await editor.ok("new_sprite", { width: 512, height: 512 });
    await editor.ok("set_pixel", { x: 511, y: 511, color: GREEN });
    const before = editor.memoryOf(editor.aseprite);
    expect(await editor.ok("draw_rectangle", { x: 0, y: 0, width: 500, height: 500, color: RED, filled: true })).toMatchObject({ pixelsModified: 250_000 });
    expect(await editor.ok("flood_fill", { x: 3, y: 3, color: BLUE })).toMatchObject({ pixelsModified: 250_000 });
    expect(editor.memoryOf(editor.aseprite) - before).toBeLessThan(120);
    expect(await editor.history()).toEqual({ undo: 3, redo: 0 });
    await editor.ok("undo", { steps: 2 });
    expect(await pixels()).toEqual({ "511,511": GREEN });

    await start();
    await editor.ok("set_pixels", { pixels: rows(40) });
    await editor.ok("erase_pixels", { points: rows(20).map(({ x, y }) => ({ x, y })) });
    expect(await count(RED)).toBe(20);
    await command("app.command.ChangePixelFormat{ format = 'indexed' }");
    await editor.ok("get_canvas");
    await editor.ok("draw_line", { x1: 0, y1: 5, x2: 20, y2: 5, color: RED });
    const line = Object.keys(await pixels()).filter((at) => at.endsWith(",5"));
    expect(line).toHaveLength(21);
  }, 60_000);
});
