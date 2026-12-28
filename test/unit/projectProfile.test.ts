import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { ImageBuffer } from "../../src/image/png.js";
import { checkAgainstProfile, describeDeviation, type PieceToCheck } from "../../src/project-profile/check.js";
import { loadProfile, profileSchema, readTagName, type ProjectProfile } from "../../src/project-profile/profile.js";

const example = (change: (value: any) => void = () => undefined): ProjectProfile => {
  const value = JSON.parse(fs.readFileSync("examples/project-profile.json", "utf8"));
  change(value);
  return profileSchema.parse(value);
};
const EIGHT = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
function image(width: number, height: number, color: string, spots: Record<string, [number, number, number, number]> = {}): ImageBuffer {
  const data = new Uint8Array(width * height * 4), [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
  for (let at = 0; at < data.length; at += 4) data.set([red, green, blue, 255], at);
  for (const [place, rgba] of Object.entries(spots)) { const [x, y] = place.split(",").map(Number); data.set(rgba, (y * width + x) * 4); }
  return { width, height, data };
}
/** A walk that follows the example, in every direction. */
function walk(faction: string, color: string, frames = 4): PieceToCheck {
  const total = frames * 8;
  return {
    assetId: `crab-walk`, subject: { faction, type: "unit", category: "ground", animation: "walk" }, width: 32, height: 32,
    frames: Array.from({ length: total }, () => image(32, 32, color)),
    tags: EIGHT.map((direction, index) => ({ name: `walk_${direction}`, from: index * frames + 1, to: (index + 1) * frames, loops: true })),
    anchors: [{ name: "foot", positions: Array(total).fill({ x: 1, y: 1 }) }],
    events: EIGHT.map((_, index) => ({ name: "step", frameNumber: index * frames + 2 })),
  };
}
const check = (piece: PieceToCheck, profile = example()): string[] => checkAgainstProfile(profile, piece).map(({ rule, frames }) => `${rule}${frames ? ` ${frames.join(",")}` : ""}`);

it("finds nothing to say about pieces of the three factions that follow the profile", () => {
  for (const [faction, color] of [["coral", "#EF7D57"], ["moss", "#38B764"], ["kelp", "#41A6F6"]]) expect(check(walk(faction, color)), faction).toEqual([]);
  expect(check({ subject: { faction: "moss", type: "structure", category: "ground" }, width: 64, height: 64, frames: [image(64, 64, "#1A1C2C")], tags: [] })).toEqual([]);
});

it("points to each pixel of a color that is not of the faction, or that is partly transparent", () => {
  const piece = walk("coral", "#EF7D57");
  piece.frames = piece.frames.map((frame, index) => index === 9 ? image(32, 32, "#EF7D57", { "3,7": [0x38, 0xB7, 0x64, 255], "4,7": [0x38, 0xB7, 0x64, 255], "5,8": [0xEF, 0x7D, 0x57, 128], "6,8": [1, 2, 3, 0] }) : frame);
  const deviations = checkAgainstProfile(example(), piece);
  expect(deviations).toEqual([
    { rule: "color", message: "#38B764 is not in the colors of the faction.", count: 2, frames: [10], pixels: [{ frame: 10, x: 3, y: 7, color: "#38B764" }, { frame: 10, x: 4, y: 7, color: "#38B764" }] },
    { rule: "partial_alpha", message: "These pixels are partly transparent.", count: 1, frames: [10], pixels: [{ frame: 10, x: 5, y: 8, color: "#EF7D5780" }] },
  ]);
  expect(describeDeviation(deviations[0])).toBe("#38B764 is not in the colors of the faction. Frame(s) 10. 2 pixel(s), the first at 3,7.");
});

it("points to every other difference, with its frames", () => {
  const wrong = (change: (piece: any) => void): string[] => { const piece = walk("coral", "#EF7D57"); change(piece); return check(piece); };
  expect(wrong((piece) => { piece.assetId = "Crab"; })).toEqual(["asset_id"]);
  expect(wrong((piece) => { piece.subject.faction = "lava"; piece.subject.category = undefined; })).toEqual(["faction", "category"]);
  expect(wrong((piece) => { piece.subject.type = "constructor"; })).toEqual(["type"]);
  expect(wrong((piece) => { piece.width = 40; })).toEqual(["size"]);
  expect(wrong((piece) => { piece.tags.pop(); })).toEqual(["direction"]);
  expect(wrong((piece) => { piece.tags[0].to = 3; })).toEqual(["frame_count 1,2,3"]);
  expect(wrong((piece) => { piece.tags[1].loops = false; })).toEqual(["loop 5,6,7,8"]);
  expect(wrong((piece) => { piece.tags[7].name = "walk-NW"; })).toEqual(["tag_name 29,30,31,32", "direction"]);
  expect(wrong((piece) => { piece.tags.forEach((tag: any) => { tag.name = tag.name.replace("walk", "swim"); }); piece.tags.length = 1; })).toEqual(["action 1,2,3,4", "action"]);
  expect(wrong((piece) => { piece.anchors[0].positions[4] = null; piece.anchors.push({ name: "tail", positions: [] }); })).toEqual(["anchor 5", "anchor"]);
  expect(wrong((piece) => { piece.events[0].name = "bark"; })).toEqual(["event 2", "event 1,2,3,4"]);
  expect(wrong((piece) => { delete piece.anchors; delete piece.events; }), "what is not known is not accused").toEqual([]);
});

it("serves another project with other names, and with fewer rules, by the same code", () => {
  const other = profileSchema.parse({ format: 1, project: "yard", tagName: "{action}-{direction}-loop", directionNames: { N: "back", S: "front", E: "right", W: "left" }, types: { robot: { directions: ["N", "S"], actions: { roll: { frames: [2, 2] } } } } });
  expect(readTagName(other, "roll-back-loop")).toEqual({ action: "roll", direction: "N" });
  expect(readTagName(other, "roll-N-loop")).toBeNull();
  const piece: PieceToCheck = { subject: { type: "robot" }, width: 10, height: 10, frames: Array(4).fill(image(10, 10, "#123456")), tags: [{ name: "roll-back-loop", from: 1, to: 2, loops: true }, { name: "roll-front-loop", from: 3, to: 4, loops: false }] };
  expect(check(piece, other)).toEqual([]);
  expect(check({ ...piece, tags: piece.tags.slice(1) }, other)).toEqual(["direction"]);
  expect(check({ ...piece, subject: {} }, profileSchema.parse({ format: 1, project: "free" }))).toEqual([]);
  expect(readTagName(example(), "walk_NE")).toEqual({ action: "walk", direction: "NE" });
});

let folder: string;
beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), "profile-")); });
afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }); });

it("is read from the environment alone, and explains a mistake in the file", () => {
  const file = path.join(folder, "profile.json");
  expect(loadProfile("")).toBeNull();
  expect(() => loadProfile("profile.json")).toThrow(/absolute/);
  expect(() => loadProfile(file)).toThrow(/cannot be read/);
  const mistake = (value: unknown): string => { fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); try { loadProfile(file); return "fine"; } catch (error: any) { return error.message; } };
  expect(mistake("{")).toMatch(/not valid JSON/);
  expect(mistake({ format: 1, project: "a", factions: { red: { colors: ["red"] } } })).toMatch(/factions\.red\.colors\.0: Write the color as #RRGGBB/);
  expect(mistake({ format: 1, project: "a", anchorNames: ["foot"], types: { unit: { anchors: ["feet"] } } })).toMatch(/'feet' is not in anchorNames/);
  expect(mistake({ format: 1, project: "a", types: { unit: { actions: { walk: { frames: [8, 4] } } } } })).toMatch(/smallest/);
  expect(mistake({ format: 1, project: "a", directionNames: { N: "s" } })).toMatch(/same name/);
  expect(mistake({ format: 1, project: "a", colours: [] })).toMatch(/colours/);
  expect(mistake(JSON.parse(fs.readFileSync("examples/project-profile.json", "utf8")))).toBe("fine");
});
