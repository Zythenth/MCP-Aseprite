import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SERVER_VERSION } from "../config.js";

/** Which code a process runs. Copies of the same code have the same `build`, wherever they are. */
export interface BuildInfo {
  version: string;
  build: string;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const shortHash = (content: string): string => createHash("sha256").update(content).digest("hex").slice(0, 12);

/** The code of the daemon: the file that starts it and all that it imports from this project. */
function daemonSources(file: string, found = new Map<string, string>()): Map<string, string> {
  const source = [file, file.replace(/\.js$/, ".ts")].find((candidate) => fs.existsSync(candidate));
  if (!source || found.has(file)) return found;
  const content = fs.readFileSync(source, "utf8");
  found.set(file, content);
  for (const [, imported] of content.matchAll(/\bfrom\s*["'](\.[^"']+)["']/g)) daemonSources(path.resolve(path.dirname(file), imported), found);
  return found;
}

let daemonBuild: BuildInfo | undefined;

/** Read once, because an update can replace the files while the process runs. */
export function ownBuild(): BuildInfo {
  if (!daemonBuild) {
    const sources = [...daemonSources(path.join(HERE, "daemon.js")).values()].map((content) => content.replace(/\r\n/g, "\n")).sort();
    daemonBuild = { version: SERVER_VERSION, build: shortHash(sources.join("\n")) };
  }
  return daemonBuild;
}

/** The build of the extension that comes with this server, or null when it is not here. */
export function expectedExtensionBuild(): string | null {
  try {
    return /BRIDGE_BUILD = "[^"]*", "(\w+)"/.exec(fs.readFileSync(path.join(HERE, "../../lua/aseprite-bridge.lua"), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
}

const parts = (version: string): number[] => version.split(".").map((part) => Number.parseInt(part, 10) || 0);

export function isOlder(version: string, than: string): boolean {
  const [left, right] = [parts(version), parts(than)];
  const index = left.findIndex((part, position) => part !== (right[position] ?? 0));
  return index >= 0 && left[index] < (right[index] ?? 0);
}

export function parseBuild(value: unknown): BuildInfo | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { version, build } = value as Record<string, unknown>;
  return typeof version === "string" && /^[\w.+-]{1,32}$/.test(version) && typeof build === "string" && /^\w{1,64}$/.test(build) ? { version, build } : undefined;
}
