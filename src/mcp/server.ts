// src/mcp/server.ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CommandDispatcher } from "../bridge/dispatcher.js";
import { BridgeState } from "../bridge/state.js";
import { registerStatusTool } from "./tools/status.js";
import { registerVisualTools } from "./tools/visual.js";
import { registerEditingTools } from "./tools/editing.js";
import { registerFileTools } from "./tools/files.js";
import { registerShapeTools } from "./tools/shapes.js";
import { registerLayerTools } from "./tools/layers.js";
import { registerFrameTools } from "./tools/frames.js";
import { registerPaletteTools } from "./tools/palette.js";
import { registerCelTools } from "./tools/cels.js";
import { registerSliceTools } from "./tools/slices.js";
import { registerSelectionTools } from "./tools/selection.js";
import { registerTileTools } from "./tools/tiles.js";
import { registerAnimationInspectionTools } from "./tools/animation.js";
import { registerBatchTools } from "./tools/batch.js";
import { registerWorkflowTools } from "./tools/workflow.js";
import { registerPixelArtTools } from "./tools/pixelArt.js";
import { registerReviewTools } from "./tools/review.js";
import { registerPixelMotionTools } from "./tools/pixelMotion.js";
import { registerApprovalTools } from "./tools/approval.js";
import { registerEngineExportTools } from "./tools/engineExport.js";
import { registerBatchExportTools } from "./tools/batchExport.js";
import { registerLivePaintingTools } from "./tools/livePainting.js";
import { registerDirectionalActionTools } from "./tools/directionalActions.js";
import { DocumentWork, workFolder } from "./documentWork.js";
import { ApprovalState } from "./approvalState.js";
import { registerPaintCycleTools } from "./tools/paintCycle.js";
import { DocumentSession } from "./documentSession.js";
import { isReadOnlyTool, STANDARD_TOOLS, TOOL_NAMES } from "./toolClasses.js";
import { explainWhatIsOff, publishBriefly } from "./publishedTools.js";
import { createPolicyToolRegistrar } from "./toolPolicy.js";
import type { Toolset } from "../config.js";
import { registerMcpResources } from "./resources/index.js";
import { workflowInstructions } from "./instructions.js";
import { config } from "../config.js";
import { logger } from "../logger.js";

export function createMcpServer(
  dispatcher?: CommandDispatcher,
  stateTracker?: BridgeState,
  options: { readOnly?: boolean; toolsets?: Toolset[]; workFolder?: string | null; paintingIntervalMs?: number } = {}
): McpServer {
  const documents = new DocumentSession(dispatcher || new CommandDispatcher(), (): number => work.livePainting.pixelInterval(options.paintingIntervalMs ?? config.paintingIntervalMs));
  const activeDispatcher = documents.dispatcher;
  const activeStateTracker = stateTracker || new BridgeState();
  const work = new DocumentWork(activeStateTracker, options.workFolder === undefined ? workFolder() : options.workFolder, () => documents.documentOfCall);
  const { reviews: reviewState, workflow: workflowState, livePainting: livePaintingState } = work;
  const others = () => ({ suspended: work.suspended(), notKept: work.problem() });
  const approvalState = new ApprovalState();
  const readOnly = options.readOnly ?? config.readOnly;
  const enabledToolsets = new Set(options.toolsets ?? [...config.toolsets]);

  // Each set is complete when it was asked for, and has only its standard tools when "standard" was.
  const waiting: Array<[string, any, any]> = [];
  const off = new Map<string, Toolset | null>(readOnly ? TOOL_NAMES.filter((name) => !isReadOnlyTool(name)).map((name) => [name, null]) : []);
  const toolsOf = (toolset: Toolset): McpServer => createPolicyToolRegistrar({ registerTool: (...tool: [string, any, any]) => { waiting.push(tool); } } as unknown as McpServer, {
    readOnly, offers: (name) => {
      const offered = enabledToolsets.has(toolset) || (enabledToolsets.has("standard") && STANDARD_TOOLS.has(name));
      if (!offered) off.set(name, toolset);
      return offered;
    },
  }, work, documents);

  registerStatusTool(toolsOf("core"), activeDispatcher, activeStateTracker);
  registerVisualTools(toolsOf("visual"), activeDispatcher);
  registerPaintCycleTools(toolsOf("editing"), activeDispatcher);
  registerEditingTools(toolsOf("editing"), activeDispatcher);
  registerLivePaintingTools(toolsOf("editing"), activeDispatcher, activeStateTracker, livePaintingState, others);
  registerFileTools(toolsOf("files"), activeDispatcher, activeStateTracker, workflowState, approvalState);
  registerEngineExportTools(toolsOf("files"), activeDispatcher, activeStateTracker);
  registerBatchExportTools(toolsOf("files"), activeDispatcher);
  registerShapeTools(toolsOf("shapes"), activeDispatcher, activeStateTracker);
  registerLayerTools(toolsOf("layers"), activeDispatcher);
  registerFrameTools(toolsOf("frames"), activeDispatcher, activeStateTracker);
  registerPaletteTools(toolsOf("palette"), activeDispatcher);
  registerCelTools(toolsOf("cels"), activeDispatcher, activeStateTracker);
  registerSliceTools(toolsOf("slices"), activeDispatcher);
  registerSelectionTools(toolsOf("selection"), activeDispatcher);
  registerTileTools(toolsOf("tiles"), activeDispatcher);
  registerAnimationInspectionTools(toolsOf("animation"), activeDispatcher, activeStateTracker, workflowState);
  registerBatchTools(toolsOf("animation"), activeDispatcher, activeStateTracker);
  registerWorkflowTools(toolsOf("animation"), activeDispatcher, activeStateTracker, workflowState, others);
  registerPixelMotionTools(toolsOf("animation"), activeDispatcher, activeStateTracker);
  registerApprovalTools(toolsOf("animation"), activeDispatcher, activeStateTracker, approvalState);
  registerDirectionalActionTools(toolsOf("animation"), activeDispatcher, activeStateTracker);
  registerPixelArtTools(toolsOf("pixel-art"), activeDispatcher, reviewState);
  registerReviewTools(toolsOf("review"), activeDispatcher, activeStateTracker, reviewState);

  // The instructions go with the first answer, and depend on which tools there are.
  const server = new McpServer(
    { name: config.serverName, version: config.serverVersion },
    { capabilities: { tools: {}, resources: {} }, instructions: workflowInstructions(off) }
  );
  for (const tool of waiting) server.registerTool(...tool);
  publishBriefly(server, enabledToolsets.has("standard") && !enabledToolsets.has("editing"));
  explainWhatIsOff(server, off);

  // Register MCP Resources
  registerMcpResources(server, activeDispatcher, activeStateTracker);

  return server;
}

export async function startMcpServer(
  server: McpServer,
  transport?: Transport
): Promise<void> {
  const activeTransport = transport ?? new StdioServerTransport();
  logger.info("Connecting McpServer to stdio transport...");
  await server.connect(activeTransport);
  logger.info(`${config.serverName} connected and listening on stdio.`);
}

export async function stopMcpServer(server: McpServer): Promise<void> {
  try {
    await server.close();
    logger.info(`${config.serverName} stopped successfully.`);
  } catch (err: any) {
    logger.error(`Error stopping McpServer: ${err.message}`);
  }
}
