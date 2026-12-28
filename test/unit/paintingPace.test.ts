import { describe, expect, it } from "vitest";
import { commandTimeout } from "../../src/bridge/timeouts.js";
import { MAX_PAINTING_MS, parsePaintingInterval } from "../../src/config.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { DocumentSession } from "../../src/mcp/documentSession.js";

describe("pace of the painting", () => {
  it("comes from the environment, and nothing strange is taken", () => {
    expect([undefined, " ", "0", "250"].map(parsePaintingInterval)).toEqual([16, 16, 0, 250]);
    for (const wrong of ["-1", "1.5", "fast", "1001"]) expect(() => parsePaintingInterval(wrong)).toThrow("ASEPRITE_PAINTING_INTERVAL");
  });

  it("goes only with the commands that paint, which get the time for it", async () => {
    const sent: Array<[string, unknown]> = [];
    const dispatcher = new CommandDispatcher();
    dispatcher.send = (async (command: string, params: unknown) => { sent.push([command, params]); return {}; }) as typeof dispatcher.send;
    let interval = 20;
    const session = new DocumentSession(dispatcher, () => interval);
    await session.dispatcher.send("draw_line", { x1: 1 });
    await session.dispatcher.send("new_layer", { name: "a" });
    interval = 0;
    await session.dispatcher.send("draw_line", { x1: 1 });
    expect(sent).toEqual([["draw_line", { x1: 1, intervalMs: 20 }], ["new_layer", { name: "a" }], ["draw_line", { x1: 1 }]]);
    expect(commandTimeout("draw_line", { intervalMs: 20 }) - commandTimeout("draw_line")).toBeGreaterThan(MAX_PAINTING_MS);
  });
});
