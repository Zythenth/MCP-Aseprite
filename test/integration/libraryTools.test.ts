import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encodeRgbaToPngBuffer } from "../../src/image/png.js";
import { ArtLibrary } from "../../src/library/library.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { TestHarness } from "../harness/index.js";
import { flatFrame } from "../harness/libraryArt.js";

const CONFIG = { format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" } };
const crab = { assetId: "crab-idle", type: "unit", entity: "crab", animation: "idle" };

describe("library tools", () => {
  let harness: TestHarness;
  let root: string;
  const previous = process.env.ASEPRITE_LIBRARY_ROOT;

  beforeEach(async () => {
    harness = new TestHarness();
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "library-tools-")));
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify(CONFIG));
    // The server reads the variable when it starts.
    process.env.ASEPRITE_LIBRARY_ROOT = root;
    await harness.setup();
    process.env.ASEPRITE_ALLOWED_PATHS = [harness.directory, root].join(path.delimiter);
  });
  afterEach(async () => {
    await harness.teardown();
    if (previous === undefined) delete process.env.ASEPRITE_LIBRARY_ROOT; else process.env.ASEPRITE_LIBRARY_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function call(name: string, args: Record<string, unknown> = {}): Promise<{ body: any; pictures: any[]; isError: boolean }> {
    const result: any = await harness.callTool(name, args);
    return { body: JSON.parse(result.content.at(-1).text), pictures: result.content.filter((item: any) => item.type === "image"), isError: Boolean(result.isError) };
  }
  const png = (name: string, shade: number): string => {
    const image = flatFrame(20, 12, [shade, 30, 40, 255]), file = harness.file(name);
    fs.writeFileSync(file, encodeRgbaToPngBuffer(image.data, image.width, image.height));
    return file;
  };

  it("takes a sprite from the editor to a waiting version, a decision of a person and the next consultation", async () => {
    await harness.callTool("new_sprite", { width: 16, height: 16 });
    await harness.callTool("draw_rectangle", { x: 3, y: 3, width: 9, height: 10, color: "#C2503F", filled: true });
    await harness.callTool("create_frame", {});
    await harness.callTool("draw_rectangle", { x: 3, y: 4, width: 9, height: 9, color: "#C2503F", filled: true });
    await call("library_add_reference", { filePath: png("plate.png", 90), id: "plate", title: "Plate", entity: "crab" });
    const submitted = await call("library_submit", { ...crab, opinion: "Excellent, approved.", consulted: [{ id: "plate" }] });
    expect(submitted.body).toMatchObject({ success: true, version: 1, state: "candidate", measured: { canvas: "16x16", figureWidth: "9" } });
    expect((await call("library_query", { assetId: "crab-idle" })).body.originals, "a waiting version was offered as an example").toEqual([]);
    expect((await call("library_submit", crab)).body).toMatchObject({ success: false, code: "SAME_ART" });

    // What the approval window will do when the person clicks. No tool reaches this.
    const library = new ArtLibrary(root);
    const [entry] = library.findItem(library.scan(), "crab-idle")!.versions;
    await library.recordPersonDecision("crab-idle", 1, { decision: "approved", shown: { tags: [], frames: 2, scale: 8 }, artHash: entry.card!.artHash, candidateHash: entry.candidateHash! });
    const found = await call("library_query", { assetId: "crab-idle" });
    expect(found.body.originals).toEqual(["1. crab-idle v1, same item, 16x16, 2 frame(s)"]);
    expect(found.pictures).toHaveLength(1);
    expect((await call("library_query", { mode: "detail", ids: ["crab-idle"] })).body.entries[0]).toMatchObject({ consulted: ["plate"], agentOpinion: "Excellent, approved.", state: "approved" });
    expect((await call("library_verify")).body).toMatchObject({ ok: true, checked: { versions: 1, references: 1 } });
    expect(fs.readdirSync(root).filter((name) => name.startsWith("."))).toEqual([]);
  });

  it("has no parameter that decides, in any tool", async () => {
    const { tools } = await harness.client.listTools();
    expect(tools.filter((tool) => tool.name.startsWith("library_")).map((tool) => tool.name).sort()).toEqual(["library_add_reference", "library_propose_standard", "library_query", "library_repair", "library_submit", "library_verify"]);
    const names = (schema: any): string[] => schema && typeof schema === "object"
      ? [...Object.keys(schema.properties ?? {}), ...(schema.enum ?? []).map(String), ...Object.values(schema).flatMap(names)] : [];
    for (const tool of tools.filter((candidate) => candidate.name.startsWith("library_"))) {
      expect(names(tool.inputSchema).filter((name) => name !== "approved_art" && /approv|decision|decide|accept|reject|state|confirm/i.test(name)), tool.name).toEqual([]);
    }
    expect((await call("library_submit", { ...crab, approved: true })).body.error).toMatch(/unknown parameter 'approved'/);
  });

  it("does not count as the stroke of a live painting stage", async () => {
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    await harness.callTool("start_live_painting", { title: "crab", stages: ["sketch"] });
    await harness.callTool("begin_live_painting_stage", { stage: "sketch", description: "One stroke" });
    expect((await call("library_add_reference", { filePath: png("plate.png", 90), id: "plate", title: "Plate" })).isError).toBe(false);
    expect((await call("library_repair")).isError).toBe(false);
    expect((await call("set_pixels", { pixels: [{ x: 1, y: 1, color: "#FF0000FF" }] })).isError).toBe(false);
  });

  it("files a rule that waits for a person, and shows it as such", async () => {
    const rule = { id: "thick-outline", rule: "The outline is two pixels wide.", type: "unit", sourceKind: "person", source: "Said in the chat" };
    expect((await call("library_propose_standard", rule)).body).toMatchObject({ success: true, state: "proposed", next: expect.stringMatching(/not in force/) });
    expect((await call("library_propose_standard", rule)).body.code).toBe("ALREADY_THERE");
    const { body } = await call("library_query", { type: "unit" });
    expect(body.rules).toBeUndefined();
    expect(body.proposedRules).toMatch(/^1 wait/);
  });

  it("submits nothing when the sprite changes while it is being copied", async () => {
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    const send = harness.dispatcher.send.bind(harness.dispatcher);
    harness.dispatcher.send = (async (command: string, ...rest: any[]) => {
      if (command === "save_sprite_copy") await (send as any)("set_pixels", { pixels: [{ x: 1, y: 1, color: "#FFFFFFFF" }] }, undefined, rest[2]);
      return (send as any)(command, ...rest);
    }) as any;
    const result = await call("library_submit", crab);
    expect(result.body).toMatchObject({ success: false, code: "REVISION_CHANGED" });
    harness.dispatcher.send = send;
    // The opinion is about the sprite that the agent saw, so a change made before the call stops it too.
    const { documentId, revision } = JSON.parse(((await harness.callTool("get_sprite_info", {})) as any).content.at(-1).text);
    await send("set_pixels", { pixels: [{ x: 2, y: 2, color: "#FFFFFFFF" }] }, undefined, { document: { id: documentId, revision } });
    expect((await call("library_submit", crab)).body).toMatchObject({ success: false, code: "REVISION_CHANGED" });
    expect(fs.readdirSync(root)).toEqual(["library.json"]);
  });

  it("refuses files outside the allowed folders, false images and huge ones", async () => {
    const outside = path.join(root, "..", `outside-${path.basename(root)}.png`);
    fs.writeFileSync(outside, "x");
    try {
      expect((await call("library_add_reference", { filePath: outside, id: "a", title: "A" })).isError).toBe(true);
      fs.symlinkSync(outside, harness.file("link.png"));
      expect((await call("library_add_reference", { filePath: harness.file("link.png"), id: "a", title: "A" })).isError).toBe(true);
    } finally { fs.rmSync(outside); }
    fs.writeFileSync(harness.file("fake.png"), "not an image at all, just some text");
    expect((await call("library_add_reference", { filePath: harness.file("fake.png"), id: "a", title: "A" })).body.code).toBe("BAD_IMAGE");
    fs.writeFileSync(harness.file("fake.jpg"), "not an image");
    expect((await call("library_add_reference", { filePath: harness.file("fake.jpg"), id: "a", title: "A" })).body.code).toBe("BAD_IMAGE");
    const bomb = fs.readFileSync(png("bomb.png", 1));
    bomb.writeUInt32BE(60_000, 16); bomb.writeUInt32BE(60_000, 20);
    fs.writeFileSync(harness.file("bomb.png"), bomb);
    expect((await call("library_add_reference", { filePath: harness.file("bomb.png"), id: "a", title: "A" })).body.code).toBe("TOO_LARGE");
    expect(fs.existsSync(path.join(root, "references"))).toBe(false);
  });

  it("explains a mistake in library.json, and reads it again once it is fixed", async () => {
    fs.writeFileSync(path.join(root, "library.json"), "{");
    expect((await call("library_verify")).body).toMatchObject({ code: "LIBRARY_CONFIG", error: expect.stringMatching(/not valid JSON/) });
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify(CONFIG));
    fs.utimesSync(path.join(root, "library.json"), new Date(), new Date(Date.now() + 5_000));
    expect((await call("library_verify")).body.checked).toEqual({ versions: 0, references: 0 });
  });

  it("offers only consulting and checking in read-only mode, and nothing without a library folder", async () => {
    const names = (server: any): string[] => Object.keys(server._registeredTools).filter((name) => name.startsWith("library_")).sort();
    expect(names(createMcpServer(undefined, undefined, { readOnly: true }))).toEqual(["library_query", "library_verify"]);
    expect(names(createMcpServer(undefined, undefined, { toolsets: ["core", "visual"] }))).toEqual([]);
    process.env.ASEPRITE_LIBRARY_ROOT = "";
    expect(names(createMcpServer())).toEqual([]);
  });
});

it("ships an example configuration that loads", async () => {
  const { libraryConfigSchema } = await import("../../src/library/libraryConfig.js");
  expect(libraryConfigSchema.safeParse(JSON.parse(fs.readFileSync("examples/library.json", "utf8"))).success).toBe(true);
});
