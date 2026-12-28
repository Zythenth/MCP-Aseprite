import { assemble, type Part, type Tweaks } from "../support/assembly.js";
import { Canvas, rgb, type Rgba } from "../support/canvas.js";

const NIGHT = rgb("#231427");

// Side-view knight, 48x48, jointed limbs, eight-frame walk that recedes 3 px per frame.
export const KNIGHT = {
  steel: rgb("#8FA3AD"), steelLight: rgb("#C9D8DC"), steelDark: rgb("#566A78"), tunic: rgb("#9C3B3B"), tunicDark: rgb("#6B2536"),
  leather: rgb("#7A5236"), plume: rgb("#E0A13C"), blade: rgb("#DDE7EA"), slit: rgb("#2E3440"),
};
export const KNIGHT_STRIDE = 3;
const knightFoot = [6, 3, 0, -3, -6, -4, 1, 5];
const knightLift = [0, 0, 0, 0, 0, 3, 5, 3];
const knightBob = [1, 1, 0, 0, 1, 1, 0, 0];

export interface KnightPose extends Tweaks {
  feet?: readonly [number, number];
  legLength?: number;
  shoulder?: number;
  swordAngle?: readonly [number, number];
}

export function knight(phase: number, pose: KnightPose = {}): Canvas {
  const step = (phase % 8 + 8) % 8;
  const far = (step + 4) % 8;
  const bob = knightBob[step];
  const lengthen = pose.legLength ?? 0;
  const wide = pose.shoulder ?? 0;
  const [nearShift, farShift] = pose.feet ?? [0, 0];
  const [bladeX, bladeY] = pose.swordAngle ?? [13, -9];
  const leg = (index: number, color: Rgba, shift: number) => (c: Canvas): void => {
    const footX = 23 + knightFoot[index] + shift, footY = 42 - knightLift[index];
    const kneeX = Math.round((23 + footX) / 2) + 2;
    c.limb(23, 29 + bob - lengthen, kneeX, 35 + bob - Math.min(2, knightLift[index]), 4, color);
    c.limb(kneeX, 35 + bob - Math.min(2, knightLift[index]), footX, footY - 2, 4, color);
    c.rect(footX - 2, footY - 1, 6, 2, KNIGHT.leather);
  };
  const swing = [2, 1, 0, -1, -2, -1, 0, 1][step];
  const top = bob - lengthen;
  const parts: Part[] = [
    { id: "farLeg", outline: NIGHT, draw: leg(far, KNIGHT.steelDark, farShift) },
    { id: "nearLeg", outline: NIGHT, draw: leg(step, KNIGHT.steel, nearShift) },
    {
      id: "body", outline: NIGHT,
      draw: (c) => {
        c.ellipse(22, 23 + top, 6 + wide, 7, (x, y) => y > 26 + top ? KNIGHT.tunicDark : x < 20 ? KNIGHT.tunicDark : KNIGHT.tunic);
        c.rect(17, 25 + top, 11, 2, KNIGHT.leather);
      },
    },
    { id: "plume", outline: NIGHT, draw: (c) => { c.limb(20, 7 + top, 14, 5 + top, 3, KNIGHT.plume); } },
    {
      id: "helmet", outline: NIGHT,
      draw: (c) => {
        c.ellipse(23, 12 + top, 5, 5, (x, y) => x + y < 32 + top ? KNIGHT.steelLight : x > 25 ? KNIGHT.steelDark : KNIGHT.steel);
        c.rect(24, 12 + top, 4, 1, KNIGHT.slit);
      },
    },
    {
      id: "sword", outline: NIGHT,
      draw: (c) => {
        c.limb(29 + swing, 26 + top, 29 + swing + bladeX, 26 + top + bladeY, 2, KNIGHT.blade).rect(28 + swing, 25 + top, 3, 3, KNIGHT.plume);
      },
    },
    { id: "arm", outline: NIGHT, draw: (c) => { c.limb(22, 20 + top, 28 + swing, 26 + top, 3, KNIGHT.steel); } },
    {
      id: "shield", outline: NIGHT,
      draw: (c) => { c.ellipse(16 - swing, 25 + top, 4, 5, (x, y) => Math.abs(x - 16 + swing) < 1 || Math.abs(y - 25 - top) < 1 ? KNIGHT.plume : KNIGHT.tunicDark); },
    },
  ];
  return assemble(48, 48, parts, pose);
}

export function knightWalk(change: (frame: number) => KnightPose = () => ({})): Canvas[] {
  return Array.from({ length: 8 }, (_, frame) => knight(frame, change(frame)));
}

// Hand-drawn hermit with a staff, 30x36.
export const HERMIT_LEGEND: Record<string, Rgba> = {
  o: NIGHT, r: rgb("#3F6B63"), R: rgb("#6A9C7F"), q: rgb("#274650"), f: rgb("#E8C39E"), F: rgb("#B98568"), w: rgb("#E9E4D4"),
  W: rgb("#B9B3A9"), t: rgb("#8B5E3C"), T: rgb("#5D3A2E"), e: rgb("#7FF0D2"), E: rgb("#E9FFF4"), y: rgb("#D8B24A"),
};
export const HERMIT = [
  "..............................",
  "............oooo..............",
  "...........orRRro.....ooo.....",
  "..........orrRRRro...oeeeo....",
  ".........oqrrrRRRro..oeEeo....",
  ".........oqrrrrRRro..oeeeo....",
  "........oqqooooorrro.ooooo....",
  "........oqoffffforro..oto.....",
  "........oqofofofoqro..oto.....",
  "........oqofffffoqro..oto.....",
  "........oqowwfwwoqo...oto.....",
  ".........oowwwwwoo....oto.....",
  "........oqowwwwwoqo...oto.....",
  ".......oqrrowwworrqo..oto.....",
  "......oqrrRowWworrrqoooto.....",
  "......oqrRRRoworrrrrrroto.....",
  ".....oqrrRRrrorrrrrrrrffo.....",
  ".....oqrrRrrrrrrrooqqqffo.....",
  ".....oqrrRrrrrrqo.oooooto.....",
  ".....offorrrrrrqo.....oto.....",
  ".....offoyyyyyyyo.....oto.....",
  "......ooorrrrrrqo.....oto.....",
  "........orRrrrrqqo....oto.....",
  "........orRrrrrrqo....oto.....",
  ".......oqrRrrrrrqo....oto.....",
  ".......oqrRrrrrrqqo...oto.....",
  ".......oqrRrrrrrrqo...oto.....",
  "......oqrrRrrrrrrqo...oto.....",
  "......oqrrRrrrrrrqqo..oto.....",
  "......oqrrrrrrrrrrqo..oto.....",
  "......oqqrrrrrrrrqqo..oto.....",
  ".......ooqqqqqqqqoo...ooo.....",
  "........oTTo..oTTo............",
  "........oooo..oooo............",
  "..............................",
  "..............................",
];

export function hermit(): Canvas { return new Canvas(30, 36).stamp(HERMIT, HERMIT_LEGEND); }

/** Upper body lowered by whole pixels while the hem stays on the ground. */
export function hermitBreath(drop: number): Canvas {
  const base = hermit();
  if (drop === 0) return base;
  const result = new Canvas(30, 36);
  for (let y = 0; y < 36; y++) for (let x = 0; x < 30; x++) {
    const source = y >= 26 ? y : y - drop;
    if (source >= 0 && base.solid(x, source)) result.set(x, y, base.get(x, source));
  }
  return result;
}

// Two-legged walker facing left, 64x44, ten-frame cycle that recedes 3 px per frame.
export const WALKER = { hull: rgb("#7C8450"), hullLight: rgb("#B0B56C"), hullDark: rgb("#4E5A3E"), joint: rgb("#8C8794"), lamp: rgb("#FFD257"), gun: rgb("#5A5566") };
export const WALKER_STRIDE = 3;
const walkerFoot = [-7, -4, -1, 2, 5, 8, 5, 0, -5, -8];
const walkerLift = [0, 0, 0, 0, 0, 0, 3, 5, 4, 2];

export function walker(phase: number, pose: Tweaks & { feet?: readonly [number, number] } = {}): Canvas {
  const step = (phase % 10 + 10) % 10;
  const far = (step + 5) % 10;
  const bob = [1, 1, 0, 0, 1, 1, 1, 0, 0, 1][step];
  const [nearShift, farShift] = pose.feet ?? [0, 0];
  const leg = (index: number, color: Rgba, hipX: number, shift: number) => (c: Canvas): void => {
    const footX = hipX + walkerFoot[index] + shift, footY = 39 - walkerLift[index];
    const kneeX = Math.round((hipX + footX) / 2) + 6;
    c.limb(hipX, 21 + bob, kneeX, 28 - Math.floor(walkerLift[index] / 2), 3, color).limb(kneeX, 28 - Math.floor(walkerLift[index] / 2), footX, footY - 1, 3, color);
    c.rect(footX - 4, footY, 8, 1, color);
  };
  const parts: Part[] = [
    { id: "farLeg", outline: NIGHT, draw: leg(far, WALKER.gun, 34, farShift) },
    { id: "cannon", outline: NIGHT, draw: (c) => { c.rect(6, 15 + bob, 16, 3, WALKER.gun); } },
    {
      id: "hull", outline: NIGHT,
      draw: (c) => {
        c.rect(20, 9 + bob, 26, 12, (_x, y) => y < 12 + bob ? WALKER.hullLight : y > 17 + bob ? WALKER.hullDark : WALKER.hull);
        c.rect(24, 6 + bob, 14, 3, WALKER.hullLight);
      },
    },
    { id: "antenna", outline: NIGHT, draw: (c) => { c.rect(42, 2 + bob, 1, 7, WALKER.joint); } },
    { id: "lamp", draw: (c) => { c.rect(21, 12 + bob, 3, 2, WALKER.lamp); } },
    { id: "nearLeg", outline: NIGHT, draw: leg(step, WALKER.joint, 30, nearShift) },
  ];
  return assemble(64, 44, parts, pose);
}

export function walkerCycle(change: (frame: number) => Tweaks & { feet?: readonly [number, number] } = () => ({})): Canvas[] {
  return Array.from({ length: 10 }, (_, frame) => walker(frame, change(frame)));
}

// Tiny runner without outline, 18x18, four hand-drawn frames.
export const RUNNER_LEGEND: Record<string, Rgba> = {
  h: rgb("#F0C95B"), s: rgb("#F2BE97"), S: rgb("#C98468"), b: rgb("#3D7FB8"), B: rgb("#26508A"), l: rgb("#6B4A7D"), L: rgb("#472F5E"), x: rgb("#30283D"), g: rgb("#B6C2C9"),
};
const RUNNER_TOP = ["..................", "......hhhh........", ".....hhhhhh.......", ".....hsssxs.......", ".....hsssss.......", "......SssS........"];
const RUNNER_FRAMES = [
  ["....Bbbbb.........", "...SBbbbbsgggg....", "..S.Bbbbbs........", "....BBbbb.........", "....LLlll.........", "...LLL.lll........", "..LLL...lll.......", ".xx.......xx......", "..........xxx....."],
  ["....Bbbbb.........", "....Bbbbbsgggg....", "....BSbbbs........", "....BBbbb.........", ".....Llll.........", ".....Llll.........", ".....LLll.........", "....xx.xx.........", ".......xxx........"],
  ["....Bbbbb.........", "....Bbbbbsgggg....", "....BbSbbs........", "....BBbbb.........", "....llLLL.........", "...lll.LLL........", "..lll...LLL.......", ".xx.......xx......", "..........xxx....."],
  ["....Bbbbb.........", "....Bbbbbsgggg....", "....BSbbbs........", "....BBbbb.........", ".....lLLL.........", ".....lLLL.........", ".....llLL.........", "....xx.xx.........", ".......xxx........"],
];

export function runner(frame: number, tweaks: Tweaks = {}): Canvas {
  const lower = frame % 2;
  const canvas = new Canvas(18, 18).stamp(RUNNER_TOP, RUNNER_LEGEND, 0, 1 - lower).stamp(RUNNER_FRAMES[frame % 4], RUNNER_LEGEND, 0, 7 - lower);
  if (lower === 1) canvas.stamp(RUNNER_FRAMES[frame % 4].slice(4), RUNNER_LEGEND, 0, 11);
  if (tweaks.omit?.includes("blade")) canvas.replace(RUNNER_LEGEND.g, [0, 0, 0, 0]);
  return tweaks.shift ? canvas.shifted(...tweaks.shift) : canvas;
}

export function runnerCycle(change: (frame: number) => Tweaks = () => ({})): Canvas[] {
  return Array.from({ length: 4 }, (_, frame) => runner(frame, change(frame)));
}

// Bird without outline, 40x30, six wing beats.
export const BIRD = { back: rgb("#5B4B8A"), belly: rgb("#C7B7E2"), wing: rgb("#7F6CB8"), wingDark: rgb("#3C3166"), beak: rgb("#F09A3E"), eye: rgb("#FFFFFF") };

export function bird(phase: number, tweaks: Tweaks = {}): Canvas {
  const step = (phase % 6 + 6) % 6;
  const beat = [-9, -6, 0, 6, 8, 2][step];
  const lift = [1, 0, 0, 1, 2, 2][step];
  const parts: Part[] = [
    { id: "farWing", draw: (c) => { c.limb(20, 14 + lift, 15, 14 + lift + Math.round(beat * 0.8), 4, BIRD.wingDark); } },
    { id: "tail", draw: (c) => { c.limb(12, 16 + lift, 6, 18 + lift, 3, BIRD.back); } },
    { id: "body", draw: (c) => { c.ellipse(20, 16 + lift, 9, 5, (_x, y) => y > 17 + lift ? BIRD.belly : BIRD.back); } },
    { id: "head", draw: (c) => { c.ellipse(29, 12 + lift, 4, 4, BIRD.back).rect(33, 12 + lift, 4, 2, BIRD.beak); } },
    { id: "eye", draw: (c) => { c.set(30, 11 + lift, BIRD.eye); } },
    { id: "wing", draw: (c) => { c.limb(21, 15 + lift, 17, 15 + lift + beat, 5, BIRD.wing); } },
  ];
  return assemble(40, 30, parts, tweaks);
}

export function birdFlight(change: (frame: number) => Tweaks = () => ({})): Canvas[] {
  return Array.from({ length: 6 }, (_, frame) => bird(frame, change(frame)));
}

/** Copper cauldron lit from the upper right, with colored outline on the lit side. */
export function cauldron(selective = true): Canvas {
  const tones = [rgb("#F0B27A"), rgb("#C8764A"), rgb("#93493B"), rgb("#5C2C35")];
  const body = new Canvas(30, 26).ellipse(14.5, 13.5, 11, 9, (x, y) => {
    const slope = (14.5 - x) / 11 + (y - 13.5) / 9;
    return slope < -0.75 ? tones[0] : slope < 0.1 ? tones[1] : slope < 0.85 ? tones[2] : tones[3];
  });
  const outlined = body.outlined(NIGHT);
  if (!selective) return outlined;
  for (const { x, y } of outlined.rim()) if (x > 17 && y < 11) outlined.set(x, y, tones[2]);
  return outlined;
}
