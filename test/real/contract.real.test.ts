import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkCommandResult } from "../../src/bridge/contracts/validate.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import type { BridgeDocumentRef } from "../../src/bridge/protocol.js";
import { SharedBridgeClient } from "../../src/bridge/sharedClient.js";
import { BridgeState } from "../../src/bridge/state.js";
import { MockAsepriteEngine } from "../../src/mock/mockEngine.js";
import { normalize, withDirectory } from "../contract/normalize.js";
import { SCENARIOS } from "../contract/scenarios.js";
import { hasRealEditor, RealEditor } from "./harness/editor.js";

describe.skipIf(!hasRealEditor)("command contract: simulated editor against the real one", () => {
  let editor: RealEditor;
  let dispatcher: CommandDispatcher;
  let peer: SharedBridgeClient;

  beforeAll(async () => {
    editor = await RealEditor.start();
    dispatcher = new CommandDispatcher();
    const state = new BridgeState();
    peer = new SharedBridgeClient(dispatcher, state, { host: "127.0.0.1", port: editor.port, token: editor.token, access: editor.access });
    await peer.connect();
    await editor.lua("app.command.Timeline{open=true} return ''"); // The editor only links cels with it open.
  });
  afterAll(async () => {
    await peer?.close();
    await editor?.stop();
  });

  for (const scenario of SCENARIOS) {
    it(scenario.pending ? `${scenario.name} [known difference: ${scenario.pending.reason}]` : scenario.name, async () => {
      const realDirectory = path.join(editor.workspace, `real-${scenario.name.replace(/\W+/g, "-")}`);
      const mockDirectory = `${realDirectory}-mock`;
      for (const directory of [realDirectory, mockDirectory]) fs.mkdirSync(directory, { recursive: true });
      const engine = new MockAsepriteEngine();
      const differences: unknown[] = [];
      const sprites: Record<string, BridgeDocumentRef> = {};
      for (const [index, step] of scenario.steps.entries()) {
        const run = async (execute: () => unknown, directory: string) => {
          try {
            const result: any = await execute();
            if (result.documentId) sprites[directory] = { id: result.documentId, revision: result.revision };
            const problems = checkCommandResult(step.command, result);
            return { success: true, result: normalize(result, step, directory), ...(problems.length ? { problems } : {}) };
          } catch (error: any) {
            return { success: false, code: error.code === "MOCK_EXECUTION_ERROR" || !error.code ? "EXECUTION_ERROR" : error.code };
          }
        };
        const real = await run(() => dispatcher.send(step.command, withDirectory(step.params, realDirectory, sprites[realDirectory]?.id), 15_000, { document: sprites[realDirectory] }), realDirectory);
        const simulated = await run(() => {
          const params = withDirectory(step.params, mockDirectory, sprites[mockDirectory]?.id);
          engine.requireDocument(step.command, params, sprites[mockDirectory]);
          return engine.runFor(step.command, params);
        }, mockDirectory);
        try { expect(simulated).toEqual(real); } catch (error: any) {
          differences.push({ step: index, command: step.command, params: step.params, diff: String(error.message).slice(0, 1500), real, simulated });
        }
        if ("problems" in real) differences.push({ step: index, command: step.command, contract: real.problems });
      }
      if (differences.length > 0 && process.env.CONTRACT_REPORT) {
        fs.appendFileSync(process.env.CONTRACT_REPORT, `${JSON.stringify({ scenario: scenario.name, differences })}\n`);
      }
      if (scenario.pending) {
        expect(differences.map((item: any) => item.command), "the known difference changed: review the scenario").toEqual(scenario.pending.differs);
        return;
      }
      expect(differences.map((item: any) => `${item.step} ${item.command}: ${item.contract ? `contract ${item.contract.join("; ")}` : item.diff}`)).toEqual([]);
    });
  }
});
