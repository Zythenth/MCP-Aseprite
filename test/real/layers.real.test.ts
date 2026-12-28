import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { BridgeError } from "../../src/bridge/protocol.js";
import { SharedBridgeClient } from "../../src/bridge/sharedClient.js";
import { BridgeState } from "../../src/bridge/state.js";
import { celPixels, hasRealEditor, RealEditor } from "./harness/editor.js";
import { knownDefect } from "./harness/knownDefect.js";

async function linkableCel(editor: RealEditor): Promise<void> {
  await editor.ok("new_sprite", { width: 8, height: 8 });
  await editor.ok("set_pixel", { x: 1, y: 1, color: "#FF0000FF" });
  await editor.ok("create_frame", {});
}

describe.skipIf(!hasRealEditor)("layers and frames in the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start(); });
  afterAll(async () => { await editor?.stop(); });

  it("lists layers of a plain sprite, a group and nested groups", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    const plain = await editor.ok("list_layers");
    expect(plain.layers.map((l: any) => [l.name, l.parent])).toEqual([["Layer 1", null]]);

    await editor.ok("create_group", { name: "Body" });
    await editor.ok("create_group", { name: "Arms", parentGroup: "Body" });
    await editor.ok("create_layer", { name: "Hand", parentGroup: "Arms" });
    const nested = await editor.ok("list_layers");
    expect(nested.layers.map((l: any) => [l.name, l.parent])).toEqual([
      ["Layer 1", null], ["Body", null], ["Arms", "Body"], ["Hand", "Arms"],
    ]);
  });

  it("links a cel to another frame while the timeline is open", async () => {
    await linkableCel(editor);
    await editor.lua("app.command.Timeline{open=true} return ''");
    await editor.ok("link_cel", { sourceFrame: 1, targetFrame: 2 });
    await editor.ok("set_pixel", { frameNumber: 2, x: 3, y: 3, color: "#00FF00FF" });
    expect(celPixels(await editor.onDisk(), "Layer 1")).toEqual({ "1,1": "#FF0000FF", "3,3": "#00FF00FF" });
  });

  knownDefect("links a cel while the timeline is closed", "the cel was not linked", async () => {
    await linkableCel(editor);
    await editor.lua("app.command.Timeline{close=true} return ''");
    expect((await editor.call("link_cel", { sourceFrame: 1, targetFrame: 2 })).isError, "the cel was not linked").toBe(false);
  });

  it("refuses to delete the last frame and keeps it", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    const refused = await editor.call("delete_frame", { frameNumber: 1, confirm: true });
    expect(refused.isError).toBe(true);
    expect(refused.json.code).toBe("CANNOT_DELETE_LAST_FRAME");
    expect((await editor.sprite()).durations).toHaveLength(1);
  });

  it("reports an error raised inside an edit without the path of the script", async () => {
    await editor.ok("new_sprite", { width: 8, height: 8 });
    fs.writeFileSync(path.join(editor.workspace, "file"), "");
    const dispatcher = new CommandDispatcher();
    const peer = new SharedBridgeClient(dispatcher, new BridgeState(), { host: "127.0.0.1", port: editor.port, token: editor.token, access: editor.access });
    await peer.connect();
    try {
      // The preview runs in a protected call that raises the error again after cleaning up.
      const outputPath = path.join(editor.workspace, "file", "art.gif");
      const failure = await dispatcher.send("render_animation_gif", { frameNumbers: [1], outputPath }).catch((error) => error);
      expect(failure).toBeInstanceOf(BridgeError);
      expect(failure.message).not.toContain(".lua");
    } finally { await peer.close(); }
  });

  it("paints a thousand pixels in one call without holding the editor", async () => {
    await editor.ok("new_sprite", { width: 64, height: 64 });
    const pixels = Array.from({ length: 1000 }, (_, i) => ({ x: i % 64, y: i >> 6, color: "#336699FF" }));
    const result = await editor.call("set_pixels", { pixels });
    expect(result.json.pixelsModified).toBe(1000);
    expect(result.ms).toBeLessThan(250);
    expect((await editor.onDisk()).layers[0].cels[0].count).toBe(1000);
  });
});
