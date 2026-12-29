import type { ReviewAspect } from "../image/artReview.js";
import type { PixelArtRule } from "../image/pixelLint.js";
import type { ALL_TEMPORAL_RULES } from "../image/temporalAnalysis.js";
import type { Deviation } from "../project-profile/check.js";
import { listNumbers } from "../image/numberRuns.js";

/** What the person reads about each rule of the analyses. */
export const RULE_LABELS: Record<PixelArtRule | (typeof ALL_TEMPORAL_RULES)[number], string> = {
  broken_outline: "contorno com falha", orphan_pixel: "pixel solto", stray_pixel: "pixel solto", banding: "faixas de cor", pillow_shading: "sombra de almofada",
  near_twin_colors: "cores quase iguais", off_palette_color: "cor fora da paleta", partial_alpha_edge: "borda meio transparente", tile_seam: "emenda visível",
  missing_part: "peça que some", outline_loss: "contorno que some", proportion_change: "proporção que muda", foot_sliding: "pé que desliza", visual_center_jump: "pulo",
  bounds_change_spike: "tamanho que muda de repente", occupied_area_spike: "tamanho que muda de repente", adjacent_pixel_diff_spike: "mudança brusca", palette_variation: "cor que muda",
  isolated_pixel_flicker: "pixel que pisca", duration_inconsistency: "duração fora do ritmo", loop_continuity_mismatch: "emenda do ciclo", unexpected_duplicate_frame: "quadro repetido",
  anomalous_cel_position_jump: "camada que pula", contact_point_displacement: "contato que sai do lugar", rigid_region_instability: "peça rígida que muda",
  part_color_change: "peça que muda de cor", body_jitter: "corpo que treme", body_gap: "buraco no corpo", blended_frame: "quadro misturado com o vizinho", facing_flip: "figura virada para o outro lado", symmetry_drift: "lados diferentes",
};

const ASPECT_LABELS: Record<ReviewAspect | "lesson" | "own" | "posture" | "overlap" | "readability", string> = { own: "fraqueza que ela mesma viu", posture: "postura", overlap: "sobreposição", readability: "leitura", lesson: "problema já apontado em outra arte", contact: "encontro das partes", light: "luz", volume: "volume", anatomy: "anatomia", proportion: "proporção e lugar das partes", coherence: "coerência" };
interface Asked { aspect: string; lesson?: string; place?: string; /** Of a limit: what was tried, or who asked to keep it. */ tried?: string }
/** Why something weak stays: the person who approves decides by it. */
const whyItStays = (limits: ReadonlyArray<{ aspect: string; tried?: string; notTried?: string; lesson?: string; place?: string }>): string[] => limits.slice(0, 3).flatMap(({ tried, notTried, ...asked }) => [
  ...(tried ? [`Sobre ${aspectForPeople(asked)}, segundo a IA: ${tried.slice(0, 180)}`] : []), ...(notTried ? [`Antes disso, o revisor tinha dito que faltava tentar: ${notTried.slice(0, 180)}`] : []),
]);
export const aspectForPeople = ({ aspect, lesson }: Asked): string => `${(ASPECT_LABELS as Record<string, string>)[aspect] ?? aspect}${lesson === undefined ? "" : ` “${lesson}”`}`;

type ReviewPoints<Point> = Record<"toFix" | "takenBack" | "doubtsSetAside", ReadonlyArray<Point>> & { limits?: ReadonlyArray<Point> };

/** What the person reads about the review that the AI made of its own art, one line for each thing. */
export function selfReviewForPeople({ frames, reviewed, toFix, takenBack, doubtsSetAside, limits = [], notLookedAgain = [] }: { notLookedAgain?: readonly number[]; frames: number; reviewed: number } & ReviewPoints<Asked>): string[] {
  const again = notLookedAgain.length ? [`Corrigiu e não olhou de novo: quadro ${notLookedAgain.slice(0, 8).join(", ")}${notLookedAgain.length > 8 ? " e outros" : ""}.`] : [];
  if (reviewed === 0) return ["A IA não revisou esta arte por aspecto (encontro das partes, luz, volume, anatomia, proporção, coerência).", ...again];
  const which = (points: readonly Asked[]): string => [...new Set(points.map(aspectForPeople))].join(", ");
  const nothing = toFix.length + takenBack.length + doubtsSetAside.length + limits.length === 0;
  return [
    `A IA revisou por aspecto ${reviewed} de ${frames} ${frames === 1 ? "quadro" : "quadros"}${toFix.length ? ` e diz que ainda falta corrigir: ${which(toFix)}` : nothing ? " e não achou mais o que corrigir" : ""}. É a opinião dela.`,
    ...again,
    ...(limits.length ? [`A IA acha fraco e deixou como está, porque tentou e não melhorou ou porque você pediu para manter: ${which(limits)}.`, ...whyItStays(limits)] : []),
    ...(takenBack.length ? [`A IA disse que faltava corrigir e depois que está certo, sem mudar o desenho: ${which(takenBack)}.`] : []),
    ...(doubtsSetAside.length ? [`O programa ficou em dúvida, e a IA respondeu que está certo ou é de propósito: ${which(doubtsSetAside)}.`] : []),
  ];
}

/** The same, for the points that a person accepts by approving. What the agent waved away is short, and one line for each aspect. */
export function reviewPointsForPeople({ toFix, takenBack, doubtsSetAside, limits = [] }: ReviewPoints<Asked & { frame: number; seen: string }>): Array<{ from: "agent" | "program"; text: string }> {
  const waved = new Map<string, { label: string; frames: Set<number>; say: string }>();
  for (const point of [...doubtsSetAside, ...takenBack]) {
    const { frame } = point, label = aspectForPeople(point);
    const has = (points: ReadonlyArray<Asked & { frame: number }>): boolean => points.some((other) => other.frame === frame && aspectForPeople(other) === label);
    const say = !has(takenBack) ? "em dúvida, e a IA disse que está certo" : `${has(doubtsSetAside) ? "em dúvida, e " : ""}a IA disse para corrigir e depois que está certo, sem mudar o desenho`;
    const group = waved.get(`${label} ${say}`) ?? { label, frames: new Set<number>(), say };
    group.frames.add(frame);
    waved.set(`${label} ${say}`, group);
  }
  return [
    ...toFix.map(({ frame, seen, ...asked }) => ({ from: "agent" as const, text: `${aspectForPeople(asked)}, quadro ${frame}: ${seen}`.slice(0, 200) })),
    ...limits.map(({ frame, seen, ...asked }) => ({ from: "agent" as const, text: `Fraco, e ficou como está. ${aspectForPeople(asked)}, quadro ${frame}: ${seen}`.slice(0, 200) })),
    ...[...waved.values()].map(({ label, frames, say }) => ({ from: "program" as const, text: `${named(label, listNumbers([...frames].sort((left, right) => left - right)))} ${say}` })),
  ];
}

/** A rule that this version does not have, such as one in an old file, keeps its own name. */
const labelOf = (rule: string): string => (RULE_LABELS as Record<string, string>)[rule] ?? rule;

const named = (label: string, frames: string): string => `${label} (${/^\d+$/.test(frames) ? "quadro" : "quadros"} ${frames})`;
export const warningForPeople = (rule: string, frames: string): string => named(labelOf(rule), frames);

/** What differs from the profile of the project. */
const PROFILE_LABELS: Record<Deviation["rule"], string> = {
  asset_id: "nome fora do padrão", faction: "facção desconhecida", type: "tipo desconhecido", category: "categoria desconhecida", size: "tamanho de tela fora do perfil",
  color: "cor fora da paleta da facção", partial_alpha: "pixel meio transparente", tag_name: "nome de tag fora do padrão", action: "ação fora do perfil", direction: "direção que falta ou sobra",
  frame_count: "número de quadros fora da faixa", loop: "repetição diferente do perfil", anchor: "âncora que falta ou sobra", event: "evento que falta ou sobra", tile_seam: "emenda entre tiles",
};
const profileLabel = (rule: string): string => (PROFILE_LABELS as Record<string, string>)[rule] ?? rule;

export function deviationsForPeople(deviations: ReadonlyArray<{ rule: string; frames?: readonly number[] }>): string[] {
  const groups = new Map<string, Set<number>>();
  for (const { rule, frames = [] } of deviations) { const group = groups.get(rule) ?? new Set<number>(); frames.forEach((frame) => group.add(frame)); groups.set(rule, group); }
  return [...groups].map(([rule, frames]) => frames.size ? named(profileLabel(rule), listNumbers([...frames].sort((left, right) => left - right))) : profileLabel(rule));
}

/** One text for each thing that a person can recognize, with all of its frames. */
export function warningsForPeople(warnings: ReadonlyArray<{ rule: string; frames: readonly number[] }>): string[] {
  const groups = new Map<string, { rule: string; frames: Set<number> }>();
  for (const { rule, frames } of warnings) {
    const label = labelOf(rule), group = groups.get(label) ?? { rule, frames: new Set<number>() };
    for (const frame of frames) group.frames.add(frame);
    groups.set(label, group);
  }
  return [...groups.values()].map(({ rule, frames }) => warningForPeople(rule, listNumbers([...frames].sort((left, right) => left - right))));
}

/** Of the texts in the window, at least, in points of the interface. */
export const TEXT_WIDTH = 480;
/** How much of the window a text takes, never less than it really does. The exact lines are made by the editor. */
export const roughWidth = (text: string): number => [...text].reduce((width, letter) => width + (/[a-z0-9 .,;:'()_/-]/.test(letter) ? 6 : /[\x20-\xff]/.test(letter) ? 9 : 14), 0);

/** Something that a person has to read whole, in one line. */
export function pointText(text: string): string {
  const letters = [...text.replace(/[\p{C}\p{Z}]+/gu, " ").replace(/;/g, ",").trim()];
  if (roughWidth(letters.join("")) <= TEXT_WIDTH) return letters.join("");
  while (roughWidth(letters.join("")) > TEXT_WIDTH - 18) letters.pop();
  return `${letters.join("")}...`;
}

/** Why something was held back before it was shown to a person. */
export type HeldCause = "to_fix" | "taken_back" | "not_answered" | "not_looked_again" | "needs_another_look" | "pointed_out_before" | "no_outside_look";
const HELD_FOR_PEOPLE: Record<HeldCause, string> = {
  to_fix: "com algo por corrigir", taken_back: "com algo que a IA disse para corrigir e deixou como estava", not_answered: "sem resposta da IA ao que o revisor achou", not_looked_again: "sem a IA olhar de novo o que corrigiu",
  needs_another_look: "sem outra revisão de fora, embora a última tenha deixado algo em aberto", pointed_out_before: "com algo que a IA deixou como está num lugar que você já criticou", no_outside_look: "sem a revisão de fora que este projeto pede",
};
/** What the person reads when something that was held is shown anyway. */
export const shownAnyway = (causes: readonly HeldCause[], reason: string): string => `Mostrado ${causes.map((cause) => HELD_FOR_PEOPLE[cause]).join(", e ")}. O motivo, segundo a IA: ${reason}`;

/** What stays as it is where the person had already criticized: their words, and what the AI says of it. */
export const pointedOutForPeople = (there: ReadonlyArray<{ aspect: string; seen: string; quoted: string }>): string[] => there.slice(0, 3).map(({ aspect, seen, quoted }) =>
  `Você já criticou este lugar${quoted ? ` (“${quoted.slice(0, 90)}”)` : ""}, e a IA deixou como está (${aspectForPeople({ aspect })}): “${seen.slice(0, 110)}”`);

interface Seen { aspect: string; seen: string }
interface OutsideReview {
  frames: number; framesLooked: number; reviewer: { role: string; knew: string[] } | null; blind: boolean; guided?: boolean; satisfactory: boolean; missing: string[]; limits: ReadonlyArray<Seen & { tried?: string; notTried?: string }>; disagreed: ReadonlyArray<Seen & { why: string }>;
  toFix: ReadonlyArray<Seen>; back: string[]; notMet: string[]; missedSmall: number; disputed: ReadonlyArray<Seen & { why: string }>; earlier: ReadonlyArray<Seen>; earlierAside: ReadonlyArray<Seen>; lost: number;
}
const REVIEWERS: Record<string, string> = { other_agent: "outra IA", person: "uma pessoa", artist: "a própria IA que desenhou" };

/** What the person reads about the look of somebody else. Who that was is what the agent wrote down. */
export function outsideReviewForPeople(review: OutsideReview | null): string[] {
  const names = (some: ReadonlyArray<{ aspect: string }>): string => [...new Set(some.map(aspectForPeople))].join(", ");
  const before = !review ? [] : [
    ...(review.earlier.length ? [`Uma revisão de fora viu um desenho anterior a este e deixou em aberto: ${names(review.earlier)}. “${review.earlier[0].seen.slice(0, 120)}”`] : []),
    ...(review.earlierAside.length ? [`Num desenho anterior a este, o revisor criticou, e a IA discordou ou deixou como estava: ${names(review.earlierAside)}. “${review.earlierAside[0].seen.slice(0, 120)}”`] : []),
    ...(review.lost ? ["Uma revisão de fora desta arte se perdeu ou foi alterada depois de escrita, e não conta."] : []),
  ];
  if (!review?.reviewer) return ["Ninguém além de quem desenhou olhou esta arte como ela está.", ...before];
  const { frames, framesLooked, reviewer, blind, guided, satisfactory, limits, disagreed, toFix, back, notMet, missedSmall, disputed } = review;
  const how = blind ? `só pelas imagens${guided ? ", com perguntas que vieram de revisões anteriores" : ""}` : reviewer.knew.includes("artist_reasons") ? "já sabendo as razões de quem desenhou" : "sabendo do pedido, de críticas anteriores ou de outra versão";
  return [
    `Segundo a IA, quem revisou foi ${REVIEWERS[reviewer.role] ?? reviewer.role}, ${how}.${framesLooked < frames ? ` Viu ${framesLooked} de ${frames} quadros.` : ""}${satisfactory ? "" : " Essa revisão ainda não vale: falta parte dela, ou deixou passar algo que quem desenhou via."}`,
    ...before,
    ...(toFix.length ? [`O revisor achou e ainda falta corrigir: ${names(toFix)}.`] : []),
    ...(missedSmall ? [`Ele não achou ${missedSmall} ${missedSmall === 1 ? "ponto que quem desenhou via e que ele acha pequeno" : "pontos que quem desenhou via e que ele acha pequenos"}.`] : []),
    ...disputed.slice(0, 2).map(({ seen, why }) => `Quem desenhou via um defeito: “${seen.slice(0, 100)}” Para o revisor não é: “${why.slice(0, 100)}”`),
    ...notMet.slice(0, 3).map((words) => `O revisor diz que este pedido não está todo na arte: “${words.slice(0, 160)}”`),
    ...(back.length ? [`O revisor diz que voltou um problema já apontado: ${back.join(", ")}.`] : []),
    ...(limits.length ? [`O revisor achou, e a IA deixou como está, porque tentou e não melhorou ou porque você pediu para manter: ${names(limits)}.`, ...whyItStays(limits)] : []),
    ...disagreed.slice(0, 3).map(({ aspect, seen, why }) => `O revisor criticou (${aspectForPeople({ aspect })}): ${seen.slice(0, 120)} A IA discorda: ${why.slice(0, 120)}`),
  ];
}

/** What somebody else found and is still there, for the window of an approval. */
export function outsidePointsForPeople({ toFix, open, limits, disagreed }: { toFix: ReadonlyArray<{ aspect: string; seen: string }>; open: ReadonlyArray<{ aspect: string; seen: string }>; limits: ReadonlyArray<{ finding: { aspect: string; seen: string } }>; disagreed: ReadonlyArray<{ finding: { aspect: string; seen: string } }> }): Array<{ from: "agent"; text: string }> {
  const say = (found: ReadonlyArray<{ aspect: string; seen: string }>, how: string): Array<{ from: "agent"; text: string }> => found.map(({ aspect, seen }) => ({ from: "agent", text: `O revisor achou${how}. ${aspectForPeople({ aspect })}: ${seen}`.slice(0, 200) }));
  return [...say([...toFix, ...open], ""), ...say(disagreed.map(({ finding }) => finding), ", e quem desenhou discorda"), ...say(limits.map(({ finding }) => finding), ", e ficou como está")];
}
