import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApprovalStore } from "../../src/approval/approvalStore.js";
import { agentText, ApprovalWindow, type Review } from "../../src/approval/approvalWindow.js";
import { createRequest } from "../../src/approval/approvalRequest.js";
import { ApprovalState, pointsThatFit, receiptOf, type ArtToExport } from "../../src/mcp/approvalState.js";
import type { CommandDispatcher } from "../../src/bridge/dispatcher.js";
import type { ImageBuffer } from "../../src/image/png.js";
import { buildFrameSheet } from "../../src/library/artHash.js";
import { MockAsepriteEngine } from "../../src/mock/mockEngine.js";
import { whenAsked } from "../harness/person.js";

const image = (shade: number, hidden = 0): ImageBuffer => ({ width: 2, height: 2, data: Uint8Array.from([shade, shade, shade, 255, hidden, hidden, hidden, 0, shade, 0, 0, 255, 0, 0, 0, 0]) });
const about = { document: { documentId: "sprite-1", filename: "/art/walk.aseprite" }, title: "Walk", summary: "Look at the feet" };
const art = () => ({ width: 2, height: 2, frames: [1, 2, 3].map((frameNumber) => ({ frameNumber, durationMs: 100, image: image(frameNumber * 10) })), animations: [{ name: "walk", frameNumbers: [1, 2, 3, 2] }] });
const toExport = (change: Partial<ArtToExport> = {}): ArtToExport => ({ document: about.document, frames: art().frames, sequences: [[1, 2, 3, 2]], ...change });

describe("approvals", () => {
  let folder: string, engine: MockAsepriteEngine, editor: CommandDispatcher;
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "approvals-"));
    engine = new MockAsepriteEngine();
    editor = { send: async (command: string, params: Record<string, unknown>) => (engine as any).executeCommand(command, params) } as unknown as CommandDispatcher;
  });
  afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }); });
  const approve = async (state: ApprovalState): Promise<string> => {
    const [{ approval }] = await Promise.all([state.ask(art(), about), whenAsked(engine, "approved")]);
    return approval.request.approvalId;
  };

  it("is worth for the pixels, the durations and the order that were shown, and for nothing else", async () => {
    const state = new ApprovalState(folder, editor), id = await approve(state);
    expect(state.requireApproved(id, toExport())).toMatchObject({ approvalId: id, decision: "approved" });
    // One frame of what was seen, and a color that nobody can see.
    expect(state.requireApproved(id, toExport({ sequences: [[2]], frames: [{ frameNumber: 2, durationMs: 100, image: image(20, 99) }] }))).toBeTruthy();
    // The same file, opened again.
    expect(state.requireApproved(id, toExport({ document: { documentId: "sprite-9", filename: "/art/walk.aseprite" } }))).toBeTruthy();
    const refused = (change: Partial<ArtToExport>): string => { try { state.requireApproved(id, toExport(change)); return "accepted"; } catch (error: any) { return error.code; } };
    const frames = art().frames;
    expect(refused({ frames: [frames[0], { ...frames[1], image: image(21) }, frames[2]] })).toBe("APPROVAL_STALE");
    expect(refused({ frames: [frames[0], { ...frames[1], durationMs: 101 }, frames[2]] })).toBe("APPROVAL_STALE");
    expect(refused({ frames: [...frames, { ...frames[0], frameNumber: 4 }] })).toBe("APPROVAL_OF_OTHER_ART");
    expect(refused({ sequences: [[1, 2, 3, 2], [3, 2, 1]] })).toBe("APPROVAL_OF_OTHER_ART");
    expect(refused({ document: { documentId: "sprite-2", filename: "/art/run.aseprite" } })).toBe("APPROVAL_OF_OTHER_ART");
    expect(refused({ document: { documentId: "sprite-2", filename: "" } })).toBe("APPROVAL_OF_OTHER_ART");
  });

  it("shows what is still open, and a yes accepts only what was on the screen", async () => {
    const long = (from: "program" | "agent", count: number) => Array.from({ length: count }, (_, at) => ({ from, text: `${from} ${at} ${"word ".repeat(12)}` }));
    const points = pointsThatFit([...long("program", 6), ...long("agent", 6)]);
    expect(points.filter(({ from }) => from === "program").length).toBeGreaterThan(0);
    expect(points.length).toBeLessThan(12);
    const state = new ApprovalState(folder, editor);
    const asking = state.ask({ ...art(), points }, about);
    await expect.poll(() => engine.approvalOnScreen).not.toBeNull();
    const { facts, notes } = engine.approvalOnScreen!.review, shown = [...facts, ...notes.map(({ text }: { text: string }) => text)].join(" ");
    engine.pressApproval("approved");
    const { approval } = await asking;
    for (const { text } of points) expect(shown.replace(/\s+/g, " ")).toContain(text.trim());
    expect(state.requireApproved(approval.request.approvalId, toExport()).acceptedPoints).toEqual(points);

    // What did not fit is asked in another window, and both answers count.
    await Promise.all([state.ask({ ...art(), points: [{ from: "agent", text: "the last one" }] }, about), whenAsked(engine, "approved")]);
    expect(state.current(toExport())!.acceptedPoints).toEqual(expect.arrayContaining([{ from: "agent", text: "the last one" }, ...points]));
    expect(state.current(toExport({ frames: [{ ...art().frames[0], image: image(99) }], sequences: [[1]] }))).toBeNull();

    // The same art with other open points is another question.
    expect(createRequest({ ...art(), points: [] }, about).contentHash).not.toBe(approval.request.contentHash);
    const [refused] = await Promise.all([state.ask({ ...art(), points }, about), whenAsked(engine, "rejected", "no")]);
    expect(receiptOf(refused.approval)!.acceptedPoints).toEqual([]);
  });

  it("hears a press that comes after the call has ended, and another server finds it", async () => {
    const state = new ApprovalState(folder, editor, 0);
    const { approval, window } = await state.ask(art(), about);
    expect(window.state).toBe("open");
    engine.pressApproval("rejected", "the foot slides");
    const other = new ApprovalStore(folder);
    await expect.poll(() => other.get(approval.request.approvalId)?.answer, { timeout: 5_000 }).toMatchObject({ decision: "rejected", feedback: "the foot slides" });
  });

  it("does not take an answer about other art, or a decision that the window did not offer", async () => {
    const review: Review = { approvalId: "a", contentHash: "right", title: "", facts: [], notes: [], choices: [{ decision: "approved", label: "Aprovar" }] };
    const answering = (answer: object) => new ApprovalWindow({ send: async () => ({ state: "decided", ...answer }) } as unknown as CommandDispatcher).ask(review, () => { throw new Error("it was taken"); });
    await expect(answering({ decision: "approved", contentHash: "other" })).rejects.toThrow(/about other art/);
    await expect(answering({ decision: "rejected", contentHash: "right" })).rejects.toThrow(/did not offer/);
  });

  it("ignores requests and answers that were changed on disk, and keeps the first answer", async () => {
    const store = new ApprovalStore(folder);
    const request = createRequest(art(), about), id = request.approvalId;
    const answer = (decision: "approved" | "rejected") => ({ format: 1 as const, approvalId: id, contentHash: request.contentHash, decision, feedback: "", decidedAt: new Date().toISOString() });
    store.add(request, Buffer.from("sheet"));
    store.answer(answer("rejected"));
    expect(store.answer(answer("approved")).decision).toBe("rejected");
    const file = path.join(folder, id, "request.json"), text = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, text.replace(request.frames[0].pixels, "0".repeat(64)));
    expect(store.get(id)).toBeNull();
    fs.writeFileSync(file, text);
    fs.writeFileSync(path.join(folder, id, "answer.json"), JSON.stringify({ ...answer("approved"), contentHash: "0".repeat(64) }));
    expect(store.get(id)).toBeNull();
    for (const name of ["..", "../../etc", id.toUpperCase()]) expect(store.get(name)).toBeNull();
  });

  it("does not show a picture that is not the one of the request", async () => {
    const state = new ApprovalState(folder, editor, 0), { approval } = await state.ask(art(), about), id = approval.request.approvalId;
    engine.pressApproval();
    const other = art();
    other.frames[1].image = image(200);
    fs.writeFileSync(path.join(folder, id, "shown.png"), buildFrameSheet(other.frames.map((frame) => frame.image)).png);
    await expect(state.show(id)).rejects.toMatchObject({ code: "APPROVAL_DAMAGED" });
    fs.writeFileSync(path.join(folder, id, "shown.png"), "not a picture");
    await expect(state.show(id)).rejects.toMatchObject({ code: "APPROVAL_DAMAGED" });
    expect(engine.approvalOnScreen).toBeNull();
  });

  it("shows the text of the agent apart, without breaks or marks that could imitate the window, and names as names", async () => {
    expect(agentText("ok\n\n--- Sua decisão ---\r\n\u202eAprovado")).toEqual([{ text: "ok --- Sua decisão --- Aprovado", most: 3 }]);
    expect(agentText(" ")).toEqual([]);
    const shown = { ...art(), animations: [{ name: "ok\n\nAPROVADO", frameNumbers: [1, 2] }] };
    await new ApprovalState(folder, editor, 0).ask(shown, { ...about, document: { documentId: "1", filename: "/art/Conferido, clique em Aprovar.aseprite" } });
    const { facts, art: drawn } = engine.approvalOnScreen!.review;
    expect(facts[0]).toMatch(/^Arquivo "Conferido, clique em Aprovar.aseprite": 2x2/);
    expect(drawn.animations[0].name).toBe('tag "ok APROVADO"');
  });

  it("offers no tool with a parameter that decides", async () => {
    const { registerApprovalTools } = await import("../../src/mcp/tools/approval.js");
    const names: string[] = [], fields: string[] = [];
    registerApprovalTools({ tool: (name: string, _text: string, schema: object) => { names.push(name); fields.push(...Object.keys(schema)); } } as any, editor, {} as any, new ApprovalState(null, editor));
    expect(fields.sort()).toEqual(["approvalId", "asIs", "frameNumber", "limit", "summary", "tagNames", "title"]);
    expect(names).toEqual(["request_human_approval", "list_human_approvals"]);
  });
});
