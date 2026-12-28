/**
 * Runs the MCP server of this project against the simulated editor, through the same
 * client, transport, dispatcher and WebSocket that a real session uses.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import { BridgeState } from "../../src/bridge/state.js";
import { BridgeWebSocketServer } from "../../src/bridge/wsServer.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { startMockBridge, type MockBridgeInstance } from "../../src/mock/index.js";
import type { ToolCallResult } from "./types.js";

const ENVIRONMENT = ["ASEPRITE_ALLOWED_PATHS", "ASEPRITE_PROJECT_ROOT"] as const;

export class TestHarness {
  /** Folder that the file tools may use in this test. */
  directory = "";
  client!: Client;
  bridge!: MockBridgeInstance;
  dispatcher!: CommandDispatcher;
  private cleanup: Array<() => Promise<unknown>> = [];

  async setup(): Promise<void> {
    // The temporary folder of macOS is a link, and the tools answer with the real path.
    this.directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "aseprite-harness-")));
    this.cleanup.push(() => fs.rm(this.directory, { recursive: true, force: true }));
    const previous = ENVIRONMENT.map((name) => [name, process.env[name]] as const);
    for (const name of ENVIRONMENT) process.env[name] = this.directory;
    this.cleanup.push(async () => {
      for (const [name, value] of previous) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });

    const dispatcher = this.dispatcher = new CommandDispatcher();
    const state = new BridgeState();
    dispatcher.on("bridge_event", ({ event, data }) => state.handleBridgeEvent(event, data));
    const socketServer = new BridgeWebSocketServer(dispatcher, state, { host: "127.0.0.1", port: 0 });
    await socketServer.start();
    this.cleanup.push(() => socketServer.close());
    this.bridge = await startMockBridge({ host: "127.0.0.1", port: socketServer.getPort() });
    this.cleanup.push(() => this.bridge.stop());

    const server = createMcpServer(dispatcher, state);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    this.cleanup.push(() => server.close());
    this.client = new Client({ name: "test-harness", version: "1.0.0" }, { capabilities: {} });
    await this.client.connect(clientTransport);
    this.cleanup.push(() => this.client.close());
    // Tools that change something need to know which sprite the client has seen.
    await this.callTool("aseprite_status");
  }

  async teardown(): Promise<void> {
    for (const step of this.cleanup.splice(0).reverse()) await step();
  }

  file(name: string): string {
    return path.join(this.directory, name);
  }

  setLayerLocked(name: string, locked = true): void {
    const layer = this.bridge.engine.layers.find((item) => item.name === name);
    if (!layer) throw new Error(`Layer '${name}' not found`);
    layer.isLocked = locked;
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<ToolCallResult> {
    return await this.client.callTool({ name, arguments: args }) as ToolCallResult;
  }

  /** Presents a resource in the shape of a tool result, so that the same assertions read both. */
  async readResource(uri: string): Promise<ToolCallResult> {
    const { contents } = await this.client.readResource({ uri });
    return {
      content: contents.map((item: any) => item.blob !== undefined
        ? { type: "image", data: item.blob, mimeType: item.mimeType }
        : { type: "text", text: item.text }),
    };
  }
}
