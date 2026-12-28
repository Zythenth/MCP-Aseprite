import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { z } from "zod";
import { writeFilesSafely } from "../security/safeWrite.js";
import { describeIssues, LibraryError } from "./libraryConfig.js";

export const TEMPORARY_PREFIX = ".incomplete-";
const MAX_CARD_BYTES = 512 * 1024;

export const sha256 = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
export const cardText = (card: unknown): string => `${JSON.stringify(card, null, 2)}\n`;

function sync(target: string): void {
  // Some disks and Windows do not allow this on folders. The rename is still atomic there.
  try {
    const descriptor = fs.openSync(target, "r");
    try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
  } catch { /* Best effort. */ }
}

/** What programs that sync folders, and people, call the other side of a file: "a (1).png", "a (conflicted copy).png", "a-DESKTOP-1A2B.png". */
const OTHER_SIDE = /^(?: \(\d+\)| \([^)]*(?:conflict|conflito)[^)]*\)|\.sync-conflict-.+| - (?:copy|c[oó]pia)(?: \(\d+\))?|-(?:DESKTOP|LAPTOP|PC)-[A-Z0-9]+)$/i;
export function syncClashes(file: string): string[] {
  const { dir, name, ext } = path.parse(file);
  try { return fs.readdirSync(dir).filter((other) => other.endsWith(ext) && other.startsWith(name) && OTHER_SIDE.test(other.slice(name.length, other.length - ext.length).normalize("NFC"))); } catch { return []; }
}

/** Reads and writes inside one folder and refuses to leave it, also through links. */
export class LibraryStorage {
  public constructor(public readonly root: string) {}

  /** Absolute path of something in the library. The part that already exists must be inside it for real. */
  public resolve(...parts: string[]): string {
    const target = path.resolve(this.root, ...parts);
    const inside = (candidate: string): boolean => candidate === this.root || candidate.startsWith(this.root + path.sep);
    let existing = target;
    while (inside(existing) && !fs.lstatSync(existing, { throwIfNoEntry: false })) existing = path.dirname(existing);
    let real: string;
    try { real = fs.realpathSync(existing); } catch { real = ""; }
    if (!inside(target) || !inside(real)) throw new LibraryError("OUTSIDE_LIBRARY", "The path leaves the library folder.");
    return target;
  }

  public relative(absolute: string): string { return path.relative(this.root, absolute).split(path.sep).join("/"); }

  public folders(folder: string): string[] {
    try {
      return fs.readdirSync(this.resolve(folder), { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => entry.name).sort();
    } catch (error: any) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return [];
      throw error;
    }
  }

  /** Everything in a folder, apart from hidden files, cut writes and what systems leave behind. */
  public names(folder: string): string[] {
    try { return fs.readdirSync(this.resolve(folder)).filter((name) => !name.startsWith(".") && !/^(desktop\.ini|thumbs\.db|icon\r)$/i.test(name)).sort(); } catch (error: any) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return [];
      throw error;
    }
  }

  public isFile(...parts: string[]): boolean { return fs.lstatSync(this.resolve(...parts), { throwIfNoEntry: false })?.isFile() ?? false; }
  public read(...parts: string[]): Buffer { return fs.readFileSync(this.resolve(...parts)); }

  /** A card that is missing gives null. One that is cut, edited wrongly or too large is an error with its reason. */
  public readCard<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, ...parts: string[]): T | null {
    const file = this.resolve(...parts);
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return null;
    const name = this.relative(file);
    if (!stat.isFile() || stat.size > MAX_CARD_BYTES) throw new LibraryError("BAD_CARD", `${name} is not a card.`);
    let value: unknown;
    try { value = JSON.parse(fs.readFileSync(file, "utf8")); } catch { throw new LibraryError("BAD_CARD", `${name} is not valid JSON.`); }
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new LibraryError("BAD_CARD", `${name}: ${describeIssues(parsed.error)}`);
    return parsed.data;
  }

  /**
   * Creates a folder with all its files at once. The files are written beside it, read back and compared;
   * only then the folder takes its final name. Returns false when that name is already taken.
   */
  public async createFolder(folder: string, files: ReadonlyArray<{ name: string; bytes: Uint8Array | string }>, { readOnly = false }: { readOnly?: boolean } = {}): Promise<boolean> {
    const target = this.resolve(folder);
    const parent = path.dirname(target);
    fs.mkdirSync(parent, { recursive: true });
    this.resolve(folder);
    const temporary = path.join(parent, `${TEMPORARY_PREFIX}${randomBytes(6).toString("hex")}`);
    fs.mkdirSync(temporary);
    try {
      for (const { name, bytes } of files) {
        const file = path.join(temporary, name);
        const descriptor = fs.openSync(file, "wx");
        try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
        if (sha256(fs.readFileSync(file)) !== sha256(bytes)) throw new LibraryError("WRITE_INCOMPLETE", `${name} was not written completely.`);
      }
      sync(temporary);
      for (let attempt = 1; ; attempt++) {
        if (fs.lstatSync(target, { throwIfNoEntry: false })) return false;
        // Renaming onto a folder that has files fails on every system, so only one of two writers gets the name.
        try { fs.renameSync(temporary, target); break; } catch (error: any) {
          if (fs.lstatSync(target, { throwIfNoEntry: false })) return false;
          // On Windows another program, such as an antivirus, may hold new files for a moment.
          if (attempt === 6 || !["EPERM", "EACCES", "EBUSY"].includes(error?.code)) throw error;
          await new Promise((resolve) => setTimeout(resolve, attempt * 40));
        }
      }
      sync(parent);
      // So that saving by hand in the editor is refused too. Not every disk keeps this.
      if (readOnly) for (const { name } of files) try { fs.chmodSync(path.join(target, name), 0o444); } catch { /* Best effort. */ }
      return true;
    } catch (error: any) {
      if (error instanceof LibraryError) throw error;
      throw new LibraryError("WRITE_FAILED", `Nothing was registered: ${error?.code === "ENOSPC" ? "the disk is full" : error?.message ?? String(error)}.`);
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
  }

  /** Creates one file as a whole, and returns false when it already exists. */
  public createFile(file: string, text: string): boolean {
    const target = this.resolve(file);
    const temporary = path.join(path.dirname(target), `${TEMPORARY_PREFIX}${randomBytes(6).toString("hex")}`);
    try {
      this.writeWhole(temporary, text);
      try { fs.linkSync(temporary, target); } catch (error: any) {
        if (error?.code === "EEXIST") return false;
        // Without hard links, exclusive creation is the best the disk allows. A cut card is refused when read.
        try {
          const descriptor = fs.openSync(target, "wx");
          try { fs.writeFileSync(descriptor, text); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
        } catch (second: any) {
          if (second?.code === "EEXIST") return false;
          throw second;
        }
      }
      sync(path.dirname(target));
      return true;
    } finally { fs.rmSync(temporary, { force: true }); }
  }

  /** Replaces files that can be made again, such as the index and the official copies. None changes before all are written and checked. */
  public async replaceFiles(files: ReadonlyArray<{ path: string; bytes: string | Uint8Array }>): Promise<void> {
    const targets = files.map((file) => ({ path: this.resolve(file.path), overwrite: true, byLibrary: true }));
    for (const target of targets) fs.mkdirSync(path.dirname(target.path), { recursive: true });
    await writeFilesSafely(targets, async (temporaries) => { temporaries.forEach((temporary, index) => fs.writeFileSync(temporary, files[index].bytes)); });
  }

  private writeWhole(file: string, bytes: string | Uint8Array): void {
    const descriptor = fs.openSync(file, "wx");
    try { fs.writeFileSync(descriptor, bytes); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    if (sha256(fs.readFileSync(file)) !== sha256(bytes)) throw new LibraryError("WRITE_INCOMPLETE", "The file was not written completely.");
  }

  /** Leftovers of writes that were cut, anywhere in the library. Folders that are links are not followed. */
  public leftovers(minimumAgeMs = 0): string[] {
    const found: string[] = [];
    const visit = (folder: string): void => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const absolute = path.join(folder, entry.name);
        if (entry.name.startsWith(TEMPORARY_PREFIX) || /^\.mcp-[0-9a-f]{16}\.tmp(\.|$)/.test(entry.name)) {
          if (Date.now() - fs.lstatSync(absolute).mtimeMs >= minimumAgeMs) found.push(absolute);
        } else if (entry.isDirectory()) visit(absolute);
      }
    };
    visit(this.root);
    return found.sort();
  }
}
