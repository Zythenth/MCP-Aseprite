import { CaseBook } from "../support/cases.js";
import { Canvas, regionAround, rgb, sameColor, type Rgba } from "../support/canvas.js";
import { chipped, crossFade, doubleImage, pattern, pillowShaded, punched, speckled, torn, usedColors } from "../support/mishaps.js";
import {
  buckler, COURIER_LEGEND, courier, crab, crabWalk, HOUND, hound, houndRun, INK, porterWalk, SENTRY, SENTRY_STRIDE, sentry, sentryWalk, SLIME, slime, slimeBounce,
  type SentryPose,
} from "../figures/tuning.js";

const WHITE = rgb("#FFFFFF");
const inPlace = { kind: "in_place", stridePx: SENTRY_STRIDE, facing: "right" } as const;
const travelling = { kind: "travelling", stridePx: SENTRY_STRIDE, facing: "right" } as const;
/** Changes one frame of the walk (zero-based) and leaves the others correct. */
const only = (target: number, pose: SentryPose) => (frame: number): SentryPose => frame === target ? pose : {};
const swap = (frames: Canvas[], index: number, change: (frame: Canvas) => Canvas): Canvas[] => frames.map((frame, at) => at === index ? change(frame) : frame);
const tint = (color: Rgba) => (original: Rgba): Rgba => sameColor(original, INK) ? original : color;
const onWide = (frame: Canvas, width: number, offset: number): Canvas => new Canvas(width, frame.height).over(frame, offset, 0);

/** Images used while the rules are being written. */
export function buildTuningSet(): CaseBook {
  const book = new CaseBook("tuning");

  // Proportion and silhouette
  book.badSequence("proportion", "torso-swells", sentryWalk(only(4, { torsoGrow: 2 })), [5]);
  book.badSequence("proportion", "torso-swells-1px", sentryWalk(only(2, { torsoGrow: 1 })), [3]);
  book.badSequence("proportion", "head-shrinks", sentryWalk(only(3, { headScale: 1 })), [4]);
  book.badSequence("proportion", "hound-taller", swap(houndRun(), 2, (frame) => frame.resizedFigure(1, 1.2)), [3]);
  book.badSequence("proportion", "slime-loses-volume", swap(slimeBounce(), 3, (frame) => frame.resizedFigure(0.75, 0.75)), [4]);
  book.badSequence("proportion", "sentry-wider", swap(sentryWalk(), 5, (frame) => frame.resizedFigure(1.25, 1)), [6]);
  book.soundSequence("proportion", "sentry-walk", sentryWalk());
  book.soundSequence("proportion", "hound-run", houndRun());
  book.soundSequence("proportion", "slime-squash-and-stretch", slimeBounce());
  book.soundSequence("proportion", "spinning-coin", [9, 7, 5, 2, 5, 7].map((radius) => new Canvas(24, 24).ellipse(11.5, 11.5, radius, 9, (x) => x < 11 ? rgb("#F7D774") : rgb("#B98A2F")).outlined(INK)));
  book.soundSequence("proportion", "porter-front-walk", porterWalk());
  book.soundSequence("proportion", "slime-soft-idle", [0, 0, 1, 1, 1, 0].map((value) => slime(value)));
  book.soundSequence("proportion", "sentry-crouch", [0, 1, 2, 3, 3, 3, 2, 1].map((bob) => sentry(2, { bob })), { loop: false });
  book.soundSequence("proportion", "sentry-breathing", [0, 0, 1, 1, 1, 0].map((bob) => sentry(2, { bob })));

  // Jitter
  book.badSequence("jitter", "sideways-2px", sentryWalk(only(3, { shift: [2, 0] })), [4]);
  book.badSequence("jitter", "sideways-4px", sentryWalk(only(6, { shift: [-4, 0] })), [7]);
  book.badSequence("jitter", "upward-3px", sentryWalk(only(4, { shift: [0, -3] })), [5]);
  book.badSequence("jitter", "idle-shakes-every-frame", Array.from({ length: 8 }, (_, frame) => sentry(2, { shift: [frame % 2, 0] })), [1, 2, 3, 4, 5, 6, 7, 8]);
  book.badSequence("jitter", "head-slips", sentryWalk(only(5, { move: { head: [2, 0], visor: [2, 0] } })), [6]);
  book.badSequence("jitter", "hound-jumps-back", houndRun((frame) => frame === 3 ? { shift: [-3, 0] } : {}), [4]);
  book.badSequence("jitter", "porter-drops-3px", porterWalk((frame) => frame === 2 ? { shift: [0, 3] } : {}), [3]);
  book.soundSequence("jitter", "walk-bob", sentryWalk());
  book.soundSequence("jitter", "dash", [0, 1, 8, 13, 14, 14].map((x) => onWide(sentry(0), 52, x)), { loop: false });
  book.soundSequence("jitter", "recoil-and-return", [0, -3, -2, -1, 0, 0].map((x) => sentry(2, { shift: [x, 0] })), { loop: false });
  book.soundSequence("jitter", "hover", [0, 1, 2, 2, 1, 0, -1, -1].map((y) => slime(0, 4 + y)));
  book.soundSequence("jitter", "lunge", [0, 2, 5, 5, 3, 1].map((x, frame) => sentry(frame < 4 ? 0 : 1, { shift: [x, 0] })), { loop: false });
  book.soundSequence("jitter", "hound-run", houndRun());
  book.soundSequence("jitter", "crab-steps", crabWalk().slice(1, 4), { loop: false });

  // Foot sliding. In an in-place cycle the planted foot has to recede at the speed of the character.
  const slide = (offset: (frame: number) => number) => sentryWalk((frame) => ({ footOffset: [offset(frame), offset((frame + 4) % 8)] }));
  book.badSequence("foot_sliding", "planted-foot-stays-still", slide((frame) => frame <= 4 ? -4 + 2 * frame : 0), [1, 2, 3, 4, 5, 6, 7, 8], { locomotion: inPlace });
  book.badSequence("foot_sliding", "recedes-at-half-speed", slide((frame) => frame <= 4 ? -2 + frame : 0), [1, 2, 3, 4, 5, 6, 7, 8], { locomotion: inPlace });
  book.badSequence("foot_sliding", "slips-once", slide((frame) => frame === 2 ? 2 : 0), [2, 3, 4, 6, 7, 8], { locomotion: inPlace });
  book.badSequence("foot_sliding", "moonwalk", slide((frame) => frame <= 4 ? -8 + 4 * frame : 0), [1, 2, 3, 4, 5, 6, 7, 8], { locomotion: inPlace });
  book.badSequence("foot_sliding", "travels-too-far", Array.from({ length: 8 }, (_, frame) => onWide(sentry(frame), 64, 3 * frame)), [1, 2, 3, 4, 5, 6, 7, 8], { loop: false, locomotion: travelling });
  book.badSequence("foot_sliding", "travels-too-little", Array.from({ length: 8 }, (_, frame) => onWide(sentry(frame), 48, frame)), [1, 2, 3, 4, 5, 6, 7, 8], { loop: false, locomotion: travelling });
  book.soundSequence("foot_sliding", "walk-in-place", sentryWalk(), { locomotion: inPlace });
  book.soundSequence("foot_sliding", "walk-travelling", Array.from({ length: 8 }, (_, frame) => onWide(sentry(frame), 48, 2 * frame)), { loop: false, locomotion: travelling });
  book.soundSequence("foot_sliding", "idle", [0, 0, 1, 1, 1, 0].map((bob) => sentry(2, { bob })));
  book.soundSequence("foot_sliding", "half-cycle-in-place", sentryWalk().slice(0, 4), { loop: false, locomotion: inPlace });
  book.soundSequence("foot_sliding", "walk-from-another-phase", [3, 4, 5, 6, 7, 0, 1, 2].map((frame) => sentry(frame)), { locomotion: inPlace });

  // Limbs, weapons and accessories that vanish
  book.badSequence("missing_part", "rifle", sentryWalk(only(4, { omit: ["rifle"] })), [5]);
  book.badSequence("missing_part", "back-leg", sentryWalk(only(1, { omit: ["backLeg"] })), [2]);
  book.badSequence("missing_part", "pack", sentryWalk(only(6, { omit: ["pack"] })), [7]);
  book.badSequence("missing_part", "hound-ear", houndRun((frame) => frame === 4 ? { omit: ["ear"] } : {}), [5]);
  book.badSequence("missing_part", "hound-tail", houndRun((frame) => frame === 1 ? { omit: ["tail"] } : {}), [2]);
  book.badSequence("missing_part", "crab-claw", crabWalk((frame) => frame === 3 ? { omit: ["leftClaw"] } : {}), [4]);
  book.badSequence("missing_part", "porter-arm", porterWalk((frame) => frame === 5 ? { omit: ["rightArm"] } : {}), [6]);
  book.badSequence("missing_part", "rifle-in-idle", [0, 0, 1, 1, 1, 0].map((bob, frame) => sentry(2, { bob, omit: frame === 3 ? ["rifle"] : [] })), [4]);
  book.soundSequence("missing_part", "leg-hidden-while-passing", sentryWalk());
  book.soundSequence("missing_part", "rifle-dropped-for-good", Array.from({ length: 8 }, (_, frame) => sentry(frame, { omit: frame >= 4 ? ["rifle"] : [] })), { loop: false });
  book.soundSequence("missing_part", "blinking-light", Array.from({ length: 8 }, (_, frame) => sentry(2, { bob: frame > 1 && frame < 5 ? 1 : 0, recolor: frame === 5 ? { visor: () => SENTRY.dark } : {} })));
  book.soundSequence("missing_part", "slime-eyes-close", slimeBounce().map((frame, index) => index === 2 ? frame.clone().replace(INK, SLIME.shade, { x: 11, y: 10, width: 8, height: 8 }) : frame));
  book.soundSequence("missing_part", "hound-far-legs-hidden", houndRun());

  // Frames that disagree with their neighbors
  book.badSequence("frame_inconsistency", "torso-turns-red", sentryWalk(only(4, { recolor: { torso: tint(rgb("#B23A48")) } })), [5]);
  book.badSequence("frame_inconsistency", "pack-changes-hue", sentryWalk(only(2, { recolor: { pack: tint(rgb("#4B8F5B")) } })), [3]);
  book.badSequence("frame_inconsistency", "empty-frame", swap(sentryWalk(), 5, (frame) => new Canvas(frame.width, frame.height)), [6]);
  book.badSequence("frame_inconsistency", "shading-flips", swap(slimeBounce(), 2, (frame) => frame.mapSolid((color) => sameColor(color, SLIME.light) ? SLIME.shade : sameColor(color, SLIME.shade) ? SLIME.light : color)), [3]);
  book.badSequence("frame_inconsistency", "first-frame-repeated-at-the-seam", [...sentryWalk(), sentry(0)], [1, 9]);
  book.badSequence("frame_inconsistency", "figure-mirrored-once", swap(houndRun(), 3, (frame) => mirrored(frame)), [4]);
  book.soundSequence("frame_inconsistency", "held-pose", [sentry(0), sentry(1), sentry(1), sentry(2), sentry(3)], { loop: false });
  book.soundSequence("frame_inconsistency", "hit-flash", [0, 0, -2, -1, 0].map((x, frame) => { const pose = sentry(2, { shift: [x, 0] }); return frame === 1 ? pose.mapSolid((color) => sameColor(color, INK) ? color : WHITE) : pose; }), { loop: false });
  book.soundSequence("frame_inconsistency", "sentry-walk", sentryWalk());
  book.soundSequence("frame_inconsistency", "turns-around", [sentry(2), sentry(2), mirrored(sentry(2)), mirrored(sentry(2)), mirrored(sentry(1))], { loop: false });
  book.soundSequence("frame_inconsistency", "two-pose-idle", [sentry(2), sentry(2, { bob: 1 })], { durationsMs: [400, 400] });

  // Broken outline
  const front = courier();
  const shield = buckler();
  const hide = hound(0);
  book.badStill("broken_outline", "shirt-leaks", chipped(front, [[5, 14]], COURIER_LEGEND.c), { x: 5, y: 14, width: 1, height: 1 });
  book.badStill("broken_outline", "transparent-gap", chipped(front, [[7, 7]]), { x: 7, y: 7, width: 2, height: 1 });
  book.badStill("broken_outline", "shield-two-gaps", chipped(chipped(shield, [[11, 3], [12, 3]], rgb("#E8D9A8")), [[24, 13]], rgb("#8E6437")), { x: 11, y: 3, width: 14, height: 11 });
  book.badStill("broken_outline", "shield-corner", chipped(shield, [[6, 21]], rgb("#C39A54")), { x: 6, y: 21, width: 1, height: 1 });
  book.badStill("broken_outline", "hound-belly", chipped(hide, [[20, 19], [21, 19]], HOUND.shade), { x: 20, y: 19, width: 2, height: 1 });
  book.badStill("broken_outline", "shield-transparent-bite", chipped(shield, [[13, 3], [14, 3]]), { x: 13, y: 3, width: 2, height: 2 });
  book.soundStill("broken_outline", "courier", front);
  book.soundStill("broken_outline", "shield", shield);
  book.soundStill("broken_outline", "no-outline-by-design", buckler(null));
  book.soundStill("broken_outline", "sentry-with-visor-on-the-edge", sentry(2));
  book.soundStill("broken_outline", "hound", hide);
  book.soundStill("broken_outline", "crab-with-unlined-legs", crab(0));
  book.soundStill("broken_outline", "cropped-by-the-canvas", front.shifted(0, 9));

  // Incoherent palette
  const courierPalette = usedColors(front);
  const slimePalette = usedColors(slime(0));
  const nudged = speckled(front, { x: 9, y: 12, width: 6, height: 5 }, [rgb("#CB8D3E")], 5, 4);
  book.badStill("palette", "near-twin-of-the-shirt", nudged.image, nudged.region);
  const foreign = speckled(front, { x: 9, y: 19, width: 7, height: 4 }, [rgb("#3FBF7F")], 2, 9);
  book.badStill("palette", "color-outside-the-given-palette", foreign.image, foreign.region, { palette: courierPalette });
  const soft = shield.clone();
  const fringe = shield.rim().filter((_, index) => index % 3 === 0);
  for (const { x, y } of fringe) soft.set(x, y, [INK[0], INK[1], INK[2], 90 + (x * 13 + y * 29) % 110]);
  book.badStill("palette", "half-transparent-edge", soft, regionAround(fringe));
  const noisy = slime(0).mapSolid((color, x, y) => sameColor(color, SLIME.body) ? [color[0] + (x * 7 + y * 3) % 5, color[1] + (x * 5 + y * 11) % 6, color[2] + (x + y * 7) % 4, 255] : color);
  book.badStill("palette", "compression-noise", noisy, { x: 6, y: 8, width: 16, height: 16 });
  book.badStill("palette", "foreign-shade", slime(0).replace(SLIME.shade, rgb("#6A2F5E")), { x: 12, y: 12, width: 11, height: 13 }, { palette: slimePalette });
  book.soundStill("palette", "courier-in-its-palette", front, { palette: courierPalette });
  book.soundStill("palette", "shield-ramp", shield);
  book.soundStill("palette", "hue-shifted-ramp", new Canvas(20, 20).ellipse(9.5, 9.5, 8, 8, (x, y) => [rgb("#F7E08B"), rgb("#E89A4F"), rgb("#B4504E"), rgb("#6A2E52")][Math.min(3, Math.floor((x + y) / 9))]));
  book.soundStill("palette", "even-ground-shadow", new Canvas(28, 32).ellipse(13.5, 27, 9, 3, [20, 16, 32, 96]).over(front, 2, 2));
  book.soundStill("palette", "slime-in-its-palette", slime(1), { palette: usedColors(slime(1), slime(0)) });

  // Lighting: real light must pass, faults next to light must not
  const blot = speckled(front, { x: 9, y: 12, width: 6, height: 5 }, [rgb("#6C4A25"), rgb("#7F8F3A"), rgb("#4A3A4E")], 4, 21);
  book.badStill("lighting", "dirty-speckles-on-the-shirt", blot.image, blot.region);
  book.badStill("lighting", "loose-pixel-outside", front.clone().set(2, 4, COURIER_LEGEND.p), { x: 2, y: 4, width: 1, height: 1 });
  const tones: Rgba[] = [rgb("#5B3B2C"), rgb("#8E6437"), rgb("#C39A54"), rgb("#E8D9A8")];
  book.badStill("lighting", "pillow-shaded-shield", pillowShaded(shield, tones, 2, (color) => sameColor(color, INK)), { x: 4, y: 4, width: 20, height: 20 });
  const steps = new Canvas(32, 28);
  tones.forEach((tone, band) => { for (let y = 0; y < 18; y++) steps.rect(5 + band * 2 + Math.floor(y / 3) * 2, 5 + y, 2, 1, tone); });
  book.badStill("lighting", "bands-that-hug-the-edge", steps, { x: 5, y: 5, width: 20, height: 18 });
  book.badSequence("lighting", "dark-block-flickers", swap(sentryWalk(), 3, (frame) => frame.clone().rect(14, 14, 2, 2, rgb("#5A2E1F"))), [4]);
  book.badSequence("lighting", "stray-pixel-in-one-frame", swap(sentryWalk(), 6, (frame) => frame.clone().set(4, 5, SENTRY.cloth)), [7]);
  book.soundStill("lighting", "visor-and-glint", slime(0).set(17, 18, SLIME.glint));
  book.soundStill("lighting", "lit-shield", shield);
  book.soundStill("lighting", "glowing-orb", new Canvas(24, 24).ellipse(11.5, 11.5, 9, 9, (x, y) => { const d = Math.hypot(x - 11.5, y - 11.5); return d < 3 ? rgb("#FFFFFF") : d < 5 ? rgb("#D8FFF6") : d < 7 ? rgb("#74F0E0") : rgb("#22B8CF"); }));
  const sparks = front.clone();
  for (const [x, y] of [[20, 5], [22, 8], [19, 3], [21, 11], [22, 2]]) sparks.set(x, y, rgb(x % 2 === 0 ? "#FFE27A" : "#FFF7D0"));
  book.soundStill("lighting", "sparks", sparks);
  const flash = (frame: Canvas): Canvas => frame.clone().rect(27, 13, 4, 3, WHITE).rect(28, 12, 2, 5, rgb("#FFE27A")).rect(28, 13, 2, 3, WHITE);
  book.soundSequence("lighting", "muzzle-flash", [sentry(2), sentry(2), flash(sentry(2, { shift: [-1, 0] })), sentry(2, { shift: [-1, 0] }), sentry(2)], { loop: false });
  book.soundSequence("lighting", "glint-runs-along-the-rifle", Array.from({ length: 6 }, (_, frame) => { const pose = sentry(2); return frame > 0 && frame < 5 ? pose.set(17 + frame * 2, 14, WHITE) : pose; }));

  // In-betweens
  const contact = sentry(0), passing = sentry(2);
  const pair = (middle: Canvas): Canvas[] => [contact, middle, passing, sentry(3), sentry(4)];
  book.badSequence("inbetween", "holes-in-the-body", pair(punched(sentry(1), [[14, 15], [16, 18], [13, 17], [17, 13], [15, 21]])), [2], { loop: false });
  book.badSequence("inbetween", "cross-fade", pair(crossFade(contact, passing)), [2], { loop: false });
  book.badSequence("inbetween", "double-image", pair(doubleImage(contact, passing.shifted(3, 0))), [2], { loop: false });
  book.badSequence("inbetween", "body-torn-in-two", pair(torn(sentry(1), 19, 29, 5)), [2], { loop: false });
  book.badSequence("inbetween", "outline-lost", pair(sentry(1).mapSolid((color, x, y) => sameColor(color, INK) && (x + y) % 2 === 0 ? SENTRY.cloth : color)), [2], { loop: false });
  book.badSequence("inbetween", "shrunken-middle", pair(sentry(1).resizedFigure(0.8, 0.85)), [2], { loop: false });
  book.soundSequence("inbetween", "redrawn-middle", pair(sentry(1)), { loop: false });
  book.soundSequence("inbetween", "pure-translation", Array.from({ length: 5 }, (_, frame) => onWide(sentry(2), 48, frame * 3)), { loop: false });
  book.soundSequence("inbetween", "held-key", pair(contact), { loop: false });
  book.soundSequence("inbetween", "hound-between-strides", [hound(0), hound(1), hound(2), hound(3)], { loop: false });
  book.soundSequence("inbetween", "growing-explosion", [3, 7, 10, 11, 9, 5].map((radius) => new Canvas(28, 28).ellipse(13.5, 13.5, radius, radius, (x, y) => { const depth = Math.hypot(x - 13.5, y - 13.5) / radius; return depth < 0.3 ? WHITE : depth < 0.7 ? rgb("#FFD257") : rgb("#E2562C"); })), { loop: false });
  book.soundSequence("inbetween", "slime-rising", [slime(2), slime(1, 1), slime(0, 3), slime(-1, 6)], { loop: false });

  // Plain surfaces: flat fills and tiles
  const moss = rgb("#5C7A4A"), mossDark = rgb("#46613D"), mossLight = rgb("#7E9C5B");
  book.soundStill("surface", "flat-square", new Canvas(32, 32).rect(8, 8, 16, 16, moss), { silent: true });
  book.soundStill("surface", "flat-square-with-outline", new Canvas(32, 32).rect(8, 8, 16, 16, moss).outlined(INK), { silent: true });
  book.soundStill("surface", "flat-canvas", pattern(24, 24, () => moss), { silent: true });
  book.soundStill("surface", "stripes-that-repeat", pattern(16, 16, (x, y) => (x + y) % 4 === 0 ? mossDark : moss), { silent: true, asTile: true });
  book.soundStill("surface", "checkers-that-repeat", pattern(16, 16, (x, y) => (x >> 2) % 2 === (y >> 2) % 2 ? moss : mossLight), { silent: true, asTile: true });
  const bricks = (width: number, height: number): Canvas => pattern(width, height, (x, y) => y % 4 === 3 || (x + (y >> 2) % 2 * 4) % 8 === 7 ? mossDark : moss);
  book.soundStill("surface", "bricks-that-repeat", bricks(16, 16), { silent: true, asTile: true });
  book.soundStill("surface", "grout-drawn-on-one-side", pattern(16, 16, (x, y) => x === 15 || y === 15 ? mossDark : moss), { silent: true, asTile: true });
  book.badStill("surface", "bricks-cut-short", bricks(16, 14), { x: 0, y: 13, width: 16, height: 1 }, { asTile: true });
  // A fifth of the pixels in another tone, as in a wall that was painted and not filled.
  const worn = (width: number, height: number): Canvas => { const clean = bricks(width, height), light = rgb("#7C9A62"); return pattern(width, height, (x, y) => (x * 7 + y * 11 + x * y * 3) % 5 === 0 && clean.get(x, y)[0] === clean.get(1, 1)[0] ? light : clean.get(x, y)); };
  book.soundStill("surface", "worn-bricks-that-repeat", worn(32, 32), { silent: true, asTile: true });
  book.badStill("surface", "worn-bricks-cut-short", worn(32, 30), { x: 0, y: 29, width: 32, height: 1 }, { asTile: true });
  book.badStill("surface", "light-from-left-to-right", pattern(16, 16, (x) => [moss[0] + x * 4, moss[1] + x * 4, moss[2] + x * 3, 255]), { x: 15, y: 0, width: 1, height: 16 }, { asTile: true });
  book.badStill("surface", "stripes-of-the-wrong-period", pattern(16, 16, (x, y) => (x + y) % 5 === 0 ? mossDark : moss), { x: 15, y: 0, width: 1, height: 16 }, { asTile: true });
  book.badStill("surface", "sky-over-ground", pattern(20, 20, (_x, y) => y < 6 ? rgb("#9CC9E8") : y < 12 ? rgb("#7FB08A") : y < 16 ? moss : mossDark), { x: 0, y: 19, width: 20, height: 1 }, { asTile: true });
  book.badStill("surface", "puddle-cut-by-the-edge", pattern(24, 24, () => moss).ellipse(23, 12, 6, 9, rgb("#3E6E8E")), { x: 23, y: 3, width: 1, height: 18 }, { asTile: true });

  return book;
}

function mirrored(source: Canvas): Canvas {
  const result = new Canvas(source.width, source.height);
  for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) if (source.solid(x, y)) result.set(source.width - 1 - x, y, source.get(x, y));
  return result;
}
