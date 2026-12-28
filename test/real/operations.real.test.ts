import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { runOperation } from "../../src/bridge/operations.js";
import { SharedBridgeClient } from "../../src/bridge/sharedClient.js";
import { BridgeState } from "../../src/bridge/state.js";
import { celPixels, hasRealEditor, RealEditor, SLACK, sleep } from "./harness/editor.js";

const RED = "#FF0000FF";

describe.skipIf(!hasRealEditor)("changes whose answer does not come, in the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start({ env: { ASEPRITE_COMMAND_TIMEOUT: "500" } }); });
  afterAll(async () => { if (editor?.isAlive) editor.hold(false); await editor?.stop(); });

  const pixels = async () => celPixels(await editor.sprite(), "Layer 1");
  const freeze = () => editor.hold(true);
  const wake = () => editor.hold(false);

  it("the time ends while Aseprite is held: the answer waits for what really happened, and it happens once", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    freeze();
    const painting = editor.call("set_pixel", { x: 1, y: 1, color: RED });
    await sleep(2_500);
    wake();
    expect((await painting).json).toMatchObject({ success: true, pixelsModified: 1 });
    expect(await pixels()).toEqual({ "1,1": RED });
    expect((await editor.history()).undo).toBe(1);
    await editor.ok("set_pixel", { x: 2, y: 2, color: RED });
  });

  it("the daemon falls in the middle: the answer agrees with the sprite", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    for (const moment of [0, 40, 300]) {
      const before = await editor.history();
      freeze();
      const painting = editor.call("set_pixel", { x: 3, y: moment % 7, color: RED });
      await sleep(moment);
      const ended = new Promise((resolve) => editor.daemon.once("exit", resolve));
      editor.daemon.kill("SIGKILL");
      await ended;
      // Before the editor goes on: when it is late, the server starts a daemon of its own, and the next round would wait for the end of the wrong one.
      await editor.startDaemon();
      const started = Date.now();
      wake();
      const { json } = await painting;
      expect(Date.now() - started, "it does not wait for an answer that cannot come").toBeLessThan(process.env.CI ? 15_000 : 5_000);
      await editor.waitConnected();
      const done = (await editor.history()).undo - before.undo;
      expect(json, JSON.stringify(json)).toMatchObject(done === 1 ? { success: true } : { success: false, error: expect.stringMatching(/Nothing was done|not connected/) });
      await editor.ok("aseprite_status");
    }
  }, 60_000);

  it("the same operation is never done twice, and its result can be read later", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    const dispatcher = new CommandDispatcher(), other = new CommandDispatcher();
    const options = { host: "127.0.0.1", port: editor.port, token: editor.token, access: editor.access };
    const peers = [dispatcher, other].map((item) => new SharedBridgeClient(item, new BridgeState(), options));
    for (const peer of peers) await peer.connect();
    const { documentId: id, revision } = await dispatcher.send<any>("aseprite_status");
    const operation = "one-operation";
    const first = await dispatcher.send<any>("set_pixel", { x: 1, y: 1, color: RED }, 5_000, { document: { id, revision }, operation });
    expect(await dispatcher.send("set_pixel", { x: 1, y: 1, color: RED }, 5_000, { document: { id, revision }, operation })).toEqual(first);
    expect(await dispatcher.send("get_operation", { operation })).toMatchObject({ status: "done", result: first });
    expect(await other.send("get_operation", { operation }), "of another conversation").toMatchObject({ status: "unknown" });
    expect((await editor.history()).undo).toBe(1);

    await dispatcher.send("cancel_operation", { operation: "never-begun" });
    await expect(dispatcher.send("set_pixel", { x: 2, y: 2, color: RED }, 5_000, { document: { id }, operation: "never-begun" })).rejects.toMatchObject({ code: "CANCELLED" });

    freeze();
    const unknown = await runOperation(dispatcher, "set_pixel", { x: 5, y: 5, color: RED }, 200, { document: { id } }, { patienceMs: 500 }).catch((error) => error);
    expect(unknown).toMatchObject({ code: "OPERATION_UNKNOWN" });
    wake();
    expect(await dispatcher.send("get_operation", { operation: unknown.details.operationId })).toMatchObject({ status: "done", result: { pixelsModified: 1 } });
    expect(await pixels()).toEqual({ "1,1": RED, "5,5": RED });
    for (const peer of peers) await peer.close();
  });

  it("a request that the client gave up on is not begun, and the next one works", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    freeze();
    const first = editor.call("set_pixel", { x: 1, y: 1, color: RED });
    const controller = new AbortController();
    const second = editor.client.callTool({ name: "set_pixel", arguments: { x: 2, y: 2, color: RED } }, undefined, { signal: controller.signal }).catch((error) => error);
    await sleep(100);
    controller.abort();
    await second;
    wake();
    expect((await first).isError).toBe(false);
    await editor.ok("set_pixel", { x: 3, y: 3, color: RED });
    expect(await pixels()).toEqual({ "1,1": RED, "3,3": RED });
  });

  it("the largest batch is painted within its time", async () => {
    await editor.ok("new_sprite", { width: 316, height: 316 });
    const all = Array.from({ length: 316 * 316 }, (_, index) => ({ x: index % 316, y: Math.floor(index / 316), color: `#${(index % 4096).toString(16).padStart(3, "0")}` }));
    const { json, ms } = await editor.call("set_pixels", { pixels: all });
    expect(json).toMatchObject({ pixelsModified: 99_856 });
    // Up to 6 seconds of it are the user seeing the pixels appear.
    expect(ms).toBeLessThan(21_000 * SLACK);
    expect((await editor.history()).undo).toBe(1);
  });
});
