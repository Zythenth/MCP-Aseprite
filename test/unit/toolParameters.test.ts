import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { toolParameters } from "../../src/mcp/parameters.js";
import { TestHarness } from "../harness/mcpHarness.js";

const harness = new TestHarness();
let tools: Array<{ name: string; inputSchema: any }>;

beforeAll(async () => {
  await harness.setup();
  tools = (await harness.client.listTools()).tools;
  await harness.callTool("create_layer", { name: "Ship" });
  await harness.callTool("create_frame", {});
  await harness.callTool("select_layer", { layerName: "Layer 1" });
  await harness.callTool("select_frame", { frameNumber: 1 });
});
afterAll(() => harness.teardown());

async function call(name: string, args: Record<string, unknown>): Promise<any> {
  const result = await harness.callTool(name, args);
  const text = result.content.find((item) => item.type === "text")!.text!;
  return { ...JSON.parse(text), refused: Boolean(result.isError) };
}
const color = (x: number, y: number, layerName: string, frameNumber = 1) =>
  harness.bridge.engine.executeCommand("get_pixel_grid", { format: "hex", layerName, frameNumber, region: { x, y, width: 1, height: 1 } }).grid[0][0];

function* objects(schema: any, path = "input"): Generator<[string, any]> {
  if (!schema || typeof schema !== "object") return;
  if (schema.type === "object" && schema.properties) yield [path, schema];
  for (const [name, value] of Object.entries(schema.properties ?? {})) yield* objects(value, `${path}.${name}`);
  for (const value of [schema.items, ...(schema.anyOf ?? []), ...(schema.oneOf ?? [])]) yield* objects(value, `${path}[]`);
}

describe("tool parameters", () => {
  it("every tool refuses a parameter it does not know, before touching the document", async () => {
    expect(tools.length).toBeGreaterThan(130);
    const revision = harness.bridge.engine.revision;
    const answers = await Promise.all(tools.map(async ({ name }) => [name, await call(name, { inventedParameter: 1 })] as const));
    const accepted = answers.filter(([, answer]) => !answer.refused || answer.code !== "INVALID_PARAMS" || !answer.error.includes("'inventedParameter'"));
    expect(accepted.map(([name]) => name)).toEqual([]);
    expect(harness.bridge.engine.revision).toBe(revision);
  });

  it("publishes closed objects at every level", () => {
    const open = tools.flatMap(({ name, inputSchema }) =>
      [...objects(inputSchema, name)].filter(([, schema]) => schema.additionalProperties !== false).map(([path]) => path));
    expect(open).toEqual([]);
  });

  it("uses one name for each concept", () => {
    const former = tools.flatMap(({ name, inputSchema }) => [...objects(inputSchema, name)].flatMap(([path, schema]) =>
      Object.keys(schema.properties).filter((field) => ["frameIndex", "frame", "layer", "tag", "points"].includes(field)).map((field) => `${path}.${field}`)));
    expect(former).toEqual([]);
  });

  it("points at the closest name, also inside a list", async () => {
    expect((await call("draw_rectangle", { x: 0, y: 0, width: 2, height: 2, color: "#F00", fill: true })).error).toContain("did you mean 'filled'?");
    const nested = await call("set_pixels", { pixels: [{ x: 0, y: 0, color: "#F00", colour: "#0F0" }] });
    expect(nested.error).toContain("unknown parameter 'pixels.0.colour'; did you mean 'color'?");
    const batch = await call("batch_animation_edits", { operations: [{ op: "set_cel_opacity", opacity: 9, opacty: 1 }] });
    expect(batch.error).toContain("'operations.0.opacty'; did you mean 'opacity'?");
  });

  it("reads the former names, on the layer and frame they ask for, and says so", async () => {
    for (const [index, selector] of [{ layer: "Ship", frameIndex: 2 }, { name: "Ship", frame: 2 }, { layer_name: "Ship", FrameNumber: 2 }].entries()) {
      const answer = await call("set_pixel", { x: index, y: 0, color: "#FF0000", ...selector });
      expect(answer).toMatchObject({ refused: false, pixelsModified: 1 });
      expect(answer.warnings).toHaveLength(2);
      expect(color(index, 0, "Ship", 2)).toBe("#FF0000FF");
      expect(color(index, 0, "Layer 1")).toBe("#00000000");
    }
    const erased = await call("erase_pixels", { points: [{ x: 0, y: 0 }], layerName: "Ship", frameNumber: 2 });
    expect(erased).toMatchObject({ refused: false, pixelsErased: 1, warnings: ["'points' was read as 'pixels'; use 'pixels'"] });
    const batch = await call("batch_animation_edits", { operations: [{ op: "erase_pixels", layerName: "Ship", frame: 2, points: [{ x: 1, y: 0 }] }] });
    expect(batch).toMatchObject({ refused: false, warnings: [expect.stringContaining("'frame'"), expect.stringContaining("'points'")] });
    expect(color(1, 0, "Ship", 2)).toBe("#00000000");
    expect(await call("set_layer_opacity", { name: "Ship", opacity: 200 })).toMatchObject({ refused: false, warnings: [expect.stringContaining("'layerName'")] });
    expect((await call("set_pixel", { x: 0, y: 0, color: "#F00", layerName: "Ship" })).warnings).toBeUndefined();
  });

  it("makes the default of a list again for each call", async () => {
    const { check } = toolParameters({ events: z.array(z.string()).default([]).describe("What happens") });
    const first = (await check({})).args.events as string[];
    first.push("changed by the tool");
    expect((await check({})).args.events).toEqual([]);
  });

  it("refuses the former and the current name together", async () => {
    const answer = await call("set_pixel", { x: 0, y: 0, color: "#F00", layerName: "Ship", layer: "Layer 1" });
    expect(answer).toMatchObject({ refused: true, code: "INVALID_PARAMS" });
    expect(answer.error).toContain("'layer' and 'layerName' are the same parameter");
  });

  it("accepts the same colors in every tool that takes one", async () => {
    const taking = tools.flatMap(({ name, inputSchema }) => [...objects(inputSchema, name)].flatMap(([path, schema]) =>
      Object.entries<any>(schema.properties).filter(([field, value]) => /colou?r$|^color[AB]$/i.test(field) && value.type === "string" && !value.enum).map(([field, value]) => [`${path}.${field}`, value.pattern] as const)));
    expect(taking.length).toBeGreaterThan(15);
    expect(taking.filter(([, pattern]) => !pattern).map(([path]) => path)).toEqual([]);
    for (const [path, pattern] of taking) {
      const matcher = new RegExp(pattern);
      for (const valid of ["#F00", "#F00F", "#FF0000", "#ff000080"]) expect(matcher.test(valid), `${path} ${valid}`).toBe(true);
      for (const invalid of ["red", "", "FF0000", "#GG0000", "#FF000", "#FF0000FF0"]) expect(matcher.test(invalid), `${path} ${invalid}`).toBe(false);
    }
    expect(await call("set_pixel", { x: 5, y: 5, color: "#F00", layerName: "Ship" })).toMatchObject({ pixelsModified: 1 });
    expect(color(5, 5, "Ship")).toBe("#FF0000FF");
    expect(await call("set_pixel", { x: 5, y: 5, color: "red", layerName: "Ship" })).toMatchObject({ refused: true, code: "INVALID_PARAMS" });
  });
});
