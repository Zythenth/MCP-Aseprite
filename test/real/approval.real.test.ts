import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Person } from "./harness/person.js";
import { hasRealEditor, hasScreen, RealEditor, sleep, type ToolResult } from "./harness/editor.js";

/** Buttons of the last row, from left to right. */
const BUTTONS = { later: 0, reject: 1, changes: 2, approve: 3 };

describe.skipIf(!hasRealEditor || !hasScreen)("human approval in the real editor, with real clicks", () => {
  let editor: RealEditor, person: Person;
  beforeEach(async () => {
    editor = await RealEditor.start();
    person = new Person(editor);
    await editor.lua(`
      local sprite = Sprite(16, 16)
      sprite:newEmptyFrame(2) sprite:newEmptyFrame(3)
      for frame = 1, 3 do
        local image = Image(16, 16)
        for y = 2, 13 do for x = 3, 8 + frame do image:drawPixel(x, y, app.pixelColor.rgba(120, 120, 120)) end end
        sprite:newCel(sprite.layers[1], frame, image)
      end
      sprite:newTag(1, 2).name = "walk"
      app.sprite = sprite
      return "ok"`);
  });
  afterEach(async () => { await editor?.stop(); });

  const press = (button: keyof typeof BUTTONS): Promise<void> => person.press(BUTTONS[button], 4);
  async function ask(answer: () => Promise<void>, args: Record<string, unknown> = {}, client?: Client): Promise<ToolResult> {
    const asked = editor.call("request_human_approval", { summary: "Look at the feet", ...args }, client);
    asked.catch(() => undefined);
    await answer();
    return asked;
  }
  const exportFinal = (humanApprovalId: string, args: Record<string, unknown> = {}): Promise<ToolResult> =>
    editor.call("export_animation", { format: "sprite_sheet", outputPath: path.join(editor.workspace, "final.png"), tagName: "walk", final: true, overwrite: true, humanApprovalId, ...args });
  const exported = (): boolean => fs.existsSync(path.join(editor.workspace, "final.png"));

  it("exports what was on the screen, and refuses it when one pixel changes", async () => {
    const { json, isError, text } = await ask(() => press("approve"));
    expect(isError, text).toBe(false);
    expect(json).toMatchObject({ decision: "approved", shown: { frames: "1-2", animations: ["walk"] } });

    expect((await exportFinal(json.approvalId)).json).toMatchObject({ success: true, humanApproval: { approvalId: json.approvalId, decision: "approved" } });
    const sheet = PNG.sync.read(fs.readFileSync(path.join(editor.workspace, "final.png")));
    expect([sheet.width, sheet.height, ...sheet.data.subarray((5 * sheet.width + 4) * 4, (5 * sheet.width + 4) * 4 + 4)]).toEqual([32, 16, 120, 120, 120, 255]);
    fs.rmSync(path.join(editor.workspace, "final.png"));

    await editor.ok("set_pixel", { x: 4, y: 5, frameNumber: 2, color: "#797878FF" });
    expect((await exportFinal(json.approvalId)).json).toMatchObject({ success: false, code: "APPROVAL_STALE", error: expect.stringContaining("Frame(s) 2 changed") });
    expect(exported()).toBe(false);
    // The art is the same again, whatever the counters say.
    await editor.ok("undo");
    expect((await exportFinal(json.approvalId)).isError).toBe(false);
  });

  it("does not take the approval of a gray sprite for the one that another conversation repainted meanwhile", async () => {
    const other = await editor.connectClient();
    await editor.waitConnected(other);
    let magenta = 0, gray = 0;
    const { json, text } = await ask(async () => {
      await person.waitWindow();
      for (const frameNumber of [1, 2]) await editor.ok("replace_color", { fromColor: "#787878FF", toColor: "#FF00FFFF", frameNumber }, other);
      await sleep(300);
      const { x, y, width, height } = await artArea();
      const { data, stride } = editor.screen();
      for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) {
        const at = row * stride + column * 4;
        if (data[at] === 255 && data[at + 1] === 0 && data[at + 2] === 255) magenta++;
        if (data[at] === 120 && data[at + 1] === 120 && data[at + 2] === 120) gray++;
      }
      await press("approve");
    });
    expect(json.decision, text).toBe("approved");
    expect(magenta, "the window keeps showing what was frozen").toBe(0);
    expect(gray, "with its own colors, enlarged").toBeGreaterThan(12 * 7 * 16);
    await editor.ok("aseprite_status");
    expect((await exportFinal(json.approvalId)).json).toMatchObject({ code: "APPROVAL_STALE" });
    expect(exported()).toBe(false);
  });
  async function artArea(): Promise<{ x: number; y: number; width: number; height: number }> {
    const { x, y, width } = (await person.window())!;
    return { x: x + 14, y: y + 104, width: width - 28, height: 150 };
  }

  it("does not show a picture that was put in the place of the frozen one, and lets no tool put it there", async () => {
    const { json: { approvalId } } = await ask(() => person.pressX()), kept = path.join(editor.home, ".aseprite-mcp", "approvals", approvalId, "shown.png"), before = fs.readFileSync(kept);
    const other = await editor.connectClient({ ASEPRITE_ALLOWED_PATHS: [editor.workspace, editor.home].join(path.delimiter) });
    await editor.waitConnected(other);
    expect((await editor.call("export_png", { outputPath: kept, overwrite: true }, other)).text).toMatch(/keeps its own records/);
    expect(fs.readFileSync(kept).equals(before)).toBe(true);

    const magenta = new PNG({ width: 32, height: 16 });
    for (let at = 0; at < magenta.data.length; at += 4) magenta.data.set([255, 0, 255, 255], at);
    fs.writeFileSync(kept, PNG.sync.write(magenta));
    expect((await editor.call("request_human_approval", { approvalId })).json).toMatchObject({ code: "APPROVAL_DAMAGED" });
    expect(await person.window()).toBeNull();
  });

  it("keeps every button on the screen, whatever the width of the text", async () => {
    await editor.lua(`app.sprite.tags[1].name = string.rep("W", 60) app.sprite:saveAs(${JSON.stringify(path.join(editor.workspace, `${"W".repeat(60)}.aseprite`))}) return "ok"`);
    await editor.ok("aseprite_status");
    const texts = {
      wide: "W".repeat(2000), words: "@W ".repeat(600), ideographs: "界".repeat(500), arabic: "مرحبا بالعالم ".repeat(100), variants: "a\ufe0f".repeat(900),
      portuguese: "A animação de caminhada está pronta, com atenção à posição dos pés e à duração de cada quadro. ".repeat(4).normalize("NFD"),
      stacked: "e\u0301\u0302\u0303\u0304 ".repeat(300),
    };
    for (const [name, summary] of Object.entries(texts)) {
      const { json, text } = await ask(async () => {
        const { x, y, width, height } = await person.waitWindow();
        const [wide, high] = (await editor.lua(`local s = app.preferences.general.screen_scale return (app.window.width * s) .. "," .. (app.window.height * s)`)).split(",").map(Number);
        const left = (1280 - wide) / 2, top = (800 - high) / 2;
        expect([x >= left, y >= top, x + width <= left + wide, y + height <= top + high], `${name}: ${[x, y, width, height]} in ${[wide, high]}`).toEqual([true, true, true, true]);
        await press("later");
      }, { summary, title: name === "wide" ? "W".repeat(128) : "" });
      expect(json.window, text).toBe("later");
    }
  });

  it("shows what is still open in the work, accepts it with the press, and keeps the buttons on the screen", async () => {
    await editor.lua(`
      local sprite, wild = Sprite(32, 32), { Color{ r = 255 }, Color{ g = 255 }, Color{ b = 255 }, Color{ r = 255, g = 255 } }
      for frame = 1, 4 do
        if frame > 1 then sprite:newEmptyFrame(frame) end
        local image = Image(32, 32)
        for y = 2 * frame, 6 * frame - 1 do for x = 3 * frame, 8 * frame - 1 do image:drawPixel(x, y, wild[frame]) end end
        sprite:newCel(sprite.layers[1], frame, image)
      end
      sprite:newTag(1, 4).name = "walk"
      return "ok"`);
    await editor.ok("aseprite_status");
    await editor.ok("create_animation_workflow", { name: "w", authorId: "agent", targetSelection: { tagName: "walk" } });
    await editor.ok("record_animation_plan", { requestedAction: "walk", target: { type: "tag", tagName: "walk" }, totalDurationMs: 400, plannedFps: 10, frameCount: 4, loopType: "loop", keyPoses: [{ id: "a", name: "a", role: "key", description: "a" }] });
    await editor.ok("mark_key_pose", { poseId: "a", frameNumber: 1 });
    const { previewId, revision } = await editor.ok("render_animation_preview", { tagName: "walk" });
    await editor.ok("record_self_review", { previewId, revision, reviewerId: "agent", categories: { silhouette: { status: "attention_needed", notes: "W".repeat(300) }, palette: { status: "attention_needed", notes: "X".repeat(300) } } });
    await editor.ok("analyze_animation_temporal", { tagName: "walk" });
    const { isComplete, openPoints } = await editor.ok("validate_animation_completion");
    expect([isComplete, openPoints.some(({ from }: any) => from === "program"), openPoints.filter(({ from }: any) => from === "agent").length]).toEqual([false, true, 2]);
    expect((await exportFinal("11111111-1111-4111-8111-111111111111")).isError).toBe(true);

    let answer: any, windows = 0;
    do {
      ({ json: answer } = await ask(async () => {
        const { x, y, width, height } = await person.waitWindow();
        expect(x >= 0 && y >= 0 && x + width <= 1280 && y + height <= 800).toBe(true);
        if (process.env.KEEP_SCREEN) editor.saveScreen(`${process.env.KEEP_SCREEN}-${windows}.png`);
        await press("approve");
      }, { summary: "M".repeat(900) }));
    } while (answer.pointsNotShown && ++windows < 6);
    expect(await editor.ok("validate_animation_completion")).toMatchObject({ isComplete: true, humanApprovalId: answer.approvalId });
    expect((await exportFinal(answer.approvalId)).json).toMatchObject({ delivery: "final", completionEvidence: { isComplete: true } });
  });

  it("keeps an approval through a preview, a save and another tab, and never lends it to other art", async () => {
    await editor.ok("render_animation_preview", { tagName: "walk" });
    const { json } = await ask(() => press("approve"));
    const { documentId } = await editor.ok("aseprite_status");
    await editor.ok("render_animation_preview", { tagName: "walk" });
    await editor.lua(`local other = Sprite(16, 16) return "ok"`);
    expect((await exportFinal(json.approvalId, { tagName: undefined })).json).toMatchObject({ code: "APPROVAL_OF_OTHER_ART", error: expect.stringContaining("another sprite") });
    await editor.ok("select_document", { documentId });
    await editor.ok("save_project", { filePath: path.join(editor.workspace, "walk.aseprite") });
    expect((await exportFinal(json.approvalId)).isError).toBe(false);
    fs.rmSync(path.join(editor.workspace, "final.png"));

    expect((await exportFinal(json.approvalId, { tagName: undefined })).json).toMatchObject({ code: "APPROVAL_OF_OTHER_ART", error: expect.stringContaining("did not see frame(s) 3") });
    expect((await exportFinal(json.approvalId, { direction: "reverse" })).json).toMatchObject({ code: "APPROVAL_OF_OTHER_ART", error: expect.stringContaining("another order") });
    await editor.ok("set_frame_duration", { frameNumber: 2, durationMs: 250 });
    expect((await exportFinal(json.approvalId)).json).toMatchObject({ code: "APPROVAL_STALE" });
    expect(exported()).toBe(false);
  });

  it("takes the X of the window as 'later', and the same request comes back with the comment that was typed", async () => {
    const closed = await ask(() => person.pressX());
    expect(closed.json).toMatchObject({ success: true, decision: "pending", window: "later" });
    expect((await exportFinal(closed.json.approvalId)).json).toMatchObject({ code: "APPROVAL_PENDING" });
    const later = await ask(() => press("later"), { approvalId: closed.json.approvalId });
    expect(later.json).toMatchObject({ approvalId: closed.json.approvalId, decision: "pending", window: "later" });

    const refused = await ask(async () => {
      await person.write("foot");
      await press("reject");
    }, { approvalId: closed.json.approvalId });
    expect(refused.json).toMatchObject({ approvalId: closed.json.approvalId, decision: "rejected", feedback: "foot" });
    expect((await exportFinal(refused.json.approvalId)).json).toMatchObject({ code: "NOT_APPROVED", error: expect.stringContaining("foot") });
    // It was decided once, and asking again does not open another window.
    expect((await editor.call("request_human_approval", { approvalId: closed.json.approvalId })).json.decision).toBe("rejected");
    expect((await editor.ok("list_human_approvals")).approvals).toEqual([expect.objectContaining({ approvalId: closed.json.approvalId, decision: "rejected" })]);
  });

  it("decides nothing with Enter, the space bar, Escape or a click that was already on its way", async () => {
    const { json, text } = await ask(async () => {
      let bounds: Awaited<ReturnType<Person["window"]>> = null;
      while (!(bounds = await person.window())) await sleep(10);
      editor.input(`move ${bounds.x + bounds.width - 80} ${bounds.y + bounds.height - 30}`, "click");
      await sleep(1_200);
      expect(await person.window(), "still open after the early click").not.toBeNull();
      editor.input("key Return", "sleep 0.1", "key space", "sleep 0.1", "key Escape", "sleep 0.1", "key Return");
      await sleep(500);
      expect(await person.window(), "still open after the keys").not.toBeNull();
      await press("changes");
    });
    expect(json.decision).toBe("changes_requested");
  });

  it("goes on after the server and the editor are restarted, and only a press decides", async () => {
    const file = path.join(editor.workspace, "walk.aseprite");
    await editor.ok("save_project", { filePath: file });
    // The person answers while no server is listening.
    const first = await editor.connectClient();
    await editor.waitConnected(first);
    const lost = editor.call("request_human_approval", { summary: "x" }, first).catch(() => null);
    await person.waitWindow();
    await first.close();
    await lost;
    const [pending] = (await editor.ok("list_human_approvals")).approvals;
    expect(pending.decision).toBe("pending");
    await press("approve");
    await sleep(300);
    expect((await editor.call("request_human_approval", { approvalId: pending.approvalId })).json).toMatchObject({ approvalId: pending.approvalId, decision: "approved" });

    // The editor closes with a window open: nobody decided.
    const open = editor.call("request_human_approval", { summary: "y", frameNumber: 3 }).catch(() => null);
    await person.waitWindow();
    editor.aseprite.kill("SIGKILL");
    await open;
    editor.startAseprite();
    await editor.waitConnected();
    await editor.ok("open_sprite", { filePath: file });
    const { approvals } = await editor.ok("list_human_approvals");
    expect(approvals.map((approval: any) => approval.decision)).toEqual(["pending", "approved"]);
    // The file is the same art, so what was approved is still worth.
    expect((await exportFinal(pending.approvalId)).isError).toBe(false);
    expect((await ask(() => press("approve"), { approvalId: approvals[0].approvalId })).json).toMatchObject({ decision: "approved", shown: { frames: "3" } });
  });

  it("shows one request at a time", async () => {
    const other = await editor.connectClient();
    await editor.waitConnected(other);
    const first = editor.call("request_human_approval", { summary: "first", frameNumber: 1 });
    await person.waitWindow();
    const second = editor.call("request_human_approval", { summary: "second", frameNumber: 2 }, other);
    await sleep(800);
    await press("approve");
    expect((await first).json).toMatchObject({ decision: "approved", shown: { frames: "1" } });
    await press("reject");
    expect((await second).json).toMatchObject({ decision: "rejected", shown: { frames: "2" } });
  });
});
