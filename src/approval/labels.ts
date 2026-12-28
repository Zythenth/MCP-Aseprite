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
