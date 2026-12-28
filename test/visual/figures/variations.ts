import { assemble, type Part, type Tweaks } from "../support/assembly.js";
import { Canvas, rgb, seeded, type Rgba } from "../support/canvas.js";

/**
 * The same kinds of movement drawn many times with other amplitudes, frame counts and playback.
 * A rule that accuses one of these and not its sibling is balanced on a number.
 */
export interface Motion {
  name: string;
  loop: boolean;
  frames: number;
  draw: (frame: number, tweaks?: Tweaks) => Canvas;
  /** Parts that can be left out or repainted to plant a defect. */
  parts?: readonly string[];
  /** Part large enough that a wrong color in it cannot be taken for a lamp. */
  repainted?: string;
  /** Rigid part whose size must not change. */
  sized?: string;
}

const LINE = rgb("#221E2E");
const TONES = { cloth: rgb("#4F7A8C"), dark: rgb("#33505F"), light: rgb("#8DB6BF"), skin: rgb("#D8A47F"), strap: rgb("#7A5A3A"), lamp: rgb("#FFE66B"), steel: rgb("#8A8794") };
const wave = (frame: number, count: number, shift = 0): number => Math.sin(2 * Math.PI * (frame / count + shift));

interface WalkerOptions { count: number; arm: number; leg: number; bob?: number; lined?: boolean; loop?: boolean; lamp?: readonly number[]; frames?: number }

export function walker({ count, arm, leg, bob = 1, lined = true, loop = true, lamp, frames = count }: WalkerOptions): Motion {
  const outline = lined ? LINE : undefined;
  const draw = (frame: number, tweaks: Tweaks = {}): Canvas => {
    const swing = Math.round(arm * wave(frame, count)), stride = Math.round(leg * wave(frame, count)), dip = Math.round(bob * Math.abs(wave(frame, count)));
    const raise = (phase: number): number => Math.max(0, Math.round(2 * wave(frame, count, phase)));
    const legPart = (offset: number, lift: number, color: Rgba) => (c: Canvas): void => { c.limb(17, 21 + dip, 17 + offset, 29 - lift, 3, color).rect(16 + offset, 29 - lift, 4, 1, color); };
    const armPart = (offset: number, color: Rgba) => (c: Canvas): void => { c.limb(17, 13 + dip, 17 + offset, 20 + dip, 2, color).rect(17 + offset, 20 + dip, 2, 2, TONES.skin); };
    const parts: Part[] = [
      { id: "farArm", outline, draw: armPart(swing, TONES.dark) },
      { id: "farLeg", outline, draw: legPart(-stride, raise(0.25), TONES.dark) },
      { id: "nearLeg", outline, draw: legPart(stride, raise(0.75), TONES.cloth) },
      { id: "bag", outline, draw: (c) => { c.rect(9, 12 + dip, 4, 7, TONES.strap); } },
      { id: "torso", outline, draw: (c) => { c.rect(13, 11 + dip, 9, 10, (x) => x < 15 ? TONES.light : TONES.cloth); } },
      { id: "head", outline, draw: (c) => { c.ellipse(17.5, 6 + dip, 4, 4, (_x, y) => y < 4 + dip ? TONES.strap : TONES.skin).set(20, 6 + dip, LINE); } },
      { id: "nearArm", outline, draw: armPart(-swing, TONES.cloth) },
      { id: "lamp", draw: (c) => { c.rect(18, 13 + dip, 2, 2, lamp?.includes(frame) ? TONES.lamp : TONES.dark); } },
    ];
    return assemble(36, 34, parts, tweaks);
  };
  return { name: `walker-${count}f-arm${arm}-leg${leg}${bob ? "" : "-flat"}${lined ? "" : "-unlined"}${lamp ? `-lamp${lamp.join("")}` : ""}${frames < count ? "-part" : ""}${loop ? "" : "-once"}`, loop, frames, draw, parts: ["bag", "head", "nearArm"], repainted: "bag", sized: "head" };
}

export function squasher(count: number, amount: number, style: "smooth" | "snap", loop = true): Motion {
  const draw = (frame: number, tweaks: Tweaks = {}): Canvas => {
    const value = style === "smooth" ? Math.round(amount * wave(frame, count)) : [0, amount, 0, -Math.ceil(amount / 2)][Math.floor(frame * 4 / count) % 4];
    const radiusX = 9 + value, radiusY = 63 / radiusX, y = 27 - radiusY;
    return assemble(40, 30, [
      { id: "body", outline: LINE, draw: (c) => { c.ellipse(19.5, y, radiusX, radiusY, (px, py) => py < y - radiusY / 3 ? rgb("#E59BB2") : px > 19.5 + radiusX / 2 ? rgb("#8F3F6B") : rgb("#C6628D")); } },
      { id: "horn", outline: LINE, draw: (c) => { c.rect(19, Math.round(y - radiusY) - 3, 2, 4, rgb("#EFE3C2")); } },
      { id: "eyes", draw: (c) => { c.rect(16, Math.round(y), 2, 2, LINE).rect(22, Math.round(y), 2, 2, LINE); } },
    ], tweaks);
  };
  return { name: `squasher-${count}f-${amount}px-${style}${loop ? "" : "-once"}`, loop, frames: count, draw, parts: ["horn"], repainted: "body" };
}

/** A crate with a marked face that turns around its vertical axis. */
export function spinner(count: number, loop: boolean, outlined = true): Motion {
  const draw = (frame: number, tweaks: Tweaks = {}): Canvas => {
    const angle = frame / count * Math.PI * 2;
    const front = Math.round(9 * Math.abs(Math.cos(angle))), side = Math.round(9 * Math.abs(Math.sin(angle)));
    const left = 14 - Math.floor((front + side) / 2);
    return assemble(30, 26, [{
      id: "crate", outline: outlined ? LINE : undefined,
      draw: (c) => {
        c.rect(left, 5, front, 15, Math.cos(angle) >= 0 ? rgb("#B98B4E") : rgb("#8D6636")).rect(left + front, 5, side, 15, Math.sin(angle) >= 0 ? rgb("#6E4E2E") : rgb("#9E7440"));
        if (Math.cos(angle) > 0.4) c.rect(left + Math.floor(front / 3), 10, Math.max(1, Math.floor(front / 3)), 5, rgb("#D9D2C0"));
      },
    }], tweaks);
  };
  return { name: `spinner-${count}f${loop ? "" : "-once"}${outlined ? "" : "-unlined"}`, loop, frames: loop ? count : count + 1, draw };
}

export function swordsman(angles: readonly number[], name: string, loop = false): Motion {
  const draw = (frame: number, tweaks: Tweaks = {}): Canvas => {
    const angle = angles[frame] * Math.PI / 180, lean = Math.round(2 * Math.cos(angle));
    const handX = 20 + Math.round(5 * Math.cos(angle)), handY = 17 - Math.round(5 * Math.sin(angle));
    return assemble(52, 40, [
      { id: "legs", outline: LINE, draw: (c) => { c.rect(14, 25, 3, 9, TONES.dark).rect(20, 25, 3, 9, TONES.cloth); } },
      { id: "torso", outline: LINE, draw: (c) => { c.rect(14 + lean, 14, 9, 11, (x) => x < 17 + lean ? TONES.light : TONES.cloth); } },
      { id: "head", outline: LINE, draw: (c) => { c.ellipse(19 + lean, 9, 4, 4, TONES.skin); } },
      { id: "blade", outline: LINE, draw: (c) => { c.limb(handX + lean, handY, handX + lean + Math.round(14 * Math.cos(angle)), handY - Math.round(14 * Math.sin(angle)), 2, TONES.steel); } },
      { id: "arm", outline: LINE, draw: (c) => { c.limb(19 + lean, 17, handX + lean, handY, 3, TONES.cloth); } },
    ], tweaks);
  };
  return { name: `swordsman-${name}${loop ? "-loop" : ""}`, loop, frames: angles.length, draw, parts: ["blade", "head"], repainted: "head", sized: "head" };
}

/** Standing figure whose head and eyes follow a script. */
export function idler(name: string, head: ReadonlyArray<readonly [number, number]>, options: { blink?: readonly number[]; breath?: readonly number[] } = {}): Motion {
  const draw = (frame: number, tweaks: Tweaks = {}): Canvas => {
    const [dx, dy] = head[frame], breath = options.breath?.[frame] ?? 0, closed = options.blink?.includes(frame);
    return assemble(32, 36, [
      { id: "legs", outline: LINE, draw: (c) => { c.rect(11, 24, 4, 8, TONES.dark).rect(17, 24, 4, 8, TONES.dark); } },
      { id: "pouch", outline: LINE, draw: (c) => { c.rect(21, 19 + breath, 4, 4, TONES.strap); } },
      { id: "torso", outline: LINE, draw: (c) => { c.rect(10, 14 + breath, 12, 10 - breath, (_x, y) => y < 16 + breath ? TONES.light : TONES.cloth); } },
      { id: "head", outline: LINE, draw: (c) => { c.ellipse(15.5 + dx, 8 + dy + breath, 5, 5, TONES.skin).rect(13 + dx, 8 + dy + breath, 1, 2, closed ? TONES.skin : LINE).rect(18 + dx, 8 + dy + breath, 1, 2, closed ? TONES.skin : LINE); } },
    ], tweaks);
  };
  return { name: `idler-${name}`, loop: true, frames: head.length, draw, parts: ["pouch", "head"], repainted: "head", sized: "head" };
}

export function flame(count: number, seed: number, loop = true): Motion {
  const random = seeded(seed);
  const heights = Array.from({ length: count }, () => 8 + Math.floor(random() * 9)), tips = Array.from({ length: count }, () => Math.floor(random() * 5) - 2);
  if (heights.at(-1) === heights[0]) heights[count - 1] += 2;
  return {
    name: `flame-${count}f-${seed}${loop ? "" : "-once"}`, loop, frames: count,
    draw: (frame) => new Canvas(24, 28).ellipse(11.5, 21, 6, 5, rgb("#E8552D")).limb(12, 20, 12 + tips[frame], 24 - heights[frame], 5, rgb("#E8552D"))
      .ellipse(11.5, 21, 4, 3, rgb("#FFA53A")).limb(12, 20, 12 + Math.round(tips[frame] / 2), 26 - Math.round(heights[frame] * 0.8), 3, rgb("#FFA53A")).ellipse(11.5, 22, 2, 2, rgb("#FFF0A0")),
  };
}

/** Grows, breaks into sparks and ends with nothing on screen. */
export function burst(radii: readonly number[], name: string): Motion {
  return {
    name: `burst-${name}`, loop: false, frames: radii.length,
    draw: (frame) => {
      const radius = radii[frame], canvas = new Canvas(40, 40);
      if (radius <= 0) return canvas;
      const late = frame > radii.length / 2;
      canvas.ellipse(19.5, 19.5, radius, radius, (x, y) => Math.hypot(x - 19.5, y - 19.5) < radius * 0.5 ? rgb(late ? "#8A7F86" : "#FFF3B8") : rgb(late ? "#5B5260" : "#F58A2B"));
      if (late) canvas.erase({ x: 15, y: 15, width: 9, height: 9 });
      return canvas;
    },
  };
}

/** Metal that heats up: the color changes a little on every frame. */
export function heater(count: number, mirrored = false): Motion {
  return {
    name: `heater-${count}f${mirrored ? "-and-back" : ""}`, loop: mirrored, frames: count,
    draw: (frame) => {
      const heat = mirrored ? 1 - Math.abs(2 * frame / count - 1) : frame / (count - 1);
      const glow = (cold: number, hot: number): number => Math.round(cold + (hot - cold) * heat);
      const bar: Rgba = [glow(96, 255), glow(98, 140), glow(112, 48), 255], edge: Rgba = [glow(66, 200), glow(68, 70), glow(84, 40), 255];
      return new Canvas(32, 24).rect(5, 9, 22, 6, (_x, y) => y > 12 ? edge : bar).rect(9, 15, 3, 5, rgb("#5C4632")).outlined(LINE);
    },
  };
}

export function flyer(count: number, reach: number, hover = 1): Motion {
  const draw = (frame: number, tweaks: Tweaks = {}): Canvas => {
    const lift = Math.round(reach * wave(frame, count, 0.25)), y = 16 - Math.round(hover * wave(frame, count));
    const wing = (side: 1 | -1) => (c: Canvas): void => { c.limb(19 + side * 4, y, 19 + side * 13, y - lift, 3, rgb("#6B5AA6")).limb(19 + side * 4, y + 2, 19 + side * 10, y + 2 - Math.round(lift / 2), 2, rgb("#4B3E7A")); };
    return assemble(40, 32, [
      { id: "leftWing", outline: LINE, draw: wing(-1) }, { id: "rightWing", outline: LINE, draw: wing(1) },
      { id: "tail", outline: LINE, draw: (c) => { c.limb(19, y + 4, 19, y + 9, 2, rgb("#4B3E7A")); } },
      { id: "body", outline: LINE, draw: (c) => { c.ellipse(19.5, y, 5, 5, (_x, py) => py < y - 1 ? rgb("#B9A7E6") : rgb("#8D79C9")).set(18, y - 1, LINE).set(21, y - 1, LINE); } },
    ], tweaks);
  };
  return { name: `flyer-${count}f-${reach}px${hover === 1 ? "" : `-hover${hover}`}`, loop: true, frames: count, draw, parts: ["tail", "rightWing"], repainted: "rightWing" };
}

/** Falls over and stays down. */
export function faller(count: number): Motion {
  return {
    name: `faller-${count}f`, loop: false, frames: count,
    draw: (frame) => {
      const angle = Math.min(1, frame / (count - 2)) * Math.PI / 2, x = 14 + Math.round(16 * Math.sin(angle)), y = 30 - Math.round(20 * Math.cos(angle));
      return new Canvas(44, 38).limb(14, 32, Math.round((14 + x) / 2), Math.round((32 + y) / 2), 5, TONES.dark).limb(Math.round((14 + x) / 2), Math.round((32 + y) / 2), x, y, 6, TONES.cloth).ellipse(x + 2 * Math.sin(angle), y - 3 * Math.cos(angle), 4, 4, TONES.skin).outlined(LINE);
    },
  };
}

export function cannon(recoil: readonly number[], flashAt: number, loop = false): Motion {
  const draw = (frame: number, tweaks: Tweaks = {}): Canvas => assemble(56, 28, [
    { id: "barrel", outline: LINE, draw: (c) => { c.rect(16 - recoil[frame], 9, 20, 4, (_x, y) => y < 10 ? rgb("#B7BBC4") : TONES.steel); } },
    { id: "base", outline: LINE, draw: (c) => { c.rect(8, 13, 18, 8, rgb("#59684A")).ellipse(12, 21, 3, 3, TONES.dark).ellipse(22, 21, 3, 3, TONES.dark); } },
    { id: "flash", draw: (c) => { if (frame === flashAt) c.ellipse(42 - recoil[frame], 10.5, 6, 4, rgb("#FFE36E")).ellipse(41 - recoil[frame], 10.5, 3, 2, rgb("#FFFFFF")); } },
  ], tweaks);
  return { name: `cannon-${recoil.join("")}${loop ? "-loop" : ""}`, loop, frames: recoil.length, draw, parts: ["barrel"] };
}

export function soundVariations(): Motion[] {
  const still = (count: number): Array<readonly [number, number]> => Array.from({ length: count }, () => [0, 0]);
  const at = (count: number, moves: Record<number, readonly [number, number]>): Array<readonly [number, number]> => still(count).map((rest, frame) => moves[frame] ?? rest);
  return [
    ...[4, 6, 8, 10].flatMap((count) => [0, 1, 2, 3, 4, 5].flatMap((arm) => [2, 3, 4, 5].map((leg) => walker({ count, arm, leg, bob: (arm + leg) % 2, lined: (arm * leg) % 3 !== 2 })))),
    ...[6, 8].flatMap((count) => [2, 4].map((arm) => walker({ count, arm, leg: 3, loop: false, frames: Math.floor(count / 2) + 1 }))),
    ...[4, 6, 8].flatMap((count) => [1, 2, 3].map((at) => walker({ count, arm: 2, leg: 3, lamp: [at] }))),
    ...[6, 8].map((count) => walker({ count, arm: 3, leg: 3, lamp: [0, 1, 3, 4, 5, 6, 7] })),
    ...[4, 6, 8].flatMap((count) => [1, 2, 3, 4].flatMap((amount) => [squasher(count, amount, "smooth"), squasher(count, amount, "snap"), squasher(count, amount, "smooth", false)])),
    ...[4, 6, 8, 12].flatMap((count) => [spinner(count, true), spinner(count, false), spinner(count, false, false)]),
    swordsman([120, 135, 60, -20, -40, 30, 90], "slash"), swordsman([90, 120, 0, -30], "short"), swordsman([90, 110, 130, 70, 10, -30, -30, 20, 90], "long"),
    swordsman([80, 85, 90, 85], "guard", true), swordsman([0, 30, 60, 90, 120, 90, 60, 30], "wave", true), swordsman([90, 90, 90, 60, 90, 90], "tap", true),
    idler("nod", at(8, { 3: [0, 1], 4: [0, 2], 5: [0, 1] })), idler("quick-nod", at(6, { 2: [0, 1] })), idler("look-aside", at(8, { 3: [1, 0], 4: [2, 0], 5: [2, 0], 6: [1, 0] })),
    idler("glance", at(8, { 3: [1, 0], 4: [1, 0] })), idler("blink", still(8), { blink: [5] }), idler("slow-blink", still(8), { blink: [4, 5] }), idler("still", still(4)),
    idler("breath", still(6), { breath: [0, 0, 1, 1, 1, 0] }), idler("quick-breath", still(4), { breath: [0, 1, 1, 0] }), idler("breath-and-blink", still(8), { breath: [0, 0, 1, 1, 1, 1, 0, 0], blink: [3] }),
    ...[4, 5, 6, 8].flatMap((count) => [1, 2, 3, 4, 5].flatMap((seed) => [flame(count, seed), flame(count, seed + 10, false)])),
    burst([3, 7, 11, 14, 12, 0], "six"), burst([4, 12, 15, 0], "four"), burst([2, 5, 9, 13, 16, 15, 11, 0, 0], "nine"), burst([14, 10, 6, 3, 0], "fades"), burst([0, 5, 11, 14, 9, 0], "starts-empty"),
    ...[4, 6, 8].flatMap((count) => [heater(count), heater(count, true)]),
    ...[4, 6, 8].flatMap((count) => [3, 6, 9].flatMap((reach) => [flyer(count, reach), flyer(count, reach, 2)])),
    faller(5), faller(6), faller(8),
    cannon([0, 4, 3, 2, 1, 0], 1), cannon([0, 6, 3, 1, 0], 1), cannon([0, 0, 5, 4, 2, 0], 2, true), cannon([0, 3, 0, 0], 1, true),
  ];
}

/** The same movement over a shadow on the ground, or with something small beside the body. */
export function accompanied(frames: readonly Canvas[], company: "shadow" | "orbiting" | "standing"): Canvas[] {
  return frames.map((frame, index) => {
    const { width, height } = frame, turn = 2 * Math.PI * index / frames.length, result = new Canvas(width + 16, height + 4);
    if (company === "shadow") result.ellipse(8 + width / 2, height - 1, 13, 2, rgb("#26323F"));
    result.over(frame, 8, 0);
    if (company === "standing") result.rect(width + 10, height - 9, 4, 9, rgb("#6FA287"));
    if (company === "orbiting") result.rect(width + 10 + Math.round(3 * Math.cos(turn)), 13 + Math.round(3 * Math.sin(turn)), 3, 3, rgb("#6FA287"));
    return result;
  });
}

export const render = (motion: Motion, change: (frame: number) => Tweaks = () => ({})): Canvas[] => Array.from({ length: motion.frames }, (_, frame) => motion.draw(frame, change(frame)));
