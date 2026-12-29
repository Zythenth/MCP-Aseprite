import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { TestHarness } from "../harness/index.js";
import { whenAsked } from "../harness/person.js";

const PROFILE = {
  format: 1, project: "demo", sharedColors: ["#000000"], factions: { coral: { colors: ["#C2503F"] } }, noPartialAlpha: true,
  directionNames: { E: "right", W: "left" }, eventNames: ["step"], anchorNames: ["foot"],
  types: { unit: { sizes: [[16, 16]], directions: ["E", "W"], actions: { idle: { frames: [1, 4] } } } },
};
const about = { faction: "coral", type: "unit" };
let harness: TestHarness, root: string, profileFile: string;

beforeEach(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "profile-tools-")));
  profileFile = path.join(root, "..", `${path.basename(root)}.json`);
  fs.writeFileSync(profileFile, JSON.stringify(PROFILE));
  fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{type}/{assetId}" } }));
  process.env.ASEPRITE_LIBRARY_ROOT = root;
  process.env.ASEPRITE_PROJECT_PROFILE = profileFile;
  harness = new TestHarness();
  await harness.setup();
  process.env.ASEPRITE_ALLOWED_PATHS = [harness.directory, root].join(path.delimiter);
  await harness.callTool("new_sprite", { width: 16, height: 16 });
  await harness.callTool("draw_rectangle", { x: 3, y: 3, width: 9, height: 10, color: "#C2503F", filled: true });
  await harness.callTool("create_frame", {});
  await harness.callTool("draw_rectangle", { x: 3, y: 4, width: 9, height: 9, color: "#C2503F", filled: true });
  await harness.callTool("create_tag", { name: "idle_right", fromFrame: 1, toFrame: 1 });
  await harness.callTool("create_tag", { name: "idle_left", fromFrame: 2, toFrame: 2 });
});
afterEach(async () => {
  await harness.teardown();
  delete process.env.ASEPRITE_LIBRARY_ROOT;
  delete process.env.ASEPRITE_PROJECT_PROFILE;
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(profileFile, { force: true });
});
const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => JSON.parse(((await harness.callTool(name, args)) as any).content.at(-1).text);

it("tells which pixel of which frame is outside, without changing the sprite", async () => {
  expect(await call("check_project_profile", about)).toMatchObject({ success: true, follows: true, deviations: [] });
  await harness.callTool("set_pixels", { pixels: [{ x: 5, y: 6, color: "#00FF00" }] });
  const { revision } = await call("inspect_animation");
  expect(await call("check_project_profile", about)).toMatchObject({ follows: false, deviations: [{ rule: "color", says: "#00FF00 is not in the colors of the faction. Frame(s) 2. 1 pixel(s), the first at 5,6.", pixels: [{ frame: 2, x: 5, y: 6 }] }] });
  expect((await call("inspect_animation")).revision).toBe(revision);
  expect(await call("check_project_profile", { faction: "coral", showRules: true })).toMatchObject({ project: "demo", factions: { coral: { colors: ["#C2503F"] } } });
});

it("compares the variations of a tile, in the profile and in the check of one frame", async () => {
  fs.writeFileSync(profileFile, JSON.stringify({ format: 1, project: "demo", types: { ground: { tiles: true, frames: [1, 8] } } }));
  await harness.callTool("new_sprite", { width: 16, height: 16 });
  await harness.callTool("draw_rectangle", { x: 0, y: 0, width: 16, height: 16, color: "#38803A", filled: true });
  await harness.callTool("duplicate_frame", { frameNumber: 1 });
  await harness.callTool("draw_rectangle", { x: 5, y: 5, width: 6, height: 6, color: "#8A8A90", filled: true });
  expect(await call("check_project_profile", { type: "ground" })).toMatchObject({ follows: true });
  expect((await call("lint_pixel_art", { frameNumber: 2, besideFrames: [1, 2], includeEvidence: false })).summary).not.toHaveProperty("tile_seam");
  await harness.callTool("duplicate_frame", { frameNumber: 1 });
  await harness.callTool("draw_rectangle", { x: 12, y: 5, width: 4, height: 6, color: "#8A8A90", filled: true });
  await harness.callTool("draw_rectangle", { x: 0, y: 5, width: 2, height: 6, color: "#8A8A90", filled: true });
  expect((await call("check_project_profile", { type: "ground" })).deviations).toEqual([{ rule: "tile_seam", says: expect.stringMatching(/^In 4 pair\(s\) of frames, the right edge .*: 1 and 2, 2 and 1, 2 and 3, 3 and 2\. Frame\(s\) 1-3\.$/) }]);
  const { findings } = await call("lint_pixel_art", { frameNumber: 1, besideFrames: [2, 3], includeEvidence: false });
  expect(findings.filter(({ rule }: any) => rule === "tile_seam").map(({ message }: any) => message)).toEqual(["The right edge does not join the left edge of frame 2.", "The left edge does not join the right edge of frame 2."]);
  expect((await call("lint_pixel_art", { frameNumber: 1, includeEvidence: false })).notEvaluated).toContainEqual({ rule: "tile_seam", reason: "Turned off by the caller." });
});

it("shows the person what is outside the profile, and checks again when the profile changes", async () => {
  await harness.callTool("set_pixels", { pixels: [{ x: 5, y: 6, color: "#00FF00" }] });
  expect((await call("library_submit", { assetId: "crab-idle", ...about })).measured.outsideProfile).toEqual([{ rule: "color", message: "#00FF00 is not in the colors of the faction.", frames: [2], count: 1 }]);
  const [decided, review] = await Promise.all([call("library_request_decision"), whenAsked(harness.bridge.engine, "approved")]);
  expect(review.facts).toContain("Fora do perfil do projeto: cor fora da paleta da facção (quadro 2)");
  expect(decided.decided).toMatchObject([{ decision: "approved" }]);
  expect(await call("library_verify")).toMatchObject({ ok: false, problems: [], outsideProfile: [{ item: "crab-idle v1", state: "approved" }] });
  fs.writeFileSync(profileFile, JSON.stringify({ ...PROFILE, sharedColors: ["#00FF00"] }));
  expect(await call("library_verify")).toMatchObject({ ok: true, outsideProfile: [] });
});

it("uses the names of the project in the atlas, and points to an event that it does not have", async () => {
  const exported = await call("export_engine_assets", { outputDirectory: harness.directory, baseName: "crab", events: [{ frameNumber: 1, name: "bark" }] });
  expect(exported.outsideProfile).toEqual(["'bark' is not an event of the profile: step. Frame(s) 1."]);
  expect(JSON.parse(fs.readFileSync(exported.metadataPath, "utf8")).animations).toMatchObject([{ action: "idle", direction: "E" }, { action: "idle", direction: "W" }]);
});

it("explains a mistake in the profile, and no parameter chooses another file", async () => {
  fs.writeFileSync(profileFile, "{}");
  expect(await call("check_project_profile", about)).toMatchObject({ success: false, error: expect.stringMatching(/project profile has a problem/) });
  const tool = (await harness.client.listTools()).tools.find(({ name }) => name === "check_project_profile")!;
  expect(Object.keys(tool.inputSchema.properties!).filter((name) => /path|file|profile/i.test(name))).toEqual([]);
});

it("sends the art to the project when a person approves it, and only then", async () => {
  fs.writeFileSync(profileFile, JSON.stringify({ ...PROFILE, delivery: { image: "game/{faction}/{assetId}.png", atlas: "game/{faction}/{assetId}.json" } }));
  const sent = harness.file("game/coral/crab-idle.png"), missing = await call("library_submit", { assetId: "crab-idle", type: "unit" });
  expect(missing, "before anybody looks at it").toMatchObject({ success: false, code: "SUBJECT_INCOMPLETE" });
  expect(await call("library_expect", { pieces: [{ assetId: "crab-idle", type: "unit" }] })).toMatchObject({ success: false, code: "SUBJECT_INCOMPLETE" });
  await call("library_submit", { assetId: "crab-idle", ...about, events: [{ frameNumber: 2, name: "step" }] });
  const answer = async (decision: "approved" | "changes_requested") => (await Promise.all([call("library_request_decision"), whenAsked(harness.bridge.engine, decision, "again", "palette")]));
  const [refused, review] = await answer("changes_requested");
  expect(review.facts).toContain('Eventos: "step" (quadro 2)');
  expect([refused.decided[0].projectCopy, fs.existsSync(sent)]).toEqual([undefined, false]);
  await harness.callTool("set_pixels", { pixels: [{ x: 5, y: 6, color: "#000000" }] });
  await call("library_submit", { assetId: "crab-idle", ...about });
  expect((await answer("approved"))[0].decided).toMatchObject([{ officialCopy: "ok", projectCopy: { state: "ok", files: ["game/coral/crab-idle.png", "game/coral/crab-idle.json"] } }]);
  expect(await call("library_verify")).toMatchObject({ ok: true });

  fs.rmSync(sent);
  fs.writeFileSync(harness.file("game/coral/crab-idle (1).json"), "{}");
  expect((await call("library_verify")).problems.map(({ code }: any) => code)).toEqual(["project_missing", "project_clash"]);
  expect((await call("library_repair")).repaired).toContain("project files of crab-idle");
  expect(fs.existsSync(sent)).toBe(true);
  expect(await call("export_png", { outputPath: sent, overwrite: true }), "the project folder is free for the person").toMatchObject({ success: true });
  expect((await call("library_verify")).problems.map(({ code }: any) => code)).toContain("project_altered");
});

it("tells that the project still has what the person took back", async () => {
  fs.writeFileSync(profileFile, JSON.stringify({ ...PROFILE, delivery: { image: "game/{faction}/{assetId}.png", atlas: "game/{faction}/{assetId}.json" } }));
  await call("library_submit", { assetId: "crab-idle", ...about });
  await Promise.all([call("library_request_decision"), whenAsked(harness.bridge.engine, "approved", "")]);
  const no = await call("library_record_feedback", { id: "no", target: "art", verdict: "refused", item: { assetId: "crab-idle", version: 1 }, points: [{ aspect: "light", text: "Too flat." }], quote: "Take it out.", saidAt: new Date().toISOString() });
  expect(no).toMatchObject({ state: "rejected", projectCopy: { state: "not_approved", files: ["game/coral/crab-idle.png", "game/coral/crab-idle.json"] } });
  expect((await call("library_verify")).problems.map(({ code }: any) => code)).toEqual(["official_not_approved", "project_not_approved"]);
  expect(fs.existsSync(harness.file("game/coral/crab-idle.png")), "nothing deletes it by itself").toBe(true);
});

it("files what the person said even when the profile of the project cannot be read, and says so", async () => {
  await call("library_submit", { assetId: "crab-idle", ...about });
  const good = fs.readFileSync(profileFile, "utf8");
  fs.writeFileSync(profileFile, "{ nothing");
  const say = (id: string, verdict: string) => call("library_record_feedback", { id, target: "art", verdict, item: { assetId: "crab-idle", version: 1 }, points: [{ aspect: "light", text: "Too flat." }], quote: "Not like this.", saidAt: new Date().toISOString() });
  expect(await say("nice", "better")).toMatchObject({ success: true, state: "candidate" });
  expect(await say("no", "changes")).toMatchObject({ success: true, state: "changes_requested", projectCopy: { state: "failed", detail: expect.stringMatching(/What they said is filed.*project profile/) } });
  fs.writeFileSync(profileFile, good);
});
