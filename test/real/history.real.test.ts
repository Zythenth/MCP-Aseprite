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
import { hasRealEditor, RealEditor } from "./harness/editor.js";

describe.skipIf(!hasRealEditor)("undo history of the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start(); });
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
});
