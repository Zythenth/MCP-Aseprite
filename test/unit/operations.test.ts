import { describe, expect, it, vi } from "vitest";
import type { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { runOperation, type OperationStatus } from "../../src/bridge/operations.js";
import { BridgeError, BridgeErrorCode } from "../../src/bridge/protocol.js";
import { commandTimeout } from "../../src/bridge/timeouts.js";

const startedAt = Math.floor(Date.now() / 1000) - 60;

/** A dispatcher whose changes fail like `failure`, and which then answers `answers` when asked about them. */
function editor(failure: Error | null, answers: Array<Partial<OperationStatus> | Error> = []) {
  const send = vi.fn(async (command: string, _params?: object, _timeoutMs?: number, _extras?: { operation?: string }) => {
    if (command === "get_operation") {
      const answer = answers.length > 1 ? answers.shift()! : answers[0];
      if (answer instanceof Error) throw answer;
      return { startedAt, ...answer };
    }
    if (command === "cancel_operation") return { status: "cancelled" };
    if (failure) throw failure;
    return { success: true };
  });
  return { send, dispatcher: { send, isConnected: () => true } as unknown as CommandDispatcher };
}
const late = new BridgeError("timed out", BridgeErrorCode.TIMEOUT);
const lost = new BridgeError("aborted", BridgeErrorCode.DISCONNECTED);
const paint = (dispatcher: CommandDispatcher, options = {}) => runOperation(dispatcher, "set_pixel", { x: 1, y: 1, color: "#FFF" }, undefined, {}, { patienceMs: 600, ...options });

describe("operations", () => {
  it("answers with what the editor did, although its answer was lost", async () => {
    for (const problem of [late, lost]) {
      const { dispatcher, send } = editor(problem, [lost, { status: "running" }, { status: "done", result: { pixelsModified: 1 } }]);
      await expect(paint(dispatcher)).resolves.toEqual({ pixelsModified: 1 });
      const [, , , extras] = send.mock.calls[0];
      expect(send.mock.calls.filter(([command]) => command === "set_pixel"), "never sent again").toHaveLength(1);
      expect(send.mock.calls.at(-1)![1]).toEqual({ operation: extras!.operation });
    }
    await expect(paint(editor(late, [{ status: "failed", error: { code: "LAYER_LOCKED", message: "locked" } }]).dispatcher)).rejects.toMatchObject({ code: "LAYER_LOCKED" });
  });

  it("only says that nothing was done when it knows it", async () => {
    await expect(paint(editor(late, [{ status: "unknown" }]).dispatcher)).rejects.toThrow(/^Nothing was done/);
    await expect(paint(editor(lost, [{ status: "unknown", startedAt: Math.floor(Date.now() / 1000) + 5 }]).dispatcher)).rejects.toThrow(/started again/);
    const { dispatcher, send } = editor(late, [late]);
    await expect(paint(dispatcher)).rejects.toMatchObject({ code: "OPERATION_UNKNOWN", details: { operationId: send.mock.calls[0][3]!.operation } });
  });

  it("does not ask about what was refused, never sent, or only reads", async () => {
    for (const problem of [new BridgeError("no", BridgeErrorCode.REVISION_CHANGED), new BridgeError("not connected", BridgeErrorCode.DISCONNECTED, { sent: false })]) {
      const { dispatcher, send } = editor(problem);
      await expect(paint(dispatcher)).rejects.toBe(problem);
      expect(send).toHaveBeenCalledTimes(1);
    }
    const { dispatcher, send } = editor(late);
    await expect(runOperation(dispatcher, "get_canvas", {}, undefined)).rejects.toBe(late);
    expect(send.mock.calls[0][3]).not.toHaveProperty("operation");
  });

  it("cancels", async () => {
    const before = editor(null);
    await expect(paint(before.dispatcher, { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "CANCELLED" });
    expect(before.send).not.toHaveBeenCalled();
    const controller = new AbortController();
    const { dispatcher, send } = editor(late, [{ status: "running" }, { status: "cancelled" }]);
    const painting = paint(dispatcher, { signal: controller.signal });
    controller.abort();
    await expect(painting).rejects.toMatchObject({ code: "CANCELLED" });
    expect(send).toHaveBeenCalledWith("cancel_operation", { operation: send.mock.calls[0][3]!.operation });
  });

  it("gives more time to what takes longer, from the time that the user chose", () => {
    const pixels = Array.from({ length: 50_000 }, () => ({ x: 0, y: 0, color: "#FFF" }));
    expect(commandTimeout("set_pixel", { x: 1 }, 1_000)).toBe(1_000);
    expect(commandTimeout("set_pixels", { pixels }, 1_000)).toBe(11_000);
    expect(commandTimeout("run_together", { steps: [{ command: "set_pixels", params: { pixels } }] }, 1_000)).toBeGreaterThan(13_000);
    expect(commandTimeout("save_sprite_copy", {}, 1_000)).toBe(8_000);
    expect(commandTimeout("save_sprite_copy", {}, 300_000)).toBe(300_000);
  });
});
