import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encodeRgbaToPngBuffer } from "../../src/image/png.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { TestHarness } from "../harness/index.js";
import { flatFrame } from "../harness/libraryArt.js";

const CONFIG = { format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" } };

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

  it("does not count as the stroke of a live painting stage", async () => {
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    await harness.callTool("start_live_painting", { title: "crab", stages: ["sketch"] });
    await harness.callTool("begin_live_painting_stage", { stage: "sketch", description: "One stroke" });
    expect((await call("library_add_reference", { filePath: png("plate.png", 90), id: "plate", title: "Plate" })).isError).toBe(false);
    expect((await call("library_repair")).isError).toBe(false);
    expect((await call("set_pixels", { pixels: [{ x: 1, y: 1, color: "#FF0000FF" }] })).isError).toBe(false);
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
