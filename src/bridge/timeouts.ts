import { COMMAND_TIMEOUT_MS, MAX_COMMAND_TIMEOUT_MS, MAX_PAINTING_MS } from "../config.js";
import { contractOf, type CommandAccess } from "./contracts/commands.js";

/** How many times the timeout of a small command each kind of work may take. */
const FACTOR: Record<CommandAccess, number> = {
  read: 1, context: 1, paint: 1, structure: 1, history: 1, fill: 2, document: 2, composite: 4, file: 8,
};
/** They go through the pixels of every frame, or wait for a file. */
const SLOW_READS: ReadonlyMap<string, number> = new Map([["render_animation_gif", 8], ["get_canvas", 2], ["load_reference_image", 2], ["inspect_animation", 2]]);
const MS_PER_ITEM = 0.2;

/** Pixels, points, tiles and steps, also the ones inside of steps. */
function itemsIn(value: unknown): number {
  if (Array.isArray(value)) return value.length + (typeof value[0] === "object" ? value.reduce((total: number, item) => total + itemsIn(item), 0) : 0);
  if (value === null || typeof value !== "object") return 0;
  return Object.values(value).reduce((total: number, item) => total + itemsIn(item), 0);
}

/** How long to wait for a command, from what it has to do. ASEPRITE_COMMAND_TIMEOUT is for the small ones. */
export function commandTimeout(command: string, params: Record<string, unknown> = {}, base = COMMAND_TIMEOUT_MS): number {
  const factor = SLOW_READS.get(command) ?? FACTOR[contractOf(command)?.access ?? "read"];
  // The user may be drawing in the middle, and the painting waits.
  const painting = params.intervalMs ? MAX_PAINTING_MS * 2 : 0;
  return Math.min(MAX_COMMAND_TIMEOUT_MS, Math.round(base * factor + itemsIn(params) * MS_PER_ITEM + painting));
}
