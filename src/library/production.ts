import { z } from "zod";
import { subjectSchema, type Subject } from "./cards.js";
import type { ArtLibrary, ItemEntry, LibraryProblem } from "./library.js";
import { LIBRARY_FORMAT, LibraryError, nameSchema, SUBJECT_FIELDS } from "./libraryConfig.js";
import { cardText } from "./storage.js";

const dateSchema = z.string().datetime();

/** A piece that the project needs. What happened to it is never written here: it comes from the versions of the library. */
const expectedCardSchema = z.object({
  format: z.literal(LIBRARY_FORMAT), kind: z.literal("expected_item"), assetId: nameSchema, subject: subjectSchema,
  note: z.string().max(600).optional(), addedAt: dateSchema,
}).strict();

/** Who took the next version of a piece, or put it aside. It is worth until that version exists, so it needs no cleaning. */
const workCardSchema = z.object({
  format: z.literal(LIBRARY_FORMAT), kind: z.enum(["work", "set_aside"]), assetId: nameSchema, version: z.number().int().min(1).max(9999),
  worker: nameSchema, why: z.string().max(600).optional(), at: dateSchema,
}).strict();
type WorkCard = z.infer<typeof workCardSchema>;

const EXPECTED = "expected.json";
const WORK_NAME = /^v(\d{3,4})-(\d{3})\.json$/;
/** After this, a piece that somebody took and never submitted goes to whoever asks. */
export const ABANDONED_AFTER_MS = 24 * 60 * 60 * 1000;

export type ProductionState = "expected" | "in_progress" | "submitted" | "returned" | "approved" | "set_aside";
export const PRODUCTION_STATES: readonly ProductionState[] = ["expected", "in_progress", "submitted", "returned", "approved", "set_aside"];

export interface ProductionEntry {
  assetId: string;
  subject: Subject;
  note?: string;
  state: ProductionState;
  /** The version that waits or is in force, or the one to be made. */
  version: number;
  worker?: string;
  since?: string;
  /** Why it came back or was put aside. */
  because?: string;
}
export interface NewExpected { assetId: string; subject: Subject; note?: string }

const entityOf = ({ subject, assetId }: { subject: Subject; assetId: string }): string => [subject.faction, subject.type, subject.group, subject.entity, assetId].map((part) => part ?? "").join("\n");

/**
 * The pieces that a project needs and how far each one is. Everything is read from the files each time, so a program
 * that was cut in any place goes on from what is on the disk.
 */
export class ArtProduction {
  public constructor(private readonly library: ArtLibrary, private readonly now: () => Date = () => new Date()) {}

  private get folder(): string { return this.library.config.paths.production; }

  /** One entity after the other, in the same order as the queue of decisions. */
  public list(problems: LibraryProblem[] = []): ProductionEntry[] { return this.read(problems).map(({ entry }) => entry); }

  /** `cards` is how many the piece had for its next version. A new one takes the number after it, or fails. */
  private read(problems: LibraryProblem[] = []): Array<{ entry: ProductionEntry; cards: number }> {
    const items = new Map(this.library.scan().items.filter(({ trial }) => !trial).map((item) => [item.assetId.toLowerCase(), item]));
    return this.library.storage.folders(this.folder).flatMap((name): Array<{ entry: ProductionEntry; cards: number }> => {
      const folder = `${this.folder}/${name}`;
      try {
        const card = this.library.storage.readCard(expectedCardSchema, folder, EXPECTED);
        if (!card || card.assetId !== name) throw new LibraryError("MISPLACED_CARD", card ? `The card is about '${card.assetId}'.` : `There is no ${EXPECTED}.`);
        const odd = this.library.storage.names(folder).find((file) => file !== EXPECTED && !WORK_NAME.test(file));
        if (odd) problems.push({ code: "unexpected_name", path: `${folder}/${odd}`, detail: "It may be the other side of a clash between two computers. It is ignored." });
        const { cards, ...state } = this.stateOf(folder, items.get(name.toLowerCase()));
        return [{ cards, entry: { assetId: name, subject: card.subject, ...(card.note ? { note: card.note } : {}), ...state } }];
      } catch (error) {
        if (!(error instanceof LibraryError)) throw error;
        problems.push({ code: error.code.toLowerCase(), path: folder, detail: error.message });
        return [];
      }
    }).sort((left, right) => entityOf(left.entry).localeCompare(entityOf(right.entry), "en"));
  }

  /** Either every piece is good and all are written, or none is. After a cut, the same list goes on from where it stopped. */
  public async expect(pieces: readonly NewExpected[]): Promise<{ added: number; already: number }> {
    const before = new Map(this.list().map((entry) => [entry.assetId.toLowerCase(), entry])), { items, references } = this.library.scan();
    const cards = pieces.map(({ assetId, subject, note }) => {
      const checked = this.library.checkNewItem(assetId, subject);
      const known = before.get(assetId.toLowerCase()), twin = items.find((item) => !item.trial && item.assetId.toLowerCase() === assetId.toLowerCase());
      if (references.some(({ id }) => id.toLowerCase() === assetId.toLowerCase())) throw new LibraryError("NAME_TAKEN", `'${assetId}' is the name of an outside reference.`);
      if ((known && known.assetId !== assetId) || (twin && twin.assetId !== assetId)) throw new LibraryError("NAME_TAKEN", `The library already has '${known?.assetId ?? twin!.assetId}'. Use the same capital letters.`);
      if (known && SUBJECT_FIELDS.some((field) => known.subject[field] !== checked[field])) throw new LibraryError("NAME_TAKEN", `'${assetId}' is already expected, about something else.`);
      return { known, card: { format: LIBRARY_FORMAT, kind: "expected_item", assetId, subject: checked, note, addedAt: this.now().toISOString() } };
    });
    const names = cards.map(({ card }) => card.assetId.toLowerCase()), double = names.find((name, index) => names.indexOf(name) !== index);
    if (double) throw new LibraryError("NAME_TAKEN", `'${double}' is twice in the list.`);
    let added = 0;
    for (const { known, card } of cards) if (!known && await this.library.storage.createFolder(`${this.folder}/${card.assetId}`, [{ name: EXPECTED, bytes: cardText(card) }])) added++;
    return { added, already: cards.length - added };
  }

  /**
   * What this worker does now: what it had already taken and did not submit, or else the next piece that is free. Two
   * workers never get the same one, because only one of them can create the card.
   */
  public take(worker: string, { assetId, ...subject }: Subject & { assetId?: string } = {}): { entry: ProductionEntry; resumed: boolean } | null {
    for (;;) {
      const all = this.read(), entries = all.map(({ entry }) => entry);
      const mine = entries.filter((entry) => entry.state === "in_progress" && entry.worker === worker && (assetId === undefined || entry.assetId === assetId));
      if (mine.length) return { entry: mine.sort((left, right) => left.since!.localeCompare(right.since!))[0], resumed: true };
      const free = (entry: ProductionEntry): boolean => ["expected", "returned"].includes(entry.state) || (entry.state === "in_progress" && this.now().getTime() - Date.parse(entry.since!) > ABANDONED_AFTER_MS);
      let next: ProductionEntry | undefined;
      if (assetId !== undefined) {
        next = entries.find((entry) => entry.assetId === assetId);
        if (!next) throw new LibraryError("NOT_FOUND", `'${assetId}' is not in the list of expected pieces.`);
        if (!free(next) && next.state !== "set_aside") throw new LibraryError("NOT_FREE", `'${assetId}' is ${next.state.replace("_", " ")}${next.worker ? `, by '${next.worker}' since ${next.since}` : ""}.`);
      } else next = entries.find((entry) => free(entry) && SUBJECT_FIELDS.every((field) => subject[field] === undefined || subject[field] === entry.subject[field]));
      if (!next) return null;
      if (this.write({ kind: "work", assetId: next.assetId, version: next.version, worker }, all.find(({ entry }) => entry === next)!.cards + 1)) return { entry: this.list().find((entry) => entry.assetId === next.assetId)!, resumed: false };
    }
  }

  /** For a piece that cannot be made now, so that it does not come back at every request. Whoever names it takes it again. */
  public setAside(worker: string, assetId: string, why: string): void {
    for (;;) {
      const { entry, cards = 0 } = this.read().find((candidate) => candidate.entry.assetId === assetId) ?? {};
      if (!entry) throw new LibraryError("NOT_FOUND", `'${assetId}' is not in the list of expected pieces.`);
      if (entry.state === "set_aside") return;
      if (["submitted", "approved"].includes(entry.state) || (entry.state === "in_progress" && entry.worker !== worker)) throw new LibraryError("NOT_FREE", `'${assetId}' is ${entry.state.replace("_", " ")}${entry.worker ? ` by '${entry.worker}'` : ""}.`);
      if (this.write({ kind: "set_aside", assetId, version: entry.version, worker, why }, cards + 1)) return;
    }
  }

  /** The cards of one version have numbers, and nobody writes over one. False when somebody else took the number first. */
  private write(card: Pick<WorkCard, "kind" | "assetId" | "version" | "worker" | "why">, number: number): boolean {
    if (number > 999) throw new LibraryError("BUSY", `'${card.assetId}' was taken too many times.`);
    const checked = workCardSchema.safeParse({ format: LIBRARY_FORMAT, ...card, at: this.now().toISOString() });
    if (!checked.success) throw new LibraryError("BAD_CARD", checked.error.issues[0].message);
    return this.library.storage.createFile(this.workFile(`${this.folder}/${card.assetId}`, card.version, number), cardText(checked.data));
  }

  private workFile(folder: string, version: number, number: number): string { return `${folder}/v${String(version).padStart(3, "0")}-${String(number).padStart(3, "0")}.json`; }

  private workCards(folder: string, version: number): number[] {
    return this.library.storage.names(folder).flatMap((name) => { const match = WORK_NAME.exec(name); return match && Number(match[1]) === version ? [Number(match[2])] : []; });
  }

  private stateOf(folder: string, item: ItemEntry | undefined): Omit<ProductionEntry, "assetId" | "subject" | "note"> & { cards: number } {
    const versions = item?.versions ?? [], last = versions.at(-1), next = (last?.version ?? 0) + 1;
    const waiting = versions.filter(({ state, version }) => state === "candidate" && version > (item?.current?.version ?? 0)).at(-1);
    if (waiting) return { cards: 0, state: "submitted", version: waiting.version };
    if (item?.current) return { cards: 0, state: "approved", version: item.current.version };
    const cards = Math.max(0, ...this.workCards(folder, next));
    const work = cards ? this.library.storage.readCard(workCardSchema, this.workFile(folder, next, cards)) : null;
    const reason = last?.decision?.reason, told = [reason?.text, last?.decision?.comment, last?.detail].filter(Boolean).join(" ");
    const because = last ? `v${last.version} is ${last.state.replace("_", " ")}${told ? `: ${told}` : ""}` : undefined;
    if (work) return { cards, state: work.kind === "work" ? "in_progress" : "set_aside", version: next, worker: work.worker, since: work.at, ...(work.why ?? because ? { because: work.why ?? because } : {}) };
    return { cards, state: last ? "returned" : "expected", version: next, ...(because ? { because } : {}) };
  }
}

/** How many pieces of each state there are, in all and in each entity that is not finished. */
export function countProduction(entries: readonly ProductionEntry[]): { total: Record<string, number>; entities: Array<{ entity: string } & Record<string, unknown>>; finished: number } {
  const count = (some: readonly ProductionEntry[]): Record<string, number> => Object.fromEntries(PRODUCTION_STATES.flatMap((state) => { const many = some.filter((entry) => entry.state === state).length; return many ? [[state, many]] : []; }));
  const groups = new Map<string, ProductionEntry[]>();
  for (const entry of entries) {
    const name = [entry.subject.faction, entry.subject.type, entry.subject.entity].filter(Boolean).join(" / ") || entry.assetId;
    groups.set(name, [...groups.get(name) ?? [], entry]);
  }
  const open = [...groups].filter(([, some]) => some.some(({ state }) => state !== "approved"));
  return { total: count(entries), entities: open.map(([entity, some]) => ({ entity, ...count(some) })), finished: groups.size - open.length };
}
