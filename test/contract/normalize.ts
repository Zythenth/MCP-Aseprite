import { PNG } from "pngjs";
import type { Step } from "./scenarios.js";

const VOLATILE = new Set(["sessionId", "documentId", "openDocuments", "layerId", "activeLayerId", "warnings", "healthCheckCount", "bridgeTarget", "remoteMode", "stackIndexId"]);

/** Turns image payloads into pixels, so that two encodings of the same picture compare equal. */
function decodeImage(value: string): string {
  return PNG.sync.read(Buffer.from(value, "base64")).data.toString("base64");
}

/** Removes what cannot match between two editors: identifiers, paths and image encodings. */
export function normalize(value: unknown, step: Step, directory: string): unknown {
  const visit = (item: unknown, depth: number): unknown => {
    if (Array.isArray(item)) return item.map((entry) => visit(entry, depth + 1));
    if (item === null || typeof item !== "object") {
      return typeof item === "string" ? item.split(directory).join("@DIR@") : item;
    }
    const output: Record<string, unknown> = {};
    for (const [name, entry] of Object.entries(item)) {
      if (entry === undefined || VOLATILE.has(name) || (depth === 0 && step.ignore?.includes(name))) continue;
      if (name === "active") {
        const { layer: _identifier, ...shown } = entry as Record<string, unknown>;
        output[name] = shown;
        continue;
      }
      if (name === "mark" && typeof entry === "string") { output[name] = entry.replace(/@.*/, "@"); continue; }
      output[name] = name === "pngBase64" && typeof entry === "string" ? decodeImage(entry) : visit(entry, depth + 1);
    }
    return output;
  };
  return visit(value, 0);
}

/** Fills the folder and the open sprite of each editor into the parameters of a step. */
export function withDirectory(params: Record<string, unknown> | undefined, directory: string, documentId = ""): Record<string, unknown> {
  return JSON.parse(JSON.stringify(params ?? {}).split("@DIR@").join(directory).replace("@SPRITE@", documentId));
}
