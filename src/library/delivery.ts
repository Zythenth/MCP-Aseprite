import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readPositions } from "../export/anchors.js";
import { atlasProblems, buildAtlas, writeAtlas } from "../export/atlas.js";
import { decodePngBufferSync } from "../image/png.js";
import { resolveAnimationPlayback } from "../mcp/animationSelection.js";
import { readTagName, type ProjectProfile } from "../project-profile/profile.js";
import { resolveProjectPath } from "../security/fileAccess.js";
import { writeFilesSafely } from "../security/safeWrite.js";
import type { Subject } from "./cards.js";
import { whyNot, type ArtLibrary, type ItemEntry } from "./library.js";
import { LIBRARY_FORMAT, LibraryError, nameSchema } from "./libraryConfig.js";
import { cardText, sha256, syncClashes } from "./storage.js";

/** Everything that was ever sent for an item, so that a file that somebody else wrote is recognized. */
const recordSchema = z.object({
  format: z.literal(LIBRARY_FORMAT), kind: z.literal("project_copy"), assetId: nameSchema, sent: z.array(z.string().regex(/^[0-9a-f]{64}$/)),
}).strict();
/** With a second dot, so that it is not the official copy of any item. */
export const PROJECT_COPY_RECORD = "project.copy.json";

export interface ProjectCopy {
  /** "none": nothing is approved, or it is a trial piece. "not_approved": what was sent is still there, and the person no longer approves it. "altered": a file there is not from the library, and it is never written over. */
  state: "none" | "ok" | "missing" | "outdated" | "altered" | "failed" | "not_approved";
  files: string[];
  /** Files beside them that a program that syncs folders seems to have left. */
  clashes?: string[];
  detail?: string;
}
type Delivery = NonNullable<ProjectProfile["delivery"]>;
interface FileToSend { path: string; hash: string; bytes: () => Uint8Array }

/**
 * Takes the version that a person approved to the folders of the project, as its profile says. Each file has the exact
 * content that was approved, and what is there is always compared by hash.
 */
export class ProjectDelivery {
  private readonly delivery: Delivery;

  public constructor(private readonly library: ArtLibrary, private readonly profile: ProjectProfile & { delivery: Delivery }, private readonly projectRoot: string, private readonly roots: string[]) {
    this.delivery = profile.delivery;
  }

  /** Where the files of a piece go. Fails when the subject lacks something that the path needs. */
  public plan(assetId: string, subject: Subject): Record<keyof Delivery, string | undefined> {
    const values: Record<string, string | undefined> = { project: this.library.config.project, ...subject, assetId };
    const place = (template: string | undefined): string | undefined => template?.replace(/\{([^{}]*)\}/g, (_, field: string) => {
      const value = values[field];
      if (!value) throw new LibraryError("SUBJECT_INCOMPLETE", `The project folder of this piece needs: ${field}.`);
      return value;
    });
    return { image: place(this.delivery.image), atlas: place(this.delivery.atlas), source: place(this.delivery.source) };
  }

  public inspect(item: ItemEntry): ProjectCopy {
    if (item.trial) return { state: "none", files: [] };
    if (!item.current?.card) return this.leftThere(item);
    const damage = this.library.inspectVersion(item.current);
    if (damage) return { state: "failed", files: [], detail: `The approved version was changed, so it cannot be compared. ${damage}` };
    const files = this.filesOf(item), sent = this.sent(item), clashes = files.flatMap((file) => syncClashes(this.absolute(file.path)).map((name) => `${path.posix.dirname(file.path)}/${name}`));
    let state: ProjectCopy["state"] = "ok", foreign = "";
    for (const { path: file, hash } of files) {
      const found = this.hashOf(file);
      if (found === hash || state === "altered") continue;
      if (found !== null && !sent.includes(found)) { state = "altered"; foreign = file; }
      else if (found !== null) state = "outdated";
      else if (state === "ok") state = "missing";
    }
    return {
      state, files: files.map((file) => file.path), ...(clashes.length ? { clashes: [...new Set(clashes)] } : {}),
      ...(state === "altered" ? { detail: this.explainForeign(item, foreign) } : {}),
    };
  }

  /** Nothing is in force any more, and what had been sent still says that it is approved. A game may use it, so only a person takes it away. */
  private leftThere(item: ItemEntry): ProjectCopy {
    const sent = this.sent(item), subject = [...item.versions].reverse().find(({ card }) => card)?.card?.subject;
    const files = sent.length && subject ? Object.values(this.plan(item.assetId, subject)).filter((file): file is string => file !== undefined && sent.includes(this.hashOf(file) ?? "")) : [];
    if (!files.length) return { state: "none", files: [] };
    // Only their no takes a piece back. A file of the library that broke is no reason for it to leave the game.
    const there = files.map((file) => this.hashOf(file)), version = item.versions.find(({ card }) => card && (there.includes(card.sheet.sha256) || there.includes(card.art.sha256)));
    return version && whyNot(version)
      ? { state: "not_approved", files, detail: `The person no longer approves ${item.assetId} v${version.version}, and the project still has it, with an atlas that says that they do. Nothing here deletes it: tell the person, so that it leaves the game.` }
      : { state: "failed", files, detail: `The project has the version of '${item.assetId}' that was sent, and the library cannot tell now that it is approved. ${version ? `${version.detail ?? "It asks for a press, and there is none."} The person did not take it back, so leave it there.` : "No card says which version it is, so nothing here tells whether they took it back. Leave it there, and look at library_verify first."}` };
  }

  /** Copies the approved version to the project. It can be repeated, and does nothing when everything is there. */
  public async deliver(assetId: string): Promise<ProjectCopy> {
    for (;;) {
      const item = this.library.findItem(this.library.scan(), assetId);
      if (!item?.current?.card) throw new LibraryError("NOT_APPROVED", `No version of '${assetId}' is approved.`);
      const damage = this.library.inspectVersion(item.current);
      if (damage) throw new LibraryError("ALTERED", `The approved version of '${assetId}' was changed, so it was not sent to the project. ${damage}`);
      const before = this.inspect(item);
      if (before.state !== "missing" && before.state !== "outdated") return before;
      const files = this.filesOf(item);
      const sent = [...new Set([...this.sent(item), ...files.map(({ hash }) => hash)])];
      // Before the files, so that after a cut they are still known.
      await this.library.storage.replaceFiles([{ path: this.recordOf(item), bytes: cardText({ format: LIBRARY_FORMAT, kind: "project_copy", assetId: item.assetId, sent }) }]);
      for (const file of files) fs.mkdirSync(resolveProjectPath(path.posix.dirname(file.path), this.roots, this.projectRoot), { recursive: true });
      // One that is not there is created, and not written over if somebody creates it meanwhile.
      const targets = files.map((file) => ({ path: this.absolute(file.path), overwrite: this.hashOf(file.path) !== null }));
      await writeFilesSafely(targets, async (temporaries) => { temporaries.forEach((temporary, index) => fs.writeFileSync(temporary, files[index].bytes())); });
      const after = this.library.findItem(this.library.scan(), assetId)!;
      // A newer approval may have come from another program while the files were being written.
      if (after.current?.version === item.current.version) return this.inspect(after);
    }
  }

  /** Two names can become the same path, as "{entity}-{assetId}" with "a-b" and "c", or with "a" and "b-c". */
  private explainForeign(item: ItemEntry, file: string): string {
    const owner = this.library.scan().items.find((other) => {
      if (other.assetId === item.assetId || other.trial || !other.current?.card) return false;
      try { return Object.values(this.plan(other.assetId, other.current.card.subject)).some((place) => place?.toLowerCase() === file.toLowerCase()); } catch { return false; }
    });
    return owner
      ? `'${file}' is also the project file of '${owner.assetId}', so it was not touched. Give one of the two another name, or make the paths of 'delivery' in the project profile tell them apart.`
      : `'${file}' did not come from the library, and it was not touched. Move it away, or submit it as a new version, and call library_repair.`;
  }

  private absolute(file: string): string { return resolveProjectPath(file, this.roots, this.projectRoot); }

  private hashOf(file: string): string | null {
    const absolute = this.absolute(file), stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
    return stat ? stat.isFile() ? sha256(fs.readFileSync(absolute)) : "not a file" : null;
  }

  private recordOf(item: ItemEntry): string { return `${item.folder}/${PROJECT_COPY_RECORD}`; }
  private sent(item: ItemEntry): string[] { return this.library.storage.readCard(recordSchema, this.recordOf(item))?.sent ?? []; }

  /** Only from the version in force, so the same version and profile always give the same bytes. */
  private filesOf(item: ItemEntry): FileToSend[] {
    const { card, approval, folder, version } = item.current!, { frames, sheet, art, markers, artHash } = card!;
    const places = this.plan(item.assetId, card!.subject), read = (name: string): Buffer => this.library.storage.read(folder, name);
    const image = decodePngBufferSync(read(sheet.file));
    const inspection = { width: frames.width, height: frames.height, colorMode: "rgb", layers: [], tags: frames.tags, frames: frames.durationsMs.map((durationMs, index) => ({ frameNumber: index + 1, durationMs })) };
    const atlas = buildAtlas({
      id: item.assetId, file: path.posix.basename(places.image!), image, scale: 1,
      delivery: { delivery: "final", humanApproval: { approvalId: `${item.assetId} v${version}${approval!.by === "chat" ? ", reported from a chat" : ""}`, decision: "approved", decidedAt: approval!.at, contentHash: artHash } },
      layout: { columns: sheet.columns, rows: sheet.rows, spacing: 0, frameWidth: frames.width, frameHeight: frames.height, width: image.width, height: image.height },
      durationsMs: frames.durationsMs, anchors: (markers?.anchors ?? []).map(({ name, positions }) => ({ name, positions: readPositions(positions, frames.count) })), events: markers?.events ?? [],
      animations: (frames.tags.length ? frames.tags.map(({ name }) => name) : [null]).map((name) => {
        const playback = resolveAnimationPlayback(inspection, { tagName: name ?? undefined });
        return { name: name ?? "default", loop: playback.loopsContinuously, frameNumbers: playback.frameNumbers };
      }),
      readName: (name) => readTagName(this.profile, name) ?? { action: name, direction: null },
    });
    const problems = atlasProblems(atlas, image);
    if (problems.length) throw new LibraryError("BAD_ART", `The atlas would be wrong, so nothing was sent: ${problems.slice(0, 5).join(" ")}`);
    const text = Buffer.from(writeAtlas(atlas));
    return [
      { path: places.image!, hash: sheet.sha256, bytes: () => read(sheet.file) },
      { path: places.atlas!, hash: sha256(text), bytes: () => text },
      ...(places.source ? [{ path: places.source, hash: art.sha256, bytes: () => read(art.file) }] : []),
    ];
  }
}
