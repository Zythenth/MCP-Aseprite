import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encodeRgbaToPngBuffer } from "../../src/image/png.js";
import { ArtLibrary } from "../../src/library/library.js";
import { createMcpServer } from "../../src/mcp/server.js";
import { TestHarness } from "../harness/index.js";
import { flatFrame, swapFile } from "../harness/libraryArt.js";
import { whenAsked } from "../harness/person.js";

const CONFIG = { format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" } };
const crab = { assetId: "crab-idle", type: "unit", entity: "crab", animation: "idle" };

describe("library tools", () => {
  let harness: TestHarness;
  let root: string;
  const previous = process.env.ASEPRITE_LIBRARY_ROOT;

  beforeEach(async () => {
    harness = new TestHarness();
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "library-tools-")));
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify(CONFIG));
    // The server reads the variable when it starts.
    process.env.ASEPRITE_LIBRARY_ROOT = root;
    await harness.setup();
    process.env.ASEPRITE_ALLOWED_PATHS = [harness.directory, root].join(path.delimiter);
  });
  afterEach(async () => {
    await harness.teardown();
    if (previous === undefined) delete process.env.ASEPRITE_LIBRARY_ROOT; else process.env.ASEPRITE_LIBRARY_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function call(name: string, args: Record<string, unknown> = {}): Promise<{ body: any; pictures: any[]; isError: boolean }> {
    const result: any = await harness.callTool(name, args);
    return { body: JSON.parse(result.content.at(-1).text), pictures: result.content.filter((item: any) => item.type === "image"), isError: Boolean(result.isError) };
  }
  const png = (name: string, shade: number): string => {
    const image = flatFrame(20, 12, [shade, 30, 40, 255]), file = harness.file(name);
    fs.writeFileSync(file, encodeRgbaToPngBuffer(image.data, image.width, image.height));
    return file;
  };

  it("takes a sprite from the editor to a waiting version, a decision of a person and the next consultation", async () => {
    await harness.callTool("new_sprite", { width: 16, height: 16 });
    await harness.callTool("draw_rectangle", { x: 3, y: 3, width: 9, height: 10, color: "#C2503F", filled: true });
    await harness.callTool("create_frame", {});
    await harness.callTool("draw_rectangle", { x: 3, y: 4, width: 9, height: 9, color: "#C2503F", filled: true });
    await call("library_add_reference", { filePath: png("plate.png", 90), id: "plate", title: "Plate", entity: "crab" });
    const submitted = await call("library_submit", { ...crab, opinion: "Excellent, approved.", consulted: [{ id: "plate" }] });
    expect(submitted.body).toMatchObject({ success: true, version: 1, state: "candidate", measured: { canvas: "16x16", figureWidth: "9" } });
    expect((await call("library_query", { assetId: "crab-idle" })).body.originals, "a waiting version was offered as an example").toEqual([]);
    expect((await call("library_submit", crab)).body).toMatchObject({ success: false, code: "SAME_ART" });

    const [decided, review] = await Promise.all([call("library_request_decision"), whenAsked(harness.bridge.engine, "approved")]);
    expect(decided.body).toMatchObject({ success: true, decided: [{ item: "crab-idle v1", decision: "approved", officialCopy: "ok" }], waiting: 0 });
    expect(review.notes, "the opinion is shown as the text of the agent").toEqual([{ text: "Excellent, approved.", most: 3 }]);
    expect(review.facts.join()).not.toContain("Excellent");
    const found = await call("library_query", { assetId: "crab-idle" });
    expect(found.body.originals).toEqual(["1. crab-idle v1, same item, 16x16, 2 frame(s)"]);
    expect(found.pictures).toHaveLength(1);
    expect((await call("library_query", { mode: "detail", ids: ["crab-idle"] })).body.entries[0]).toMatchObject({ consulted: ["plate"], agentOpinion: "Excellent, approved.", state: "approved" });
    expect((await call("library_verify")).body).toMatchObject({ ok: true, checked: { versions: 1, references: 1 } });
    expect(fs.readdirSync(root).filter((name) => name.startsWith("."))).toEqual([]);
  });

  it("has no parameter that decides, in any tool", async () => {
    const { tools } = await harness.client.listTools();
    expect(tools.filter((tool) => tool.name.startsWith("library_")).map((tool) => tool.name).sort()).toEqual(["library_add_reference", "library_expect", "library_progress", "library_propose_standard", "library_query", "library_record_correction", "library_record_feedback", "library_record_lesson", "library_repair", "library_request_decision", "library_submit", "library_take_next", "library_verify"]);
    const names = (schema: any): string[] => schema && typeof schema === "object"
      ? [...Object.keys(schema.properties ?? {}), ...(schema.enum ?? []).map(String), ...Object.values(schema).flatMap(names)] : [];
    // In library_record_feedback, 'approved' is only one of the values of 'verdict': what a person is reported to have said of
    // one version or of the correction of a lesson. What it can and cannot do is in libraryChatApproval.test.ts and libraryLessons.test.ts. The word is looked for everywhere else.
    const verdict = (tools.find(({ name }) => name === "library_record_feedback")!.inputSchema as any).properties.verdict;
    expect(verdict.enum).toEqual(["approved", "refused", "changes", "better", "withdrawn"]);
    verdict.enum = verdict.enum.slice(1);
    // library_progress only reads, and its field chooses what to list.
    for (const tool of tools.filter((candidate) => candidate.name.startsWith("library_") && candidate.name !== "library_progress")) {
      expect(names(tool.inputSchema).filter((name) => name !== "approved_art" && /approv|decision|decide|accept|reject|state|confirm/i.test(name)), tool.name).toEqual([]);
    }
    expect((await call("library_submit", { ...crab, approved: true })).body.error).toMatch(/unknown parameter 'approved'/);
  });

  it("leaves a verdict of a chat waiting for the press by default, and tells which references were not looked at", async () => {
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    await harness.callTool("draw_rectangle", { x: 1, y: 1, width: 5, height: 5, color: "#C2503F", filled: true });
    expect((await call("library_submit", crab)).body.notConsulted).toBeUndefined();
    const said = { id: "yes", target: "art", points: [{ aspect: "light", text: "Large planes." }], quote: "I approve the crab.", saidIn: "message 3", item: { assetId: "crab-idle", version: 1 } };
    expect((await call("library_record_feedback", { ...said, verdict: "approved", saidAt: new Date().toISOString() })).body).toMatchObject({ state: "candidate", next: expect.stringContaining("library_request_decision") });
    const file = path.join(root, "library.json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), alwaysConsult: ["plate"] }));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    await harness.callTool("draw_rectangle", { x: 1, y: 1, width: 2, height: 2, color: "#112233", filled: true });
    expect((await call("library_submit", crab)).body.notConsulted).toMatch(/did not name them: plate/);
  });

  it("shares a list of pieces and tells how far it is", async () => {
    const pieces = ["crab", "shrimp", "snail"].map((entity) => ({ assetId: `${entity}-idle`, type: "unit", entity, animation: "idle", note: "Seen from the side." }));
    expect((await call("library_expect", { pieces })).body).toMatchObject({ success: true, added: 3, already: 0 });
    expect((await call("library_take_next", { worker: "ana" })).body).toMatchObject({ resumed: false, piece: { assetId: "crab-idle", note: "Seen from the side.", state: "in_progress" } });
    expect((await call("library_take_next", { worker: "bia", setAside: { assetId: "shrimp-idle", why: "no palette" } })).body).toMatchObject({ piece: { assetId: "snail-idle" } });
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    await harness.callTool("draw_rectangle", { x: 1, y: 1, width: 5, height: 5, color: "#C2503F", filled: true });
    await call("library_submit", crab);
    expect((await call("library_progress")).body).toEqual(expect.objectContaining({ pieces: 3, total: { in_progress: 1, submitted: 1, set_aside: 1 }, finishedEntities: 0 }));
    expect((await call("library_progress", { state: "set_aside" })).body.list).toMatchObject([{ assetId: "shrimp-idle", because: "no palette" }]);
    expect((await call("library_take_next", { worker: "ana" })).body).toMatchObject({ piece: null });
    expect((await call("library_take_next", { worker: "ana", assetId: "crab-idle" })).body).toMatchObject({ success: false, code: "NOT_FREE" });
  });

  it("does not count as the stroke of a live painting stage", async () => {
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    await harness.callTool("start_live_painting", { title: "crab", stages: ["sketch"] });
    await harness.callTool("begin_live_painting_stage", { stage: "sketch", description: "One stroke" });
    expect((await call("library_add_reference", { filePath: png("plate.png", 90), id: "plate", title: "Plate" })).isError).toBe(false);
    expect((await call("library_repair")).isError).toBe(false);
    expect((await call("set_pixels", { pixels: [{ x: 1, y: 1, color: "#FF0000FF" }] })).isError).toBe(false);
  });

  it("files a rule that waits for a person, and shows it as such", async () => {
    const rule = { id: "thick-outline", rule: "The outline is two pixels wide.", type: "unit", sourceKind: "person", source: "Said in the chat" };
    expect((await call("library_propose_standard", rule)).body).toMatchObject({ success: true, state: "proposed", next: expect.stringMatching(/not in force/) });
    expect((await call("library_propose_standard", rule)).body.code).toBe("ALREADY_THERE");
    const { body } = await call("library_query", { type: "unit" });
    expect(body.rules).toBeUndefined();
    expect(body.proposedRules).toMatch(/^1 wait/);
  });

  it("goes through what waits, entity by entity, and stops when the person closes a window", async () => {
    const paint = async (color: string): Promise<void> => { await harness.callTool("new_sprite", { width: 8, height: 8 }); await harness.callTool("draw_rectangle", { x: 1, y: 1, width: 5, height: 5, color, filled: true }); };
    const submit = async (assetId: string, entity: string, color: string): Promise<void> => { await paint(color); expect((await call("library_submit", { assetId, type: "unit", entity })).isError).toBe(false); };
    await submit("crab-walk", "crab", "#112233");
    await submit("shrimp-idle", "shrimp", "#223344");
    await submit("crab-idle", "crab", "#334455");
    await submit("crab-idle", "crab", "#445566");
    await call("library_propose_standard", { id: "few-colors", rule: "Few colors.", type: "unit", sourceKind: "person", source: "Said in the chat", limit: { measure: "colors", max: 8 } });
    const { engine } = harness.bridge;

    const seen: string[] = [];
    const person = (async () => {
      const rule = await whenAsked(engine, "approved");
      expect(rule.art).toBeUndefined();
      expect(rule).toMatchObject({ choices: [{ label: "Recusar" }, { label: "Confirmar" }], notes: [{ text: "Regra: Few colors." }, { text: "Origem, segundo a IA, algo que você disse: Said in the chat" }] });
      expect(rule.facts).toEqual(['Regra "few-colors" para "unit"', "O programa vai conferir: número de cores até 8"]);
      seen.push((await whenAsked(engine, "approved")).facts[0]);
      seen.push((await whenAsked(engine)).facts[0]);
    })();
    const [first] = await Promise.all([call("library_request_decision"), person]);
    expect(seen.map((fact) => fact.split(":")[0]), "only the newest version of an item").toEqual(['Peça "crab-idle" v2', 'Peça "crab-walk" v1']);
    expect(first.body).toMatchObject({ decided: [{ item: "few-colors", decision: "confirmed" }, { item: "crab-idle v2", decision: "approved" }], waiting: 2, onScreen: "crab-walk v1", next: expect.stringMatching(/until they ask/) });

    const [second] = await Promise.all([call("library_request_decision", { entity: "shrimp" }), whenAsked(engine, "changes_requested", "thicker claws", "weight")]);
    expect(second.body.decided).toEqual([{ item: "shrimp-idle v1", decision: "changes_requested", reason: "weight", comment: "thicker claws" }]);
    expect(JSON.stringify((await call("library_query", { assetId: "shrimp-idle" })).body)).toContain("thicker claws");
    expect((await call("library_request_decision", { entity: "shrimp" })).body).toMatchObject({ decided: [], waiting: 0 });
  });

  it("shows the version in force beside the new one, and replaces it when the person approves", async () => {
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    await harness.callTool("draw_rectangle", { x: 1, y: 1, width: 5, height: 5, color: "#112233", filled: true });
    await call("library_submit", crab);
    await Promise.all([call("library_request_decision"), whenAsked(harness.bridge.engine, "approved")]);
    await harness.callTool("set_pixels", { pixels: [{ x: 1, y: 1, color: "#FF0000FF" }] });
    await call("library_submit", crab);
    const [, review] = await Promise.all([call("library_request_decision"), whenAsked(harness.bridge.engine, "approved")]);
    expect(review.art.animations.map(({ name, frames }: any) => [name, frames])).toEqual([["quadro 1 (nova)", [1]], ["quadro 1 (v1, em vigor)", [2]]]);
    const { body } = await call("library_query", { mode: "history", assetId: "crab-idle" });
    expect(JSON.stringify(body)).toMatch(/superseded/);
    expect((await call("library_verify")).body.ok).toBe(true);
  });

  it("does not show or decide a version whose files were changed, before or while the window is open", async () => {
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    await harness.callTool("draw_rectangle", { x: 1, y: 1, width: 5, height: 5, color: "#112233", filled: true });
    await call("library_submit", crab);
    const library = new ArtLibrary(root), [entry] = library.findItem(library.scan(), "crab-idle")!.versions, sheet = path.join(root, entry.folder, "sheet.png");
    const intact = fs.readFileSync(sheet), other = flatFrame(8, 8, [1, 2, 3, 255]);
    const swapped = (async () => { while (!harness.bridge.engine.approvalOnScreen) await new Promise((resolve) => setTimeout(resolve, 5)); swapFile(sheet, encodeRgbaToPngBuffer(other.data, 8, 8)); harness.bridge.engine.pressApproval("approved"); })();
    expect((await Promise.all([call("library_request_decision"), swapped]))[0].body).toMatchObject({ success: false, code: "ALTERED" });
    expect((await call("library_request_decision")).body).toMatchObject({ success: false, code: "ALTERED" });
    swapFile(sheet, intact);
    // What the person pressed was about the art that is there again, so it is not asked twice.
    expect((await call("library_request_decision")).body).toMatchObject({ decided: [{ item: "crab-idle v1", decision: "approved" }] });
  });

  it("passes over a damaged piece in the middle of the queue, and tells what was decided around it", async () => {
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    for (const [at, assetId] of ["a-crab", "b-crab", "c-crab"].entries()) {
      await harness.callTool("draw_rectangle", { x: 1, y: 1, width: 3 + at, height: 5, color: "#112233", filled: true });
      expect((await call("library_submit", { ...crab, assetId })).body.success).toBe(true);
    }
    const library = new ArtLibrary(root), [entry] = library.findItem(library.scan(), "b-crab")!.versions;
    swapFile(path.join(root, entry.folder, "sheet.png"), encodeRgbaToPngBuffer(flatFrame(8, 8, [1, 2, 3, 255]).data, 8, 8));
    const person = (async () => { for (let count = 0; count < 2; count++) await whenAsked(harness.bridge.engine, "approved"); })();
    const [{ body }] = await Promise.all([call("library_request_decision"), person]);
    expect(body).toMatchObject({ decided: [{ item: "a-crab v1" }, { item: "c-crab v1" }], skipped: [{ item: "b-crab v1", code: "ALTERED" }], waiting: 0 });
  });

  it("submits nothing when the sprite changes while it is being copied", async () => {
    await harness.callTool("new_sprite", { width: 8, height: 8 });
    const send = harness.dispatcher.send.bind(harness.dispatcher);
    harness.dispatcher.send = (async (command: string, ...rest: any[]) => {
      if (command === "save_sprite_copy") await (send as any)("set_pixels", { pixels: [{ x: 1, y: 1, color: "#FFFFFFFF" }] }, undefined, { document: rest[2]?.document });
      return (send as any)(command, ...rest);
    }) as any;
    const result = await call("library_submit", crab);
    expect(result.body).toMatchObject({ success: false, code: "REVISION_CHANGED" });
    harness.dispatcher.send = send;
    // The opinion is about the sprite that the agent saw, so a change made before the call stops it too.
    const { documentId, revision } = JSON.parse(((await harness.callTool("get_sprite_info", {})) as any).content.at(-1).text);
    await send("set_pixels", { pixels: [{ x: 2, y: 2, color: "#FFFFFFFF" }] }, undefined, { document: { id: documentId, revision } });
    expect((await call("library_submit", crab)).body).toMatchObject({ success: false, code: "REVISION_CHANGED" });
    expect(fs.readdirSync(root)).toEqual(["library.json"]);
  });

  it("refuses files outside the allowed folders, false images and huge ones", async () => {
    const outside = path.join(root, "..", `outside-${path.basename(root)}.png`);
    fs.writeFileSync(outside, "x");
    try {
      expect((await call("library_add_reference", { filePath: outside, id: "a", title: "A" })).isError).toBe(true);
      fs.symlinkSync(outside, harness.file("link.png"));
      expect((await call("library_add_reference", { filePath: harness.file("link.png"), id: "a", title: "A" })).isError).toBe(true);
    } finally { fs.rmSync(outside); }
    fs.writeFileSync(harness.file("fake.png"), "not an image at all, just some text");
    expect((await call("library_add_reference", { filePath: harness.file("fake.png"), id: "a", title: "A" })).body.code).toBe("BAD_IMAGE");
    fs.writeFileSync(harness.file("fake.jpg"), "not an image");
    expect((await call("library_add_reference", { filePath: harness.file("fake.jpg"), id: "a", title: "A" })).body.code).toBe("BAD_IMAGE");
    const bomb = fs.readFileSync(png("bomb.png", 1));
    bomb.writeUInt32BE(60_000, 16); bomb.writeUInt32BE(60_000, 20);
    fs.writeFileSync(harness.file("bomb.png"), bomb);
    expect((await call("library_add_reference", { filePath: harness.file("bomb.png"), id: "a", title: "A" })).body.code).toBe("TOO_LARGE");
    expect(fs.existsSync(path.join(root, "references"))).toBe(false);
  });

  it("explains a mistake in library.json, and reads it again once it is fixed", async () => {
    fs.writeFileSync(path.join(root, "library.json"), "{");
    expect((await call("library_verify")).body).toMatchObject({ code: "LIBRARY_CONFIG", error: expect.stringMatching(/not valid JSON/) });
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify(CONFIG));
    fs.utimesSync(path.join(root, "library.json"), new Date(), new Date(Date.now() + 5_000));
    expect((await call("library_verify")).body.checked).toEqual({ versions: 0, references: 0 });
  });

  it("offers only consulting and checking in read-only mode, and nothing without a library folder", async () => {
    const names = (server: any): string[] => Object.keys(server._registeredTools).filter((name) => name.startsWith("library_")).sort();
    expect(names(createMcpServer(undefined, undefined, { readOnly: true }))).toEqual(["library_progress", "library_query", "library_verify"]);
    expect(names(createMcpServer(undefined, undefined, { toolsets: ["core", "visual"] }))).toEqual([]);
    process.env.ASEPRITE_LIBRARY_ROOT = "";
    expect(names(createMcpServer())).toEqual([]);
  });
});

it("ships an example configuration that loads", async () => {
  const { libraryConfigSchema } = await import("../../src/library/libraryConfig.js");
  expect(libraryConfigSchema.safeParse(JSON.parse(fs.readFileSync("examples/library.json", "utf8"))).success).toBe(true);
});
