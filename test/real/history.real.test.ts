import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COMMAND_CONTRACTS, contractOf } from "../../src/bridge/contracts/commands.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import type { BridgeDocumentRef } from "../../src/bridge/protocol.js";
import { SharedBridgeClient } from "../../src/bridge/sharedClient.js";
import { BridgeState } from "../../src/bridge/state.js";
import { withDirectory } from "../contract/normalize.js";
import { SCENARIOS } from "../contract/scenarios.js";
import { celPixels, hasRealEditor, hasScreen, RealEditor, sleep } from "./harness/editor.js";

describe.skipIf(!hasRealEditor)("undo history of the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_INTERVAL: "0" } }); });
  afterAll(async () => { await editor?.stop(); });

  it("each command that changes the sprite is one undo step, and any other is none", async () => {
    const dispatcher = new CommandDispatcher();
    const peer = new SharedBridgeClient(dispatcher, new BridgeState(), { host: "127.0.0.1", port: editor.port, token: editor.token, access: editor.access });
    await peer.connect();
    const wrong: string[] = [], changing = new Set<string>();
    for (const scenario of SCENARIOS) {
      const directory = path.join(editor.workspace, scenario.name.replace(/\W+/g, "-"));
      fs.mkdirSync(directory);
      let document: BridgeDocumentRef | undefined;
      for (const { command, params } of scenario.steps) {
        const { access } = contractOf(command)!;
        const other = access === "history" || ["new_sprite", "open_sprite", "select_document"].includes(command);
        const before = other ? null : await editor.history();
        let result: any = null;
        try {
          result = await dispatcher.send<any>(command, withDirectory(params, directory, document?.id), 15_000, { document });
          if (result.documentId) document = { id: result.documentId, revision: result.revision };
        } catch { /* a refusal changes nothing */ }
        if (!before) continue;
        const expected = result && access !== "read" && access !== "file" && (result.changed ?? result.pixelsModified > 0) ? 1 : 0;
        if (expected === 1) changing.add(command);
        const after = await editor.history();
        const steps = after.undo - before.undo;
        if (steps !== expected) wrong.push(`${scenario.name}: ${command} ${JSON.stringify(params).slice(0, 120)} made ${steps} steps, not ${expected}`);
        if (expected === 0 && after.redo !== before.redo) wrong.push(`${scenario.name}: ${command} lost what could be done again`);
      }
    }
    await peer.close();
    expect(wrong).toEqual([]);
    const all = Object.keys(COMMAND_CONTRACTS).filter((name) => ["paint", "fill", "composite", "structure"].includes(contractOf(name)!.access));
    expect(all.filter((name) => !changing.has(name)), "every command is tried").toEqual([]);
  }, 100_000);

  const RED = "#FF0000FF", BLUE = "#0000FFFF";

  it("copies of a frame made one from the other can all be undone and done again", async () => {
    await editor.ok("new_sprite", { width: 16, height: 16 });
    await editor.ok("create_layer", { name: "Face" });
    await editor.ok("set_pixel", { layerName: "Layer 1", x: 1, y: 1, color: RED });
    await editor.ok("set_pixel", { layerName: "Face", x: 2, y: 2, color: BLUE });
    await editor.lua(`local s=app.sprite s.layers[1].isContinuous=true
      for _,layer in ipairs(s.layers) do local cel=layer:cel(1) cel.properties("someone/else").b=6 cel.data="note" cel.color=Color(9,8,7) cel.zIndex=-1 cel.opacity=90 end
      local tag=s:newTag(1,1) tag.name="one" return ''`);
    const before = await editor.history();
    const dispatcher = new CommandDispatcher();
    const peer = new SharedBridgeClient(dispatcher, new BridgeState(), { host: "127.0.0.1", port: editor.port, token: editor.token, access: editor.access });
    await peer.connect();
    const copy = (copyFrom: number, more = {}) => ({ command: "create_frame", params: { copyFrom, keepTags: true, ...more } });
    const id = (await editor.ok("aseprite_status")).documentId;
    const send = async ({ command, params }: { command: string; params: unknown }) => {
      const { revision } = await editor.ok("aseprite_status");
      return dispatcher.send(command, params, 15_000, { document: { id, revision } });
    };
    const everything = () => editor.lua(`local s,out=app.sprite,{}
      for _,layer in ipairs(s.layers) do
        local seen={}
        for f=1,#s.frames do
          local cel=layer:cel(f)
          table.insert(out,(seen[cel.image.id] and "linked" or "own")..cel.data..cel.properties("someone/else").b..cel.color.red..cel.zIndex..cel.opacity..cel.image.width)
          seen[cel.image.id]=true
        end
        table.insert(out,tostring(layer.isContinuous)..tostring(layer.isEditable))
      end
      return #s.frames.." "..s.tags[1].toFrame.frameNumber.." "..table.concat(out," ")`);
    /** All of it is undone and done again, some times. */
    const again = async (copies: number) => {
      const all = await everything(), steps = (await editor.history()).undo - before.undo;
      expect(all).toMatch(new RegExp(`^${copies} 1 (own|true|false)`));
      for (let times = 0; times < 3; times++) {
        await editor.lua(`for i=1,${steps} do app.undo() end return ''`);
        expect(await editor.lua("return tostring(#app.sprite.frames)")).toBe("1");
        await editor.lua(`for i=1,${steps} do app.redo() end return ''`);
        expect(await everything()).toBe(all);
      }
    };
    await send(copy(1));
    await send(copy(2));
    await editor.lua("app.sprite.layers[2].isEditable=false return ''");
    await send({ command: "run_together", params: { label: "Copies", steps: [copy(3), copy(4), copy(4)] } });
    await again(6);
    await send({ command: "link_cel", params: { sourceLayerName: "Layer 1", targetLayerName: "Layer 1", sourceFrame: 6, targetFrame: 1, replaceExisting: true } });
    await send({ command: "unlink_cel", params: { layerName: "Layer 1", frameNumber: 6 } });
    await send({ command: "link_cel", params: { sourceLayerName: "Layer 1", targetLayerName: "Layer 1", sourceFrame: 6, targetFrame: 2, replaceExisting: true } });
    await send({ command: "unlink_cel", params: { layerName: "Layer 1", frameNumber: 2 } });
    await send(copy(2, { afterFrame: 1 }));
    await peer.close();
    expect(await everything()).toBe(`7 1 ${Array(7).fill("ownnote69-19016").join(" ")} truetrue ${Array(7).fill("ownnote69-1901").join(" ")} falsefalse`);
    await again(7);
  });

  it.runIf(hasScreen)("the new frame of duplicate_frame is the copy, not the one that was there", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
    await editor.ok("create_frame");
    await editor.ok("link_cel", { sourceFrame: 1, targetFrame: 2 });
    const { newFrameNumber } = await editor.ok("duplicate_frame", { frameNumber: 2 });
    expect(newFrameNumber).toBe(3);
    expect(await editor.ok("set_pixel", { frameNumber: newFrameNumber, x: 2, y: 2, color: BLUE })).not.toHaveProperty("alsoChangedFrames");
    expect((await editor.ok("get_cel", { frameNumber: 2 })).cel.linkedFrames).toEqual([1]);
  });
  const pixels = async () => celPixels(await editor.sprite(), "Layer 1");
  /** The user paints: with the mouse where the tests have one, or with the same tool and no mouse. */
  const stroke = async (): Promise<void> => {
    const { undo } = await editor.history();
    await editor.lua(`app.activeTool="pencil" app.fgColor=Color(0,0,255) app.activeBrush=Brush(1) app.command.FitScreen() return ''`);
    await sleep(200);
    if (hasScreen) editor.input("move 480 300", "down", "move 500 320", "move 520 340", "up");
    else await editor.lua(`app.useTool{ tool = "pencil", points = { Point(4, 4), Point(9, 9) } } return ''`);
    await expect.poll(async () => (await editor.history()).undo).toBe(undo + 1);
    await editor.ok("aseprite_status");
  };

  it("undoes only what is its own, unless the user asks, and says when there is nothing", async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 });
    const { revision } = await editor.ok("aseprite_status");
    for (const [tool, code] of [["undo", "NOTHING_TO_UNDO"], ["redo", "NOTHING_TO_REDO"]]) expect((await editor.call(tool)).json.code).toBe(code);
    expect((await editor.ok("aseprite_status")).revision, "nothing was done").toBe(revision);

    await editor.ok("set_pixel", { x: 31, y: 0, color: RED });
    const mine = await pixels();
    await stroke();
    const both = await pixels();
    expect(Object.keys(both).length).toBeGreaterThan(1);
    const refused = await editor.call("undo");
    expect(refused.json).toMatchObject({ code: "STEP_OF_OTHERS", details: { steps: [{ by: "user" }] } });
    expect((await editor.call("undo", { steps: 2 })).json).toMatchObject({ code: "STEP_OF_OTHERS", details: { steps: [{ by: "user" }, { by: "you", command: "set_pixel" }] } });
    expect(await pixels(), "not even a part of it").toEqual(both);

    expect(await editor.ok("undo", { includeOthers: true })).toMatchObject({ steps: [{ by: "user" }], undoLeft: 1, redoLeft: 1 });
    expect(await pixels()).toEqual(mine);
    await editor.ok("redo");
    expect(await pixels(), "it may take its own undo back").toEqual(both);
  });

  it.runIf(hasScreen)("waits for the stroke of the user, and never joins it", async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 });
    await editor.ok("set_pixel", { x: 31, y: 0, color: RED });
    await editor.ok("undo");
    const green = { x: 31, y: 31, color: "#00FF00FF" };
    await editor.lua(`app.activeTool="pencil" app.fgColor=Color(0,0,255) app.activeBrush=Brush(1) app.command.FitScreen() return ''`);
    await sleep(200);
    editor.input("move 480 300", "down", "move 500 320", "move 520 340");
    expect((await editor.call("set_pixel", green)).json).toMatchObject({ code: "USER_DRAWING" });
    expect(await editor.history(), "the check leaves no trace").toEqual({ undo: 0, redo: 1 });
    expect((await editor.ok("get_canvas")).warnings).toEqual([expect.stringContaining("in the middle of a stroke")]);

    const waiting = editor.call("set_pixel", green);
    await sleep(500);
    editor.input("move 540 360", "up");
    expect((await waiting).json.code, "the sprite is not the one that was seen").toBe("REVISION_CHANGED");
    const drawn = await pixels();
    expect(Object.keys(drawn).length).toBeGreaterThan(1);
    expect(await editor.ok("get_canvas")).not.toHaveProperty("warnings");
    await editor.ok("set_pixel", green);
    expect((await editor.history()).undo, "two steps, one for each").toBe(2);
    await editor.ok("undo");
    expect(await pixels()).toEqual(drawn);
    expect((await editor.sprite()).data ?? "").toBe("");
  });

  it.runIf(hasScreen)("leaves alone the pixels that the user is moving", async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 });
    await editor.ok("draw_rectangle", { x: 4, y: 4, width: 20, height: 20, color: RED, filled: true });
    await editor.lua(`app.activeTool="rectangular_marquee" app.command.FitScreen() app.command.MaskAll() return ''`);
    await sleep(200);
    // Not faster than a hand: a busy editor would see it all at once.
    editor.input("move 480 300", "sleep 0.1", "down", "sleep 0.1", "move 500 320", "sleep 0.1", "move 560 380", "sleep 0.1", "up");
    await sleep(200);
    expect((await editor.ok("get_canvas")).warnings).toEqual([expect.stringContaining("moving pixels")]);
    for (const [tool, args] of [["set_pixel", { x: 0, y: 0, color: BLUE }], ["undo", {}]] as const) expect((await editor.call(tool, args)).json.code).toBe("USER_DRAWING");
    editor.input("key Return");
    await sleep(300);
    await editor.ok("get_canvas");
    await editor.ok("set_pixel", { x: 0, y: 0, color: BLUE });
    const after = await pixels();
    expect([Object.keys(after).length, after["0,0"], after["4,4"]], "all of it, where the user left it").toEqual([401, BLUE, undefined]);
  });

  it("does not redo what the user undid", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
    await editor.lua("app.undo() return ''");
    await editor.ok("aseprite_status");
    expect((await editor.call("redo")).json.code).toBe("STEP_OF_OTHERS");
    await editor.lua("app.redo() return ''");
    await editor.ok("aseprite_status");
    expect(await editor.ok("undo"), "the user only put it back").toMatchObject({ steps: [{ by: "you" }] });
  });

  it("tells conversations apart, also after the daemon starts again", async () => {
    const other = await editor.connectClient();
    await editor.waitConnected(other);
    await editor.ok("new_sprite", { width: 8, height: 8 });
    await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
    await editor.ok("aseprite_status", {}, other);
    expect((await editor.call("undo", {}, other)).json).toMatchObject({ code: "STEP_OF_OTHERS", details: { steps: [{ by: "another conversation" }] } });
    await editor.ok("set_pixel", { x: 2, y: 2, color: BLUE }, other);
    await editor.ok("aseprite_status");
    expect((await editor.call("undo")).json.code).toBe("STEP_OF_OTHERS");

    const ended = new Promise((resolve) => editor.daemon.once("exit", resolve));
    editor.daemon.kill();
    await ended;
    await editor.startDaemon();
    for (const client of [other, editor.client]) { await editor.waitConnected(client); }
    await editor.ok("aseprite_status", {}, other);
    await editor.ok("undo", {}, other);
    await editor.ok("aseprite_status");
    await editor.ok("undo");
    expect(await pixels()).toEqual({});
    await other.close();
  });

  it("a stage goes back to where it began, whatever happened in it", async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 });
    await editor.ok("start_live_painting", { title: "hero", stages: ["sketch", "blocks", "shadows"] });
    const stage = (name: string) => editor.ok("begin_live_painting_stage", { stage: name, description: name });
    await stage("sketch");
    await editor.ok("set_pixel", { x: 31, y: 0, color: RED });
    await editor.ok("complete_live_painting_stage");
    const sketch = await pixels();

    await stage("blocks");
    await editor.ok("export_png", { outputPath: path.join(editor.workspace, "stage.png") });
    expect((await editor.call("complete_live_painting_stage")).json.error, "saving a picture is not painting").toContain("Nothing changed");
    await editor.ok("set_pixel", { x: 31, y: 0, color: RED });
    expect((await editor.call("complete_live_painting_stage")).json.error, "the same color is no change").toContain("Nothing changed");
    await editor.ok("create_layer", { name: "Shade" });
    await editor.ok("complete_live_painting_stage");
    await editor.ok("undo_live_painting_stage", { confirm: true });
    expect((await editor.ok("list_layers")).layers).toHaveLength(1);
    expect(await pixels(), "the stage before it stays").toEqual(sketch);

    await stage("blocks");
    await Promise.all([1, 2, 3, 4].map((x) => editor.call("set_pixel", { x, y: 1, color: RED })));
    await editor.ok("complete_live_painting_stage");
    await stroke();
    const all = await pixels();
    expect((await editor.call("undo_live_painting_stage", { confirm: true })).json.code).toBe("STEP_OF_OTHERS");
    expect(await pixels()).toEqual(all);
    await editor.ok("undo_live_painting_stage", { confirm: true, includeOthers: true });
    expect(await pixels()).toEqual(sketch);

    await stage("blocks");
    await editor.ok("set_pixel", { x: 5, y: 5, color: RED });
    expect(await editor.ok("undo_live_painting_stage", { confirm: true }), "in the middle of it").toMatchObject({ undoneStage: { name: "blocks" }, livePainting: { nextStage: "blocks" } });
    expect(await pixels()).toEqual(sketch);
    await editor.ok("cancel_live_painting", { confirm: true });
  });

  it("the first stage of a blank sprite can be painted again, whoever undoes it", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    await editor.ok("start_live_painting", { title: "icon", stages: ["sketch", "blocks"] });
    for (const byUser of [false, true, false]) {
      await editor.ok("begin_live_painting_stage", { stage: "sketch", description: "one" });
      await editor.ok("set_pixel", { x: 1, y: 1, color: RED });
      if (byUser) await editor.lua("app.undo() return ''");
      else await editor.ok("complete_live_painting_stage");
      await editor.ok("undo_live_painting_stage", { confirm: true });
      expect(await pixels()).toEqual({});
    }
  });

  it("knows whose step it is with a size limit and with a history of several branches", async () => {
    try {
      for (const [preference, value] of [["size_limit", "1"], ["allow_nonlinear_history", "true"]]) {
        await editor.ok("new_sprite", { width: 256, height: 256 });
        await editor.lua(`app.preferences.undo.${preference} = ${value} return ''`);
        const user = (index: number) => editor.lua(`app.useTool{tool="filled_rectangle", color=Color(${index * 9 % 255},9,9), points={Point(0,0),Point(255,255)}} return ''`);
        for (let index = 1; index <= 24; index++) {
          await editor.ok("aseprite_status");
          if (index % 5 === 0) await editor.call("undo", { includeOthers: index % 2 === 0 });
          else if (index % 3 === 0) await editor.ok("draw_rectangle", { x: 0, y: 0, width: 256, height: 256, color: `#00FF${(index * 9).toString(16).padStart(2, "0")}FF`, filled: true });
          else await user(index);
        }
        await editor.ok("aseprite_status");
        for (;;) {
          const before = await editor.sprite("app.sprite");
          const { code } = (await editor.call("undo")).json;
          if (code === "NOTHING_TO_UNDO") break;
          const top = Object.values(celPixels(before, "Layer 1"))[0];
          expect([preference, top, code ?? "undone"]).toEqual([preference, top, top?.startsWith("#00FF") ? "undone" : "STEP_OF_OTHERS"]);
          if (code) await editor.ok("undo", { includeOthers: true });
        }
      }
    } finally {
      await editor.lua("app.preferences.undo.size_limit = 0 app.preferences.undo.allow_nonlinear_history = false return ''");
    }
  }, 60_000);
});
