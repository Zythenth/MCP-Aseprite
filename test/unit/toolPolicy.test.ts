import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { toolClass } from "../../src/mcp/toolClasses.js";
import { createPolicyToolRegistrar } from "../../src/mcp/toolPolicy.js";

async function listNames(options: Parameters<typeof createMcpServer>[2]): Promise<string[]> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer(undefined, undefined, options);
  const client = new Client({ name: "tool-policy-test", version: "1.0.0" }, { capabilities: {} });
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return (await client.listTools()).tools.map((tool) => tool.name);
  } finally {
    await client.close();
    await server.close();
  }
}

describe("MCP tool exposure policy", () => {
  it("keeps core status while limiting optional toolsets", async () => {
    const names = await listNames({ toolsets: ["core", "visual"] });
    expect(names).toContain("aseprite_status");
    expect(names).toContain("inspect_sprite");
    expect(names).not.toContain("set_pixels");
    expect(names).not.toContain("create_layer");
  });

  it("removes Aseprite mutations in read-only mode but preserves inspection", async () => {
    const names = await listNames({ readOnly: true, toolsets: ["core", "visual", "editing", "layers", "files", "animation", "pixel-art"] });
    expect(names).toContain("get_canvas");
    expect(names).toContain("list_layers");
    expect(names).toContain("lint_pixel_art");
    expect(names).toContain("open_sprite");
    expect(names).toContain("load_reference_image");
    expect(names).toContain("inspect_animation");
    expect(names).toContain("render_animation_preview");
    expect(names).toContain("plan_directional_animation");
    expect(names).toContain("analyze_directional_animation");
    expect(names).toContain("assess_directional_mirroring");
    expect(names).not.toContain("set_pixel");
    expect(names).not.toContain("create_layer");
    expect(names).not.toContain("save_sprite");
    expect(names).not.toContain("export_animation");
    expect(names).not.toContain("apply_ordered_dither");
    expect(names).not.toContain("start_live_painting");
    expect(names).not.toContain("create_directional_animation_timeline");
    expect(names).not.toContain("generate_directional_animation_from_key_poses");
    expect(names).not.toContain("mirror_directional_animation");
    expect(names).toContain("get_live_painting_status");
  });

  it("read-only mode leaves only tools that change nothing, including the ones a list used to forget", async () => {
    const all = await listNames({});
    const names = await listNames({ readOnly: true });
    expect(all.filter((name) => !names.includes(name)).length).toBeGreaterThan(70);
    for (const name of names) expect(["read", "document", "context"], name).toContain(toolClass(name));
    for (const name of ["create_pixel_art_tween", "create_smear_frame", "export_engine_assets", "batch_export_sprites", "new_sprite", "set_selection"]) {
      expect(names).not.toContain(name);
    }
  });

  it("a tool without a class cannot be registered", () => {
    const registrar = createPolicyToolRegistrar({ registerTool: () => undefined } as any, { readOnly: false }, undefined as any, undefined as any);
    expect(() => registrar.tool("brand_new_tool", "Does something.", {}, async () => ({ content: [] }))).toThrow(/has no class/);
  });
});
