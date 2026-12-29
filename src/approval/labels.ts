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

const ASPECT_LABELS: Record<ReviewAspect | "lesson", string> = { lesson: "problema já apontado em outra arte", contact: "encontro das partes", light: "luz", volume: "volume", anatomy: "anatomia", proportion: "proporção e lugar das partes", coherence: "coerência" };
interface Asked { aspect: string; lesson?: string }
export const aspectForPeople = ({ aspect, lesson }: Asked): string => `${(ASPECT_LABELS as Record<string, string>)[aspect] ?? aspect}${lesson === undefined ? "" : ` “${lesson}”`}`;

type ReviewPoints<Point> = Record<"toFix" | "takenBack" | "doubtsSetAside", ReadonlyArray<Point>>;

/** What the person reads about the review that the AI made of its own art, one line for each thing. */
export function selfReviewForPeople({ frames, reviewed, toFix, takenBack, doubtsSetAside }: { frames: number; reviewed: number } & ReviewPoints<Asked>): string[] {
  if (reviewed === 0) return ["A IA não revisou esta arte por aspecto (encontro das partes, luz, volume, anatomia, proporção, coerência)."];
  const which = (points: readonly Asked[]): string => [...new Set(points.map(aspectForPeople))].join(", ");
  const nothing = toFix.length + takenBack.length + doubtsSetAside.length === 0;
  return [
    `A IA revisou por aspecto ${reviewed} de ${frames} ${frames === 1 ? "quadro" : "quadros"}${toFix.length ? ` e diz que ainda falta corrigir: ${which(toFix)}` : nothing ? " e não achou mais o que corrigir" : ""}. É a opinião dela.`,
    ...(takenBack.length ? [`A IA disse que faltava corrigir e depois que está certo, sem mudar o desenho: ${which(takenBack)}.`] : []),
    ...(doubtsSetAside.length ? [`O programa ficou em dúvida, e a IA respondeu que está certo ou é de propósito: ${which(doubtsSetAside)}.`] : []),
  ];
}

/** The same, for the points that a person accepts by approving. What the agent waved away is short, and one line for each aspect. */
export function reviewPointsForPeople({ toFix, takenBack, doubtsSetAside }: ReviewPoints<Asked & { frame: number; seen: string }>): Array<{ from: "agent" | "program"; text: string }> {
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
  frame_count: "número de quadros fora da faixa", loop: "repetição diferente do perfil", anchor: "âncora que falta ou sobra", event: "evento que falta ou sobra",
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
