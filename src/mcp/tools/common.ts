import type { CommandDispatcher } from "../../bridge/dispatcher.js";
import type { BridgeState } from "../../bridge/state.js";
import { BridgeError, BridgeErrorCode } from "../../bridge/protocol.js";
import { bridgePreviewPngBase64 } from "../../image/bridgeCanvas.js";
import { FileWriteError } from "../../security/safeWrite.js";

export function bridgeToolResult(
  result: any,
  returnPreview = false
): any {
  const content: any[] = [];
  const previewPng = returnPreview ? bridgePreviewPngBase64(result ?? {}) : undefined;
  if (previewPng) {
    content.push({ type: "image" as const, data: previewPng, mimeType: "image/png" });
  }
  const textResult = result && typeof result === "object"
    ? { ...result, pngBase64: undefined, rgbaBase64: undefined, preview: undefined }
    : result;
  content.push({ type: "text" as const, text: JSON.stringify(textResult, null, 2) });
  return { content };
}

export function bridgeToolError(error: unknown): any {
  const message = error instanceof Error ? error.message : String(error);
  const code = error instanceof FileWriteError || (error instanceof BridgeError && error.code !== BridgeErrorCode.EXECUTION_ERROR)
    ? error.code : undefined;
  const details = error instanceof BridgeError ? error.details : undefined;
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ success: false, code, error: message, details }, null, 2) }],
    isError: true,
  };
}

export function confirmationError(operation: string): any {
  return {
    content: [{
      type: "text" as const,
      text: JSON.stringify({ success: false, error: `${operation} requires confirm: true` }, null, 2),
    }],
    isError: true,
  };
}

export function requireBridgeCapability(state: BridgeState, capability: string): void {
  if (!state.getCapabilities()[capability]) {
    throw new Error(
      `The connected Aseprite bridge does not advertise '${capability}'. Reinstall the bundled Lua bridge.`
    );
  }
}

export interface Step {
  command: string;
  params: Record<string, unknown>;
}

/** All of them or none, as one step of undo, and with nobody else in between. */
export async function runTogether(dispatcher: CommandDispatcher, label: string, steps: Step[]): Promise<{ results: any[] }> {
  try {
    return await dispatcher.send("run_together", { label, steps }, 60_000);
  } catch (error) {
    if ((error as { details?: { maxPayloadBytes?: number } }).details?.maxPayloadBytes === undefined) throw error;
    throw new Error("Nothing was done: this changes too many pixels for a single step. Ask for fewer frames at a time, one direction or a shorter tag, and call it again for the others.");
  }
}

export function changedPixels(source: string[][], grid: string[][]): Array<{ x: number; y: number; color: string }> {
  return grid.flatMap((row, y) => row.flatMap((color, x) => color === source[y][x] ? [] : [{ x, y, color }]));
}

/** Goes in the answer of every export that no person approved, so that nobody takes the file for the official art. */
export const DRAFT = { delivery: "draft" } as const;
