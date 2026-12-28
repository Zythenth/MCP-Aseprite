import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { belongsToLibrary, OWNED_BY_LIBRARY } from "../library/ownership.js";
import { belongsToServer, OWNED_BY_SERVER } from "./ownFolders.js";
import { checkWrittenFile, type FileSummary } from "./fileIntegrity.js";

export interface WriteTarget {
  /** Final path, already validated against the allowed folders. */
  path: string;
  overwrite: boolean;
  /** Only the art library writes over what it keeps. */
  byLibrary?: boolean;
}

export type ExpectedContent = { width?: number; height?: number; frames?: number };

export class FileWriteError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

const reasonOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

/**
 * Beside the target, so that the final rename never crosses disks. It does not use the name of the
 * target, which may already be as long as the disk allows, and it never ends in a digit: the
 * editor takes numbered images for a sequence.
 */
function temporaryBeside(target: string): string {
  return path.join(path.dirname(target), `.mcp-${randomBytes(8).toString("hex")}.tmp${path.extname(target)}`);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A program closed by force in the middle of a save leaves its hidden temporary behind, as big as
 * the project. No save takes a day, so one this old belongs to nobody. The name is ours alone.
 */
function removeAbandoned(folder: string): void {
  try {
    for (const name of fs.readdirSync(folder)) {
      if (!/^\.mcp-[0-9a-f]{16}\.tmp(\.\w+)?$/.test(name)) continue;
      const file = path.join(folder, name);
      const found = fs.lstatSync(file, { throwIfNoEntry: false });
      if (found?.isFile() && Date.now() - found.mtimeMs > DAY_MS) fs.rmSync(file, { force: true });
    }
  } catch { /* Tidying never stands in the way of a save. */ }
}

function requireSafeFolder(target: string): void {
  const folder = path.dirname(target);
  // A folder swapped for a link after the check would take the file somewhere else.
  if (fs.realpathSync(folder) !== folder) throw new FileWriteError("TARGET_CHANGED", `The folder of '${target}' changed while the file was being written.`);
  const existing = fs.lstatSync(target, { throwIfNoEntry: false });
  if (existing && !existing.isFile()) throw new FileWriteError("TARGET_CHANGED", `'${target}' is no longer a regular file.`);
}

function flush(file: string): void {
  const descriptor = fs.openSync(file, "r+");
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}

/** On Windows another program, such as an antivirus, may hold a new file for a moment. */
async function whileBusy(action: () => void): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try { return action(); } catch (error: any) {
      if (attempt === 6 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 40));
    }
  }
}

/** Puts the finished file in place in one step. The previous file is whole until that moment. */
async function publish(temporary: string, target: WriteTarget): Promise<void> {
  requireSafeFolder(target.path);
  const existing = fs.statSync(target.path, { throwIfNoEntry: false });
  if (!target.overwrite) {
    try {
      fs.linkSync(temporary, target.path);
      return;
    } catch (error: any) {
      if (error.code === "EEXIST" || existing) throw new FileWriteError("FILE_EXISTS", `File already exists and overwrite is false: '${target.path}'`);
      // Some disks have no hard links; the check above is the best they allow.
    }
  } else if (existing) {
    fs.chmodSync(temporary, existing.mode);
  }
  await whileBusy(() => fs.renameSync(temporary, target.path));
}

/**
 * Writes files through temporary ones. `write` receives one temporary path for each target and
 * says what each file must contain. Every file is read back and checked before any target
 * changes, so a full disk, a cut file or an error in the middle leaves the previous files as
 * they were.
 */
export async function writeFilesSafely<T>(
  targets: WriteTarget[],
  write: (temporaries: string[]) => Promise<T>,
  expected: (result: T, index: number) => ExpectedContent = () => ({}),
  /** Called when every file is whole and none has taken its place yet. */
  ready: (temporaries: string[], result: T) => void = () => undefined
): Promise<{ result: T; files: FileSummary[] }> {
  for (const target of targets) {
    if (!target.byLibrary && belongsToLibrary(target.path)) throw new FileWriteError("ART_LIBRARY", `Nothing was written to '${target.path}': ${OWNED_BY_LIBRARY}`);
    if (belongsToServer(target.path)) throw new FileWriteError("SERVER_FOLDER", `Nothing was written to '${target.path}': ${OWNED_BY_SERVER}`);
    try { fs.accessSync(path.dirname(target.path), fs.constants.W_OK); } catch {
      throw new FileWriteError("NOT_WRITABLE", `Nothing was written: the folder '${path.dirname(target.path)}' does not allow writing.`);
    }
  }
  const temporaries = targets.map((target) => temporaryBeside(target.path));
  for (const folder of new Set(targets.map((target) => path.dirname(target.path)))) removeAbandoned(folder);
  const published: string[] = [];
  const replaced: string[] = [];
  try {
    const result = await write(temporaries);
    const files = targets.map((target, index) => {
      try {
        const summary = checkWrittenFile(temporaries[index], expected(result, index));
        flush(temporaries[index]);
        return summary;
      } catch (error) {
        throw new FileWriteError("WRITE_INCOMPLETE", `Could not write '${target.path}': ${reasonOf(error)}. Check the free disk space and the permissions of the folder. The previous file, if any, was not changed.`);
      }
    });
    ready(temporaries, result);
    for (const [index, target] of targets.entries()) {
      await publish(temporaries[index], target);
      (target.overwrite ? replaced : published).push(target.path);
    }
    return { result, files };
  } catch (error) {
    // Only files that did not exist before are removed here.
    for (const file of published) fs.rmSync(file, { force: true });
    if (replaced.length === 0) throw error;
    const kept = targets.map((target) => target.path).filter((file) => !replaced.includes(file) && !published.includes(file));
    throw new FileWriteError("PARTLY_WRITTEN", `${reasonOf(error)} Already written: ${replaced.join(", ")}. Not written: ${[...kept, ...published].join(", ")}. Repeat the same call to finish.`);
  } finally {
    for (const temporary of temporaries) fs.rmSync(temporary, { force: true });
  }
}

/** A text file, with the same guarantees. */
export async function writeTextSafely(target: WriteTarget, text: string): Promise<void> {
  await writeFilesSafely([target], async ([temporary]) => { fs.writeFileSync(temporary, text, "utf8"); });
}
