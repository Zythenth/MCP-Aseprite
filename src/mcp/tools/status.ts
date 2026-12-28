import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { expectedExtensionBuild, ownBuild, type BuildInfo } from "../../bridge/build.js";
import { CommandDispatcher } from "../../bridge/dispatcher.js";
import { BridgeError, BridgeErrorCode, type AsepriteStatusResult } from "../../bridge/protocol.js";
import { BridgeState } from "../../bridge/state.js";
import { config } from "../../config.js";
import { logger } from "../../logger.js";
import { showPainted } from "../paintingResult.js";
import { bridgeToolError, bridgeToolResult } from "./common.js";

const textResult = (value: unknown, isError = false) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }], ...(isError ? { isError } : {}) });
const named = (build: BuildInfo | null) => (build ? `${build.version} (${build.build})` : "unknown");

const notAnswering = (message: string) => ({ answering: false, code: "ASEPRITE_NOT_ANSWERING", message });

/** Which code each part runs, and what does not match. */
function describeParts(state: BridgeState): Record<string, unknown> {
  const [server, daemon, extension] = [ownBuild(), state.getDaemon(), state.getExtension()];
  const warnings: string[] = [];
  if (state.isSimulated()) warnings.push("This is a simulated editor, for tests. Nothing is drawn in Aseprite.");
  else if (state.isConnected()) {
    const expected = expectedExtensionBuild();
    if (expected && extension?.build !== expected) {
      warnings.push(`The extension running in Aseprite is from another build (${named(extension)}, expected ${expected}). Install the extension of this version and restart Aseprite.`);
    }
  }
  if (daemon && daemon.build !== server.build) warnings.push(`The bridge daemon runs other code than this server (${named(daemon)}, expected ${named(server)}). It ends when that Node.js process is closed.`);
  return {
    parts: { server: named(server), daemon: named(daemon), extension: extension ? `${named(extension)}, ${extension.installedAs}` : state.isConnected() ? "unknown" : null },
    ...(state.isSimulated() ? { simulated: true } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}

export function registerStatusTool(server: McpServer, dispatcher: CommandDispatcher, state: BridgeState): void {
  server.tool(
    "get_operation",
    "Tells what became of a change that answered OPERATION_UNKNOWN: done, failed, cancelled, running or unknown.",
    { operationId: z.string().min(8).max(64) },
    async ({ operationId }) => {
      try {
        const { startedAt: _startedAt, ...operation } = await dispatcher.send<any>("get_operation", { operation: operationId });
        if (!operation.result?.intervention) return bridgeToolResult(operation);
        const { preview: _preview, ...result } = operation.result, { images, about } = showPainted(operation.result);
        return { content: [...images, ...bridgeToolResult({ ...operation, result: { ...result, ...about } }).content] };
      } catch (error) {
        return bridgeToolError(error instanceof BridgeError && error.code === BridgeErrorCode.DISCONNECTED
          ? new BridgeError("Aseprite is still reconnecting. Ask again in some seconds, and do not repeat the change until this answers.", error.code) : error);
      }
    }
  );

  server.tool(
    "aseprite_status",
    "Says whether Aseprite is connected, which sprites are open and what is active in it. Without a connection, says why and what to do.",
    {},
    async () => {
      if (!dispatcher.isConnected() && !state.isConnected()) {
        const issue = state.getConnectionIssue() ?? {
          code: "ASEPRITE_NOT_CONNECTED",
          message: "Aseprite is not connected. Open Aseprite with the aseprite-mcp extension installed. If it is open, File > Scripts > Aseprite MCP Bridge shows the state of the connection.",
        };
        return textResult({ connected: false, ...issue, port: config.port, hasActiveSprite: false, revision: 0, ...describeParts(state) });
      }

      try {
        const result = await dispatcher.send<AsepriteStatusResult>("aseprite_status", {});
        state.applyStatus(result, state.getClientAddress() ?? undefined);
        const { waitingFor, ...status } = result as AsepriteStatusResult & { waitingFor?: string };
        return textResult({ ...status, ...(waitingFor ? notAnswering(`Aseprite has a window open that waits for a click, since '${waitingFor}'. Nothing can be changed until the user answers it.`) : {}), ...describeParts(state) });
      } catch (error) {
        logger.error(`aseprite_status failed: ${error instanceof Error ? error.message : String(error)}`);
        if (error instanceof BridgeError && error.code === BridgeErrorCode.TIMEOUT) {
          const issue = notAnswering("Aseprite is open and does not answer. A window may be open in it, waiting for a click, or it is busy with a large command. Ask the user to look at Aseprite.");
          return textResult({ connected: true, ...issue, ...describeParts(state) });
        }
        return textResult({ connected: false, code: "STATUS_QUERY_FAILED", error: error instanceof Error ? error.message : "Failed to query Aseprite bridge status" }, true);
      }
    }
  );
}
