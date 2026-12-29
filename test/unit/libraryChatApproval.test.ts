import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Subject } from "../../src/library/cards.js";
import { listWaiting, reviewVersion } from "../../src/library/decisions.js";
import { ArtLessons } from "../../src/library/lessons.js";
import { ArtLibrary, type NewFeedback } from "../../src/library/library.js";
import { loadLibraryConfig } from "../../src/library/libraryConfig.js";
import { ArtProduction } from "../../src/library/production.js";
import { LibraryQuery, type Topic } from "../../src/library/query.js";
import { emptyAseprite, flatFrame, swapFile } from "../harness/libraryArt.js";

describe("a version that the person decides in a chat", () => {
  let root: string, library: ArtLibrary, clock = Date.UTC(2026, 0, 1), shade = 0;
  const now = () => new Date(clock += 1000);
  const open = (more: object = {}): void => {
    fs.writeFileSync(path.join(root, "library.json"), JSON.stringify({ format: 1, project: "demo", paths: { items: "art/{type}/{entity}/{assetId}" }, chatApprovals: true, ...more }));
    library = new ArtLibrary(root, loadLibraryConfig(root), now);
  };
  beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "art-chat-"))); shade = 0; open(); });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const boat: Subject = { type: "unit", entity: "boat", category: "vessel" };
  const submit = (assetId = "boat-base", subject = boat, color = ++shade, trial = false) => library.submit({
    assetId, subject, trial, frames: [flatFrame(16, 16, [color, 80, 120, 255])], durationsMs: [100], tags: [], artFile: { extension: ".aseprite", bytes: emptyAseprite(16, 16, 1, color) },
  });
  const say = (id: string, verdict: NewFeedback["verdict"], version = 1, more: Partial<NewFeedback> = {}) => library.addFeedback({
    id, target: "art", verdict, saidIn: "chat, message 9", item: { assetId: "boat-base", version }, subject: boat, points: [{ aspect: "light", text: "Light in few large planes." }], quote: `${verdict} boat.`, saidAt: now().toISOString(), ...more,
  });
  const press = (decision: "approved" | "rejected", version = 1) => {
    const { artHash, candidateHash } = (() => { const entry = item().versions[version - 1]; return { artHash: entry.card!.artHash, candidateHash: entry.candidateHash! }; })();
    return library.recordPersonDecision("boat-base", version, { decision, artHash, candidateHash, shown: { tags: [], frames: 1, scale: 4 }, reason: decision === "approved" ? null : { category: "silhouette", text: "It reads as a box." } });
  };
  const item = (assetId = "boat-base") => library.scan().items.find((one) => one.assetId === assetId)!;
  const states = () => item().versions.map(({ state }) => state);
  const consult = (topic: Topic, external = false): any => new LibraryQuery(library).browse(topic, { sheet: false, external }).body;

  it("is in force where the owner lets a chat count, and is never told as a press", async () => {
    await submit();
    expect(await say("yes", "approved")).toMatchObject({ publication: { state: "ok" }, card: { item: { hash: item().versions[0].candidateHash } } });
    expect(states()).toEqual(["approved_in_chat"]);
    expect(item().current).toMatchObject({ version: 1, decision: null, approval: { by: "chat", in: "chat, message 9" } });
    expect(fs.existsSync(path.join(root, "art/unit/boat/boat-base/boat-base.png"))).toBe(true);
    const [entry] = new LibraryQuery(library).detail(["boat-base"]).body.entries as any[];
    expect(entry).toMatchObject({ model: true, state: "approved_in_chat", approval: expect.stringMatching(/an agent reports .*It was not pressed/), said: [{ quoted: "approved boat.", in: "chat, message 9" }] });
    expect(new LibraryQuery(library).history("boat-base").body).toMatchObject({ inForce: 1, versions: [{ approval: expect.stringContaining("not pressed"), quoted: "approved boat." }] });
    expect((await library.verify()).problems).toEqual([]);

    // The same files, with an owner who asks for the press.
    open({ chatApprovals: false });
    expect([states(), item().current]).toEqual([["candidate"], null]);
    const waiting = listWaiting(library);
    expect(waiting).toHaveLength(1);
    expect(reviewVersion(library, item(), item().versions[0]).notes.map((note: any) => note.text ?? note).join(" ")).toMatch(/A IA anotou que você aprovou.*chat, message 9/);
    await press("approved");
    expect(item().current!.approval).toMatchObject({ by: "press" });
  });

  it("does not take praise, a choice, words from before, or words about something else", async () => {
    await submit();
    await say("nice", "better");
    expect(states()).toEqual(["candidate"]);
    await expect(say("nowhere", "approved", 1, { saidIn: undefined })).rejects.toThrow(/needs the place/);
    await expect(say("which", "approved", 1, { item: { assetId: "boat-base" } })).rejects.toThrow(/which version/);
    await expect(say("none", "approved", 1, { item: undefined })).rejects.toThrow(/which version/);
    await expect(say("ghost", "approved", 7)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(say("early", "approved", 1, { saidAt: "2025-12-31T00:00:00Z" })).rejects.toMatchObject({ code: "SAID_BEFORE" });
    await expect(say("later", "approved", 1, { saidAt: "2026-02-01T00:00:00Z" })).rejects.toThrow(/future/);
    await expect(say("back", "withdrawn")).rejects.toThrow(/Only a criticism/);
    await expect(say("way", "approved", 1, { target: "method" })).rejects.toThrow(/Only for target 'art'/);
    await submit("test-piece", boat, 90, true);
    await expect(say("test", "approved", 1, { item: { assetId: "test-piece", version: 1 } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect([states(), library.scan().feedback.map(({ id }) => id)]).toEqual([["candidate"], ["nice"]]);
    // They saw this very art before it was in the library, and that is written down.
    const shown = { at: "2025-12-30T10:00:00.000Z", in: "chat, message 5" };
    await expect(say("before-seeing", "approved", 1, { shown, saidAt: "2025-12-30T09:00:00Z" })).rejects.toMatchObject({ code: "SAID_BEFORE" });
    await expect(say("not-yet", "approved", 1, { shown: { ...shown, at: "2027-01-01T00:00:00Z" } })).rejects.toThrow(/shown.at is in the future/);
    await say("seen", "approved", 1, { shown, saidAt: "2025-12-31T09:00:00Z" });
    expect(item().current, "praise of a later moment takes nothing away from it").toMatchObject({ version: 1, said: { card: { shown } } });
  });

  it("ends with a later no, whichever way it was given, and a pressed no is not undone by a report", async () => {
    await submit();
    await press("approved");
    await say("no", "changes", 1, { quote: "Now I see that the arm is loose." });
    expect([states(), item().current]).toEqual([["changes_requested"], null]);
    expect((await library.verify()).problems.map(({ code }) => code)).toEqual(["official_not_approved"]);
    expect(consult({ entity: "boat" }).refused).toEqual([{ art: "boat-base v1 changes_requested", about: "light", quoted: "Now I see that the arm is loose." }]);
    await new ArtProduction(library).expect([{ assetId: "boat-base", subject: boat }]);
    expect(new ArtProduction(library).list()[0]).toMatchObject({ state: "returned", because: expect.stringContaining("the arm is loose") });

    await submit();
    await say("yes", "approved", 2);
    expect([states(), item().current!.version]).toEqual([["changes_requested", "approved_in_chat"], 2]);
    expect(library.inspectOfficial(item()), "what was there came from an approved version").toBe("ok");
    await submit();
    await say("newer", "approved", 3);
    expect(states()).toEqual(["changes_requested", "superseded", "approved_in_chat"]);
    await say("not-newer", "refused", 3);
    expect([states()[1], item().current!.version], "the one before was never refused").toEqual(["approved_in_chat", 2]);
    expect(library.inspectOfficial(item())).toBe("outdated");
    expect((await library.verify({ repair: true })).problems).toEqual([]);

    await submit();
    await press("rejected", 4);
    await expect(say("anyway", "approved", 4)).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
    // What was pressed and then taken back can be put before them again.
    await expect(library.submit({ assetId: "boat-base", subject: boat, frames: [flatFrame(16, 16, [1, 80, 120, 255])], durationsMs: [100], tags: [], artFile: { extension: ".aseprite", bytes: emptyAseprite(16, 16, 1, 1) } })).resolves.toMatchObject({ version: 5, state: "candidate" });
  });

  it("goes on refused after a press, a no and a report that does not count, until it is submitted and pressed again", async () => {
    open({ chatApprovals: false });
    await submit();
    await press("approved");
    await say("no", "changes", 1, { quote: "The arm is loose." });
    await say("yes", "approved");
    expect([states(), item().current, item().versions[0].approval]).toEqual([["changes_requested"], null, null]);
    expect((new LibraryQuery(library).detail(["boat-base"]).body.entries as any[])[0]).toMatchObject({ model: false, decision: { quoted: "The arm is loose." } });
    shade = 0;
    await submit();
    expect(listWaiting(library), "the same art, for a new press").toHaveLength(1);
    await press("approved", 2);
    expect(item().current!.version).toBe(2);
  });

  it("does not take for the same art what they said before refusing it", async () => {
    await submit();
    const first = now().toISOString();
    await press("approved");
    const seen = now().toISOString();
    await say("no", "refused", 1, { quote: "Not this one." });
    shade = 0;
    await submit();
    expect(states()).toEqual(["rejected", "candidate"]);
    await expect(say("old", "approved", 2, { saidAt: seen, shown: { at: first, in: "chat, message 3" } })).rejects.toMatchObject({ code: "REFUSED_LATER", message: expect.stringContaining("Not this one.") });
    // Written by hand, or by another machine that did not know of the no.
    await say("better", "better", 2);
    const file = path.join(root, "feedback/better/feedback.json"), card = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...card, verdict: "approved", saidAt: seen }));
    expect([states(), item().current]).toEqual([["rejected", "candidate"], null]);
    fs.writeFileSync(file, JSON.stringify(card));
    await say("new", "approved", 2);
    expect(item().current!.version).toBe(2);
    await say("no-again", "refused", 1);
    expect([states(), item().current], "a no to one of them is a no to that drawing").toEqual([["rejected", "rejected"], null]);
  });

  it("does not let a report of one version undo the no that they pressed for the same art in another", async () => {
    await submit();
    await press("approved");
    await say("no", "refused", 1);
    shade = 0;
    await submit();
    const between = now().toISOString();
    await press("rejected", 2);
    for (const saidAt of [between, now().toISOString()]) await expect(say(`yes-${saidAt.length}`, "approved", 1, { saidAt })).rejects.toMatchObject({ code: "REFUSED_LATER", message: expect.stringContaining("They pressed 'rejected' for this very art, as boat-base v2") });
    await say("nice", "better", 1);
    const file = path.join(root, "feedback/nice/feedback.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"verdict": "better"', '"verdict": "approved"'));
    expect([states(), item().current], "nor when the card comes from elsewhere").toEqual([["rejected", "rejected"], null]);
  });

  it("lets them approve in a chat the same art with other markers, after they pressed a no", async () => {
    const send = (foot: string) => library.submit({
      assetId: "boat-base", subject: boat, trial: false, frames: [flatFrame(16, 16, [7, 80, 120, 255])], durationsMs: [100], tags: [], artFile: { extension: ".aseprite", bytes: emptyAseprite(16, 16, 1, 7) },
      markers: { anchors: [{ name: "foot", positions: foot }], events: [] },
    });
    await send("1:3,4");
    await press("changes_requested");
    await expect(send("1:3,4")).rejects.toMatchObject({ code: "SAME_ART" });
    await send("1:5,6");
    await say("yes", "approved", 2);
    expect([states(), item().current?.version]).toEqual([["changes_requested", "approved_in_chat"], 2]);
    const before = now().toISOString();
    await send("1:7,8");
    await press("rejected", 3);
    expect([states(), item().current], "a later no is of the drawing").toEqual([["changes_requested", "candidate", "rejected"], null]);
    await expect(say("before", "approved", 2, { saidAt: before })).rejects.toMatchObject({ code: "REFUSED_LATER" });
    await say("again", "approved", 2);
    expect([states(), item().current?.version]).toEqual([["changes_requested", "approved_in_chat", "rejected"], 2]);
  });

  it("does not bring an older version back when what they decided of the newer one cannot be read", async () => {
    await submit();
    await say("one", "approved", 1);
    await submit();
    await say("two", "approved", 2);
    const file = (name: string): string => path.join(root, item().versions[1]?.folder ?? "", name), report = path.join(root, "feedback/two/feedback.json");
    for (const damaged of [file("candidate.json"), report]) {
      const kept = fs.readFileSync(damaged, "utf8");
      swapFile(damaged, "{ nothing");
      expect(item().current, damaged).toBeNull();
      expect(consult({ entity: "boat" }).originals).toEqual([]);
      expect(library.scan().problems.map(({ code }) => code)).toContain("lost_decision");
      swapFile(damaged, kept);
      expect(item().current!.version).toBe(2);
    }
    await submit();
    await press("approved", 3);
    const decision = path.join(root, item().versions[2].folder, "decision.json"), kept = fs.readFileSync(decision, "utf8");
    swapFile(decision, "{ nothing");
    expect(item().current).toBeNull();
    swapFile(decision, kept);
    // One that only waited, or that they refused, holds nobody.
    await submit();
    swapFile(path.join(root, item().versions[3].folder, "candidate.json"), "{ nothing");
    expect(item().current!.version).toBe(3);
    await submit();
    await press("rejected", 5);
    swapFile(path.join(root, item().versions[4].folder, "candidate.json"), "{ nothing");
    expect(item().current!.version).toBe(3);
  });

  it("is worth nothing once the art or its card is no longer what they saw", async () => {
    await submit();
    await say("yes", "approved");
    const { folder } = item().versions[0], card = path.join(root, folder, "candidate.json"), sheet = path.join(root, folder, "sheet.png"), kept = { card: fs.readFileSync(card, "utf8"), sheet: fs.readFileSync(sheet) };
    swapFile(card, kept.card.replace('"consulted": []', '"consulted": [ ]'));
    expect([states(), item().current, item().versions[0].detail]).toEqual([["altered"], null, "The version was changed after a person saw it."]);
    swapFile(card, kept.card);
    expect(item().current).not.toBeNull();
    await submit("other", { ...boat, entity: "other" }, 77);
    swapFile(sheet, fs.readFileSync(path.join(root, item("other").versions[0].folder, "sheet.png")));
    expect(consult({ entity: "boat" }).originals).toEqual([]);
    await expect(say("again", "approved")).rejects.toMatchObject({ code: "ALTERED" });
  });

  it("shows the look of what was approved before the first drawing of any other kind, and says that its shape stays out", async () => {
    await submit();
    await say("yes", "approved", 1, { quote: "I approve the boat." });
    await library.addReference({ id: "mood-1", title: "Mood", bytes: Buffer.from("a"), extension: "png", subject: { type: "structure" } });
    await library.addReference({ id: "always-1", title: "Always", bytes: Buffer.from("b"), extension: "png", tags: ["night"] });
    open({ alwaysConsult: ["always-1", "gone"] });
    for (const topic of [{ type: "structure", entity: "tree" }, { type: "effect", entity: "blast" }, { type: "other", entity: "button", category: "interface" }, { assetId: "ship-base", type: "unit", entity: "ship" }, { traits: ["joint"] }] as Topic[]) {
      const found = consult(topic, true);
      expect(found.originals, JSON.stringify(topic)).toEqual(["1. boat-base v1, another kind of drawing: its look, not its shape, 16x16, 1 frame(s)"]);
      expect(found.aboutOtherKinds).toMatch(/never their anatomy, parts or pose/);
      expect(found.otherKinds).toEqual([{ art: "boat-base v1", quoted: "I approve the boat.", summaryOfAgent: ["light: Light in few large planes."] }]);
      expect(found.whatComesFirst).toMatch(/before any outside reference/);
      // Then the outside ones that the project always asks for, whatever they are of, and only then the others.
      expect(found.externalReferences[0]).toMatchObject({ n: 2, id: "always-1", why: "to look at before every drawing" });
      expect(found.warnings).toEqual([expect.stringContaining("asks for gone")]);
    }
    expect(consult({ type: "structure", entity: "tree" }, true).externalReferences.map(({ id }: any) => id)).toEqual(["always-1", "mood-1"]);
    expect(consult({ entity: "tree" }).outsideReferences).toMatch(/before every drawing: always-1\./);
    expect(consult({ tags: ["night"] }, true), "a search by tags is about those").toMatchObject({ originals: [], externalReferences: [{ id: "always-1" }] });

    // The other boats say more to a boat, and with enough of them the others are left out.
    await submit("lamp", { type: "structure", entity: "lamp" }, 50);
    await say("lamp-yes", "approved", 1, { item: { assetId: "lamp", version: 1 }, subject: { type: "structure", entity: "lamp" } });
    expect(consult({ entity: "boat" }).originals.map((row: string) => row.split(",").slice(0, 2).join())).toEqual(["1. boat-base v1, same entity", "2. lamp v1, another kind of drawing: its look"]);
    for (const [index, name] of ["boat-walk", "boat-hit"].entries()) { await submit(name, boat, 60 + index); await say(`${name}-yes`, "approved", 1, { item: { assetId: name, version: 1 } }); }
    expect(consult({ entity: "boat" }).originals).toHaveLength(3);
    expect(consult({ type: "structure", entity: "tree" }).originals.map((row: string) => row.split(" ")[1]), "of the same type first, and two at the most").toEqual(["lamp", "boat-hit"]);
  });

  it("leaves the pictures of refused art for who asks for them", async () => {
    await library.addFeedback({ id: "loose", target: "art", points: [{ aspect: "anatomy", text: "It hangs." }], quote: "The arm is loose.", saidAt: "2025-12-31T10:00:00Z" });
    await new ArtLessons(library, now).add({ id: "loose-arm", from: ["loose"], aspects: ["anatomy"], traits: ["joint"], subject: boat, diagnosis: "Nothing holds it.", principle: "What moves is held by something.", lookFor: "What holds it?", picture: { image: flatFrame(16, 16, [9, 9, 9, 255]) } });
    const look = () => new LibraryQuery(library).browse({ traits: ["joint"] });
    expect(look().pictures).toHaveLength(1);
    open({ lessonPictures: "asked" });
    const { pictures, body } = look() as any;
    expect(pictures).toEqual([]);
    expect(body.lessons[0]).toMatchObject({ id: "loose-arm", quoted: "The arm is loose.", lookFor: "What holds it?" });
    expect(body.aboutLessons).toMatch(/only come with mode detail/);
    expect(new LibraryQuery(library).detail(["loose-arm"]).pictures).toHaveLength(1);
  });
});
