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
import { registerLibraryTools } from "./tools/library.js";
import { registerProjectProfileTools } from "./tools/projectProfile.js";
import { approvalFolder, batchFolder, DocumentWork, workFolder } from "./documentWork.js";
import { ApprovalWindow } from "../approval/approvalWindow.js";
import { ApprovalState } from "./approvalState.js";
import { DocumentSession } from "./documentSession.js";
import { createPolicyToolRegistrar } from "./toolPolicy.js";
import type { Toolset } from "../config.js";
import { registerMcpResources } from "./resources/index.js";
import { PIXEL_ART_WORKFLOW_INSTRUCTIONS } from "./instructions.js";
import { config } from "../config.js";
import { logger } from "../logger.js";

export function createMcpServer(
  dispatcher?: CommandDispatcher,
  stateTracker?: BridgeState,
  options: { readOnly?: boolean; toolsets?: Toolset[]; workFolder?: string | null; approvalFolder?: string | null; approvalWaitMs?: number } = {}
): McpServer {
  const editor = dispatcher || new CommandDispatcher();
  const documents = new DocumentSession(editor);
  const activeDispatcher = documents.dispatcher;
  const activeStateTracker = stateTracker || new BridgeState();
  const work = new DocumentWork(activeStateTracker, options.workFolder === undefined ? workFolder() : options.workFolder, () => documents.documentOfCall);
  const { reviews: reviewState, workflow: workflowState, livePainting: livePaintingState } = work;
  const others = () => ({ suspended: work.suspended(), notKept: work.problem() });
  const approvalState = new ApprovalState(options.approvalFolder === undefined ? approvalFolder() : options.approvalFolder, editor, options.approvalWaitMs);
  const readOnly = options.readOnly ?? config.readOnly;
  const enabledToolsets = new Set(options.toolsets ?? [...config.toolsets]);

  const server = new McpServer(
    {
      name: config.serverName,
      version: config.serverVersion,
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
      instructions: PIXEL_ART_WORKFLOW_INSTRUCTIONS,
    }
  );
  const toolRegistrar = createPolicyToolRegistrar(server, readOnly, work, documents);

  // Register Core and Specialized Tools
  registerStatusTool(toolRegistrar, activeDispatcher, activeStateTracker);
  if (enabledToolsets.has("visual")) registerVisualTools(toolRegistrar, activeDispatcher);
  if (enabledToolsets.has("editing")) {
    registerEditingTools(toolRegistrar, activeDispatcher);
    registerLivePaintingTools(toolRegistrar, activeDispatcher, activeStateTracker, livePaintingState, others);
  }
  if (enabledToolsets.has("files")) registerFileTools(toolRegistrar, activeDispatcher, activeStateTracker, workflowState, approvalState);
  if (enabledToolsets.has("files")) registerEngineExportTools(toolRegistrar, activeDispatcher, activeStateTracker, approvalState);
  if (enabledToolsets.has("files")) registerBatchExportTools(toolRegistrar, activeDispatcher, batchFolder(options.workFolder === undefined ? process.env : { ASEPRITE_MCP_WORK_DIR: options.workFolder ?? "" }));
  if (enabledToolsets.has("shapes")) registerShapeTools(toolRegistrar, activeDispatcher, activeStateTracker);
  if (enabledToolsets.has("layers")) registerLayerTools(toolRegistrar, activeDispatcher);
  if (enabledToolsets.has("frames")) registerFrameTools(toolRegistrar, activeDispatcher, activeStateTracker);
  if (enabledToolsets.has("palette")) registerPaletteTools(toolRegistrar, activeDispatcher);
  if (enabledToolsets.has("cels")) registerCelTools(toolRegistrar, activeDispatcher, activeStateTracker);
  if (enabledToolsets.has("slices")) registerSliceTools(toolRegistrar, activeDispatcher);
  if (enabledToolsets.has("selection")) registerSelectionTools(toolRegistrar, activeDispatcher);
  if (enabledToolsets.has("tiles")) registerTileTools(toolRegistrar, activeDispatcher);
  if (enabledToolsets.has("animation")) {
    registerAnimationInspectionTools(toolRegistrar, activeDispatcher, activeStateTracker, workflowState);
    registerBatchTools(toolRegistrar, activeDispatcher, activeStateTracker);
    registerWorkflowTools(toolRegistrar, activeDispatcher, activeStateTracker, workflowState, others, approvalState);
    registerPixelMotionTools(toolRegistrar, activeDispatcher, activeStateTracker);
    registerApprovalTools(toolRegistrar, activeDispatcher, activeStateTracker, approvalState, workflowState);
    registerDirectionalActionTools(toolRegistrar, activeDispatcher, activeStateTracker);
  }
  if (enabledToolsets.has("pixel-art")) registerPixelArtTools(toolRegistrar, activeDispatcher, reviewState);
  if (enabledToolsets.has("library")) {
    registerLibraryTools(toolRegistrar, activeDispatcher, new ApprovalWindow(editor, options.approvalWaitMs));
    registerProjectProfileTools(toolRegistrar, activeDispatcher);
  }
  if (enabledToolsets.has("review")) registerReviewTools(toolRegistrar, activeDispatcher, activeStateTracker, reviewState);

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
