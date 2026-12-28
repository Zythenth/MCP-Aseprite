import { CaseBook } from "../support/cases.js";
import { rgb, sameColor, type Canvas } from "../support/canvas.js";
import { accompanied, flyer, idler, render, soundVariations, squasher, swordsman, walker, type Motion } from "../figures/variations.js";

const LINE = rgb("#221E2E");
const repaint = (hex: string) => (color: ReturnType<typeof rgb>) => sameColor(color, LINE) ? color : rgb(hex);
const spoil = (motion: Motion, steps: readonly number[], change: (frame: Canvas) => Canvas): Canvas[] => render(motion).map((frame, step) => steps.includes(step) ? change(frame) : frame);

/** Correct movements with other amplitudes, and the same defects planted for one frame and for two in a row. */
export function buildVariations(): CaseBook {
  const book = new CaseBook("variations");
  const everyMotion = soundVariations();
  for (const motion of everyMotion) book.soundSequence("jitter", motion.name, render(motion), { loop: motion.loop });
  // One in three of the characters is enough to notice a rule that takes the company for a part of the body.
  const characters = everyMotion.filter((motion) => motion.parts);
  for (const company of ["shadow", "orbiting", "standing"] as const) characters.forEach((motion, index) => {
    if (index % 3 === 0) book.soundSequence("missing_part", `${motion.name}-${company}`, accompanied(render(motion), company), { loop: motion.loop });
  });

  const still = Array.from({ length: 8 }, () => [0, 0] as const);
  const bases = [
    walker({ count: 6, arm: 3, leg: 3 }), walker({ count: 8, arm: 2, leg: 4 }), walker({ count: 8, arm: 4, leg: 3, lined: false }),
    idler("breath", still, { breath: [0, 0, 1, 1, 1, 1, 0, 0] }), squasher(8, 2, "smooth"), flyer(8, 6), swordsman([80, 85, 90, 95, 90, 85], "guard", true),
  ];
  for (const motion of bases) for (const length of [1, 2]) for (const start of [1, 3]) {
    const steps = Array.from({ length }, (_, offset) => start + offset), numbers = steps.map((step) => step + 1);
    const label = `${motion.name}-at${start + 1}${length === 2 ? "-two-frames" : ""}`;
    for (const part of motion.parts ?? []) {
      book.badSequence("missing_part", `${part}-${label}`, render(motion, (frame) => steps.includes(frame) ? { omit: [part] } : {}), numbers, { loop: motion.loop });
    }
    const part = motion.repainted!;
    book.badSequence("frame_inconsistency", `${part}-repainted-${label}`, render(motion, (frame) => steps.includes(frame) ? { recolor: { [part]: repaint("#3E8E5A") } } : {}), numbers, { loop: motion.loop });
    book.badSequence("frame_inconsistency", `${part}-vivid-${label}`, render(motion, (frame) => steps.includes(frame) ? { recolor: { [part]: repaint("#FF9C3C") } } : {}), numbers, { loop: motion.loop });
    book.badSequence("frame_inconsistency", `all-vivid-${label}`, spoil(motion, steps, (frame) => frame.mapSolid(repaint("#FF9C3C"))), numbers, { loop: motion.loop });
    book.soundSequence("frame_inconsistency", `hit-flash-${label}`, spoil(motion, steps, (frame) => frame.mapSolid(repaint("#FFFFFF"))), { loop: motion.loop });
    book.badSequence("jitter", `sideways-${label}`, render(motion, (frame) => steps.includes(frame) ? { shift: [3, 0] } : {}), numbers, { loop: motion.loop });
    for (const company of ["shadow", "orbiting", "standing"] as const) {
      book.badSequence("jitter", `sideways-${company}-${label}`, accompanied(render(motion, (frame) => steps.includes(frame) ? { shift: [4, 0] } : {}), company), numbers, { loop: motion.loop });
    }
    if (motion.sized) for (const [name, size] of [["bigger", 1.25], ["smaller", 0.75]] as const) {
      book.badSequence("proportion", `${motion.sized}-${name}-${label}`, render(motion, (frame) => steps.includes(frame) ? { scale: { [motion.sized!]: size } } : {}), numbers, { loop: motion.loop });
    }
    book.badSequence("proportion", `bigger-${label}`, spoil(motion, steps, (frame) => frame.resizedFigure(1.2, 1.2)), numbers, { loop: motion.loop });
    book.badSequence("lighting", `dirt-${label}`, spoil(motion, steps, (frame) => {
      const box = frame.bounds()!;
      return frame.clone().set(box.x, Math.max(0, box.y - 3), rgb("#7A5A3A")).set(box.x + 1, Math.max(0, box.y - 3), rgb("#7A5A3A"));
    }), numbers, { loop: motion.loop });
  }
  return book;
}
