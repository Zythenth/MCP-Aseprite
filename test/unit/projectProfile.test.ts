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

it("lets one type have half transparent pixels, and counts the frames of a whole sprite", () => {
  const soft = image(16, 16, "#EF7D57", { "5,8": [0xEF, 0x7D, 0x57, 128] }), piece = (type: string, frames = [soft]): PieceToCheck => ({ subject: { faction: "coral", type, category: "ground" }, width: 64, height: 64, frames, tags: type === "effect" ? [{ name: "bubble", from: 1, to: 3, loops: false }] : [] });
  expect(check(piece("effect", [soft, soft, soft]))).toEqual([]);
  expect(check(piece("structure"))).toEqual(["partial_alpha 1"]);
  expect(check(piece("structure"), example((value) => { value.noPartialAlpha = false; value.types.structure.noPartialAlpha = true; }))).toEqual(["partial_alpha 1"]);
  const states = (count: number): string[] => checkAgainstProfile(example(), piece("structure", Array(count).fill(image(64, 64, "#EF7D57")))).map(({ message }) => message);
  expect([states(1), states(5)]).toEqual([[], []]);
  expect(states(6)).toEqual(["The sprite has 6 frame(s), and the profile asks for 1 to 5."]);
});

it("has actions that are the same from every side beside the ones with directions", () => {
  const piece = (name: string, frames = 4): PieceToCheck => {
    const base = walk("coral", "#EF7D57");
    return { ...base, frames: [...base.frames, ...Array(frames).fill(base.frames[0])], tags: [...base.tags, { name, from: 33, to: 32 + frames, loops: false }], anchors: [{ name: "foot", positions: Array(32 + frames).fill({ x: 1, y: 1 }) }] };
  };
  const says = (which: PieceToCheck, profile = example()): string[] => checkAgainstProfile(profile, which).map(describeDeviation);
  expect(says(piece("burrow"))).toEqual([]);
  expect(says(piece("burrow", 2))).toEqual(["The tag 'burrow' has 2 frame(s), and the profile asks for 4 to 12. Frame(s) 33-34."]);
  expect(says(piece("burrow_N"))).toEqual(["The action 'burrow' has no directions, so its tag is 'burrow' and not 'burrow_N'. Frame(s) 33-36."]);
  expect(says(piece("attack", 6)).slice(0, 1), "this one has directions").toEqual(["The tag 'attack' does not follow {action}_{direction}. Frame(s) 33-38."]);

  // The other way around: only one action of the type has directions, and fewer than the eight.
  const turret = profileSchema.parse({ format: 1, project: "yard", types: { turret: { actions: { aim: { frames: [1, 1], directions: ["E", "W"] }, build: { frames: [1, 3] } } } } });
  const tags = (...names: string[]): PieceToCheck => ({ subject: { type: "turret" }, width: 8, height: 8, frames: names.map(() => image(8, 8, "#123456")), tags: names.map((name, index) => ({ name, from: index + 1, to: index + 1, loops: true })) });
  expect(says(tags("aim_E", "aim_W", "build"), turret)).toEqual([]);
  expect(says(tags("aim_E", "build"), turret)).toEqual(["The action 'aim' has no tag for W."]);
  expect(says(tags("aim_E", "aim_W", "aim_N"), turret)).toEqual(["The tag 'aim_N' is of a direction that this action does not have. Frame(s) 3."]);
});

it("compares every tile with itself and with the ones that may stay beside it", () => {
  const ground = (paint: (x: number, y: number) => string | null = () => null): ImageBuffer => {
    const tile = image(32, 32, "#38B764");
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const color = paint(x, y) ?? ((x * 7 + y * 13) % 11 < 2 ? "#257179" : "#38B764");
      tile.data.set([1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16)), (y * 32 + x) * 4);
    }
    return tile;
  };
  const inside = (left: number, top: number, size: number) => (x: number, y: number): boolean => x >= left && x < left + size && y >= top && y < top + size;
  const pebble = ground((x, y) => inside(12, 10, 6)(x, y) ? "#A7F070" : null), pond = ground((x, y) => inside(6, 14, 12)(x, y) ? "#1A1C2C" : null);
  const piece = (...frames: ImageBuffer[]): PieceToCheck => ({ subject: { faction: "moss", type: "ground", category: "ground" }, width: 32, height: 32, frames, tags: [] });
  const says = (...frames: ImageBuffer[]): string[] => checkAgainstProfile(example(), piece(...frames)).map(describeDeviation);
  expect(says(ground(), pebble, pond)).toEqual([]);
  // This one joins itself: only beside the others does the pond on its sides show cut.
  const banks = ground((x, y) => (x < 6 || x > 25) && y > 5 && y < 26 ? "#1A1C2C" : null);
  expect(says(banks)).toEqual([]);
  expect(says(ground(), pebble, banks)).toEqual([
    "In 4 pair(s) of frames, the right edge of the first does not join the left edge of the second: 1 and 3, 2 and 3, 3 and 1, 3 and 2. Frame(s) 1-3.",
  ]);
  expect(says(ground(), ground((_, y) => y > 25 ? "#1A1C2C" : null)), "a bank along one side ends where the next tile starts").toEqual([
    "In 2 pair(s) of frames, the right edge of the first does not join the left edge of the second: 1 and 2, 2 and 1. Frame(s) 1-2.",
  ]);
  expect(says(image(2, 2, "#38B764"))).toEqual(["A tile has at least 8x8 pixels to be compared."]);
  const started = Date.now();
  says(...Array.from({ length: 64 }, (_, index) => ground((x, y) => inside(8 + index % 8, 8 + (index >> 3), 5)(x, y) ? "#A7F070" : null)));
  expect(Date.now() - started).toBeLessThan(4000);
});
