import type { ImageBuffer } from "../../../src/image/png.js";
import type { Region } from "./canvas.js";

export const PROBLEMS = [
  "proportion",
  "jitter",
  "foot_sliding",
  "missing_part",
  "frame_inconsistency",
  "broken_outline",
  "palette",
  "lighting",
  "inbetween",
  "surface",
] as const;
export type Problem = (typeof PROBLEMS)[number];

/**
 * Rules that can rightly accuse each problem. A warning from any other rule may be a coincidence,
 * often one that the correct drawing raises too, so it does not count as a hit.
 */
export const RULES_FOR: Readonly<Record<Problem, readonly string[]>> = {
  proportion: ["proportion_change", "occupied_area_spike", "bounds_change_spike"],
  jitter: ["body_jitter", "visual_center_jump", "anomalous_cel_position_jump"],
  foot_sliding: ["foot_sliding", "contact_point_displacement"],
  missing_part: ["missing_part", "proportion_change", "occupied_area_spike"],
  frame_inconsistency: [
    "part_color_change", "palette_variation", "facing_flip", "proportion_change", "occupied_area_spike", "unexpected_duplicate_frame", "loop_continuity_mismatch",
  ],
  broken_outline: ["broken_outline"],
  palette: ["near_twin_colors", "off_palette_color", "partial_alpha_edge"],
  lighting: ["orphan_pixel", "stray_pixel", "banding", "pillow_shading", "isolated_pixel_flicker", "part_color_change"],
  inbetween: ["body_gap", "outline_loss", "blended_frame", "proportion_change", "occupied_area_spike", "missing_part", "body_jitter"],
  surface: ["tile_seam"],
};

export interface Locomotion {
  kind: "in_place" | "travelling";
  /** Pixels the character advances per frame. */
  stridePx: number;
  facing: "left" | "right";
}

interface CaseBase {
  id: string;
  problem: Problem;
  /** "defect" was planted on purpose; "sound" is correct art that must not raise a warning. */
  verdict: "defect" | "sound";
}

export interface StillCase extends CaseBase {
  kind: "still";
  image: ImageBuffer;
  palette?: string[];
  asTile?: boolean;
  /** Where the planted defect is. */
  region?: Region;
  /** Art so plain that even a note about it is noise: flat fills and seamless tiles. */
  silent?: boolean;
}

export interface SequenceCase extends CaseBase {
  kind: "sequence";
  frames: ImageBuffer[];
  loop: boolean;
  durationsMs?: number[];
  locomotion?: Locomotion;
  /** One-based numbers of the frames that carry the planted defect. */
  defectFrames?: number[];
}

export type VisualCase = StillCase | SequenceCase;

/** Collects cases and refuses repeated names or incomplete defects. */
export class CaseBook {
  public readonly cases: VisualCase[] = [];

  public constructor(private readonly prefix: string) {}

  private push(entry: VisualCase): void {
    if (this.cases.some((other) => other.id === entry.id)) throw new Error(`Repeated case: ${entry.id}`);
    this.cases.push(entry);
  }

  public soundStill(problem: Problem, name: string, image: ImageBuffer, options: { palette?: string[]; asTile?: boolean; silent?: boolean } = {}): void {
    this.push({ id: `${this.prefix}/${problem}/sound/${name}`, problem, verdict: "sound", kind: "still", image, ...options });
  }

  public badStill(
    problem: Problem, name: string, image: ImageBuffer, region: Region, options: { palette?: string[]; asTile?: boolean } = {}
  ): void {
    this.push({ id: `${this.prefix}/${problem}/defect/${name}`, problem, verdict: "defect", kind: "still", image, region, ...options });
  }

  public soundSequence(
    problem: Problem, name: string, frames: ImageBuffer[], options: { loop?: boolean; durationsMs?: number[]; locomotion?: Locomotion } = {}
  ): void {
    this.push({ id: `${this.prefix}/${problem}/sound/${name}`, problem, verdict: "sound", kind: "sequence", frames, ...options, loop: options.loop ?? true });
  }

  public badSequence(
    problem: Problem, name: string, frames: ImageBuffer[], defectFrames: number[],
    options: { loop?: boolean; durationsMs?: number[]; locomotion?: Locomotion } = {}
  ): void {
    if (defectFrames.length === 0 || defectFrames.some((frame) => frame < 1 || frame > frames.length)) {
      throw new Error(`Case ${name} must name the frames with the planted defect.`);
    }
    this.push({
      id: `${this.prefix}/${problem}/defect/${name}`, problem, verdict: "defect", kind: "sequence", frames, defectFrames,
      ...options, loop: options.loop ?? true,
    });
  }
}
