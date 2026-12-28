import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../logger.js";
import { answerSchema, hashShown, requestSchema, type ApprovalAnswer, type ApprovalRequest } from "./approvalRequest.js";

const REQUEST = "request.json";
const SHEET = "shown.png";
const ANSWER = "answer.json";
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_KEPT = 500;
const NAME = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export interface StoredApproval {
  request: ApprovalRequest;
  sheet: Buffer;
  answer: ApprovalAnswer | null;
}

/**
 * Requests and what people answered, each in its own folder, so they outlive the server and the editor. All the
 * servers of the computer share them. Without a folder they live as long as this server.
 */
export class ApprovalStore {
  private readonly memory = new Map<string, StoredApproval>();

  constructor(private readonly folder: string | null) {}

  public add(request: ApprovalRequest, sheet: Buffer): void {
    if (this.folder === null) { this.memory.set(request.approvalId, { request, sheet, answer: null }); return; }
    fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    this.clean();
    // A request appears whole or not at all.
    const building = path.join(this.folder, `.new-${randomBytes(6).toString("hex")}`);
    try {
      fs.mkdirSync(building, { mode: 0o700 });
      fs.writeFileSync(path.join(building, SHEET), sheet, { mode: 0o600 });
      fs.writeFileSync(path.join(building, REQUEST), JSON.stringify(request, null, 2), { mode: 0o600 });
      fs.renameSync(building, path.join(this.folder, request.approvalId));
    } finally { fs.rmSync(building, { recursive: true, force: true }); }
  }

  /** Writes the answer once. The first one stands. */
  public answer(answer: ApprovalAnswer): ApprovalAnswer {
    const stored = this.get(answer.approvalId);
    if (!stored) throw new Error("The approval request is no longer on disk, so the answer was not kept. Ask again.");
    if (stored.answer) return stored.answer;
    if (this.folder === null) { stored.answer = answer; return answer; }
    const folder = path.join(this.folder, answer.approvalId), building = path.join(folder, `.${randomBytes(6).toString("hex")}`);
    try {
      fs.writeFileSync(building, JSON.stringify(answer, null, 2), { mode: 0o600 });
      try { fs.linkSync(building, path.join(folder, ANSWER)); } catch (error) {
        // Some disks have no hard links. The check is the best they allow.
        if ((error as NodeJS.ErrnoException).code !== "EEXIST" && !fs.existsSync(path.join(folder, ANSWER))) fs.renameSync(building, path.join(folder, ANSWER));
      }
    } finally { fs.rmSync(building, { force: true }); }
    return this.get(answer.approvalId)!.answer!;
  }

  public get(approvalId: string): StoredApproval | null {
    if (this.folder === null) return this.memory.get(approvalId) ?? null;
    if (!NAME.test(approvalId)) return null;
    const folder = path.join(this.folder, approvalId);
    try {
      const request = requestSchema.parse(JSON.parse(fs.readFileSync(path.join(folder, REQUEST), "utf8")));
      if (request.approvalId !== approvalId || request.contentHash !== hashShown(request)) throw new Error("it was changed");
      const answer = path.join(folder, ANSWER);
      return { request, sheet: fs.readFileSync(path.join(folder, SHEET)), answer: fs.existsSync(answer) ? this.checkAnswer(request, JSON.parse(fs.readFileSync(answer, "utf8"))) : null };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") logger.warn(`Ignored approval ${approvalId}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  /** The newest first. */
  public list(): StoredApproval[] {
    const names = this.folder === null ? [...this.memory.keys()] : this.names();
    return names.flatMap((name) => this.get(name) ?? []).sort((left, right) => right.request.requestedAt.localeCompare(left.request.requestedAt));
  }

  private checkAnswer(request: ApprovalRequest, value: unknown): ApprovalAnswer {
    const answer = answerSchema.parse(value);
    if (answer.approvalId !== request.approvalId || answer.contentHash !== request.contentHash) throw new Error("the answer is for other art");
    return answer;
  }

  private names(): string[] {
    try { return fs.readdirSync(this.folder!).filter((name) => NAME.test(name)); } catch { return []; }
  }

  private clean(): void {
    const old = this.names().map((name) => ({ name, time: fs.statSync(path.join(this.folder!, name), { throwIfNoEntry: false })?.mtimeMs ?? 0 })).sort((left, right) => right.time - left.time);
    for (const [index, { name, time }] of old.entries()) {
      if (index >= MAX_KEPT || Date.now() - time > MAX_AGE_MS) fs.rmSync(path.join(this.folder!, name), { recursive: true, force: true });
    }
  }
}
