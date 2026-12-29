import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { PIXEL_ART_WORKFLOW_INSTRUCTIONS } from "../../src/mcp/instructions.js";
import { PAINTING_POLICY, paintingPolicyText } from "../../src/mcp/paintingPolicy.js";

describe("one way of painting in every guide", () => {
  const skill = fs.readFileSync(".agents/skills/aseprite/SKILL.md", "utf8");

  it("the instructions and the skill have the policy, word by word", () => {
    expect(PIXEL_ART_WORKFLOW_INSTRUCTIONS).toContain(paintingPolicyText("en"));
    expect(skill).toContain(paintingPolicyText("pt"));
    for (const { steps, rules } of Object.values(PAINTING_POLICY)) expect([steps.length, rules.length]).toEqual([6, 5]);
  });

  it("no guide or description asks for the opposite, or for a limit that the user may have changed", async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client({ name: "guides", version: "1.0.0" });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const { tools } = await client.listTools();
    await client.close();
    const texts = [PIXEL_ART_WORKFLOW_INSTRUCTIONS, skill, ...tools.map(({ description }) => description ?? "")];
    for (const text of texts) {
      expect(text).not.toMatch(/prefer batch|primary drawing|thousands of pixels|exactly one atomic|64 pixels|em um único `batch/i);
      for (const [, name] of text.matchAll(/`?\b([a-z]+(?:_[a-z]+){1,6})\b`?/g)) {
        if (/^(observe|paint|undo|get|set|create|begin|complete|start|batch|flood|render|list)_/.test(name)) expect(tools.map((tool) => tool.name), name).toContain(name);
      }
    }
  });
});

it("sends who draws to the references of the project, to study a few and copy none", () => {
  const skill = fs.readFileSync(".agents/skills/aseprite/SKILL.md", "utf8");
  for (const text of [PIXEL_ART_WORKFLOW_INSTRUCTIONS, skill]) for (const word of ["library_query", "includeExternal", "load_reference_image", "consulted", "original"]) expect(text).toContain(word);
  expect(PIXEL_ART_WORKFLOW_INSTRUCTIONS).toMatch(/look at 2 to 5.*never trace, copy or rebuild/);
  expect(skill).toMatch(/veja de 2 a 5/);
});

describe("MCP server pixel-art instructions", () => {
  it("delivers the preflight workflow during MCP initialization", async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createMcpServer();
    const client = new Client(
      { name: "pixel-art-instructions-test", version: "1.0.0" },
      { capabilities: {} }
    );

    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      const instructions = client.getInstructions();
      // Without a library there is nothing to look for in it.
      expect(instructions).toBe(PIXEL_ART_WORKFLOW_INSTRUCTIONS.split("\n").filter((line) => !line.includes("library_query")).join("\n"));
      expect(instructions).toContain("Define a compact working palette before rendering details");
      expect(instructions).toContain("readable silhouette");
      expect(instructions).toContain("pillow shading");
      expect(instructions).toContain("transparent index");
      expect(instructions).toContain("external AA must account for the known background");
      expect(instructions).toContain("Test tiles repeated on both axes");
      expect(instructions).toContain("anticipation, clear action, arcs, timing and spacing");
      expect(instructions).toContain("padding, and edge extrusion requirements");
      expect(instructions).toContain("Inspect zoomed-in for cluster craft, at 1x for readability");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
