import { createHash } from "node:crypto";
import { agentText, plainText, type ApprovalWindow, type PersonAnswer, type Review, type WindowState } from "../approval/approvalWindow.js";
import { deviationsForPeople, selfReviewForPeople, warningForPeople } from "../approval/labels.js";
import { listNumbers } from "../image/numberRuns.js";
import type { ImageBuffer } from "../image/png.js";
import { resolveAnimationPlayback } from "../mcp/animationSelection.js";
import { buildFrameSheet } from "./artHash.js";
import type { CandidateCard, Limit, Markers, Measure, Subject } from "./cards.js";
import type { ProjectCopy, ProjectDelivery } from "./delivery.js";
import type { ArtLibrary, ItemEntry, Publication, VersionEntry } from "./library.js";
import { LibraryError, SUBJECT_FIELDS } from "./libraryConfig.js";
import type { StandardEntry } from "./standards.js";

/** With more animations than this, the version in force is not put beside the new one. */
const MAX_BESIDE = 6;
const REASON_LABELS: Record<string, string> = {
  silhouette: "silhueta", proportion: "proporção", palette: "paleta", outline: "contorno", weight: "peso", facing: "direção",
  detail: "detalhe", motion: "movimento", other: "outro",
};

const MEASURE_LABELS: Record<Measure, string> = {
  canvasWidth: "largura da tela", canvasHeight: "altura da tela", figureWidth: "largura da figura", figureHeight: "altura da figura", colors: "número de cores", frames: "número de quadros",
};
const limitForPeople = ({ measure, min, max }: Limit): string =>
  `${MEASURE_LABELS[measure]} ${min === undefined ? `até ${max}` : max === undefined ? `de ${min} para cima` : min === max ? `igual a ${min}` : `de ${min} a ${max}`}`;
const measuredWarning = (warning: string): string => {
  const [rule, where] = warning.split(": frame(s) ");
  return where === undefined ? warning : warningForPeople(rule, where);
};

export type Waiting = { kind: "version"; item: ItemEntry; entry: VersionEntry } | { kind: "standard"; entry: StandardEntry };
export interface Decided { what: Waiting; answer: PersonAnswer; publication?: Publication; projectCopy?: ProjectCopy }

export interface DecisionFilter extends Subject { assetId?: string; version?: number; standardId?: string; trial?: boolean }

const nameOf = (what: Waiting): string => what.kind === "version" ? `${what.item.assetId} v${what.entry.version}` : what.entry.id;

/** What waits for a person, one entity after the other. Of each item, only the newest version that nobody has passed over. */
export function listWaiting(library: ArtLibrary, { assetId, version, standardId, trial = false, ...subject }: DecisionFilter = {}): Waiting[] {
  const { items, standards } = library.scan();
  const about = (card: { subject: Subject }): boolean => SUBJECT_FIELDS.every((field) => subject[field] === undefined || subject[field] === card.subject[field]);
  const versions = standardId !== undefined ? [] : items.flatMap((item): Waiting[] => {
    if (item.trial !== trial || (assetId !== undefined && item.assetId !== assetId)) return [];
    const candidates = item.versions.filter((entry) => entry.state === "candidate" && entry.card && about(entry.card));
    const entry = version !== undefined ? candidates.find((candidate) => candidate.version === version)
      : candidates.filter((candidate) => candidate.version > (item.current?.version ?? 0)).at(-1);
    return entry ? [{ kind: "version", item, entry }] : [];
  });
  const key = (what: Waiting): string => what.kind === "version" ? [what.entry.card!.subject.faction, what.entry.card!.subject.type, what.entry.card!.subject.entity, what.item.assetId].map((part) => part ?? "").join("\n") : "";
  versions.sort((left, right) => key(left).localeCompare(key(right), "en"));
  const rules = assetId !== undefined || trial ? [] : standards.filter((entry) => entry.state === "proposed" && about(entry.card) && (standardId === undefined || entry.id === standardId));
  return [...rules.map((entry): Waiting => ({ kind: "standard", entry })), ...versions];
}

/**
 * Puts one after the other on the screen until time is over, the person closes a window without deciding, or nothing
 * waits. This is the only place that takes an answer of a person to the library. One that cannot be judged is passed
 * over and told in `skipped`, so that it does not hold the others.
 */
export async function decideWaiting(library: ArtLibrary, window: ApprovalWindow, waiting: readonly Waiting[], deadline: number, delivery: ProjectDelivery | null = null): Promise<{ decided: Decided[]; skipped: Array<{ what: Waiting; why: LibraryError }>; stopped: WindowState["state"] | null; at: Waiting | null }> {
  const decided: Decided[] = [], skipped: Array<{ what: Waiting; why: LibraryError }> = [];
  for (const what of waiting) {
    if (decided.length > 0 && Date.now() >= deadline) return { decided, skipped, stopped: null, at: what };
    let publication: Publication | undefined;
    try {
      const review = what.kind === "version" ? reviewVersion(library, what.item, what.entry) : reviewStandard(what.entry);
      const result = await window.ask(review, async (answer) => { publication = await record(library, what, answer); }, deadline);
      if (result.state !== "decided") return { decided, skipped, stopped: result.state, at: what };
      const projectCopy = delivery && what.kind === "version" && !what.item.trial && result.answer.decision === "approved" ? await tryToDeliver(delivery, what.item.assetId) : undefined;
      decided.push({ what, answer: result.answer, publication, projectCopy });
    } catch (error) {
      if (!(error instanceof LibraryError)) throw error;
      skipped.push({ what, why: error });
    }
  }
  return { decided, skipped, stopped: null, at: null };
}

/** The decision is already on disk, so a copy that fails must not look like a decision that failed. */
async function tryToDeliver(delivery: ProjectDelivery, assetId: string): Promise<ProjectCopy> {
  try { return await delivery.deliver(assetId); } catch (error) {
    return { state: "failed", files: [], detail: `The decision is registered, but the files did not go to the project: ${error instanceof Error ? error.message : String(error)} library_repair sends them later.` };
  }
}

async function record(library: ArtLibrary, what: Waiting, { decision, feedback, reason, zoom }: PersonAnswer): Promise<Publication | undefined> {
  if (what.kind === "standard") {
    await library.recordPersonStandard(what.entry.id, { answer: decision === "approved" ? "confirmed" : "refused", proposalHash: what.entry.proposalHash, comment: feedback || null });
    return undefined;
  }
  const { item, entry } = what, card = entry.card!;
  const { publication } = await library.recordPersonDecision(item.assetId, entry.version, {
    decision, artHash: card.artHash, candidateHash: entry.candidateHash!, shown: { tags: card.frames.tags.map(({ name }) => name), frames: card.frames.count, scale: zoom },
    reason: decision === "approved" ? null : { category: reason ?? "", text: feedback }, comment: decision === "approved" ? feedback || null : null,
  }, item.trial);
  return publication;
}

function markersForPeople({ anchors, events }: Markers): string {
  const frames = new Map<string, number[]>();
  for (const { name, frameNumber } of events) frames.set(name, [...frames.get(name) ?? [], frameNumber]);
  return [
    ...(anchors.length ? [`Âncoras: ${anchors.map(({ name }) => named(name)).join(", ")}`] : []),
    ...(frames.size ? [`Eventos: ${[...frames].map(([name, where]) => `${named(name)} (${where.length === 1 ? "quadro" : "quadros"} ${listNumbers(where.sort((left, right) => left - right))})`).join(", ")}`] : []),
  ].join(". ");
}

/** The same window for the same content, so that an answer given while no server was listening is found again. */
const identify = (...parts: unknown[]): Pick<Review, "approvalId" | "contentHash"> => {
  const contentHash = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return { approvalId: `library-${contentHash.slice(0, 32)}`, contentHash };
};

/** Names come from the agent, so they appear as names, and never as something that was checked. */
const named = (text: string): string => `"${plainText(text)}"`;
const describeSubject = (subject: Subject): string => SUBJECT_FIELDS.flatMap((field) => subject[field] ?? []).join(" / ");
const cut = (text: string, most = 180): string => text.length > most ? `${text.slice(0, most - 3)}...` : text;

export function reviewVersion(library: ArtLibrary, item: ItemEntry, entry: VersionEntry): Review {
  const card = entry.card!, damage = library.inspectVersion(entry);
  if (damage) throw new LibraryError("ALTERED", `${item.assetId} v${entry.version} changed after it was submitted, so it cannot be judged. ${damage} Submit it again.`);
  const before = item.current && item.current.version !== entry.version && !library.inspectVersion(item.current) ? item.current : null;
  const beside = before && playbacks(card).length <= MAX_BESIDE && playbacks(before.card!).length <= MAX_BESIDE ? before : null;
  const shown = [{ entry, note: beside ? " (nova)" : "" }, ...(beside ? [{ entry: beside, note: ` (v${beside.version}, em vigor)` }] : [])];
  const width = Math.max(...shown.map((one) => one.entry.card!.frames.width)), height = Math.max(...shown.map((one) => one.entry.card!.frames.height));
  const frames: ImageBuffer[] = [], animations: NonNullable<Review["art"]>["animations"] = [];
  for (const one of shown) {
    const first = frames.length, { durationsMs } = one.entry.card!.frames;
    frames.push(...library.readFrames(one.entry).map((frame) => enlargeCanvas(frame, width, height)));
    animations.push(...playbacks(one.entry.card!).map(({ name, tag, frameNumbers }) => ({
      name: `${tag ? `tag ${named(name).slice(0, 26)}` : name}${one.note}`, frames: frameNumbers.map((frame) => first + frame), durationsMs: frameNumbers.map((frame) => durationsMs[frame - 1]),
    })));
  }
  const sheet = buildFrameSheet(frames);
  const { frames: { count }, measured } = card;
  const deviations = deviationsForPeople(Array.isArray(measured.outsideProfile) ? measured.outsideProfile.filter((one) => typeof one?.rule === "string") : []);
  const warnings = [...asList(measured.warnings).map(measuredWarning), ...asList((measured.standards as any)?.outside).map((text) => {
    const [, id, value] = /^(.*?): (.*?), and the rule is /.exec(text) ?? [null, text, null];
    return `fora da regra ${named(id)}${value === null ? "" : ` (tem ${value})`}`;
  })];
  return {
    ...identify("version", item.trial, item.assetId, entry.version, entry.candidateHash, beside?.candidateHash ?? null),
    title: item.trial ? "Decisão da biblioteca: peça de teste" : "Decisão da biblioteca",
    facts: [
      cut(`Peça ${named(item.assetId)} v${entry.version}: ${card.frames.width}x${card.frames.height}, ${count} ${count === 1 ? "quadro" : "quadros"}, ${measured.colors ?? "?"} cores. Assunto ${named(describeSubject(card.subject))}`),
      ...(warnings.length ? [cut(`Avisos do programa: ${warnings.join("; ")}`)] : card.selfReview?.doubts ? [] : ["O programa não apontou nada."]),
      ...(deviations.length ? [cut(`Fora do perfil do projeto: ${deviations.join("; ")}`)] : []),
      ...(card.selfReview ? selfReviewForPeople(card.selfReview).map((line) => cut(line)) : []),
      ...(card.markers ? [cut(markersForPeople(card.markers))] : []),
      ...(card.basedOn !== (item.current?.version ?? null) ? [`A base mudou: esta versão partiu ${card.basedOn === null ? "do zero" : `da v${card.basedOn}`}, e ${item.current ? `a v${item.current.version} está em vigor` : "ela não está mais em vigor"}.`] : []),
    ],
    notes: agentText(card.agentOpinion?.text ?? ""),
    choices: [{ decision: "rejected", label: "Recusar", needsReason: true }, { decision: "changes_requested", label: "Pedir mudanças", needsReason: true }, { decision: "approved", label: "Aprovar" }],
    reasons: library.config.rejectionReasons.map((id) => ({ id, label: REASON_LABELS[id] ?? id })),
    art: { sheetPng: sheet.png.toString("base64"), columns: sheet.columns, frameWidth: width, frameHeight: height, animations },
  };
}

export function reviewStandard({ card, proposalHash }: StandardEntry): Review {
  const source = { document: "um documento", person: "algo que você disse", approved_art: "a arte já aprovada" }[card.source.kind];
  return {
    ...identify("standard", card.id, proposalHash),
    title: "Decisão da biblioteca: regra de arte",
    facts: [
      cut(`Regra ${named(card.id)} para ${describeSubject(card.subject) ? named(describeSubject(card.subject)) : "o projeto todo"}`),
      ...(card.limit ? [`O programa vai conferir: ${limitForPeople(card.limit)}`] : []),
      ...(card.replaces ? [`No lugar da regra ${named(card.replaces)}`] : []),
    ],
    notes: [...agentText(`Regra: ${card.rule}`, 6), ...agentText(`Origem, segundo a IA, ${source}: ${card.source.text}`, 6)],
    choices: [{ decision: "rejected", label: "Recusar" }, { decision: "approved", label: "Confirmar" }],
  };
}

/** Every tag as it plays, and the whole timeline when some frame is in no tag. */
function playbacks({ frames }: CandidateCard): Array<{ name: string; tag: boolean; frameNumbers: number[] }> {
  const inspection = { width: frames.width, height: frames.height, colorMode: "rgb", layers: [], tags: frames.tags, frames: frames.durationsMs.map((durationMs, index) => ({ frameNumber: index + 1, durationMs })) };
  const tags = [...new Set(frames.tags.map(({ name }) => name))].map((tagName) => ({ name: tagName, tag: true, frameNumbers: resolveAnimationPlayback(inspection, { tagName }).frameNumbers }));
  const seen = new Set(tags.flatMap(({ frameNumbers }) => frameNumbers));
  const all = inspection.frames.map(({ frameNumber }) => frameNumber);
  return seen.size === all.length ? tags : [...tags, { name: all.length === 1 ? "quadro 1" : tags.length ? `todos, com ${listNumbers(all.filter((frame) => !seen.has(frame)))} sem tag` : "linha do tempo", tag: false, frameNumbers: all }];
}

const asList = (value: unknown): string[] => Array.isArray(value) ? value.map(String) : [];

function enlargeCanvas(image: ImageBuffer, width: number, height: number): ImageBuffer {
  if (image.width === width && image.height === height) return image;
  const data = new Uint8Array(width * height * 4), left = (width - image.width) >> 1, top = height - image.height;
  for (let y = 0; y < image.height; y++) data.set(image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4), ((top + y) * width + left) * 4);
  return { width, height, data };
}

export { nameOf as nameWaiting };
