import fs from "node:fs";
import path from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodePngBufferSync } from "../../src/image/png.js";
import { readLabel } from "../harness/readLabel.js";
import { hasRealEditor, RealEditor } from "./harness/editor.js";

const POST = "#8A6B3CFF", STEEL = "#C0C8D8FF", MARK = "#A93845FF";

/** A crane that its maker finds weak, and somebody else who only gets the pictures. */
describe.skipIf(!hasRealEditor)("a look from outside, in the real editor", () => {
  let editor: RealEditor;
  let client: Client;
  let environment: Record<string, string>;
  let folder: string;

  beforeAll(async () => {
    editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_STEPS: "", ASEPRITE_PAINTING_INTERVAL: "1" } });
    environment = { ASEPRITE_MCP_WORK_DIR: path.join(editor.workspace, "work") };
    client = await editor.connectClient(environment);
    await editor.waitConnected(client);
  });
  afterAll(async () => { await editor?.stop(); });

  async function paint(parts: Array<[color: string, x: number, y: number, width: number, height: number]>): Promise<void> {
    let { authorization } = await editor.ok("observe_painting", {}, client);
    for (const [color, x, y, width, height] of parts) {
      const pixels = Array.from({ length: width * height }, (_, at) => [x + at % width, y + Math.floor(at / width)]);
      const { intervention: { resultId } } = await editor.ok("paint_intervention", { strokes: [{ color, pixels }], authorization, intention: `a part of ${width} by ${height}`, pass: "blocks" }, client);
      ({ authorization } = await editor.ok("observe_painting", { resultId, evaluation: `A block of ${width} by ${height} at ${x},${y}, as it was meant.`, decision: "continue" }, client));
    }
  }
  const saw = (what: string): string => `For ${what}, the post and the bar are seen as flat boxes.`;
  async function review(weak: Record<string, unknown>): Promise<any> {
    const { reviewId, points } = await editor.ok("review_artwork", {}, client);
    return editor.ok("review_artwork", { reviewId, answers: [...points.map(({ id }: any) => ({ point: id, verdict: "right", seen: saw(id) })), { point: "weak-1", at: [20, 6], seen: "The bar is lost in front of a light sky.", ...weak }] }, client);
  }
  const prepare = (): Promise<any> => editor.ok("prepare_art_review", { parts: [[14, 4, 12, 3]], asked: ["A crane that can be told from afar."], folder: path.join(editor.workspace, `look-${Date.now()}`) }, client);

  it("does not go to the person, nor to somebody else, while its maker sees what to fix", async () => {
    await editor.ok("new_sprite", { width: 32, height: 32 }, client);
    await paint([[POST, 6, 4, 8, 8], [POST, 6, 12, 8, 8], [STEEL, 14, 4, 12, 3], [MARK, 24, 26, 4, 4]]);
    expect((await review({ verdict: "fix" })).toFix).toHaveLength(1);
    const refused = await editor.call("request_human_approval", {}, client);
    expect(refused.json).toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("light sky") });
    await paint([[STEEL, 14, 7, 12, 1]]);
    expect((await editor.call("request_human_approval", {}, client)).json, "corrected, and not looked at again").toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("Look at it again") });
  });

  it("gives the pixels of the editor, at real size, and what was painted elsewhere from close", async () => {
    await review({ verdict: "limit", tried: "Darker steel was tried, and was lost on the dark ground." });
    const prepared = await prepare();
    folder = prepared.folder;
    expect(prepared.alsoShown).toContain("outside of 'parts'");
    const files = fs.readdirSync(path.join(folder, "pictures")).filter((name) => name.endsWith(".png")).sort();
    expect(files).toEqual(["1-real-size.png", "2-enlarged.png", "3-grounds.png", "4-shape.png", "5-part-1.png", "6-part-2.png"]);
    const { data, width } = decodePngBufferSync(fs.readFileSync(path.join(folder, "pictures", files[0])));
    const color = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
    const count = (hex: string): number => { const [r, g, b] = color(hex); let found = 0; for (let at = 0; at < width * 48 * 4; at += 4) if (data[at] === r && data[at + 1] === g && data[at + 2] === b) found++; return found; };
    expect([POST, STEEL, MARK].map(count), "one pixel for each one, over three grounds").toEqual([8 * 16 * 3, 12 * 4 * 3, 4 * 4 * 3]);
  });

  it("is written by another program in its order, holds what the maker asks, and is still there after a restart", async () => {
    const pictures = path.join(folder, "pictures"), opened = fs.readdirSync(pictures).filter((name) => name.endsWith(".png")).map((name) => readLabel(fs.readFileSync(path.join(pictures, name)).toString("base64"))!);
    const other = await editor.connectClient(environment);
    await editor.waitConnected(other);
    const step = (name: string, more: object) => editor.ok("record_art_review", { folder, step: name, ...more }, other);
    const first = await step("first_look", {
      reviewer: { role: "other_agent", knew: ["nothing"] }, opened, reading: "A brown post with a pale bar, and a red square on its own.",
      parts: [{ part: "post", region: [6, 4, 8, 16], told: true }, { part: "red square", region: [24, 26, 4, 4], told: false, finding: "finding-1" }],
      aspects: Object.fromEntries(["anatomy", "proportion", "posture", "overlap", "readability", "coherence"].map((aspect) => [aspect, saw(aspect)])),
      findings: [{ aspect: "coherence", severity: "high", picture: "1-real-size.png", region: [24, 26, 4, 4], seen: "A red square floats below the bar and touches nothing.", problem: "Nothing says what it is or what holds it." }],
    });
    expect(first.asked).toEqual([{ item: 1, words: "A crane that can be told from afar." }]);
    const { artist } = await step("asked", { asked: [{ item: 1, met: "partly", finding: "finding-1", seen: "The bar says crane, and the red square is no load." }] });
    expect(artist).toMatchObject([{ defect: "artist-1", at: [20, 6] }]);
    const compared = await step("compare", { artist: [{ defect: "artist-1", result: "missed", severity: "high", seen: "Over the light ground the bar does get lost.", why: "Only the middle ground was looked at with care." }] });
    expect(compared).toMatchObject({ satisfactory: false, missed: [{ defect: "artist-1" }], notMet: ["A crane that can be told from afar."] });
    await step("answer", { answers: [{ finding: "finding-1", verdict: "fix", why: "It is a load, and it needs a rope." }] });
    await other.close();
    const held = async (): Promise<void> => expect((await editor.call("request_human_approval", {}, client)).json, "what the other one found holds it too").toMatchObject({ code: "STILL_TO_FIX", error: expect.stringContaining("floats below") });
    await held();
    await client.close();
    client = await editor.connectClient(environment);
    await editor.waitConnected(client);
    await held();
  });
});
