import fs from "node:fs";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ArtLibrary } from "../../library/library.js";
import { LibraryError, loadLibraryConfig, resolveLibraryRoot } from "../../library/libraryConfig.js";
import { bridgeToolError } from "./common.js";

const answer = (body: unknown): any => ({ content: [{ type: "text" as const, text: JSON.stringify(body) }] });

function failure(error: unknown): any {
  if (!(error instanceof LibraryError)) return bridgeToolError(error);
  return { content: [{ type: "text" as const, text: JSON.stringify({ success: false, code: error.code, error: error.message }) }], isError: true };
}

/** The folder of the library comes from ASEPRITE_LIBRARY_ROOT. Without it, these tools are not offered. */
export function registerLibraryTools(server: McpServer, configuredRoot: string | undefined = process.env.ASEPRITE_LIBRARY_ROOT): void {
  if (!configuredRoot?.trim()) return;
  let opened: { library: ArtLibrary; stamp: number } | null = null;
  /** Opened on first use, so that a mistake in library.json is explained in the answer instead of stopping the server. */
  const open = (): ArtLibrary => {
    const root = resolveLibraryRoot(configuredRoot)!;
    const stamp = fs.statSync(path.join(root, "library.json"), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (opened?.stamp !== stamp) opened = { library: new ArtLibrary(root, loadLibraryConfig(root)), stamp };
    return opened.library;
  };

  server.tool(
    "library_verify",
    "Compares every file of the library with its card and lists what was edited, is missing or clashes. Changes nothing.",
    {},
    async () => {
      try {
        const { checked, problems } = await open().verify();
        return answer({ ok: problems.length === 0, checked, problems: problems.slice(0, 50), more: Math.max(0, problems.length - 50) || undefined });
      } catch (error) { return failure(error); }
    }
  );

  server.tool(
    "library_repair",
    "Rebuilds the index, makes missing official copies again from the approved versions, and clears writes that were cut more than ten minutes ago. Never deletes a version and never writes over a copy that somebody edited.",
    {},
    async () => {
      try {
        const { checked, problems, repaired } = await open().verify({ repair: true });
        return answer({ ok: problems.length === 0, checked, repaired, problems: problems.slice(0, 50) });
      } catch (error) { return failure(error); }
    }
  );
}
