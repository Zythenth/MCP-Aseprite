import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { SharedBridgeClient } from "../../src/bridge/sharedClient.js";
import { BridgeState } from "../../src/bridge/state.js";
import { decodePngBase64Sync } from "../../src/image/png.js";
import { TOOL_NAMES, toolClass } from "../../src/mcp/toolClasses.js";
import { readLabel } from "../harness/readLabel.js";
import { celPixels, hasRealEditor, hasScreen, RealEditor, sleep } from "./harness/editor.js";

const RED = "#FF0000FF", BLUE = "#0000FFFF";
const row = (y: number, count = 20, color = RED) => [{ line: [0, y, count - 1, y], color }];
/** What is said about a result, by who got it. */
const evaluated = (json: any) => ({ resultId: json.intervention.resultId, evaluation: `A straight row, where it should be, after ${json.intervention.number - 1} others.`, decision: "continue" });

describe.skipIf(!hasRealEditor)("painting in steps, in the real editor", () => {
  let editor: RealEditor;
  let other: Client;
  beforeAll(async () => {
    editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_STEPS: "", ASEPRITE_PAINTING_INTERVAL: "1" } });
    other = await editor.connectClient();
    await editor.waitConnected(other);
  });
  afterAll(async () => { await editor?.stop(); });

  const pixels = async () => celPixels(await editor.sprite(), "Layer 1");
  const start = () => editor.ok("new_sprite", { width: 32, height: 32 });
  const observe = async (args: Record<string, unknown> = {}, client?: Client) => editor.ok("observe_painting", args, client);
  const paint = (authorization: string | undefined, strokes: unknown[], more: Record<string, unknown> = {}, client?: Client) =>
    editor.call("paint_intervention", { strokes, authorization, intention: "one row of the wall", pass: "blocks", ...more }, client);

  /** What a look says when the last result was not evaluated. */
  const askedAgain = async () => {
    const { json, text, images } = await editor.call("observe_painting");
    expect(json).toMatchObject({ code: "EVALUATION_REQUIRED" });
    return { json, text, images, resultId: readLabel(images[0].data)! };
  };

  /** A program that talks to the daemon by itself. */
  const raw = async (command: string, params: Record<string, unknown>) => {
    const dispatcher = new CommandDispatcher();
    const peer = new SharedBridgeClient(dispatcher, new BridgeState(), { host: "127.0.0.1", port: editor.port, token: editor.token, access: editor.access });
    await peer.connect();
    try {
      const { documentId: id, revision } = await dispatcher.send<any>("aseprite_status");
      return await dispatcher.send(command, params, 5_000, { document: { id, revision } });
    } finally { await peer.close(); }
  };

  it("each intervention needs a new look, an evaluation and a decision, and all of it is in the log", async () => {
    await start();
    let { authorization, limits } = await observe();
    expect(limits).toEqual({ pixels: 64, fill: 4096, area: 576 });
    for (let y = 0; y < 10; y++) {
      const { json, isError, images } = await paint(authorization, row(y)) as any;
      expect(isError, JSON.stringify(json)).toBe(false);
      expect(json).toMatchObject({ pixelsModified: 20, intervention: { number: y + 1 } });
      expect(json.authorization).toBeUndefined();
      expect(images.length).toBeGreaterThan(0);
      expect((await editor.call("observe_painting")).json).toMatchObject({ code: "EVALUATION_REQUIRED" });
      expect((await editor.call("observe_painting", { ...evaluated(json), resultId: "x" })).json).toMatchObject({ code: "EVALUATION_REQUIRED" });
      ({ authorization } = await observe(evaluated(json)));
    }
    expect((await editor.history()).undo).toBe(10);
    const log = await editor.ok("get_painting_log");
    expect(log).toMatchObject({ steps: true, total: 10 });
    log.interventions.forEach((entry: any, index: number) => {
      expect(entry).toMatchObject({ number: index + 1, intention: "one row of the wall", pass: "blocks", decision: "continue", pixelsChanged: 20, observed: { hash: expect.stringMatching(/^[0-9a-f]{16}$/) } });
      expect(entry.revision).toBe(entry.observed.revision + 1);
    });
    expect(new Set(log.interventions.map((entry: any) => entry.observed.hash)).size, "each one was decided on another picture").toBe(10);
  });

  it("the close view is what the file has there, and the other views show the shape and what changed", async () => {
    await start();
    const { authorization } = await observe();
    const painted = await paint(authorization, [{ color: "#808080FF", rectangle: [20, 3, 8, 4] }, { color: "#FF0000FF", pixels: [[21, 4]] }]);
    const seen = await editor.call("observe_painting", { ...evaluated(painted.json), also: ["silhouette", "difference"] });
    const { view } = seen.json;
    expect(view).toMatchObject({ whole: { scale: 8 }, changedPart: { width: 12, height: 12, scale: 16 }, silhouette: { scale: 6 }, difference: { pixels: 21, width: 12, height: 12 } });
    expect(view.background, "not the gray of the drawing").not.toBe("#808080");
    expect(seen.images).toHaveLength(4);
    const background = [1, 3, 5].map((at) => parseInt(view.background.slice(at, at + 2), 16));
    const file = celPixels(await editor.onDisk(), "Layer 1");
    expect(Object.keys(file)).toHaveLength(21);
    for (const { images, json } of [seen, painted]) {
      const part = decodePngBase64Sync(images[1].data), { x, y, width, height, scale } = json.view.changedPart;
      expect(Math.ceil(part.width / 28) * Math.ceil(part.height / 28)).toBeLessThanOrEqual(60);
      const shown: Record<string, string> = {};
      for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
        const at = ((row * scale + 7) * part.width + column * scale + 7) * 4, color = [...part.data.subarray(at, at + 4)];
        if (color.slice(0, 3).join() !== background.join()) shown[`${x + column},${y + row}`] = `#${Buffer.from(color).toString("hex").toUpperCase()}`;
      }
      expect(shown).toEqual(file);
    }
  });

  it("asks about a meeting of two parts that looks wrong, once, in the picture where it was painted", async () => {
    await start();
    const rows = (color: string, from: number, count: number) => ({ color, pixels: Array.from({ length: 12 * count }, (_, at) => [5 + at % 12, from + Math.floor(at / 12)]) });
    let { authorization } = await observe();
    const said: Array<string | undefined> = [];
    const step = async (strokes: unknown[]) => {
      const { json, isError } = await paint(authorization, strokes);
      expect(isError, JSON.stringify(json)).toBe(false);
      said.push(json.question);
      ({ authorization } = await observe(evaluated(json)));
      return json;
    };
    for (const [top, color] of [[2, "#4C74B4FF"], [12, "#A93845FF"]] as const) {
      await step([{ color: "#20182AFF", rectangle: [4, top, 14, 10] }]);
      for (const from of [top + 1, top + 5]) await step([rows(color, from, 4)]);
    }
    const asked = said.filter(Boolean);
    expect(asked, JSON.stringify(said)).toHaveLength(1);
    expect(asked[0]).toContain("Answer it in 'evaluation'");
    // The red one now covers the outline of the other.
    await step([rows("#A93845FF", 11, 2)]);
    expect(said.at(-1)).toBeUndefined();
  });

  it("many sent at once, without reading any answer: only one paints", async () => {
    await start();
    const { authorization } = await observe();
    const answers = await Promise.all([
      ...[1, 2, 3].map((y) => paint(authorization, row(y))), ...[4, 5].map((y) => paint(authorization, row(y))),
      editor.call("set_pixels", { pixels: [{ x: 9, y: 9, color: RED }], authorization, intention: "one more" }), paint(undefined, row(6)), paint("0123456789abcdef", row(7)),
    ]);
    expect(answers.filter((answer: any) => answer?.json?.pixelsModified).length).toBe(1);
    expect(Object.keys(await pixels())).toHaveLength(20);
    expect((await editor.history()).undo).toBe(1);

    // Nor with the next look sent along, whichever comes first.
    const known = evaluated(answers.find((answer: any) => answer?.json?.pixelsModified)!.json);
    const next = (await observe(known)).authorization;
    const sent = await Promise.all([paint(next, row(8)), editor.call("observe_painting"), paint(next, row(9)), editor.call("observe_painting", known), paint(next, row(10))]);
    expect(sent.filter((answer: any) => answer.json?.pixelsModified).length).toBeLessThanOrEqual(1);
    const { interventions } = await editor.ok("get_painting_log");
    expect((await editor.history()).undo).toBe(interventions.length);
    expect(interventions.length).toBeLessThanOrEqual(2);
    expect(interventions[1]?.decision, "nobody evaluated what they had not seen").toBeUndefined();
  });

  it("every way of painting is closed, also for a program that talks to the daemon by itself", async () => {
    await start();
    // Something to paint over, made by the user.
    await editor.lua(`app.useTool{tool="rectangle",color=Color(0,0,255),brush=Brush(1),points={Point(5,25),Point(12,30)}} app.sprite:newFrame(1)
      app.useTool{tool="pencil",color=Color(0,0,255),brush=Brush(1),frame=2,points={Point(25,5)}} app.frame = 1 return ''`);
    const kept = await pixels(), history = await editor.history();
    const pose = { action: "walk", directions: 4, frames: 6, fps: 10, stridePx: 4, style: "retro", tagPrefix: "hero" };
    const area = { x: 0, y: 0, width: 5, height: 5 };
    const ways: Array<[string, Record<string, unknown>]> = [
      ["set_pixel", { x: 1, y: 1, color: RED }], ["set_pixels", { pixels: [{ x: 1, y: 1, color: RED }] }], ["erase_pixels", { pixels: [{ x: 1, y: 1 }] }],
      ["draw_line", { x1: 0, y1: 0, x2: 5, y2: 5, color: RED }], ["draw_rectangle", { ...area, color: RED, filled: true }], ["draw_ellipse", { ...area, color: RED }],
      ["flood_fill", { x: 0, y: 0, color: RED }], ["replace_color", { fromColor: "#00000000", toColor: RED }],
      ["paint_intervention", { strokes: row(1) }], ["apply_ordered_dither", { region: area, colorA: RED, colorB: BLUE, over: "everything" }],
      ["set_tile_pixels", { tilesetIndex: 1, tileIndex: 1, pixels: [{ x: 1, y: 1, color: RED }] }], ["set_tiles", { tiles: [{ x: 0, y: 0, tileIndex: 1 }] }],
      ["batch_animation_edits", { operations: [{ op: "set_pixels", pixels: [{ x: 1, y: 1, color: RED }] }] }],
      ["create_pixel_art_tween", { fromFrame: 1, toFrame: 2, inBetweenFrames: 2 }], ["create_smear_frame", { fromFrame: 1, toFrame: 2 }],
      ["generate_directional_animation_from_key_poses", { ...pose, keyPoses: ["N", "E", "S", "W"].map((direction) => ({ direction, frameNumbers: [1, 2] })) }],
    ];
    const painting = TOOL_NAMES.filter((name) => ["paint", "fill", "composite"].includes(toolClass(name)));
    // Mirroring copies frames that are already done.
    expect(ways.map(([tool]) => tool).sort()).toEqual(painting.filter((name) => name !== "mirror_directional_animation").sort());
    await editor.ok("aseprite_status");
    for (const [tool, args] of ways) {
      const { json, images, text } = await editor.call(tool, args);
      expect([tool, json?.code], text).toEqual([tool, toolClass(tool) === "composite" ? "NOT_IN_STEPS" : "OBSERVE_FIRST"]);
      expect(images.length, `${tool} shows what it would do`).toBe(json.proposal ? 1 : 0);
      if (tool !== "batch_animation_edits" && toolClass(tool) === "composite") expect(json.proposal.length).toBeGreaterThan(0);
    }
    const pixel = { x: 1, y: 1, color: RED };
    await expect(raw("set_pixel", pixel)).rejects.toMatchObject({ code: "OBSERVE_FIRST" });
    await expect(raw("run_together", { label: "x", steps: [{ command: "set_pixel", params: pixel }] })).rejects.toMatchObject({ code: "NOT_IN_STEPS" });
    expect(await pixels()).toEqual(kept);
    expect(await editor.history()).toEqual(history);
    expect(await editor.lua("return #app.sprite.frames")).toBe("2");
  });

  it("the authorization is of one conversation, one state of the sprite, one layer and one frame", async () => {
    await start();
    const { authorization } = await observe();
    await editor.ok("aseprite_status", {}, other);
    expect((await paint(authorization, row(1), {}, other)).json.code).toBe("OBSERVE_FIRST");

    await editor.lua(`app.useTool{tool="pencil",color=Color(0,0,255),brush=Brush(1),points={Point(5,25),Point(12,25)}} return ''`);
    expect((await paint(authorization, row(2))).json.code).toMatch(/REVISION_CHANGED|OBSERVE_FIRST/);
    const second = await observe();
    await editor.lua("_G.first = app.sprite Sprite(8, 8) return ''");
    expect((await paint(second.authorization, row(2))).json.code, "in the other sprite").toBe("OBSERVE_FIRST");
    await editor.lua("app.sprite:close() app.sprite = first return ''");

    await editor.ok("aseprite_status");
    await editor.ok("create_layer", { name: "Top" });
    const third = await observe({ layerName: "Layer 1" });
    expect((await paint(third.authorization, row(3), { layerName: "Top" })).json).toMatchObject({ code: "OBSERVE_FIRST", error: expect.stringContaining("Layer 1") });
    expect((await paint(third.authorization, row(3))).json, "it goes to the layer that was observed").toMatchObject({ layer: "Layer 1", pixelsModified: 20 });
    expect((await editor.sprite()).layers.map(({ name }) => name)).toEqual(["Layer 1", "Top"]);
  });

  it("a new cel full of a color is a painting, and an empty one is not", async () => {
    await start();
    await editor.ok("create_layer", { name: "Base" });
    const cel = { layerName: "Base", frameNumber: 1, color: RED };
    expect((await editor.call("create_cel", cel)).json.code).toBe("OBSERVE_FIRST");
    await expect(raw("run_together", { label: "x", steps: [{ command: "create_cel", params: { ...cel, width: 1, height: 1 } }] })).rejects.toMatchObject({ code: "NOT_IN_STEPS" });
    const { authorization } = await observe({ layerName: "Base" });
    expect((await editor.call("create_cel", { ...cel, authorization })).json.code).toBe("INTENTION_REQUIRED");
    const permit = { authorization, intention: "the ground" };
    const { json, images } = await editor.call("create_cel", { ...cel, x: 0, y: 24, height: 16, ...permit });
    expect(json).toMatchObject({ pixelsChanged: 256, intervention: { number: 1, resultId: expect.any(String) } });
    expect(images.length).toBeGreaterThan(0);
    expect((await editor.call("observe_painting")).json.code).toBe("EVALUATION_REQUIRED");
    await editor.ok("create_layer", { name: "Empty" });
    await editor.ok("create_cel", { layerName: "Empty", frameNumber: 1 });

    await editor.ok("new_sprite", { width: 128, height: 128 });
    await editor.ok("create_layer", { name: "Base" });
    const large = await observe({ layerName: "Base" });
    expect((await editor.call("create_cel", { ...cel, authorization: large.authorization, intention: "the ground" })).json).toMatchObject({ code: "INTERVENTION_TOO_LARGE", details: { limit: 4096 } });
  });

  it("an evaluation sent while it is still being painted does not count", async () => {
    await start();
    const { authorization } = await observe();
    const painting = editor.call("draw_rectangle", { x: 0, y: 0, width: 32, height: 32, color: RED, filled: true, authorization, intention: "the wall" });
    await sleep(300);
    expect(Object.keys(await pixels()).length, "it is going on").toBeLessThan(1024);
    const early = editor.call("observe_painting", { evaluation: "A straight row, where it should be.", decision: "continue" });
    const { json } = await painting;
    expect((await early).json.code).toMatch(/PAINTING|EVALUATION_REQUIRED/);
    expect((await editor.call("observe_painting", { evaluation: "A straight row, where it should be.", decision: "continue" })).json.code).toBe("EVALUATION_REQUIRED");
    expect((await editor.ok("get_painting_log")).interventions[0].evaluation).toBeUndefined();
    // On a busy computer the answer may have come without its picture, and this shows it.
    const { resultId } = await askedAgain();
    await observe(evaluated({ intervention: { ...json.intervention, resultId } }));
  });

  it("the number that an evaluation needs is only in the picture, and the same words do not do twice", async () => {
    await start();
    const { json, text, images } = await paint((await observe()).authorization, row(1));
    const { resultId } = json.intervention;
    expect(resultId).toMatch(/^\d{5}$/);
    expect(images.map(({ data }) => readLabel(data)), "under the whole, and not under the part").toEqual([resultId, undefined].slice(0, images.length));
    const said = { evaluation: "The row is straight, one pixel from the top.", decision: "continue" };
    const refused = await editor.call("observe_painting", { ...said, resultId: String((Number(resultId) + 1) % 100_000).padStart(5, "0") });
    expect(refused.json).toMatchObject({ code: "EVALUATION_REQUIRED", details: { intervention: 1 } });
    expect(readLabel(refused.images[0].data), "the picture comes again").toBe(resultId);
    const log = (await editor.call("get_painting_log")).text;
    for (const words of [text, refused.text, log]) expect(words).not.toContain(resultId);

    const { authorization } = await observe({ ...said, resultId });
    const second = (await paint(authorization, row(2))).json.intervention;
    expect((await editor.call("observe_painting", { ...said, resultId: second.resultId })).json).toMatchObject({ code: "EVALUATION_REQUIRED", error: expect.stringContaining("word for word") });
    await observe({ ...said, evaluation: "Two rows that touch each other.", resultId: second.resultId });
  });

  it("too much is refused, says the limit, and does not use the authorization up", async () => {
    await start();
    const { authorization } = await observe();
    const large = await paint(authorization, [{ rectangle: [0, 0, 20, 20], color: RED }]);
    expect(large.json).toMatchObject({ code: "INTERVENTION_TOO_LARGE", details: { pixels: 76, limit: 64 } });
    const spread = await paint(authorization, [{ pixels: [[0, 0], [31, 31]], color: RED }]);
    expect(spread.json).toMatchObject({ code: "INTERVENTION_TOO_LARGE", details: { area: 1024, limit: 576 } });
    const permit = { authorization, intention: "the body" };
    expect((await editor.call("set_pixels", { pixels: Array.from({ length: 65 }, (_, x) => ({ x: x % 32, y: x >> 5, color: RED })), ...permit })).json.code).toBe("INTERVENTION_TOO_LARGE");
    expect((await editor.call("draw_line", { x1: 0, y1: 0, x2: 31, y2: 0, color: RED, authorization })).json.code).toBe("INTENTION_REQUIRED");
    expect((await paint(authorization, [{ pixels: [[1, 1]] }])).json.code).toBe("INVALID_PARAMS");
    expect(await editor.history()).toEqual({ undo: 0, redo: 0 });
    expect(await editor.ok("draw_rectangle", { x: 0, y: 0, width: 32, height: 32, color: RED, filled: true, ...permit }), "a mass is one decision").toMatchObject({ pixelsModified: 1024, intervention: { number: 1 } });
  });

  it("what changes nothing gives the authorization back, and undoing takes only the last one", async () => {
    await start();
    let { authorization } = await observe();
    expect((await paint(authorization, [{ erase: [[1, 1]] }])).json).toMatchObject({ pixelsModified: 0 });
    expect((await paint(authorization, row(1))).json.pixelsModified).toBe(20);
    const evaluation = "The row is too low.";
    expect((await editor.call("undo_intervention", { evaluation })).json).toMatchObject({ code: "EVALUATION_REQUIRED" });
    const { resultId } = await askedAgain();
    expect((await editor.call("undo_intervention", { resultId, evaluation })).json).toMatchObject({ changed: true, intervention: { number: 1 } });
    expect(await pixels()).toEqual({});
    ({ authorization } = await observe());
    expect((await paint(authorization, row(0, 20, BLUE))).json.pixelsModified).toBe(20);
    await editor.lua(`app.useTool{tool="pencil",color=Color(0,255,0),brush=Brush(1),points={Point(5,25)}} return ''`);
    await editor.ok("aseprite_status");
    expect((await editor.call("undo_intervention")).json.code).toBe("STEP_OF_OTHERS");
    const { interventions } = await editor.ok("get_painting_log");
    expect(interventions.map(({ decision, undone, evaluation }: any) => [decision, undone, evaluation])).toEqual([["undo", true, "The row is too low."], [undefined, undefined, undefined]]);
  });

  it("what was taken back and comes back by redoing has to be evaluated, and the log says what is there", async () => {
    await start();
    const first = await paint((await observe()).authorization, row(1));
    const second = await paint((await observe(evaluated(first.json))).authorization, row(2));
    const state = async () => (await editor.ok("get_painting_log")).interventions.map(({ decision, undone, evaluation }: any) => [decision, undone, evaluation !== undefined]);
    await editor.ok("undo_intervention", { resultId: second.json.intervention.resultId, evaluation: "It touches the first one." });
    expect(await state()).toEqual([["continue", undefined, true], ["undo", true, true]]);
    expect((await editor.call("undo_intervention")).isError, "only the last one").toBe(true);
    await editor.ok("undo");
    expect(await state()).toEqual([["continue", true, true], ["undo", true, true]]);
    await editor.ok("redo", { steps: 2 });
    expect(Object.keys(await pixels())).toHaveLength(40);
    expect(await state()).toEqual([["continue", undefined, true], [undefined, undefined, false]]);
    expect((await askedAgain()).resultId).toBe(second.json.intervention.resultId);
    await editor.ok("undo_intervention");
    await editor.lua("app.redo() return ''");
    await editor.ok("aseprite_status");
    expect((await askedAgain()).json.details, "also when the user redoes it").toMatchObject({ intervention: 2 });
    await observe(evaluated(second.json));
  });

  it("changes that are not painting go on, end the authorization, and say why when they touch art", async () => {
    await start();
    const { authorization } = await observe();
    await editor.ok("create_layer", { name: "Shadow" });
    expect((await paint(authorization, row(1))).json.code).toBe("OBSERVE_FIRST");
    await expect(raw("run_together", { label: "x", steps: [{ command: "create_layer", params: { name: "Empty" } }, { command: "delete_layer", params: { layerName: "Layer 1", confirm: true } }] }))
      .rejects.toMatchObject({ code: "INTENTION_REQUIRED", message: expect.stringContaining("step 2") });
    expect((await editor.sprite()).layers.map(({ name }) => name)).toEqual(["Layer 1", "Shadow"]);
    expect((await editor.call("delete_layer", { layerName: "Shadow", confirm: true })).json.code).toBe("INTENTION_REQUIRED");
    await editor.ok("delete_layer", { layerName: "Shadow", confirm: true, intention: "the shadow will be in the base" });
    const again = await observe();
    await editor.ok("select_frame", { frameNumber: 1 });
    await editor.ok("export_png", { outputPath: "look.png" });
    await editor.ok("set_selection", { x: 0, y: 0, width: 32, height: 4 });
    await editor.ok("invert_selection");
    await editor.ok("clear_selection");
    expect((await paint(again.authorization, row(1))).json.pixelsModified, "saving and selecting do not end it").toBe(20);
  });

  it("a stamp copied to other layers is a painting, and to other frames it is not", async () => {
    await start();
    await editor.ok("create_frame", { afterFrame: 1 });
    const { json } = await paint((await observe({ layerName: "Layer 1", frameNumber: 1 })).authorization, row(1));
    for (const name of ["Second", "Third"]) await editor.ok("create_layer", { name });
    const history = await editor.history();
    const stamp = (targetLayerName: string, more = {}) => ({ sourceLayerName: "Layer 1", sourceFrame: 1, targetLayerName, targetFrame: 1, intention: "another row", ...more });
    expect((await editor.call("copy_cel", stamp("Second"))).json.code).toBe("OBSERVE_FIRST");
    await expect(raw("run_together", { label: "x", steps: [
      { command: "copy_cel", params: stamp("Second") }, { command: "set_cel_position", params: { layerName: "Second", frameNumber: 1, dx: 0, dy: 4 } }, { command: "copy_cel", params: stamp("Third") },
    ] })).rejects.toMatchObject({ code: "NOT_IN_STEPS" });
    expect(await editor.history()).toEqual(history);

    await editor.ok("aseprite_status");
    await editor.ok("copy_cel", stamp("Layer 1", { targetFrame: 2 }));
    const { authorization } = await observe({ ...evaluated(json), layerName: "Second", frameNumber: 1 });
    expect((await editor.call("copy_cel", stamp("Third", { authorization }))).json, "it is for another layer").toMatchObject({ code: "OBSERVE_FIRST" });
    const copied = await editor.call("copy_cel", stamp("Second", { authorization }));
    expect(copied.json).toMatchObject({ copied: true, intervention: { number: 2 } });
    expect(copied.images.length).toBeGreaterThan(0);
    expect((await editor.call("observe_painting")).json.code).toBe("EVALUATION_REQUIRED");
    expect((await editor.call("copy_cel", stamp("Third", { authorization }))).json.code).toBe("OBSERVE_FIRST");
    // These need no authorization because they stay in the layer.
    for (const tool of ["move_cel", "link_cel"]) {
      const { isError, text } = await editor.call(tool, stamp("Third", { sourceFrame: 2, intention: tool === "move_cel" ? "another row" : undefined }));
      expect([tool, isError, /layer/i.test(text)], text).toEqual([tool, true, true]);
    }
    expect((await editor.sprite()).layers.find(({ name }) => name === "Third")!.cels).toEqual([]);
  });

  it("tiny tiles and a selection made of pieces do not carry a whole drawing", async () => {
    await start();
    const { tileset: { index: tilesetIndex } } = await editor.ok("create_tileset", { name: "Dots", tileWidth: 1, tileHeight: 1, tileCount: 3 });
    await editor.ok("create_tilemap_layer", { name: "Map", tilesetIndex });
    const { authorization } = await observe({ layerName: "Map" });
    const tiles = Array.from({ length: 512 }, (_, at) => ({ x: at % 32, y: at >> 5, tileIndex: at % 2 + 1 }));
    const permit = { layerName: "Map", authorization, intention: "the whole picture" };
    expect((await editor.call("set_tiles", { tiles, ...permit })).json).toMatchObject({ code: "INTERVENTION_TOO_LARGE", details: { limit: 64 } });
    expect((await editor.call("set_tiles", { tiles: [tiles[0], { x: 31, y: 31, tileIndex: 1 }], ...permit })).json).toMatchObject({ code: "INTERVENTION_TOO_LARGE", details: { limit: 576 } });
    expect((await editor.call("set_tiles", { tiles: tiles.slice(0, 32), ...permit })).json).toMatchObject({ tilesChanged: 32 });

    await start();
    for (let x = 0; x < 32; x += 2) await editor.ok("set_selection", { x, y: 0, width: 1, height: 32, operation: x ? "add" : "replace" });
    const mask = { withinSelection: true, color: RED, authorization: (await observe()).authorization, intention: "what was selected" };
    const loose = { code: "INTERVENTION_TOO_LARGE", details: { pieces: 512, limit: 96 } };
    expect((await editor.call("replace_color", { fromColor: "#00000000", toColor: RED, ...mask, color: undefined })).json).toMatchObject(loose);
    expect((await editor.call("draw_rectangle", { x: 0, y: 0, width: 32, height: 32, filled: true, ...mask })).json).toMatchObject(loose);
    // One mass, with a corner taken out.
    await editor.ok("set_selection", { x: 4, y: 4, width: 20, height: 20 });
    await editor.ok("set_selection", { x: 4, y: 4, width: 6, height: 6, operation: "subtract" });
    expect((await editor.call("draw_rectangle", { x: 0, y: 0, width: 32, height: 32, filled: true, ...mask })).json).toMatchObject({ pixelsModified: 364 });
  });

  it("going to another sprite and back does not leave a result without an evaluation", async () => {
    await start();
    const painted = async (y: number) => (await paint((await observe()).authorization, row(y))).json;
    const first = await painted(1);
    const second = await editor.ok("new_sprite", { width: 32, height: 32 });
    const there = await painted(1);
    expect(there).toMatchObject({ pixelsModified: 20 });
    await editor.ok("select_document", { documentId: first.documentId });
    expect((await editor.call("observe_painting")).json).toMatchObject({ code: "EVALUATION_REQUIRED", details: { intervention: 1 } });
    await observe(evaluated(first));
    await editor.ok("select_document", { documentId: second.documentId });
    expect((await editor.call("observe_painting")).json.code).toBe("EVALUATION_REQUIRED");
    await observe(evaluated(there));
  });

  it("what the picture would not show is not painted without saying it", async () => {
    await start();
    await editor.ok("create_group", { name: "Off" });
    await editor.ok("move_layer_to_group", { layerName: "Layer 1", parentGroup: "Off" });
    await editor.ok("create_layer", { name: "Top" });
    await editor.ok("set_layer_visibility", { layerName: "Off", visible: false });
    expect((await editor.call("observe_painting", { layerName: "Layer 1" })).json).toMatchObject({ code: "LAYER_HIDDEN" });
    await editor.ok("set_layer_visibility", { layerName: "Off", visible: true });
    const wall = { x: 0, y: 0, width: 32, height: 32, color: BLUE, filled: true, intention: "the wall" };
    const top = await editor.ok("draw_rectangle", { ...wall, authorization: (await observe({ layerName: "Top" })).authorization });
    expect(top.intervention.hidden).toBeUndefined();
    const under = await paint((await observe({ ...evaluated(top), layerName: "Layer 1" })).authorization, row(2));
    expect(under.json).toMatchObject({ pixelsModified: 20, intervention: { hidden: true } });
    await editor.ok("set_layer_opacity", { layerName: "Top", opacity: 0 });
    const clear = await paint((await observe({ ...evaluated(under.json), layerName: "Top" })).authorization, row(4));
    expect(clear.json, "transparent, though its color is in the file").toMatchObject({ pixelsModified: 20, intervention: { hidden: true } });
  });

  it("one pixel, one stroke or a small region: each is one intervention, seen as it is painted", async () => {
    await start();
    let { authorization } = await observe();
    const region = [{ color: RED, rows: "8-14:4-11" }];
    for (const [strokes, count] of [[[{ color: RED, pixels: [[1, 1]] }], 1], [[{ color: BLUE, line: [2, 2, 25, 9] }], 24], [region, 56]] as const) {
      const { json } = await paint(authorization, strokes as unknown as unknown[]);
      expect(json).toMatchObject({ pixelsModified: count });
      ({ authorization } = await observe(evaluated(json)));
    }
    expect((await editor.history()).undo).toBe(3);
    const slow = editor.call("draw_rectangle", { x: 0, y: 16, width: 32, height: 16, color: BLUE, filled: true, authorization, intention: "the ground" });
    await sleep(250);
    const middle = Object.keys(await pixels()).length;
    expect((await slow).json).toMatchObject({ pixelsModified: 512 });
    expect(middle, "it was going on").toBeGreaterThan(81);
    expect(middle).toBeLessThan(81 + 512);
  });
});

describe.skipIf(!hasRealEditor)("the choice of the user about painting in steps", () => {
  it.runIf(hasScreen)("is made in the window of the extension, and lasts", async () => {
    const editor = await RealEditor.start({ packaged: true, env: { ASEPRITE_PAINTING_STEPS: "", ASEPRITE_PAINTING_INTERVAL: "0" } });
    try {
      const painting = async () => (await editor.ok("aseprite_status")).painting;
      const settings = async (...commands: string[]) => {
        editor.input("move 975 298", "click");
        await sleep(300);
        editor.input(...commands, "move 658 482", "click");
        await sleep(300);
      };
      expect(await painting()).toEqual({ steps: true, limits: { pixels: 64, fill: 4096, area: 576 } });
      await settings("move 750 369", "click", "key BackSpace");
      expect(await painting()).toMatchObject({ steps: true, limits: { pixels: 6 } });
      await settings("move 582 334", "click");
      expect(await painting()).toEqual({ steps: false });
      await editor.ok("new_sprite", { width: 8, height: 8 });
      await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
      const ended = new Promise((resolve) => editor.aseprite.once("exit", resolve));
      await editor.lua("while #app.sprites > 0 do app.sprites[1]:close() end local timer timer = Timer{ interval = 0.1, ontick = function() timer:stop() app.exit() end } timer:start() return ''");
      await ended;
      editor.startAseprite();
      await editor.waitConnected();
      expect(await painting()).toEqual({ steps: false });
    } finally { await editor.stop(); }
  }, 60_000);
});
