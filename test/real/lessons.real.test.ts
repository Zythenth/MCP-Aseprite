import fs from "node:fs";
import path from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRealEditor, hasScreen, RealEditor } from "./harness/editor.js";
import { Person } from "./harness/person.js";

const PIN = "#7A5230FF", STEEL = "#C0C8D8FF", SHELL = "#4C74B4FF";

/** A refused claw, and the drawings that come after it, painted in steps as a user would see them. */
describe.skipIf(!hasRealEditor)("lessons of refused art, in the real editor", () => {
  let editor: RealEditor;
  let client: Client;
  let root: string;
  let environment: Record<string, string>;

  beforeAll(async () => {
    editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_STEPS: "", ASEPRITE_PAINTING_INTERVAL: "1" } });
    root = path.join(editor.workspace, "library");
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" } }));
    environment = { ASEPRITE_LIBRARY_ROOT: root, ASEPRITE_MCP_WORK_DIR: path.join(editor.workspace, "work") };
    client = await editor.connectClient(environment);
    await editor.waitConnected(client);
  });
  afterAll(async () => { await editor?.stop(); });

  /** Observes, paints and evaluates each part, and gives back what was asked about each result. */
  async function paint(parts: Array<[pass: string, color: string, x: number, y: number, width: number, height: number, decision?: "correct"]>): Promise<string[]> {
    const asked: string[] = [];
    let { authorization } = await editor.ok("observe_painting", {}, client);
    for (const [pass, color, x, y, width, height, decision = "continue"] of parts) {
      const pixels = Array.from({ length: width * height }, (_, at) => [x + at % width, y + Math.floor(at / width)]);
      const { json, isError } = await editor.call("paint_intervention", { strokes: [{ color, pixels }], authorization, intention: `one part, ${width} by ${height}`, pass }, client);
      expect(isError, JSON.stringify(json)).toBe(false);
      if (json.question) asked.push(json.question);
      ({ authorization } = await editor.ok("observe_painting", { resultId: json.intervention.resultId, evaluation: `A block of ${width} by ${height} at ${x},${y}, as it was meant.`, decision }, client));
    }
    return asked;
  }

  it("files what was refused, and where, from the open sprite", async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 }, client);
    await paint([["blocks", SHELL, 10, 8, 8, 8], ["blocks", SHELL, 10, 16, 8, 8], ["blocks", STEEL, 2, 16, 8, 3]]);
    await editor.ok("library_record_feedback", { id: "claw", target: "art", points: [{ aspect: "anatomy", text: "Show how it moves." }], quote: "The claw does not convince me.", saidAt: "2026-01-02T10:00:00Z", type: "unit", entity: "crab" }, client);
    await editor.ok("library_record_lesson", {
      id: "claw-joint", from: ["claw"], aspects: ["anatomy", "contact"], traits: ["joint", "grip"], type: "unit", entity: "crab", diagnosis: "The blade leaves the body without a joint.",
      principle: "What acts has to show how it acts.", lookFor: "Where does the force come from, and where does it bend?", picture: { region: [2, 16, 8, 3] },
    }, client);
    await paint([["details", PIN, 8, 15, 3, 5]]);
    const { json, images } = await editor.call("library_record_correction", { lesson: "claw-joint", change: "A wrist between the blade and the body.", picture: { region: [2, 15, 9, 5] } }, client);
    expect(json).toMatchObject({ correction: 1, now: "not approved: it waits for the person" });
    expect(images).toHaveLength(1);
    expect((await editor.ok("library_verify", {}, client)).problems).toEqual([]);
  });

  it("asks about it while another kind of drawing is painted and when it is reviewed, also after a restart", async () => {
    const { lessons } = await editor.ok("library_query", { type: "structure", entity: "crane", traits: ["joint"] }, client);
    expect(lessons.map(({ id, why }: any) => [id, why])).toEqual([["claw-joint", "shares joint"]]);
    await editor.ok("new_sprite", { width: 32, height: 32 }, client);
    const asked = await paint([["blocks", PIN, 4, 4, 6, 10], ["blocks", PIN, 4, 14, 6, 10], ["blocks", PIN, 10, 4, 16, 4]]);
    expect(asked, "once, and the painting went on").toHaveLength(1);
    expect(asked[0]).toContain("The claw does not convince me.");
    await client.close();
    client = await editor.connectClient(environment);
    await editor.waitConnected(client);
    const { points } = await editor.ok("review_artwork", {}, client);
    expect(points.at(-1)).toMatchObject({ id: "lesson-1", lesson: "claw-joint" });
  });

  it("leaves a drawing with nothing in common alone", async () => {
    const { lessons, otherLessons } = await editor.ok("library_query", { type: "other", entity: "bush" }, client);
    expect([lessons, otherLessons]).toEqual([undefined, expect.stringMatching(/^1, about: grip, joint/)]);
    await editor.ok("new_sprite", { width: 32, height: 32 }, client);
    const asked = await paint([["blocks", "#3C8A4BFF", 8, 8, 8, 8], ["blocks", "#3C8A4BFF", 16, 8, 8, 8], ["blocks", "#3C8A4BFF", 8, 16, 16, 4]]);
    expect(asked).toEqual([]);
    const review = await editor.ok("review_artwork", {}, client);
    expect([review.points.some(({ id }: any) => id.startsWith("lesson")), review.lessons]).toEqual([false, undefined]);
  });

  it("asks about a corrected part against the whole drawing, whatever it is of", async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 }, client);
    const wall = "#8A6B3CFF", asked = await paint([["blocks", wall, 6, 14, 10, 6], ["blocks", wall, 16, 14, 10, 6], ["blocks", wall, 6, 20, 10, 6], ["blocks", wall, 16, 20, 10, 6, "correct"], ["details", PIN, 20, 8, 3, 6], ["details", PIN, 20, 6, 3, 2]]);
    expect(asked, "only of the part that corrects").toEqual([expect.stringMatching(/^This changes one part of a drawing\. Look now at the whole picture.*right size.*right place/)]);
    const { points, questions } = await editor.ok("review_artwork", {}, client);
    expect([points.some(({ id }: any) => id === "proportion-1"), questions.proportion]).toEqual([true, expect.stringContaining("not at one part")]);
  });

  it("puts in force what they approved in a chat, and shows its look before another kind of drawing", async () => {
    const file = path.join(root, "library.json"), saved = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(saved), chatApprovals: true }));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    await editor.ok("new_sprite", { width: 32, height: 32 }, client);
    await paint([["blocks", SHELL, 10, 8, 8, 8], ["details", PIN, 12, 10, 3, 3]]);
    await editor.ok("library_submit", { assetId: "beetle-base", type: "unit", entity: "beetle" }, client);
    const said = { target: "art", points: [{ aspect: "light", text: "One light, from the left." }], type: "unit", entity: "beetle", item: { assetId: "beetle-base", version: 1 }, saidIn: "message 6" };
    expect(await editor.ok("library_record_feedback", { ...said, id: "beetle-yes", verdict: "approved", quote: "I approve the beetle.", saidAt: new Date().toISOString() }, client)).toMatchObject({ state: "approved_in_chat", officialCopy: "ok" });
    const { originals, otherKinds, aboutOtherKinds } = await editor.ok("library_query", { type: "structure", entity: "tower" }, client);
    expect([originals, otherKinds[0].quoted]).toEqual([["1. beetle-base v1, another kind of drawing: its look, not its shape, 32x32, 1 frame(s)"], "I approve the beetle."]);
    expect(aboutOtherKinds).toContain("never their anatomy");
    // The official file is the very document that they approved, and the editor opens it.
    await editor.ok("open_sprite", { filePath: path.join(root, "art/unit/beetle/beetle-base/beetle-base.aseprite") }, client);
    expect(await editor.ok("library_verify", {}, client)).toMatchObject({ problems: [] });
    expect(await editor.ok("library_record_feedback", { ...said, id: "beetle-no", verdict: "changes", quote: "The leg is loose.", saidAt: new Date().toISOString() }, client)).toMatchObject({ state: "changes_requested" });
    expect((await editor.ok("library_query", { type: "structure", entity: "tower" }, client)).originals).toEqual([]);
    fs.writeFileSync(file, saved);
    fs.utimesSync(file, new Date(), new Date(Date.now() + 10_000));
  });

  it.skipIf(!hasScreen)("shows the correction beside what was refused, and only the press of a person makes it an example", async () => {
    const [{ json }] = await Promise.all([editor.call("library_request_decision", { lessonId: "claw-joint" }, client), new Person(editor).press(1, 2)]);
    expect(json).toMatchObject({ decided: [{ item: "claw-joint, correction 1", decision: "approved" }] });
    const { lessons, originals } = await editor.ok("library_query", { entity: "crab" }, client);
    expect([lessons[0].correction, originals]).toEqual([expect.stringMatching(/^good example: the person pressed Approve/), []]);
  });
});
