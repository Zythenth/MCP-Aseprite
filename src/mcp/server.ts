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
import { registerArtReviewTools } from "./tools/artReview.js";
import { registerReviewTools } from "./tools/review.js";
import { registerIndependentReviewTools } from "./tools/independentReview.js";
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
import { registerPaintCycleTools } from "./tools/paintCycle.js";
import { DocumentSession } from "./documentSession.js";
import { LessonsInUse } from "./lessonsInUse.js";
import { isReadOnlyTool, STANDARD_PROJECT_TOOLS, STANDARD_TOOLS, TOOL_NAMES } from "./toolClasses.js";
import { explainWhatIsOff, publishBriefly, type WhyOff } from "./publishedTools.js";
import { createPolicyToolRegistrar } from "./toolPolicy.js";
import type { Toolset } from "../config.js";
import { registerMcpResources } from "./resources/index.js";
import { workflowInstructions } from "./instructions.js";
import { config } from "../config.js";
import { logger } from "../logger.js";

export function createMcpServer(
  dispatcher?: CommandDispatcher,
  stateTracker?: BridgeState,
  options: { readOnly?: boolean; toolsets?: Toolset[]; workFolder?: string | null; approvalFolder?: string | null; approvalWaitMs?: number; paintingIntervalMs?: number } = {}
): McpServer {
  const editor = dispatcher || new CommandDispatcher();
  const documents = new DocumentSession(editor, (): number => work.livePainting.pixelInterval(options.paintingIntervalMs ?? config.paintingIntervalMs));
  const activeDispatcher = documents.dispatcher;
  const activeStateTracker = stateTracker || new BridgeState();
  const work = new DocumentWork(activeStateTracker, options.workFolder === undefined ? workFolder() : options.workFolder, () => documents.documentOfCall);
  const { reviews: reviewState, workflow: workflowState, livePainting: livePaintingState } = work;
  const lessons = new LessonsInUse(reviewState);
  const others = () => ({ suspended: work.suspended(), notKept: work.problem() });
  const approvalState = new ApprovalState(options.approvalFolder === undefined ? approvalFolder() : options.approvalFolder, editor, options.approvalWaitMs);
  const readOnly = options.readOnly ?? config.readOnly;
  const enabledToolsets = new Set(options.toolsets ?? [...config.toolsets]);

  // Each set is complete when it was asked for, and has only its standard tools when "standard" was.
  const waiting: Array<[string, any, any]> = [];
  const off = new Map<string, WhyOff>(readOnly ? TOOL_NAMES.filter((name) => !isReadOnlyTool(name)).map((name) => [name, { reason: "it changes the sprite or files, and this server only reads (ASEPRITE_READ_ONLY)." }]) : []);
  const toolsOf = (toolset: Toolset): McpServer => createPolicyToolRegistrar({ registerTool: (...tool: [string, any, any]) => { waiting.push(tool); } } as unknown as McpServer, {
    readOnly, offers: (name) => {
      const offered = enabledToolsets.has(toolset) || (enabledToolsets.has("standard") && (STANDARD_TOOLS.has(name) || STANDARD_PROJECT_TOOLS.has(name)));
      if (!offered) off.set(name, toolset);
      return offered;
    },
  }, work, documents, lessons);

  registerStatusTool(toolsOf("core"), activeDispatcher, activeStateTracker);
  registerVisualTools(toolsOf("visual"), activeDispatcher);
  registerPaintCycleTools(toolsOf("editing"), activeDispatcher);
  registerEditingTools(toolsOf("editing"), activeDispatcher);
  registerLivePaintingTools(toolsOf("editing"), activeDispatcher, activeStateTracker, livePaintingState, others);
  registerFileTools(toolsOf("files"), activeDispatcher, activeStateTracker, workflowState, approvalState);
  registerEngineExportTools(toolsOf("files"), activeDispatcher, activeStateTracker, approvalState);
  registerBatchExportTools(toolsOf("files"), activeDispatcher, batchFolder(options.workFolder === undefined ? process.env : { ASEPRITE_MCP_WORK_DIR: options.workFolder ?? "" }));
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
  registerWorkflowTools(toolsOf("animation"), activeDispatcher, activeStateTracker, workflowState, others, approvalState);
  registerPixelMotionTools(toolsOf("animation"), activeDispatcher, activeStateTracker);
  registerApprovalTools(toolsOf("animation"), activeDispatcher, activeStateTracker, approvalState, workflowState, reviewState, lessons);
  registerDirectionalActionTools(toolsOf("animation"), activeDispatcher, activeStateTracker);
  registerPixelArtTools(toolsOf("pixel-art"), activeDispatcher, reviewState);
  registerArtReviewTools(toolsOf("pixel-art"), activeDispatcher, reviewState, lessons);
  registerLibraryTools(toolsOf("library"), activeDispatcher, new ApprovalWindow(editor, options.approvalWaitMs), reviewState, lessons);
  registerProjectProfileTools(toolsOf("library"), activeDispatcher);
  registerReviewTools(toolsOf("review"), activeDispatcher, activeStateTracker, reviewState);
  registerIndependentReviewTools(toolsOf("review"), activeDispatcher, reviewState, lessons);

  for (const name of TOOL_NAMES) {
    if (off.has(name) || waiting.some(([registered]) => registered === name)) continue;
    off.set(name, { reason: name === "check_project_profile" ? "it needs a project profile, which the user configures with ASEPRITE_PROJECT_PROFILE." : "it needs an art library, which the user configures with ASEPRITE_LIBRARY_ROOT." });
  }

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
