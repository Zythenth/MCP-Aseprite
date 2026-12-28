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
