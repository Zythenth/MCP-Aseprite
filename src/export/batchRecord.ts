import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MAX_KEPT = 64;

/** One file of a batch that was ready to take its place, so that a batch that was cut knows what it had already done. */
export interface WrittenFile { output: string; source: string; sourceHash: string; hash: string; frames: number; columns?: number; /** What the answer said of it, to say it again when the batch goes on. */ told?: Record<string, unknown> }

export const hashFile = (file: string): string => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/**
 * What a batch wrote, one line for each file, added right before the file appears. A file only counts as done when it
 * is there with the content that was written down, from a source that is still the same. Without a folder nothing is kept.
 */
export class BatchRecord {
  private readonly file: string | null;
  private readonly written = new Map<string, WrittenFile>();
  private finished = false;

  /** `job` is everything that changes the files, so another job is another record. */
  constructor(private readonly folder: string | null, job: unknown) {
    this.file = folder && path.join(folder, `${createHash("sha256").update(JSON.stringify(job)).digest("hex").slice(0, 32)}.jsonl`);
    let text = "";
    try { if (this.file) text = fs.readFileSync(this.file, "utf8"); } catch { /* The first time. */ }
    for (const line of text.split("\n")) {
      // The last line may be cut.
      try {
        const value = JSON.parse(line);
        if (value.finished === true) this.finished = true;
        else if (typeof value.output === "string" && typeof value.hash === "string") { this.written.set(value.output, value); this.finished = false; }
      } catch { continue; }
    }
  }

  /** Whether the last run of this job went to its end. */
  public get complete(): boolean { return this.finished; }

  public done(output: string, sourceHash: string): WrittenFile | null {
    const known = this.written.get(output);
    if (known?.sourceHash !== sourceHash) return null;
    try { return hashFile(output) === known.hash ? known : null; } catch { return null; }
  }

  /** Forgets everything, to do it all again. */
  public restart(): void {
    this.written.clear();
    this.finished = false;
    if (this.file) fs.rmSync(this.file, { force: true });
  }

  public add(entry: WrittenFile): void { this.written.set(entry.output, entry); this.append(entry); }
  public finish(): void { if (!this.finished) { this.finished = true; this.append({ finished: true }); } }

  private append(value: object): void {
    if (!this.file) return;
    fs.mkdirSync(this.folder!, { recursive: true, mode: 0o700 });
    const isNew = !fs.existsSync(this.file), descriptor = fs.openSync(this.file, "a", 0o600);
    // After a line that was cut, this one starts on its own.
    try { fs.writeSync(descriptor, `\n${JSON.stringify(value)}\n`); fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
    if (isNew) this.clean();
  }

  private clean(): void {
    const files = fs.readdirSync(this.folder!).filter((name) => /^[0-9a-f]{32}\.jsonl$/.test(name)).map((name) => path.join(this.folder!, name));
    const old = files.map((file) => ({ file, time: fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0 })).sort((left, right) => right.time - left.time).slice(MAX_KEPT);
    for (const { file } of old) fs.rmSync(file, { force: true });
  }
}
