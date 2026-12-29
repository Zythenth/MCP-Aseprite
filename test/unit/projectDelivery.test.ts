import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readPositions, writePositions } from "../../src/export/anchors.js";
import { atlasProblems } from "../../src/export/atlas.js";
import { decodePngBufferSync } from "../../src/image/png.js";
import { PROJECT_COPY_RECORD, ProjectDelivery } from "../../src/library/delivery.js";
import { ArtLibrary } from "../../src/library/library.js";
import { profileSchema } from "../../src/project-profile/profile.js";
import { emptyAseprite, flatFrame, swapFile } from "../harness/libraryArt.js";

const PLACES = { image: "art/{faction}/{assetId}.png", atlas: "art/{faction}/{assetId}.json", source: "source/{assetId}.aseprite" };
const crab = { assetId: "crab-walk", subject: { faction: "coral", type: "unit", entity: "crab" } };
let folder: string, game: string, library: ArtLibrary;

beforeEach(() => {
  folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "delivery-")));
  game = path.join(folder, "game");
  for (const name of ["game", "library"]) fs.mkdirSync(path.join(folder, name));
  fs.writeFileSync(path.join(folder, "library/library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{entity}/{assetId}" } }));
  library = new ArtLibrary(path.join(folder, "library"));
});
afterEach(() => { fs.rmSync(folder, { recursive: true, force: true }); });

const sender = (change: object = {}): ProjectDelivery => new ProjectDelivery(library, profileSchema.parse({ format: 1, project: "demo", delivery: PLACES, ...change }) as any, game, [folder]);
const item = () => library.findItem(library.scan(), crab.assetId)!;
const state = (delivery = sender()): string => delivery.inspect(item()).state;
const sha = (file: string): string => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sent = (name: string): string => path.join(game, name);
async function make(shade: number, { decision = "approved" as "approved" | "rejected" | null, trial = false, more = {} } = {}): Promise<number> {
  const { version, card, candidateHash } = await library.submit({
    ...crab, trial, frames: [flatFrame(8, 6, [shade, 40, 60, 255]), flatFrame(8, 6, [shade, 90, 60, 255])], durationsMs: [100, 150], tags: [{ name: "walk_E", from: 1, to: 2, direction: "forward", repeats: 0 }],
    artFile: { extension: "aseprite", bytes: emptyAseprite(8, 6, 2, shade) }, markers: { anchors: [{ name: "foot", positions: "1:3,5 2:4,5" }], events: [{ name: "step", frameNumber: 2 }] }, ...more,
  });
  if (decision) await library.recordPersonDecision((more as Partial<typeof crab>).assetId ?? crab.assetId, version, { decision, reason: decision === "approved" ? null : { category: "palette", text: "dark" }, shown: { tags: [], frames: 2, scale: 4 }, artHash: card!.artHash, candidateHash: candidateHash! }, trial);
  return version;
}

it("sends what was approved in a chat only where the owner lets it count, and the atlas says so", async () => {
  await make(1, { decision: null });
  const said = { id: "yes", target: "art" as const, verdict: "approved" as const, saidIn: "message 4", item: { assetId: crab.assetId, version: 1 }, points: [{ aspect: "light" as const, text: "Large planes." }], quote: "I approve the crab.", saidAt: new Date().toISOString() };
  await library.addFeedback(said);
  await expect(sender().deliver(crab.assetId)).rejects.toMatchObject({ code: "NOT_APPROVED" });
  const file = path.join(folder, "library/library.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), chatApprovals: true }));
  library = new ArtLibrary(path.join(folder, "library"));
  expect((await sender().deliver(crab.assetId)).state).toBe("ok");
  expect(JSON.parse(fs.readFileSync(sent("art/coral/crab-walk.json"), "utf8"))).toMatchObject({ delivery: "final", humanApproval: { approvalId: "crab-walk v1, reported from a chat", decidedAt: item().current!.approval!.at } });
});

it("says that the project still has a piece that they no longer approve, and does not delete it", async () => {
  await make(1);
  await sender().deliver(crab.assetId);
  const say = (id: string, version: number) => library.addFeedback({ id, target: "art", verdict: "changes", item: { assetId: crab.assetId, version }, points: [{ aspect: "light", text: "Too flat." }], quote: "Now I see that it is flat.", saidAt: new Date().toISOString() });
  await say("no", 1);
  expect(sender().inspect(item())).toMatchObject({ state: "not_approved", files: ["art/coral/crab-walk.png", "art/coral/crab-walk.json", "source/crab-walk.aseprite"], detail: expect.stringContaining("tell the person") });
  expect(fs.existsSync(sent("art/coral/crab-walk.png"))).toBe(true);
  // With a file of the library that broke, nobody took anything back.
  const other = { ...crab, assetId: "crab-hit" };
  await make(7, { more: other });
  await sender().deliver(other.assetId);
  const hit = () => library.findItem(library.scan(), other.assetId)!, candidate = path.join(library.root, hit().versions[0].folder, "candidate.json"), kept = fs.readFileSync(candidate, "utf8");
  swapFile(candidate, `${kept}\n`);
  expect(sender().inspect(hit())).toMatchObject({ state: "failed", detail: expect.stringMatching(/did not take it back, so leave it there/) });
  swapFile(candidate, kept);
  await make(8, { more: other, decision: null });
  swapFile(candidate, "{ nothing");
  expect(sender().inspect(hit()), "it does not say what it cannot know").toMatchObject({ state: "failed", detail: expect.stringMatching(/nothing here tells whether they took it back/) });
  swapFile(candidate, kept);
  for (const name of ["art/coral/crab-walk.png", "art/coral/crab-walk.json", "source/crab-walk.aseprite"]) fs.rmSync(sent(name));
  expect(state(), "somebody took it away").toBe("none");
  await make(2);
  expect((await sender().deliver(crab.assetId)).state).toBe("ok");
});

it("sends exactly what was approved, with the atlas that a game reads", async () => {
  await make(1);
  expect(state()).toBe("missing");
  expect(await sender().deliver(crab.assetId)).toEqual({ state: "ok", files: ["art/coral/crab-walk.png", "art/coral/crab-walk.json", "source/crab-walk.aseprite"] });
  const { sheet, art, artHash } = item().current!.card!;
  expect([sha(sent("art/coral/crab-walk.png")), sha(sent("source/crab-walk.aseprite"))]).toEqual([sheet.sha256, art.sha256]);
  const atlas = JSON.parse(fs.readFileSync(sent("art/coral/crab-walk.json"), "utf8"));
  expect(atlasProblems(atlas, decodePngBufferSync(fs.readFileSync(sent("art/coral/crab-walk.png"))))).toEqual([]);
  expect(atlas).toMatchObject({
    id: "crab-walk", delivery: "final", humanApproval: { approvalId: "crab-walk v1", contentHash: artHash }, image: { file: "crab-walk.png" },
    frames: [{ x: 0, durationMs: 100, anchors: { foot: { x: 3, y: 5 } }, events: [] }, { x: 8, durationMs: 150, anchors: { foot: { x: 4, y: 5 } }, events: [{ name: "step" }] }],
    animations: [{ action: "walk", direction: "E", loop: true, frames: [0, 1] }],
  });
  const times = () => fs.statSync(sent("art/coral/crab-walk.png")).mtimeMs, before = times();
  await sender().deliver(crab.assetId);
  expect(times(), "nothing is written again").toBe(before);
});

it("sends nothing without a valid decision about those files", async () => {
  const nothing = async (why: RegExp): Promise<void> => { await expect(sender().deliver(crab.assetId)).rejects.toThrow(why); expect(fs.readdirSync(game)).toEqual([]); };
  await nothing(/No version/);
  await make(1, { decision: null });
  await nothing(/No version/);
  await make(2, { decision: "rejected" });
  await nothing(/No version/);
  await make(3, { trial: true });
  await nothing(/No version/);
  await make(4);
  const { folder: version, card } = item().current!, files = path.join(library.root, version), sheet = path.join(files, card!.sheet.file), good = fs.readFileSync(sheet);
  swapFile(sheet, Buffer.concat([good, Buffer.from("x")]));
  await nothing(/was changed/);
  swapFile(sheet, good);
  // The decision was about another card.
  const candidate = path.join(files, "candidate.json");
  swapFile(candidate, fs.readFileSync(candidate, "utf8").replace('"1:3,5 2:4,5"', '"1:0,0"'));
  await nothing(/No version/);
});

it("replaces what it had sent, and never what somebody else wrote", async () => {
  await make(1);
  await sender().deliver(crab.assetId);
  await make(2);
  expect(state()).toBe("outdated");
  expect((await sender().deliver(crab.assetId)).state).toBe("ok");
  expect(sha(sent("art/coral/crab-walk.png"))).toBe(item().current!.card!.sheet.sha256);
  // Other names for the directions change the atlas, and the old one is still known.
  const renamed = sender({ directionNames: { E: "right" } });
  expect(state(renamed)).toBe("outdated");
  expect((await renamed.deliver(crab.assetId)).state).toBe("ok");

  fs.writeFileSync(sent("art/coral/crab-walk.png"), "painted by a person");
  await make(3);
  expect(await sender().deliver(crab.assetId)).toMatchObject({ state: "altered", detail: expect.stringMatching(/not touched/) });
  expect(fs.readFileSync(sent("art/coral/crab-walk.png"), "utf8")).toBe("painted by a person");
});

it("says which piece a path belongs to when two names become the same file", async () => {
  const delivery = sender({ delivery: { image: "art/{entity}-{assetId}.png", atlas: "art/{entity}-{assetId}.json" } });
  for (const [entity, assetId, shade] of [["big", "crab-walk", 1], ["big-crab", "walk", 2]] as const) await make(shade, { more: { assetId, subject: { ...crab.subject, entity } } });
  await delivery.deliver("crab-walk");
  const before = sha(sent("art/big-crab-walk.png"));
  expect(await delivery.deliver("walk")).toMatchObject({ state: "altered", detail: expect.stringMatching(/also the project file of 'crab-walk'/) });
  expect(sha(sent("art/big-crab-walk.png"))).toBe(before);
});

it("goes on after a cut between the files", async () => {
  await make(1);
  await sender().deliver(crab.assetId);
  const old = fs.readFileSync(sent("art/coral/crab-walk.json"));
  await make(2);
  await sender().deliver(crab.assetId);
  // The image arrived, the atlas did not, and the source was never written.
  fs.writeFileSync(sent("art/coral/crab-walk.json"), old);
  fs.rmSync(sent("source/crab-walk.aseprite"));
  expect(state()).toBe("outdated");
  expect((await sender().deliver(crab.assetId)).state).toBe("ok");
});

it("warns of the copies that a program that syncs folders leaves, and not of other pieces", async () => {
  await make(1);
  await sender().deliver(crab.assetId);
  for (const name of ["crab-walk (1).png", "crab-walk (cópia em conflito 2030-01-01).json", "crab-walk-DESKTOP-1A2B3C.png", "crab-walk-2.png", "crab-walk_big.png"]) fs.writeFileSync(sent(`art/coral/${name}`), "x");
  expect(sender().inspect(item())).toMatchObject({ state: "ok", clashes: ["art/coral/crab-walk (1).png", "art/coral/crab-walk-DESKTOP-1A2B3C.png", "art/coral/crab-walk (cópia em conflito 2030-01-01).json"] });
  fs.writeFileSync(path.join(library.root, item().folder, "crab-walk (1).png"), "x");
  expect((await library.verify()).problems).toMatchObject([{ code: "clashing_copy" }]);
});

it("says what a path needs, and refuses one that leaves the project", async () => {
  expect(() => sender().plan("a", { type: "unit" })).toThrow(/needs: faction/);
  for (const image of ["../{assetId}.png", "/{assetId}.png", "art/{assetId}.gif", "art/all.png", "art/{owner}/{assetId}.png"]) expect(profileSchema.safeParse({ format: 1, project: "a", delivery: { image, atlas: "{assetId}.json" } }).success, image).toBe(false);
  await make(1);
  fs.symlinkSync(os.tmpdir(), path.join(game, "art"), "junction");
  await expect(sender().deliver(crab.assetId)).rejects.toThrow(/outside allowed roots/);
});

it("takes new anchors for a new version of the same art, and keeps them short", async () => {
  await make(1);
  await expect(make(1)).rejects.toThrow(/same art/);
  expect(await make(1, { more: { markers: { anchors: [{ name: "foot", positions: "1:1,1" }], events: [] } } })).toBe(2);
  await expect(make(5, { more: { markers: { anchors: [], events: [{ name: "step", frameNumber: 3 }] } } })).rejects.toThrow(/on frame 3/);
  const places = [null, { x: 1, y: -2 }, { x: 1, y: -2 }, null, { x: 0, y: 0 }];
  expect(writePositions(places)).toBe("2:1,-2 4:none 5:0,0");
  expect(readPositions(writePositions(places), 5)).toEqual(places);
  expect(fs.existsSync(path.join(library.root, item().folder, PROJECT_COPY_RECORD)), "nothing was sent").toBe(false);
});
