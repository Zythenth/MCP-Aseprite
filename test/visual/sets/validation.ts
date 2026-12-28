import { CaseBook } from "../support/cases.js";
import { Canvas, CLEAR, regionAround, rgb, sameColor, type Rgba } from "../support/canvas.js";
import { chipped, crossFade, doubleImage, pattern, pillowShaded, punched, speckled, torn, usedColors } from "../support/mishaps.js";
import {
  BIRD, bird, birdFlight, cauldron, HERMIT_LEGEND, hermit, hermitBreath, KNIGHT, KNIGHT_STRIDE, knight, knightWalk, runner, runnerCycle,
  WALKER, WALKER_STRIDE, walker, walkerCycle, type KnightPose,
} from "../figures/validation.js";

const NIGHT = HERMIT_LEGEND.o;
const GLOW = HERMIT_LEGEND.E;
const knightInPlace = { kind: "in_place", stridePx: KNIGHT_STRIDE, facing: "right" } as const;
const knightTravelling = { kind: "travelling", stridePx: KNIGHT_STRIDE, facing: "right" } as const;
const walkerInPlace = { kind: "in_place", stridePx: WALKER_STRIDE, facing: "left" } as const;
const all = (count: number): number[] => Array.from({ length: count }, (_, frame) => frame + 1);
const only = (target: number, pose: KnightPose) => (frame: number): KnightPose => frame === target ? pose : {};
const swap = (frames: Canvas[], index: number, change: (frame: Canvas) => Canvas): Canvas[] => frames.map((frame, at) => at === index ? change(frame) : frame);
const wide = (frame: Canvas, width: number, offset: number): Canvas => new Canvas(width, frame.height).over(frame, offset, 0);
const paint = (color: Rgba) => (original: Rgba): Rgba => sameColor(original, NIGHT) ? original : color;
const breathing = (change: (frame: Canvas, index: number) => Canvas = (frame) => frame): Canvas[] => [0, 0, 1, 1, 1, 0].map((drop, index) => change(hermitBreath(drop), index));

/**
 * Images kept apart from rule writing. They use other characters, sizes and motions than the tuning set.
 * Rules are not adjusted by looking at the results of this set; see README.md in this folder.
 */
export function buildValidationSet(): CaseBook {
  const book = new CaseBook("validation");

  // Proportion and silhouette
  book.badSequence("proportion", "knight-long-legs", knightWalk(only(3, { legLength: 4 })), [4]);
  book.badSequence("proportion", "knight-broad-body", knightWalk(only(5, { shoulder: 3 })), [6]);
  book.badSequence("proportion", "hermit-shorter", breathing((frame, index) => index === 4 ? frame.resizedFigure(1, 0.85) : frame), [5]);
  book.badSequence("proportion", "walker-smaller", swap(walkerCycle(), 6, (frame) => frame.resizedFigure(0.85, 0.85)), [7]);
  book.badSequence("proportion", "runner-grows", swap(runnerCycle(), 2, (frame) => frame.resizedFigure(1.2, 1.15)), [3]);
  book.badSequence("proportion", "bird-fatter", swap(birdFlight(), 3, (frame) => frame.clone().over(new Canvas(40, 30).ellipse(20, 17, 11, 8, (x, y) => y > 18 ? BIRD.belly : x < 40 ? BIRD.back : BIRD.back))), [4]);
  book.soundSequence("proportion", "knight-walk", knightWalk());
  book.soundSequence("proportion", "walker-cycle", walkerCycle());
  book.soundSequence("proportion", "bird-flight", birdFlight());
  book.soundSequence("proportion", "runner-cycle", runnerCycle());
  book.soundSequence("proportion", "hermit-breathing", breathing());
  book.soundSequence("proportion", "hermit-bows", [0, 1, 2, 3, 3, 2, 1, 0].map((drop) => hermitBreath(drop)), { loop: false });

  // Jitter
  book.badSequence("jitter", "knight-sideways-3px", knightWalk(only(2, { shift: [3, 0] })), [3]);
  book.badSequence("jitter", "knight-sinks-4px", knightWalk(only(6, { shift: [0, 4] })), [7]);
  book.badSequence("jitter", "hermit-trembles", Array.from({ length: 8 }, (_, frame) => hermit().shifted(frame % 2 === 0 ? 0 : -1, 0)), all(8));
  book.badSequence("jitter", "walker-slips-back", walkerCycle((frame) => frame === 4 ? { shift: [5, 0] } : {}), [5]);
  book.badSequence("jitter", "bird-drops-once", birdFlight((frame) => frame === 2 ? { shift: [0, 5] } : {}), [3]);
  book.badSequence("jitter", "knight-helmet-slips", knightWalk(only(4, { move: { helmet: [-3, 0], plume: [-3, 0] } })), [5]);
  book.soundSequence("jitter", "knight-walk", knightWalk());
  book.soundSequence("jitter", "bird-flight", birdFlight());
  book.soundSequence("jitter", "runner-cycle", runnerCycle());
  book.soundSequence("jitter", "knight-charge", [0, 2, 9, 17, 21, 22, 22].map((x) => wide(knight(0), 76, x)), { loop: false });
  book.soundSequence("jitter", "hermit-knocked-back", [0, -4, -5, -3, -1, 0].map((x) => new Canvas(40, 36).over(hermit(), x + 6, 0)), { loop: false });
  book.soundSequence("jitter", "walker-settles-after-a-jump", [0, -4, -7, -7, -4, 0, 2, 1, 0].map((y) => new Canvas(64, 56).over(walker(0), 0, y + 8)), { loop: false });

  // Foot sliding
  const knightFeet = (offset: (frame: number) => number) => knightWalk((frame) => ({ feet: [offset(frame), offset((frame + 4) % 8)] }));
  book.badSequence("foot_sliding", "knight-foot-glued-to-the-canvas", knightFeet((frame) => frame <= 4 ? -6 + 3 * frame : 0), all(8), { locomotion: knightInPlace });
  book.badSequence("foot_sliding", "knight-too-slow", knightFeet((frame) => frame <= 4 ? -4 + 2 * frame : 0), all(8), { locomotion: knightInPlace });
  book.badSequence("foot_sliding", "knight-late-slip", knightFeet((frame) => frame === 3 ? 3 : 0), [3, 4, 5, 7, 8, 1], { locomotion: knightInPlace });
  book.badSequence("foot_sliding", "walker-wrong-stride", walkerCycle(), all(10), { locomotion: { kind: "in_place", stridePx: 5, facing: "left" } });
  book.badSequence("foot_sliding", "walker-wrong-way", walkerCycle(), all(10), { locomotion: { kind: "in_place", stridePx: 3, facing: "right" } });
  book.badSequence("foot_sliding", "knight-skates-while-travelling", Array.from({ length: 8 }, (_, frame) => wide(knight(frame), 88, 5 * frame)), all(8), { loop: false, locomotion: knightTravelling });
  book.soundSequence("foot_sliding", "knight-in-place", knightWalk(), { locomotion: knightInPlace });
  book.soundSequence("foot_sliding", "knight-travelling", Array.from({ length: 8 }, (_, frame) => wide(knight(frame), 72, 3 * frame)), { loop: false, locomotion: knightTravelling });
  book.soundSequence("foot_sliding", "walker-in-place", walkerCycle(), { locomotion: walkerInPlace });
  book.soundSequence("foot_sliding", "walker-travelling", Array.from({ length: 10 }, (_, frame) => wide(walker(frame), 92, 28 - 3 * frame)), { loop: false, locomotion: { ...walkerInPlace, kind: "travelling" } });
  book.soundSequence("foot_sliding", "hermit-idle", breathing());

  // Limbs, weapons and accessories that vanish
  book.badSequence("missing_part", "knight-sword", knightWalk(only(3, { omit: ["sword"] })), [4]);
  book.badSequence("missing_part", "knight-shield", knightWalk(only(6, { omit: ["shield"] })), [7]);
  book.badSequence("missing_part", "knight-plume", knightWalk(only(1, { omit: ["plume"] })), [2]);
  book.badSequence("missing_part", "walker-cannon", walkerCycle((frame) => frame === 7 ? { omit: ["cannon"] } : {}), [8]);
  book.badSequence("missing_part", "walker-far-leg", walkerCycle((frame) => frame === 5 ? { omit: ["farLeg"] } : {}), [6]);
  book.badSequence("missing_part", "runner-blade", runnerCycle((frame) => frame === 1 ? { omit: ["blade"] } : {}), [2]);
  book.badSequence("missing_part", "hermit-staff-head", breathing((frame, index) => index === 2 ? frame.clone().erase({ x: 20, y: 0, width: 8, height: 8 }) : frame), [3]);
  book.soundSequence("missing_part", "knight-legs-cross", knightWalk());
  book.soundSequence("missing_part", "walker-legs-cross", walkerCycle());
  book.soundSequence("missing_part", "far-wing-hidden", birdFlight());
  book.soundSequence("missing_part", "walker-lamp-blinks", Array.from({ length: 6 }, (_, frame) => walker(2, { recolor: frame % 3 === 2 ? { lamp: () => WALKER.hullDark } : {} })));
  book.soundSequence("missing_part", "knight-sheathes-the-sword", Array.from({ length: 7 }, (_, frame) => knight(2, { swordAngle: frame < 2 ? [13, -9] : frame < 4 ? [11, 2] : [4, 7], omit: frame >= 5 ? ["sword"] : [] })), { loop: false });
  book.soundSequence("missing_part", "hermit-closes-his-eyes", breathing((frame, index) => index === 3 ? frame.clone().set(12, 9, HERMIT_LEGEND.F).set(14, 9, HERMIT_LEGEND.F) : frame));

  // Frames that disagree with their neighbors
  book.badSequence("frame_inconsistency", "tunic-turns-green", knightWalk(only(2, { recolor: { body: paint(rgb("#4F8A4B")) } })), [3]);
  book.badSequence("frame_inconsistency", "robe-changes-hue", breathing((frame, index) => index === 1 ? frame.clone().replace(HERMIT_LEGEND.r, rgb("#7B4A8C")).replace(HERMIT_LEGEND.R, rgb("#A772B5")) : frame), [2]);
  book.badSequence("frame_inconsistency", "walker-hull-darkens", walkerCycle((frame) => frame === 3 ? { recolor: { hull: paint(rgb("#3D4350")) } } : {}), [4]);
  book.badSequence("frame_inconsistency", "bird-frame-blank", swap(birdFlight(), 4, () => new Canvas(40, 30)), [5]);
  book.badSequence("frame_inconsistency", "runner-faces-back", swap(runnerCycle(), 1, (frame) => { const flipped = new Canvas(18, 18); for (let y = 0; y < 18; y++) for (let x = 0; x < 18; x++) if (frame.solid(x, y)) flipped.set(17 - x, y, frame.get(x, y)); return flipped; }), [2]);
  book.badSequence("frame_inconsistency", "cycle-closes-on-its-first-pose", [...walkerCycle(), walker(0)], [1, 11]);
  book.soundSequence("frame_inconsistency", "bird-glide-held", [bird(0), bird(1), bird(2), bird(2), bird(2), bird(3)], { loop: false });
  book.soundSequence("frame_inconsistency", "hermit-struck-by-light", breathing().map((frame, index) => index === 2 ? frame.mapSolid((color) => sameColor(color, NIGHT) ? color : [255, 255, 255, 255]) : frame), { loop: false });
  book.soundSequence("frame_inconsistency", "knight-walk", knightWalk());
  book.soundSequence("frame_inconsistency", "runner-cycle", runnerCycle());
  book.soundSequence("frame_inconsistency", "fades-into-shadow", [1, 0.85, 0.7, 0.55, 0.4].map((light) => hermit().mapSolid((color) => [Math.round(color[0] * light), Math.round(color[1] * light), Math.round(color[2] * light), 255])), { loop: false });

  // Broken outline
  const sage = hermit();
  const armored = knight(2);
  const pot = cauldron(false);
  book.badStill("broken_outline", "robe-leaks-left", chipped(sage, [[5, 17]], HERMIT_LEGEND.q), { x: 5, y: 17, width: 1, height: 1 });
  book.badStill("broken_outline", "hood-gap", chipped(sage, [[12, 1], [13, 1]]), { x: 12, y: 1, width: 2, height: 2 });
  const potRim = pot.rim();
  const potSide = potRim.filter((point) => point.x < 6 && point.y >= 12 && point.y <= 13);
  book.badStill("broken_outline", "cauldron-side-leaks", chipped(pot, potSide.map(({ x, y }) => [x, y] as const), rgb("#93493B")), regionAround(potSide));
  const potBottom = potRim.filter((point) => point.y > 20 && point.x >= 13 && point.x <= 15);
  book.badStill("broken_outline", "cauldron-bottom-open", chipped(pot, potBottom.map(({ x, y }) => [x, y] as const)), { ...regionAround(potBottom), y: Math.min(...potBottom.map((point) => point.y)) - 1, height: 2 });
  const helmetTop = armored.rim().filter((point) => point.x >= 24 && point.x <= 25 && point.y < 12);
  book.badStill("broken_outline", "helmet-leaks", chipped(armored, helmetTop.map(({ x, y }) => [x, y] as const), KNIGHT.steelLight), regionAround(helmetTop));
  const hull = walker(2);
  const hullBack = hull.rim().filter((point) => point.x > 44 && point.y === 15);
  book.badStill("broken_outline", "hull-back-leaks", chipped(hull, hullBack.map(({ x, y }) => [x, y] as const), WALKER.hull), regionAround(hullBack));
  book.soundStill("broken_outline", "hermit", sage);
  book.soundStill("broken_outline", "knight", armored);
  book.soundStill("broken_outline", "lighter-outline-on-the-lit-side", cauldron(true));
  book.soundStill("broken_outline", "bird-without-outline", bird(1));
  book.soundStill("broken_outline", "walker", hull);
  book.soundStill("broken_outline", "runner-without-outline", runner(0));

  // Incoherent palette
  const sagePalette = usedColors(sage);
  const twin = speckled(sage, { x: 9, y: 21, width: 7, height: 9 }, [rgb("#416D65"), rgb("#3D6961")], 7, 31);
  book.badStill("palette", "robe-with-three-near-twins", twin.image, twin.region);
  book.badStill("palette", "tunic-not-in-the-palette", knight(2, { recolor: { body: paint(rgb("#2E8C7D")) } }), { x: 14, y: 16, width: 16, height: 16 }, { palette: usedColors(armored) });
  const blurred = bird(0).clone();
  const birdRim = blurred.rim();
  birdRim.forEach(({ x, y }, index) => { const [r, g, b] = blurred.get(x, y); if (index % 2 === 0) blurred.set(x, y, [r, g, b, 70 + index * 17 % 140]); });
  book.badStill("palette", "smooth-brush-edge", blurred, regionAround(birdRim));
  const grainy = hull.mapSolid((color, x, y) => sameColor(color, WALKER.hull) ? [color[0] - (x * 3 + y) % 4, color[1] + (x + y * 5) % 5, color[2] + (x * 11 + y) % 6, 255] : color);
  book.badStill("palette", "grain-on-the-hull", grainy, { x: 20, y: 12, width: 26, height: 7 });
  const alien = speckled(pot, { x: 9, y: 9, width: 12, height: 9 }, [rgb("#4B7BD1")], 3, 12);
  book.badStill("palette", "blue-on-copper", alien.image, alien.region, { palette: usedColors(pot) });
  book.soundStill("palette", "hermit-in-its-palette", sage, { palette: sagePalette });
  book.soundStill("palette", "knight-in-a-larger-palette", armored, { palette: [...usedColors(armored), "#FF00FFFF", "#123456FF"] });
  book.soundStill("palette", "copper-ramp", cauldron(true));
  book.soundStill("palette", "bird-flat-colors", bird(3));
  book.soundStill("palette", "glass-with-one-opacity", new Canvas(24, 28).rect(7, 6, 10, 16, [120, 200, 220, 128]).rect(8, 12, 8, 9, rgb("#C2454F")).outlined(NIGHT));

  // Lighting
  const dirt = speckled(cauldron(true), { x: 7, y: 8, width: 15, height: 11 }, [rgb("#5E5A36"), rgb("#7A3F63"), rgb("#4C3027")], 5, 77);
  book.badStill("lighting", "dirt-on-the-cauldron", dirt.image, dirt.region);
  book.badStill("lighting", "crumb-beside-the-hermit", sage.clone().set(2, 10, HERMIT_LEGEND.r).set(3, 10, HERMIT_LEGEND.q), { x: 2, y: 10, width: 2, height: 1 });
  const cube = new Canvas(28, 28).rect(4, 5, 20, 18, NIGHT);
  book.badStill("lighting", "pillow-shaded-crate", pillowShaded(cube.clone().rect(5, 6, 18, 16, rgb("#777777")), [rgb("#4A3328"), rgb("#7A5236"), rgb("#A97B4B"), rgb("#D9B276")], 2, (color) => sameColor(color, NIGHT)), { x: 5, y: 6, width: 18, height: 16 });
  const slope = new Canvas(40, 30);
  const ramp = [rgb("#2C3E57"), rgb("#456487"), rgb("#6C93B3"), rgb("#A4C6D6")];
  ramp.forEach((tone, band) => { for (let x = 0; x < 28; x++) slope.rect(5 + x, 6 + band + Math.floor(x / 4), 1, 1, tone); });
  book.badStill("lighting", "one-pixel-bands-down-a-slope", slope, { x: 5, y: 6, width: 28, height: 11 });
  book.badSequence("lighting", "shadow-blot-in-one-frame", swap(birdFlight(), 1, (frame) => frame.clone().rect(22, 15, 3, 2, rgb("#201A2E"))), [2]);
  book.badSequence("lighting", "crumb-in-one-frame", swap(knightWalk(), 5, (frame) => frame.clone().set(6, 12, KNIGHT.tunic).set(6, 13, KNIGHT.tunic)), [6]);
  book.soundStill("lighting", "staff-with-glowing-head", sage);
  book.soundStill("lighting", "copper-lit-from-the-right", cauldron(true));
  book.soundStill("lighting", "rim-light", armored.mapSolid((color, x, y) => x > 18 && !sameColor(color, NIGHT) && sameColor(armored.get(x + 1, y), NIGHT) && !armored.solid(x + 2, y) ? rgb("#BFF4FF") : color));
  const embers = pot.clone();
  for (const [x, y, hex] of [[8, 1, "#FFB347"], [13, 2, "#FFE9A8"], [17, 0, "#FFB347"], [21, 2, "#FF7A3C"], [24, 1, "#FFE9A8"], [11, 0, "#FF7A3C"]] as const) embers.set(x, y, rgb(hex));
  book.soundStill("lighting", "embers", embers);
  book.soundStill("lighting", "fireball", new Canvas(22, 22).ellipse(10.5, 10.5, 8, 8, (x, y) => { const d = Math.hypot(x - 10.5, y - 10.5); return d < 2.5 ? rgb("#FFFBE0") : d < 4.5 ? rgb("#FFD95A") : d < 6.5 ? rgb("#FF8C2E") : rgb("#D8402A"); }));
  book.soundSequence("lighting", "staff-pulses", breathing((frame, index) => index === 2 || index === 3 ? frame.clone().replace(HERMIT_LEGEND.e, GLOW) : frame));
  book.soundSequence("lighting", "sheen-climbs-the-sword", Array.from({ length: 6 }, (_, frame) => { const pose = knight(2); return frame < 5 ? pose.set(31 + frame * 2, 24 - Math.round(frame * 1.4), [255, 255, 255, 255]) : pose; }));

  // In-betweens
  const keyA = knight(0), keyB = knight(2);
  const around = (middle: Canvas): Canvas[] => [knight(7), keyA, middle, keyB, knight(3)];
  book.badSequence("inbetween", "knight-with-holes", around(punched(knight(1), [[20, 21], [23, 23], [21, 26], [24, 20], [23, 33], [22, 24]])), [3], { loop: false });
  book.badSequence("inbetween", "knight-cross-fade", around(crossFade(keyA, keyB)), [3], { loop: false });
  book.badSequence("inbetween", "bird-two-wings", [bird(0), doubleImage(bird(0), bird(3)), bird(2), bird(3)], [2], { loop: false });
  book.badSequence("inbetween", "walker-legs-cut-off", [walker(0), torn(walker(1), 24, 42, -11), walker(2), walker(3)], [2], { loop: false });
  book.badSequence("inbetween", "knight-ragged-edge", around(knight(1).mapSolid((color, x, y) => sameColor(color, NIGHT) && (x * 3 + y * 5) % 7 < 3 ? CLEAR : color)), [3], { loop: false });
  book.badSequence("inbetween", "hermit-deflated-middle", [hermit(), hermit(), hermit().resizedFigure(0.8, 1), hermitBreath(1), hermitBreath(1)], [3], { loop: false });
  book.soundSequence("inbetween", "knight-redrawn-middle", around(knight(1)), { loop: false });
  book.soundSequence("inbetween", "knight-key-held", around(keyA), { loop: false });
  book.soundSequence("inbetween", "bird-wing-passes", [bird(0), bird(1), bird(2), bird(3)], { loop: false });
  book.soundSequence("inbetween", "walker-between-strides", [walker(0), walker(1), walker(2), walker(3)], { loop: false });
  book.soundSequence("inbetween", "runner-slides-in", [0, 5, 9, 12, 14].map((x) => wide(runner(1), 36, x)), { loop: false });

  // Plain surfaces: flat fills and tiles
  const slate = rgb("#6D7587"), slateDark = rgb("#4B5164"), slateLight = rgb("#98A2B0"), rust = rgb("#A5583B");
  book.soundStill("surface", "flat-disc", new Canvas(40, 40).ellipse(19.5, 19.5, 15, 15, rust), { silent: true });
  book.soundStill("surface", "flat-tall-block-with-outline", new Canvas(20, 44).rect(3, 3, 13, 37, slate).outlined(NIGHT), { silent: true });
  book.soundStill("surface", "flat-tile", pattern(32, 32, () => rust), { silent: true, asTile: true });
  book.soundStill("surface", "planks-that-repeat", pattern(24, 24, (x, y) => x % 8 === 7 ? slateDark : (y + (x >> 3) * 8) % 24 === 5 ? slateLight : slate), { silent: true, asTile: true });
  book.soundStill("surface", "diamonds-that-repeat", pattern(24, 24, (x, y) => (Math.abs(x % 12 - 6) + Math.abs(y % 12 - 6)) % 6 < 2 ? slateDark : slate), { silent: true, asTile: true });
  book.soundStill("surface", "zigzag-that-repeats", pattern(32, 16, (x, y) => (y + Math.abs(x % 8 - 4)) % 8 < 3 ? rust : slate), { silent: true, asTile: true });
  book.badStill("surface", "planks-of-uneven-width", pattern(21, 24, (x) => x % 8 === 0 || x === 20 ? slateDark : x % 8 < 4 ? slateLight : slate).rect(20, 0, 1, 24, NIGHT), { x: 20, y: 0, width: 1, height: 24 }, { asTile: true });
  book.badStill("surface", "shadow-at-the-bottom", pattern(24, 24, (_x, y) => y > 20 ? NIGHT : y > 14 ? slateDark : slate), { x: 0, y: 23, width: 24, height: 1 }, { asTile: true });
  book.badStill("surface", "boulder-cut-by-the-edge", pattern(32, 32, () => slate).ellipse(8, 31, 7, 8, rust), { x: 2, y: 31, width: 13, height: 1 }, { asTile: true });
  book.badStill("surface", "fade-from-top-to-bottom", pattern(24, 24, (_x, y) => [slate[0] - y * 3, slate[1] - y * 3, slate[2] - y * 2, 255]), { x: 0, y: 23, width: 24, height: 1 }, { asTile: true });
  book.badStill("surface", "wall-beside-the-floor", pattern(32, 24, (x) => x < 10 ? rust : x < 14 ? slateDark : x < 24 ? slate : slateLight), { x: 31, y: 0, width: 1, height: 24 }, { asTile: true });

  return book;
}

