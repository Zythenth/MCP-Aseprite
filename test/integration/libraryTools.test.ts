import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMcpServer } from "../../src/mcp/server.js";
import { TestHarness } from "../harness/index.js";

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

  async function call(name: string, args: Record<string, unknown> = {}): Promise<{ body: any; isError: boolean }> {
    const result: any = await harness.callTool(name, args);
    return { body: JSON.parse(result.content.at(-1).text), isError: Boolean(result.isError) };
  }
  it("explains a mistake in library.json, and reads it again once it is fixed", async () => {
    fs.writeFileSync(path.join(root, "library.json"), "{");
    expect((await call("library_verify")).body).toMatchObject({ code: "LIBRARY_CONFIG", error: expect.stringMatching(/not valid JSON/) });
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify(CONFIG));
    fs.utimesSync(path.join(root, "library.json"), new Date(), new Date(Date.now() + 5_000));
    expect((await call("library_verify")).body.checked).toEqual({ versions: 0, references: 0 });
  });

  it("offers only checking in read-only mode, and nothing without a library folder", async () => {
    const names = (server: any): string[] => Object.keys(server._registeredTools).filter((name) => name.startsWith("library_")).sort();
    expect(names(createMcpServer(undefined, undefined, { readOnly: true }))).toEqual(["library_verify"]);
    expect(names(createMcpServer(undefined, undefined, { toolsets: ["core", "visual"] }))).toEqual([]);
    process.env.ASEPRITE_LIBRARY_ROOT = "";
    expect(names(createMcpServer())).toEqual([]);
  });
});

it("ships an example configuration that loads", async () => {
  const { libraryConfigSchema } = await import("../../src/library/libraryConfig.js");
  expect(libraryConfigSchema.safeParse(JSON.parse(fs.readFileSync("examples/library.json", "utf8"))).success).toBe(true);
});
