import { assemble, type Part, type Tweaks } from "../support/assembly.js";
import { Canvas, rgb, type Rgba } from "../support/canvas.js";

export const INK = rgb("#1C1A2B");

// Side-view sentry, 32x32, eight-frame walk that recedes 2 px per frame.
export const SENTRY = {
  dark: rgb("#3E4A6B"), cloth: rgb("#5F7199"), light: rgb("#93A8C9"), skin: rgb("#D9A982"),
  visor: rgb("#5FE3F0"), metal: rgb("#6E6A7C"),
};
export const SENTRY_STRIDE = 2;
const sentryFoot = [4, 2, 0, -2, -4, -2, 0, 2];
const sentryLift = [0, 0, 0, 0, 0, 2, 3, 2];
const sentryBob = [0, 1, 0, 0, 0, 1, 0, 0];

export interface SentryPose extends Tweaks {
  footOffset?: readonly [number, number];
  torsoGrow?: number;
  headScale?: number;
  bob?: number;
}

export function sentry(phase: number, pose: SentryPose = {}): Canvas {
  const step = (phase % 8 + 8) % 8;
  const other = (step + 4) % 8;
  const bob = pose.bob ?? sentryBob[step];
  const grow = pose.torsoGrow ?? 0;
  const head = pose.headScale ?? 0;
  const [frontOffset, backOffset] = pose.footOffset ?? [0, 0];
  const leg = (index: number, color: Rgba, offset: number) => (canvas: Canvas): void => {
    const footX = 15 + sentryFoot[index] + offset;
    const footY = 27 - sentryLift[index];
    canvas.limb(15, 19 + bob, footX, footY - 1, 3, color).rect(footX - 1, footY, 4, 1, color);
  };
  const parts: Part[] = [
    { id: "backLeg", outline: INK, draw: leg(other, SENTRY.dark, backOffset) },
    { id: "frontLeg", outline: INK, draw: leg(step, SENTRY.cloth, frontOffset) },
    { id: "pack", outline: INK, draw: (c) => { c.rect(8, 11 + bob, 3, 6, SENTRY.metal); } },
    {
      id: "torso", outline: INK,
      draw: (c) => {
        c.rect(12 - grow, 11 + bob - grow, 8 + 2 * grow, 8 + 2 * grow, SENTRY.cloth);
        c.rect(12 - grow, 11 + bob - grow, 7 + 2 * grow, 2, SENTRY.light);
        c.rect(12 - grow, 17 + bob + grow, 8 + 2 * grow, 2, SENTRY.dark);
      },
    },
    {
      id: "head", outline: INK,
      draw: (c) => {
        c.rect(13 + head, 4 + bob + 2 * head, 6 - 2 * head, 6 - 2 * head, SENTRY.skin);
        c.rect(13 + head, 4 + bob + 2 * head, 6 - 2 * head, 2 - head, SENTRY.light);
      },
    },
    { id: "visor", draw: (c) => { c.rect(17, 7 + bob, 2, 1, SENTRY.visor); } },
    { id: "rifle", outline: INK, draw: (c) => { c.rect(15, 14 + bob, 11, 1, SENTRY.metal).rect(17, 15 + bob, 2, 2, SENTRY.metal); } },
    { id: "arm", outline: INK, draw: (c) => { c.limb(14, 13 + bob, 18, 15 + bob, 2, SENTRY.cloth); } },
  ];
  return assemble(32, 32, parts, pose);
}

export function sentryWalk(change: (frame: number) => SentryPose = () => ({})): Canvas[] {
  return Array.from({ length: 8 }, (_, frame) => sentry(frame, change(frame)));
}

// Running quadruped, 44x30, six frames, a single outline around the body.
export const HOUND = { fur: rgb("#A8683A"), shade: rgb("#70402B"), light: rgb("#D59A5C"), eye: rgb("#F6E27A") };
export const HOUND_STRIDE = 4;

export function hound(phase: number, tweaks: Tweaks & { stretch?: number } = {}): Canvas {
  const step = (phase % 6 + 6) % 6;
  const reach = [6, 3, -1, -5, -3, 2][step] + (tweaks.stretch ?? 0);
  const lift = [0, 0, 0, 0, 3, 3][step];
  const bob = [0, 0, 1, 1, 0, -1][step];
  const parts: Part[] = [
    { id: "farLegs", draw: (c) => { c.limb(14, 17 + bob, 14 - reach, 25 - (3 - lift), 2, HOUND.shade).limb(28, 17 + bob, 28 + Math.round(reach / 2), 25 - (3 - lift), 2, HOUND.shade); } },
    { id: "tail", draw: (c) => { c.limb(9, 13 + bob, 4, 9 - bob, 2, HOUND.fur); } },
    { id: "body", draw: (c) => { c.ellipse(20, 14 + bob, 12, 5, (_x, y) => y < 12 + bob ? HOUND.light : y > 16 + bob ? HOUND.shade : HOUND.fur); } },
    { id: "legs", draw: (c) => { c.limb(13, 17 + bob, 13 + reach, 25 - lift, 3, HOUND.fur).limb(28, 17 + bob, 28 + reach, 25 - lift, 3, HOUND.fur); } },
    { id: "head", draw: (c) => { c.ellipse(34, 9 + bob, 5, 4, HOUND.fur).rect(37, 9 + bob, 4, 3, HOUND.light); } },
    { id: "ear", draw: (c) => { c.limb(32, 5 + bob, 31, 2 + bob, 2, HOUND.shade); } },
    { id: "eye", draw: (c) => { c.set(35, 8 + bob, HOUND.eye); } },
  ];
  return assemble(44, 30, parts, { ...tweaks, shift: undefined }).outlined(INK).shifted(...(tweaks.shift ?? [0, 0]));
}

export function houndRun(change: (frame: number) => Tweaks & { stretch?: number } = () => ({})): Canvas[] {
  return Array.from({ length: 6 }, (_, frame) => hound(frame, change(frame)));
}

// Bouncing blob, 28x28. Width and height trade places so the volume stays the same.
export const SLIME = { body: rgb("#4FA35C"), shade: rgb("#2F6E50"), light: rgb("#93D275"), glint: rgb("#F2FBE0") };

export function slime(squash: number, rise = 0, tweaks: Tweaks = {}): Canvas {
  const radiusX = 8 + squash, radiusY = 64 / radiusX;
  const centerY = 24 - radiusY - rise;
  const parts: Part[] = [
    {
      id: "body", outline: INK,
      draw: (c) => {
        c.ellipse(14, centerY, radiusX, radiusY, (x, y) => {
          const side = (x - 14) / radiusX + (y - centerY) / radiusY;
          return side < -0.6 ? SLIME.light : side > 0.7 ? SLIME.shade : SLIME.body;
        });
      },
    },
    { id: "eyes", draw: (c) => { c.rect(12, Math.round(centerY), 1, 2, INK).rect(17, Math.round(centerY), 1, 2, INK); } },
    { id: "glint", draw: (c) => { c.set(Math.round(14 - radiusX / 2), Math.round(centerY - radiusY / 2), SLIME.glint); } },
  ];
  return assemble(28, 28, parts, tweaks);
}

export function slimeBounce(change: (frame: number) => Tweaks = () => ({})): Canvas[] {
  const squash = [1, 2, 0, -1, -1, 0], rise = [0, 0, 1, 4, 4, 1];
  return squash.map((value, frame) => slime(value, rise[frame], change(frame)));
}

// Front-view courier drawn by hand, 24x28.
export const COURIER_LEGEND: Record<string, Rgba> = {
  k: INK, h: rgb("#7C3B4E"), H: rgb("#B4566A"), s: rgb("#E3B48E"), S: rgb("#BE8163"), c: rgb("#C98B3B"), C: rgb("#EBC05E"),
  d: rgb("#8A5A2E"), p: rgb("#48557F"), P: rgb("#6A7CB0"), b: rgb("#57413C"), w: rgb("#FFF6E0"),
};
export const COURIER = [
  "........................",
  ".........kkkkkk.........",
  "........kHHHHHHk........",
  ".......kHHHHHHHHk.......",
  ".......khhhhhhhhk.......",
  ".......khsssssshk.......",
  ".......kskssssksk.......",
  ".......kssssssssk.......",
  ".......kSssssssSk.......",
  "........kSSssSSk........",
  ".......kkkkSSkkkk.......",
  "......kCCCCccccCCk......",
  ".....kCCccccccccdCk.....",
  ".....kCckcccccckdck.....",
  ".....kcckcccccckdck.....",
  ".....kcckcccccckddk.....",
  ".....kcckddddddkddk.....",
  ".....ksskkkkkkkkssk.....",
  "......kkkPPppPPkkk......",
  "........kPPkkPPk........",
  "........kPpkkPpk........",
  "........kPpkkPpk........",
  "........kppkkppk........",
  "........kppkkppk........",
  ".......kbbbkkbbbk.......",
  ".......kbbbkkbbbk.......",
  "........kkk..kkk........",
  "........................",
];

export function courier(): Canvas {
  return new Canvas(24, 28).stamp(COURIER, COURIER_LEGEND);
}

/** Round shield lit from the upper left. */
export function buckler(outline: Rgba | null = INK): Canvas {
  const tones = [rgb("#E8D9A8"), rgb("#C39A54"), rgb("#8E6437"), rgb("#5B3B2C")];
  const disc = new Canvas(28, 28).ellipse(13.5, 13.5, 10, 10, (x, y) => {
    const slope = x + y - 27;
    return slope < -9 ? tones[0] : slope < 1 ? tones[1] : slope < 10 ? tones[2] : tones[3];
  });
  return outline ? disc.outlined(outline) : disc;
}

// Front-view porter, 26x34, walking toward the viewer: legs shorten and arms swing in turns.
export const PORTER = { coat: rgb("#8C4F6E"), coatDark: rgb("#5D3355"), coatLight: rgb("#BF7E8E"), skin: rgb("#C98F6B"), hair: rgb("#E6C17A"), trouser: rgb("#4C6A6E"), boot: rgb("#3A2F3B"), sack: rgb("#B79E72") };

export function porter(phase: number, tweaks: Tweaks = {}): Canvas {
  const step = (phase % 8 + 8) % 8;
  const lift = [0, 1, 3, 2, 0, 0, 0, 0], swing = [2, 1, 0, -1, -2, -1, 0, 1][step];
  const left = lift[step], right = lift[(step + 4) % 8];
  const bob = [0, 0, -1, 0, 0, 0, -1, 0][step];
  const leg = (x: number, raised: number) => (c: Canvas): void => { c.rect(x, 21 + bob, 4, 7 - raised - bob, PORTER.trouser).rect(x, 28 - raised, 4, 2, PORTER.boot); };
  const arm = (x: number, reach: number) => (c: Canvas): void => { c.rect(x, 13 + bob, 2, 6 + reach, PORTER.coatDark).rect(x, 19 + bob + reach, 2, 2, PORTER.skin); };
  const parts: Part[] = [
    { id: "sack", outline: INK, draw: (c) => { c.ellipse(17, 9 + bob, 6, 5, PORTER.sack); } },
    { id: "leftLeg", outline: INK, draw: leg(8, left) },
    { id: "rightLeg", outline: INK, draw: leg(14, right) },
    { id: "leftArm", outline: INK, draw: arm(5, swing) },
    { id: "rightArm", outline: INK, draw: arm(19, -swing) },
    { id: "coat", outline: INK, draw: (c) => { c.rect(8, 12 + bob, 10, 10, (x, y) => x < 11 ? PORTER.coatLight : y > 19 + bob ? PORTER.coatDark : PORTER.coat); } },
    { id: "head", outline: INK, draw: (c) => { c.ellipse(12.5, 7 + bob, 4.5, 4.5, (_x, y) => y < 6 + bob ? PORTER.hair : PORTER.skin); c.set(11, 8 + bob, INK).set(14, 8 + bob, INK); } },
  ];
  return assemble(26, 34, parts, tweaks);
}

export function porterWalk(change: (frame: number) => Tweaks = () => ({})): Canvas[] {
  return Array.from({ length: 8 }, (_, frame) => porter(frame, change(frame)));
}

// Crab, 40x24, no outline on its thin legs. Claws open wide on one side at a time.
export const CRAB = { shell: rgb("#C2503F"), shellLight: rgb("#E88B62"), shellDark: rgb("#7E2F3A"), leg: rgb("#9C3E3C"), eye: rgb("#F8F2DC") };

export function crab(phase: number, tweaks: Tweaks = {}): Canvas {
  const step = (phase % 6 + 6) % 6;
  const wave = [0, 1, 2, 2, 1, 0][step], other = 2 - wave;
  const legs = (side: 1 | -1) => (c: Canvas): void => {
    for (let index = 0; index < 3; index++) {
      const x = 19 + side * (4 + index * 3), reach = (index + step) % 2;
      c.limb(x, 15, x + side * 3, 17 - reach, 1, CRAB.leg).limb(x + side * 3, 17 - reach, x + side * (4 + reach), 21, 1, CRAB.leg);
    }
  };
  const claw = (side: 1 | -1, open: number) => (c: Canvas): void => {
    c.limb(19 + side * 8, 12, 19 + side * 13, 8 - open, 2, CRAB.leg);
    c.ellipse(19 + side * 14, 5 - open + 1, 3, 3, CRAB.shell).rect(19 + side * 14, 3 - open, 1, 2 + open, CRAB.shellDark);
  };
  const parts: Part[] = [
    { id: "leftLegs", draw: legs(-1) },
    { id: "rightLegs", draw: legs(1) },
    { id: "leftClaw", outline: INK, draw: claw(-1, wave) },
    { id: "rightClaw", outline: INK, draw: claw(1, other) },
    { id: "shell", outline: INK, draw: (c) => { c.ellipse(19, 13, 9, 5, (_x, y) => y < 11 ? CRAB.shellLight : y > 15 ? CRAB.shellDark : CRAB.shell); } },
    { id: "eyes", draw: (c) => { c.set(16, 11, CRAB.eye).set(22, 11, CRAB.eye); } },
  ];
  return assemble(40, 24, parts, tweaks);
}

export function crabWalk(change: (frame: number) => Tweaks = () => ({})): Canvas[] {
  return Array.from({ length: 6 }, (_, frame) => crab(frame, change(frame)));
}
