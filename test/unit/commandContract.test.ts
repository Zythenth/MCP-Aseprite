import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { writeMockFile } from "../../src/mock/mockFiles.js";
import { COMMAND_CONTRACTS, needsDocument } from "../../src/bridge/contracts/commands.js";
import { checkCommandParams, checkCommandResult } from "../../src/bridge/contracts/validate.js";
import { refuseCommand } from "../../src/bridge/accessRules.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { isReadOnlyTool } from "../../src/mcp/toolClasses.js";
import { MockAsepriteEngine } from "../../src/mock/mockEngine.js";
import { withDirectory } from "../contract/normalize.js";
import { TestHarness } from "../harness/mcpHarness.js";
import { OUTSIDE_SCENARIOS, SCENARIOS } from "../contract/scenarios.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const commands = Object.keys(COMMAND_CONTRACTS);

/** Tools that work on the state of the server or on files, without asking the editor for anything. */
const WITHOUT_EDITOR = [
  "assess_directional_mirroring",
  "create_animation_workflow", "delete_lint_waiver", "delete_review_checkpoint", "find_reference_images", "finish_live_painting",
  "generate_palette_ramp", "get_animation_workflow", "get_live_painting_snapshot", "get_live_painting_status", "list_lint_waivers",
  "list_live_painting_snapshots", "list_review_checkpoints", "load_reference_image", "mark_key_pose", "pause_live_painting", "plan_directional_animation",
  "record_animation_plan", "record_art_review", "record_reference_analysis", "record_self_review", "render_live_painting_replay", "reset_animation_workflow",
  "resolve_animation_finding", "review_key_poses", "set_live_painting_speed", "submit_animation_qa", "validate_animation_completion",
];

/** Complete calls for the tools that a generated example cannot carry as far as the editor. */
async function runExamples(harness: TestHarness, call: (name: string, args?: Record<string, unknown>) => Promise<any>): Promise<void> {
  const walk = { action: "walk", directions: 4, frames: 4, fps: 8, stridePx: 2, style: "test" };
  fs.mkdirSync(harness.file("in"));
  fs.mkdirSync(harness.file("out"));
  writeMockFile(harness.file("in/art.aseprite"), { width: 8, height: 8, frames: 1 });
  await call("new_sprite", { width: 16, height: 16 });
  await call("set_pixel", { x: 4, y: 4, color: "#FF0000FF" });
  await call("get_operation", { operationId: "not-one-of-mine" });
  await call("create_frame");
  await call("batch_animation_edits", { operations: [{ op: "set_pixels", frameNumber: 2, pixels: [{ x: 8, y: 4, color: "#FF0000FF" }] }] });
  await call("create_smear_frame", { fromFrame: 1, toFrame: 2 });
  await call("create_pixel_art_tween", { fromFrame: 1, toFrame: 2, inBetweenFrames: 1 });
  await call("export_png", { outputPath: harness.file("out/one.png") });
  await call("export_sprite_sheet", { outputPath: harness.file("out/sheet.png"), fromFrame: 1, toFrame: 2 });
  await call("export_engine_assets", { outputDirectory: harness.file("out"), baseName: "art" });
  const checkpoint = await call("create_review_checkpoint", { label: "one" });
  await call("compare_review_checkpoint", { checkpointId: checkpoint.id ?? checkpoint.checkpoint?.id });
  const timeline = await call("create_directional_animation_timeline", { ...walk, sourceFrame: 1 });
  await call("analyze_directional_animation", walk);
  await call("mirror_directional_animation", { sourceTagName: timeline.createdTags.at(-1).name, targetTagName: "mirrored", confirm: true });
  await call("generate_directional_animation_from_key_poses", { ...walk, tagPrefix: "posed", keyPoses: ["N", "E", "S", "W"].map((direction) => ({ direction, frameNumbers: [1, 2] })) });
  await call("start_live_painting", { title: "one" });
  await call("begin_live_painting_stage", { stage: "sketch", description: "one" });
  await call("set_pixel", { x: 0, y: 0, color: "#FF0000FF" });
  await call("complete_live_painting_stage");
  await call("undo_live_painting_stage", { confirm: true });
  await call("cancel_live_painting", { confirm: true });
  await call("open_sprite", { filePath: harness.file("in/art.aseprite") });
  await call("batch_export_sprites", { inputDirectory: harness.file("in"), outputDirectory: harness.file("out") });
}

/** They go without an authorization while a sprite is painted in steps, because none of them adds a drawing that was not there. */
const NOT_PAINTING = {
  "make room for a drawing": ["create_layer", "create_group", "create_tilemap_layer", "create_tileset", "new_sprite", "resize_canvas"],
  "move, order, show or join what is there": [
    "rename_layer", "set_layer_visibility", "set_layer_opacity", "move_layer", "move_layer_to_group", "ungroup_layer", "set_layer_blend_mode",
    "merge_down_layer", "flatten_layers", "set_cel_position", "set_cel_opacity", "link_cel", "unlink_cel", "move_cel",
  ],
  "take away": ["delete_layer", "delete_cel", "delete_frame", "delete_tileset"],
  "whole frames of the animation, one at a time in each layer": ["create_frame", "duplicate_frame", "move_frame", "set_frame_duration", "set_frame_durations", "create_tag", "update_tag", "delete_tag"],
  "one color for another, with the same shapes": ["set_palette_color"],
  "marks that are not art": ["create_slice", "update_slice", "delete_slice", "set_selection", "clear_selection", "invert_selection", "reserve_document", "release_document"],
  "go to another place": ["open_sprite", "select_document", "select_layer", "select_frame"],
  "history of what was already done": ["undo", "redo", "undo_intervention"],
};
/** These decide by what they are asked: create_cel with a color and copy_cel to another layer paint, and run_together is each of its steps. */
const SOMETIMES_PAINTING = ["create_cel", "copy_cel", "run_together"];

describe("painting in steps", () => {
  it("every command that changes the sprite either needs an authorization or has a reason not to", () => {
    const changing = Object.entries(COMMAND_CONTRACTS).filter(([, { access }]) => !["read", "file"].includes(access));
    const painting = changing.filter(([, { access }]) => ["paint", "fill"].includes(access));
    for (const [name, { params }] of painting) expect(Object.keys(params), name).toEqual(expect.arrayContaining(["authorization", "intention"]));
    const others = changing.filter(([, { access }]) => !["paint", "fill"].includes(access)).map(([name]) => name);
    expect(others.sort()).toEqual([...Object.values(NOT_PAINTING).flat(), ...SOMETIMES_PAINTING, "batch_animation_edits"].sort());
  });
});

describe("command contract", () => {
  it("every command runs in a shared scenario or says why it does not", () => {
    const used = new Set(SCENARIOS.flatMap((scenario) => scenario.steps.map((step) => step.command)));
    expect(commands.filter((name) => !used.has(name)).sort()).toEqual(Object.keys(OUTSIDE_SCENARIOS).sort());
    expect([...used].filter((name) => !commands.includes(name))).toEqual([]);
  });

  it("the Lua bridge has a handler and the same parameters for every command", () => {
    const lua = fs.readFileSync(path.join(root, "lua/aseprite-bridge.lua"), "utf8").replace(/\r\n/g, "\n");
    const handlers = [...lua.matchAll(/^handlers\.(\w+) = function/gm)].map((match) => match[1]);
    expect(handlers.sort()).toEqual([...commands].sort());
    for (const [name, contract] of Object.entries(COMMAND_CONTRACTS)) {
      const line = lua.match(new RegExp(`^  ${name} = \\{ access = "(\\w+)", (?:readOnly = true, )?(needsDocument = true, )?params = \\{(.*)\\} \\},$`, "m"));
      expect(line?.[1], name).toBe(contract.access);
      expect(line![2] !== undefined, name).toBe(needsDocument(name, contract.params));
      const params = Object.fromEntries([...line![3].matchAll(/(\w+) = "([^"]*)"/g)].map((match) => [match[1], match[2]]));
      expect(params, name).toEqual(contract.params);
    }
  });

  for (const scenario of SCENARIOS) {
    it(`the simulated editor answers within the contract: ${scenario.name}`, () => {
      const engine = new MockAsepriteEngine();
      for (const step of scenario.steps) {
        const params = withDirectory(step.params, "/simulated", engine.documentId);
        expect(checkCommandParams(step.command, params), step.command).toEqual([]);
        try {
          expect(checkCommandResult(step.command, engine.executeCommand(step.command, params)), step.command).toEqual([]);
        } catch (error: any) {
          if (error.name === "AssertionError") throw error;
        }
      }
    });
  }

  it("refuses a command with a field that the editor would ignore", async () => {
    const dispatcher = new CommandDispatcher();
    const sent: string[] = [];
    dispatcher.setActiveSocket({ readyState: 1, send: (data: string) => sent.push(data) } as any);
    await expect(dispatcher.send("set_pixel", { x: 1, y: 1, colour: "#FF0000", color: "#FF0000" })).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    await expect(dispatcher.send("set_pixel", { x: 1, y: 1 })).rejects.toThrow(/color/);
    await expect(dispatcher.send("set_pixels", { pixels: "all" })).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    expect(sent).toEqual([]);
  });

  it("no tool sends the editor a field outside the contract, or a command that its class and the allowed folders forbid", async () => {
    const harness = new TestHarness();
    await harness.setup();
    // Nobody is here to press the buttons.
    const person = setInterval(() => { if (harness.bridge.engine.approvalOnScreen) harness.bridge.engine.pressApproval(); }, 5);
    try {
      const sample = (schema: any, name: string): unknown => {
        if (schema.default !== undefined) return schema.default;
        if (name === "rows") return schema.type === "object" ? { "#FF0000": "1:1" } : "1:1";
        if (schema.enum) return schema.enum[0];
        if (schema.anyOf) return sample(schema.anyOf[0], name);
        switch (schema.type) {
          case "boolean": return true;
          case "integer": case "number": return Math.max(schema.minimum ?? 1, 1);
          case "array": return Array.from({ length: schema.minItems ?? 1 }, () => sample(schema.items ?? {}, name));
          case "object": return Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([key]) => key !== "rows" || !schema.properties.pixels).map(([key, value]) => [key, sample(value, key)]));
          default: return /color/i.test(name) ? "#FF0000FF" : /path/i.test(name) ? harness.file("sample.png") : /^(name|layerName|oldName)$/.test(name) ? "Layer 1" : "sample";
        }
      };
      const refused: string[] = [];
      harness.dispatcher.on("command_refused", ({ command, problems }: any) => refused.push(`${command}: ${problems.join("; ")}`));
      const reaching = new Set<string>();
      const forbidden = new Set<string>();
      let running = "";
      const send = harness.dispatcher.send.bind(harness.dispatcher);
      harness.dispatcher.send = ((...args: Parameters<typeof send>) => {
        reaching.add(running);
        const refusal = refuseCommand(args[0], args[1] ?? {}, { readOnly: isReadOnlyTool(running), folders: [harness.directory] });
        if (refusal) forbidden.add(`${running}: ${refusal.message}`);
        return send(...args);
      }) as typeof send;
      const callTool = harness.callTool.bind(harness);
      harness.callTool = (name, args) => { running = name; return callTool(name, args); };
      await runExamples(harness, async (name, args) => {
        const result = await harness.callTool(name, args);
        const text = result.content.find((item) => item.type === "text")?.text ?? "{}";
        expect(result.isError, `${name}: ${text}`).toBeFalsy();
        return JSON.parse(text);
      });
      for (const tool of (await harness.client.listTools()).tools) {
        const properties = Object.entries((tool.inputSchema as any).properties ?? {});
        const required = new Set(tool.inputSchema.required ?? []);
        await harness.callTool(tool.name, Object.fromEntries(properties.map(([key, value]) => [key, sample(value, key)])));
        // Each optional field alone: together, some of them exclude each other.
        for (const [key] of properties.filter(([name]) => !required.has(name))) {
          await harness.callTool(tool.name, Object.fromEntries(properties.filter(([name]) => name === key || required.has(name)).map(([name, value]) => [name, sample(value, name)])));
        }
      }
      expect([...new Set(refused)]).toEqual([]);
      expect([...forbidden]).toEqual([]);
      const listed = (await harness.client.listTools()).tools;
      expect(listed.filter((tool) => JSON.stringify(tool.inputSchema).includes("$ref")).map(({ name }) => name), "schemas with references").toEqual([]);
      const tools = listed.map((tool) => tool.name);
      expect(tools.filter((name) => !reaching.has(name)).sort(), "tools that never reached the editor").toEqual(WITHOUT_EDITOR);
    } finally {
      clearInterval(person); await harness.teardown(); }
  }, 60_000);
});
