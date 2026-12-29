import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { parseToolsets, TOOLSETS } from "../../src/config.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { STANDARD_PROJECT_TOOLS, STANDARD_TOOLS, TOOL_NAMES } from "../../src/mcp/toolClasses.js";
import { PIXEL_ART_WORKFLOW_INSTRUCTIONS, toolsNamedIn } from "../../src/mcp/instructions.js";
import { paintingPolicyText } from "../../src/mcp/paintingPolicy.js";
import { toolParameters } from "../../src/mcp/parameters.js";

async function surface(toolsets: string | undefined) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer(undefined, undefined, { toolsets: parseToolsets(toolsets), workFolder: null });
  const client = new Client({ name: "surface", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const { tools } = await client.listTools();
  const instructions = client.getInstructions()!;
  await client.close();
  return { tools, names: tools.map(({ name }) => name), size: JSON.stringify(tools).length, instructions };
}

describe("what a client gets", () => {
  // The tools of a library and of a project profile exist only when the user configures them.
  beforeEach(() => { vi.stubEnv("ASEPRITE_LIBRARY_ROOT", "/library"); vi.stubEnv("ASEPRITE_PROJECT_PROFILE", "/profile.json"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("is the standard tools, in little text, unless the user asks for more", async () => {
    const ofProject = await surface(undefined);
    expect([...ofProject.names].sort()).toEqual([...STANDARD_TOOLS, ...STANDARD_PROJECT_TOOLS].sort());
    expect(ofProject.instructions, "a library is looked at before drawing").toContain("When library_query is offered");
    vi.unstubAllEnvs();
    const { names, size, instructions } = await surface(undefined);
    expect([...names].sort()).toEqual([...STANDARD_TOOLS].sort());
    expect(names.length).toBeLessThan(60);
    expect(size).toBeLessThan(40_000);
    expect(instructions).toContain("ASEPRITE_TOOLSETS");
  });

  it("is everything with all, and a complete set next to the standard tools", async () => {
    const all = await surface("all");
    expect([...all.names].sort()).toEqual([...TOOL_NAMES].sort());
    expect(all.size).toBeLessThan(200_000);
    const guide = fs.readFileSync(path.join(import.meta.dirname, "../../README.md"), "utf8");
    expect(guide).toContain(`${STANDARD_TOOLS.size} ferramentas`);
    expect(guide).toContain(`as ${TOOL_NAMES.length} |`);
    expect(all.instructions).not.toContain("ASEPRITE_TOOLSETS");
    const seen = new Set<string>();
    for (const toolset of TOOLSETS.filter((name) => name !== "core" && name !== "standard")) {
      const alone = (await surface(toolset)).names, withStandard = (await surface(`standard,${toolset}`)).names;
      expect(new Set(withStandard).size, toolset).toBe(withStandard.length);
      expect([...withStandard].sort(), toolset).toEqual([...new Set([...STANDARD_TOOLS, ...STANDARD_PROJECT_TOOLS, ...alone])].sort());
      alone.forEach((name) => seen.add(name));
    }
    expect([...seen].sort(), "each tool is in some set").toEqual([...TOOL_NAMES].sort());
  });

  it("says of every tool what it is, what it may do and what each parameter is for", async () => {
    const { tools } = await surface("all");
    const undescribed: string[] = [];
    const look = (schema: any, where: string): void => {
      for (const [name, field] of Object.entries<any>(schema?.properties ?? {})) {
        if (!field.description && field.const === undefined) undescribed.push(`${where}.${name}`);
        look(field, `${where}.${name}`);
      }
      for (const inner of [schema?.items, ...(schema?.anyOf ?? [])]) if (inner) look(inner, where);
    };
    for (const tool of tools) {
      expect(tool.description, tool.name).toBeTruthy();
      expect(tool.annotations?.readOnlyHint || typeof tool.annotations?.destructiveHint === "boolean", tool.name).toBe(true);
      look(tool.inputSchema, tool.name);
    }
    expect(undescribed).toEqual([]);
    const hints = Object.fromEntries(tools.map(({ name, annotations }) => [name, annotations]));
    expect(hints.get_canvas).toEqual({ readOnlyHint: true });
    expect(hints.set_pixels).toEqual({ destructiveHint: false });
    for (const name of ["delete_layer", "flatten_layers", "save_sprite", "resize_canvas"]) expect(hints[name]!.destructiveHint, name).toBe(true);
  });

  it("never sends a client to a tool that it did not get", async () => {
    for (const toolset of [undefined, ...TOOLSETS.filter((name) => name !== "core")]) {
      const { names, instructions, tools } = await surface(toolset);
      const texts = [instructions, ...(toolset === undefined ? [JSON.stringify(tools)] : [])];
      expect([...new Set(texts.flatMap(toolsNamedIn))].filter((name) => !names.includes(name)), toolset).toEqual([]);
    }
    const { instructions } = await surface(undefined);
    expect(instructions).toContain(paintingPolicyText("en"));
    expect(instructions).toContain("tiles (tilesets and tilemaps)");
    expect((await surface("all")).instructions).toBe(PIXEL_ART_WORKFLOW_INSTRUCTIONS);
  });

  it("takes the art to the final delivery without turning anything on", () => {
    for (const name of ["export_animation", "request_human_approval"]) expect(STANDARD_TOOLS.has(name), name).toBe(true);
  });

  it("says how to turn on a tool that is off, and that a read-only server changes nothing", async () => {
    const call = async (options: Parameters<typeof createMcpServer>[2], name: string): Promise<string> => {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "surface", version: "1.0.0" });
      await Promise.all([createMcpServer(undefined, undefined, { workFolder: null, ...options }).connect(serverTransport), client.connect(clientTransport)]);
      const answer: any = await client.callTool({ name, arguments: {} });
      await client.close();
      expect(answer.isError).toBe(true);
      return answer.content[0].text;
    };
    const toolsets = parseToolsets(undefined);
    expect(await call({ toolsets }, "create_tileset")).toMatch(/TOOL_OFF.*ASEPRITE_TOOLSETS=standard,tiles or all/);
    expect(await call({ toolsets, readOnly: true }, "set_pixels")).toMatch(/TOOL_OFF.*ASEPRITE_READ_ONLY/);
    expect(await call({ toolsets }, "create_nothing")).not.toContain("TOOL_OFF");
    expect(parseToolsets("standard,all")).toEqual([...TOOLSETS]);
  });

  it("refuses a tool whose parameter nobody described", async () => {
    const { z } = await import("zod");
    expect(() => toolParameters({ mystery: z.string() })).toThrow(/'mystery' has no description/);
  });
});

describe("what the parameters say", () => {
  beforeEach(() => { vi.stubEnv("ASEPRITE_LIBRARY_ROOT", "/library"); vi.stubEnv("ASEPRITE_PROJECT_PROFILE", "/profile.json"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("promises no default where there is none, or where it is another", async () => {
    const { tools } = await surface(undefined), wrong: string[] = [];
    const visit = (schema: any, at: string): void => {
      for (const [name, field] of Object.entries<any>(schema?.properties ?? {})) {
        if (/Default:/.test(field.description ?? "") && schema.required?.includes(name)) wrong.push(`${at}.${name}`);
        visit(field, `${at}.${name}`);
        visit(field.items, `${at}.${name}[]`);
      }
    };
    for (const { name, inputSchema } of tools) visit(inputSchema, name);
    expect(wrong).toEqual([]);
    const text = (tool: string, field: string): string => (tools.find(({ name }) => name === tool)!.inputSchema.properties as any)[field].description;
    expect(text("request_human_approval", "frameNumber")).toContain("every tag");
    expect(text("set_pixels", "frameNumber")).toBe("Default: active");
  });

  it("does not call destructive what only adds to the library", async () => {
    const { tools } = await surface("all");
    expect(tools.filter(({ name, annotations }) => name.startsWith("library_") && annotations?.destructiveHint).map(({ name }) => name)).toEqual([]);
    expect(tools.find(({ name }) => name === "export_png")!.annotations).toEqual({ destructiveHint: true });
  });
});
