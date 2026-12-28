/**
 * src/bridge/accessRules.ts
 * What a connection may do, checked by the daemon before a command reaches the editor.
 * Each MCP server states its own rules when it connects, and ASEPRITE_DAEMON_ALLOWED_PATHS and
 * ASEPRITE_DAEMON_READ_ONLY limit every program, whatever it states.
 */

import fs from "node:fs";
import path from "node:path";
import { parseBooleanEnv } from "../config.js";
import { logger } from "../logger.js";
import { belongsToLibrary, OWNED_BY_LIBRARY } from "../library/ownership.js";
import { belongsToServer, OWNED_BY_SERVER } from "../security/ownFolders.js";
import { getAllowedRoots, isPathWithinRoots, resolveAllowedRoots } from "../security/fileAccess.js";
import { contractOf, isReadOnlyCommand } from "./contracts/commands.js";
import { BridgeError, BridgeErrorCode } from "./protocol.js";

export interface AccessRules {
  readOnly: boolean;
  /** Real paths of the folders where files may be read and written. */
  folders: string[];
}

const READABLE = [".ase", ".aseprite", ".png", ".jpg", ".jpeg", ".webp"];
const WRITABLE = [".ase", ".aseprite", ".png", ".gif"];

/** What a connection may state. It is only read together with the proof of the token. */
export const MAX_ACCESS_FOLDERS = 1000;
export const MAX_ACCESS_BYTES = 1024 * 1024;

/** Rules of this MCP server, from its own configuration. */
export function ownAccessRules(readOnly: boolean): AccessRules {
  const folders = [...new Set(getAllowedRoots())];
  if (folders.length > MAX_ACCESS_FOLDERS || Buffer.byteLength(JSON.stringify(folders)) > MAX_ACCESS_BYTES) {
    throw new Error(`ASEPRITE_ALLOWED_PATHS has ${folders.length} folders, too many to use. List up to ${MAX_ACCESS_FOLDERS}, or one folder that holds the others.`);
  }
  return { readOnly, folders };
}

/** Rules of this computer, for every connection. Null folders mean that each connection states its own. */
export function daemonAccessRules(env: NodeJS.ProcessEnv = process.env): { readOnly: boolean; folders: string[] | null } {
  let folders: string[] | null = null;
  let readOnly = false;
  try {
    readOnly = parseBooleanEnv("ASEPRITE_DAEMON_READ_ONLY", env.ASEPRITE_DAEMON_READ_ONLY);
    if (env.ASEPRITE_DAEMON_ALLOWED_PATHS?.trim()) folders = resolveAllowedRoots(env.ASEPRITE_DAEMON_ALLOWED_PATHS);
  } catch (error) {
    // Nobody sees the daemon fail, so a mistake closes the access instead of opening it.
    logger.error(`Invalid access rules for the daemon, so no file can be used: ${error instanceof Error ? error.message : String(error)}`);
    return { readOnly: true, folders: [] };
  }
  return { readOnly, folders };
}

/** Reads what a connection stated. Without a statement it may not touch files. */
export function parseAccessRules(value: unknown): AccessRules | null {
  if (value === undefined) return { readOnly: false, folders: [] };
  const { readOnly, folders } = (value ?? {}) as Partial<AccessRules>;
  if (typeof readOnly !== "boolean" || !Array.isArray(folders) || folders.length > MAX_ACCESS_FOLDERS) return null;
  if (!folders.every((folder) => typeof folder === "string" && folder.length <= 4096 && path.isAbsolute(folder))) return null;
  return { readOnly, folders: folders.flatMap(realFolder) };
}

function realFolder(folder: string): string[] {
  try {
    const real = fs.realpathSync(folder);
    return fs.statSync(real).isDirectory() ? [real] : [];
  } catch {
    return [];
  }
}

export function combineAccessRules(stated: AccessRules, daemon: { readOnly: boolean; folders: string[] | null }): AccessRules {
  const limits = daemon.folders;
  const folders = limits === null ? stated.folders : stated.folders.flatMap((folder) =>
    isPathWithinRoots(folder, limits) ? [folder] : limits.filter((limit) => isPathWithinRoots(limit, [folder])));
  return { readOnly: stated.readOnly || daemon.readOnly, folders: [...new Set(folders)] };
}

/** Why these rules refuse a command, or null when they allow it. */
export function refuseCommand(command: string, params: Record<string, unknown>, rules: AccessRules): BridgeError | null {
  const contract = contractOf(command);
  if (!contract) return new BridgeError(`Unknown command: ${command}`, BridgeErrorCode.UNKNOWN_COMMAND);
  if (rules.readOnly && !isReadOnlyCommand(command, params)) {
    return new BridgeError(`'${command}' was refused: this connection is read-only.`, BridgeErrorCode.READ_ONLY);
  }
  for (const [field, type] of Object.entries(contract.params)) {
    const value = params[field];
    if (value === undefined || !type.startsWith("path:")) continue;
    const problem = typeof value === "string" ? describePathProblem(value, type.startsWith("path:write"), rules.folders) : "it is not text";
    if (problem) return new BridgeError(`'${command}' was refused for the path '${String(value).slice(0, 500)}': ${problem}`, BridgeErrorCode.PATH_NOT_ALLOWED);
  }
  return null;
}

function describePathProblem(value: string, writes: boolean, folders: string[]): string | null {
  if (!path.isAbsolute(value) || value.includes("\0")) return "it is not an absolute path.";
  const extension = path.extname(value).toLowerCase();
  const extensions = writes ? WRITABLE : READABLE;
  if (!extensions.includes(extension)) return `only ${extensions.join(", ")} files are allowed.`;
  if (folders.length === 0) return "no folder is allowed for this connection. Set ASEPRITE_ALLOWED_PATHS in the MCP client.";
  let real: string;
  try {
    // For writing, the folder counts: the file may not exist, and a link in its place could lead anywhere.
    real = writes ? path.join(fs.realpathSync(path.dirname(value)), path.basename(value)) : fs.realpathSync(value);
  } catch {
    return writes ? "its folder does not exist." : "the file does not exist.";
  }
  if (!isPathWithinRoots(real, folders)) return "it is outside the allowed folders.";
  if (!writes) return null;
  if (belongsToLibrary(real)) return OWNED_BY_LIBRARY;
  if (belongsToServer(real)) return OWNED_BY_SERVER;
  try {
    const existing = fs.lstatSync(real, { throwIfNoEntry: false });
    return existing && !existing.isFile() ? "something that is not a regular file is in its place." : null;
  } catch (error: any) {
    return error.code === "ENAMETOOLONG" ? "its name is longer than this disk allows." : "it cannot be checked on this disk.";
  }
}
