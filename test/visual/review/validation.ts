import { ball, block, box, DOWN_LEFT, glowOn, layer, LEFT, ramp, ReviewBook, rgb, RIGHT, skirt, stack, UP, UP_LEFT, UP_RIGHT, type Canvas, type Ramp } from "./shapes.js";

const LINE = rgb("#2b1d14"), NIGHT = rgb("#10131f");
const BRASS = ramp("#e8d08a", "#b08c4a", "#6f5230"), MOSS = ramp("#b9c98a", "#7f9455", "#4d5f3a"), CLAY = ramp("#e0a184", "#b56b52", "#7a3f38");
const ICE = ramp("#d8f0f4", "#93bccb", "#5a7f97"), PLUM = ramp("#c78fb0", "#8d5279", "#56304f"), SAND = ramp("#efdcb0", "#cdb07c", "#97794f"), SLATE = ramp("#8d99ab", "#5d6879", "#3a4250");
type Direction = readonly [number, number];

/** A robot seen from the front, 48x48. `gap` moves the claw away from the forearm. */
function robot(gap: number, holds?: (canvas: Canvas) => unknown): Canvas {
  const body = layer(48, 48, (c) => { block(c, 10, 18, 16, 16, SLATE, UP_RIGHT); block(c, 13, 7, 10, 8, BRASS, UP_RIGHT); block(c, 16, 15, 4, 3, SLATE, UP_RIGHT); block(c, 12, 34, 4, 9, SLATE, UP_RIGHT); block(c, 20, 34, 4, 9, SLATE, UP_RIGHT); block(c, 26, 20, 8, 4, BRASS, UP_RIGHT); }, LINE);
  const claw = layer(48, 48, (c) => { block(c, 34 + gap, 19, 4, 6, CLAY, UP_RIGHT); if (gap === 0) c.rect(34, 20, 1, 4, BRASS[1]); }, LINE);
  const whole = gap === 0 ? stack(claw, body) : stack(body, claw);
  return holds ? stack(whole, layer(48, 48, holds, LINE)) : whole;
}
/** A fox on four legs, 40x28, no outline. */
function fox(cut: boolean, tones: Ramp = CLAY): Canvas {
  return layer(40, 28, (c) => {
    for (const x of [11, 15, 24, 28]) block(c, x, cut && x > 20 ? 19 : 17, 2, cut && x > 20 ? 7 : 9, tones, UP_LEFT);
    ball(c, 20, 13, 11, cut ? 4.2 : 5, tones, UP_LEFT); ball(c, 32, 8, 5, 4.5, tones, UP_LEFT); c.limb(9, 11, 3, 6, 3, tones[1]);
  });
}
const teapot = (spout: number, ink = LINE) => stack(layer(40, 30, (c) => { c.limb(29 + spout, 16, 35 + spout, 9, 3, ICE[1]); }, ink), layer(40, 30, (c) => { ball(c, 18, 17, 11, 9, ICE, UP_LEFT); block(c, 16, 5, 4, 3, ICE, UP_LEFT); }, ink));
const signpost = (gap: number) => stack(layer(32, 40, (c) => { block(c, 14, 15 + gap, 3, 23 - gap, SAND, LEFT); }), layer(32, 40, (c) => { block(c, 4, 5, 24, 9, SAND, UP); }, LINE));
const cart = (drop: number) => stack(layer(52, 34, (c) => { for (const x of [13, 38]) ball(c, x, 25 + drop, 5, 5, SLATE, UP_LEFT); }, NIGHT), layer(52, 34, (c) => { block(c, 5, 8, 42, 12, SAND, UP_LEFT); }, NIGHT));
const angler = (line: number) => stack(
  layer(48, 44, (c) => { skirt(c, 12, 17, 8, 14, 18, MOSS, UP_LEFT); ball(c, 12, 11, 5.5, 5.5, SAND, UP_LEFT); block(c, 16, 19, 7, 3, MOSS, UP_LEFT); }, LINE),
  layer(48, 44, (c) => { c.limb(22, 20, 39, 6, 1, BRASS[2]).rect(39, 6, 1, line, ICE[0]); }),
  layer(48, 44, (c) => { ball(c, 39, 34, 6, 3.5, PLUM, UP_LEFT); }, LINE),
);

function cave(crystal: readonly [string, string], lit: "yes" | "no" | "even"): Canvas {
  let rocks = layer(56, 40, (c) => { ball(c, 13, 28, 11, 10, SLATE, UP_LEFT); ball(c, 45, 30, 9, 8, SLATE, UP_LEFT); block(c, 0, 36, 56, 4, SLATE, UP); });
  if (lit === "yes") rocks = glowOn(rocks, [29, 27], rgb(crystal[0]), 18);
  if (lit === "even") rocks = rocks.mapSolid((color) => color.map((part, index) => index === 3 ? 255 : Math.round(part * 0.9 + rgb(crystal[0])[index] * 0.1)) as never);
  return stack(rocks, layer(56, 40, (c) => { for (let row = 0; row < 16; row++) { const half = Math.min(row + 1, 4); c.rect(29 - half, 20 + row, half * 2, 1, (x) => x < 29 ? rgb(crystal[1]) : rgb(crystal[0])); } }));
}
function forge(lit: boolean, ink = true): Canvas {
  let smith = layer(56, 44, (c) => { block(c, 9, 32, 4, 8, SAND, UP_LEFT); block(c, 16, 32, 4, 8, SAND, UP_LEFT); block(c, 8, 17, 14, 16, MOSS, UP_LEFT); ball(c, 15, 10, 6.5, 6.5, CLAY, UP_LEFT); });
  if (lit) smith = glowOn(smith, [33, 27], rgb("#ff8a3a"), 18);
  const oven = layer(56, 44, (c) => { block(c, 29, 14, 22, 26, SLATE, UP); c.rect(29, 20, 13, 14, rgb("#ff9a35")).rect(31, 25, 8, 9, rgb("#fff1b0")); });
  return ink ? stack(smith.outlined(NIGHT), oven.outlined(NIGHT)) : stack(smith, oven);
}
function beacon(lit: boolean): Canvas {
  let roof = layer(36, 44, (c) => { skirt(c, 18, 26, 14, 30, 12, CLAY, UP_LEFT); block(c, 7, 37, 22, 6, SAND, UP_LEFT); });
  if (lit) roof = glowOn(roof, [18, 19], rgb("#ff6a6a"), 14);
  return stack(roof, layer(36, 44, (c) => { c.ellipse(18, 18, 5, 6, rgb("#ff5a5a")).ellipse(18, 18, 2.5, 3, rgb("#ffe0d8")); }));
}

/** A knight on a plinth, 40x52, where each part may be lit or flat by itself. */
function statue(light: { head?: Direction; body?: Direction; plinth?: Direction } = {}, flat: "" | "body" | "plinth" | "head" = ""): Canvas {
  const one = (tones: Ramp, name: string): Ramp => flat === name ? [tones[1]] : tones;
  return layer(40, 52, (c) => {
    block(c, 5, 40, 30, 10, one(SAND, "plinth"), light.plinth ?? UP_RIGHT);
    skirt(c, 20, 19, 10, 18, 20, one(ICE, "body"), light.body ?? UP_RIGHT);
    ball(c, 20, 11, 7, 7, one(ICE, "head"), light.head ?? UP_RIGHT);
  }, NIGHT);
}
const boat = (sail: Ramp, light: Direction, hull: Direction = UP_LEFT) => layer(52, 44, (c) => {
  for (let row = 0; row < 24; row++) { const width = 2 + Math.floor(row * 0.8); c.rect(27, 4 + row, width, 1, (x) => sail[Math.min(sail.length - 1, Math.max(0, Math.floor(((x - 27) / Math.max(1, width) * (light[0] < 0 ? 1 : -1) + (light[0] < 0 ? 0 : 1)) * sail.length)))]); }
  c.rect(25, 3, 2, 27, BRASS[2]); block(c, 6, 31, 40, 9, PLUM, hull);
});
const snail = (shell: Ramp, light: Direction = UP_LEFT) => layer(40, 30, (c) => { block(c, 4, 22, 32, 5, MOSS, UP_LEFT); block(c, 31, 12, 4, 11, MOSS, UP_LEFT); ball(c, 17, 13, 10, 10, shell, light); }, LINE);

/** Drawn after the first measurement of the light showed what was wrong with it, and frozen before the second. */
function laterLights(): Array<{ name: string; lit: Canvas; bare: Canvas; region: ReturnType<typeof box>; at: { x: number; y: number } }> {
  const scene = (name: string, size: readonly [number, number], things: (c: Canvas) => unknown, light: (c: Canvas) => unknown, at: readonly [number, number], color: string, reach: number, strength: number, region: ReturnType<typeof box>, ink = true) => {
    const plain = layer(...size, things), source = layer(...size, light, ink ? NIGHT : undefined);
    const finish = (under: Canvas) => stack(ink ? under.outlined(NIGHT) : under, source);
    return { name, lit: finish(glowOn(plain, at, rgb(color), reach, [], strength)), bare: finish(plain), region, at: { x: at[0], y: at[1] } };
  };
  return [
    scene("hearth-and-chair", [52, 40], (c) => { block(c, 32, 21, 14, 6, PLUM, UP_LEFT); block(c, 42, 8, 5, 14, PLUM, UP_LEFT); block(c, 33, 27, 3, 9, SAND, UP_LEFT); block(c, 43, 27, 3, 9, SAND, UP_LEFT); }, (c) => { c.rect(4, 14, 18, 22, SLATE[2]).ellipse(13, 28, 6, 7, rgb("#ff8f2e")).ellipse(13, 30, 3, 4, rgb("#ffe89a")); }, [13, 28], "#ff8f2e", 26, 0.5, box(32, 8, 15, 28)),
    scene("sword-in-a-stone", [36, 44], (c) => { ball(c, 18, 34, 14, 8, SLATE, UP_RIGHT); }, (c) => { c.rect(17, 6, 3, 21, rgb("#6fb4ff")).rect(18, 6, 1, 21, rgb("#eaf5ff")).rect(13, 6, 11, 2, BRASS[1]); }, [18, 22], "#6fb4ff", 15, 0.55, box(4, 26, 28, 16)),
    scene("screen-and-sofa", [56, 32], (c) => { block(c, 28, 16, 22, 9, MOSS, UP_LEFT); block(c, 46, 9, 5, 16, MOSS, UP_LEFT); block(c, 30, 25, 3, 4, SAND, UP); block(c, 46, 25, 3, 4, SAND, UP); }, (c) => { c.rect(6, 9, 12, 14, rgb("#58d6f0")); }, [12, 16], "#58d6f0", 26, 0.45, box(28, 9, 23, 20)),
    scene("portal-and-steps", [44, 44], (c) => { for (let step = 0; step < 4; step++) block(c, 8 - step * 2, 30 + step * 3, 28 + step * 4, 3, SAND, UP); }, (c) => { c.ellipse(22, 16, 8, 12, rgb("#a53cff")).ellipse(22, 16, 4, 7, rgb("#f1dcff")); }, [22, 18], "#a53cff", 24, 0.45, box(2, 30, 40, 12), false),
    scene("embers-in-a-cart", [48, 34], (c) => { block(c, 9, 17, 30, 9, SLATE, UP_LEFT); ball(c, 15, 28, 4, 4, BRASS, UP_LEFT); ball(c, 33, 28, 4, 4, BRASS, UP_LEFT); }, (c) => { c.ellipse(24, 14, 13, 3.6, rgb("#ff5522")).ellipse(24, 14, 7, 1.8, rgb("#ffb04a")); }, [24, 14], "#ff5522", 13, 0.5, box(9, 17, 30, 9), false),
    scene("lantern-fish-and-reef", [52, 40], (c) => { ball(c, 36, 30, 13, 8, CLAY, UP_LEFT); block(c, 40, 14, 5, 12, PLUM, UP_LEFT); }, (c) => { c.ellipse(17, 18, 5, 5, rgb("#ffe95e")).ellipse(17, 18, 2, 2, rgb("#fffde0")); }, [17, 18], "#ffe95e", 25, 0.4, box(23, 14, 27, 24)),
    scene("green-lamp-on-a-desk", [44, 36], (c) => { block(c, 2, 26, 40, 5, CLAY, UP); ball(c, 34, 21, 5, 5, ICE, UP_LEFT); }, (c) => { c.rect(12, 12, 10, 6, rgb("#59e08a")).rect(16, 18, 2, 8, BRASS[2]); }, [17, 16], "#59e08a", 18, 0.5, box(2, 16, 38, 15)),
    scene("sun-over-hills", [56, 40], (c) => { ball(c, 14, 38, 16, 14, MOSS, UP); ball(c, 42, 40, 16, 13, MOSS, UP); }, (c) => { c.ellipse(28, 11, 7, 7, rgb("#ffb23e")); }, [28, 11], "#ffb23e", 26, 0.35, box(0, 24, 56, 16), false),
  ];
}

/** Drawings that no rule or question was written from. Kept as frozen in validation.lock.json. */
export function buildReviewValidation(): ReviewBook {
  const book = new ReviewBook("validation");

  book.good("contact", "robot", robot(0));
  book.bad("contact", "robot-claw-apart", robot(3), box(33, 18, 6, 8));
  book.good("contact", "robot-with-a-gear", robot(0, (c) => { ball(c, 40, 22, 5, 5, BRASS, UP_RIGHT); }));
  book.bad("contact", "robot-gear-under-the-claw", robot(0, (c) => { ball(c, 36, 32, 5, 5, BRASS, UP_RIGHT); }), box(33, 25, 7, 4));
  book.good("contact", "fox", fox(false));
  book.bad("contact", "fox-hind-legs-apart", fox(true), box(23, 16, 8, 5));
  book.good("contact", "teapot", teapot(-1));
  book.bad("contact", "teapot-spout-apart", teapot(4), box(28, 11, 8, 9));
  book.good("contact", "signpost", signpost(-1));
  book.bad("contact", "signpost-board-floats", signpost(2), box(13, 13, 6, 5));
  book.good("contact", "cart", cart(-3));
  book.bad("contact", "cart-wheels-low", cart(2), box(7, 20, 38, 4));
  book.good("contact", "angler-with-a-fish", angler(26));
  book.bad("contact", "angler-line-too-short", angler(20), box(37, 25, 5, 7));
  book.good("contact", "moon-over-a-hut", stack(layer(48, 44, (c) => { block(c, 6, 26, 22, 14, SAND, UP_LEFT); skirt(c, 17, 16, 2, 28, 10, CLAY, UP_LEFT); }, NIGHT), layer(48, 44, (c) => { ball(c, 38, 9, 5, 5, ICE, UP_LEFT); }, NIGHT)));
  book.good("contact", "penguin-with-dark-wings", layer(28, 34, (c) => { c.ellipse(14, 17, 10, 14, NIGHT); ball(c, 14, 20, 6, 9, ICE, UP_LEFT); c.rect(12, 9, 1, 1, ICE[0]).rect(16, 9, 1, 1, ICE[0]).rect(13, 11, 3, 2, BRASS[0]); }));

  book.good("light", "crystal-in-a-cave", cave(["#7ad7ff", "#e8fbff"], "yes"), [{ x: 29, y: 27 }]);
  book.bad("light", "crystal-in-a-dark-cave", cave(["#7ad7ff", "#e8fbff"], "no"), box(2, 18, 52, 20), [{ x: 29, y: 27 }]);
  book.bad("light", "green-crystal-in-a-dark-cave", cave(["#7dff8a", "#efffe8"], "no"), box(2, 18, 52, 20), [{ x: 29, y: 27 }]);
  book.bad("light", "crystal-that-tints-all-the-same", cave(["#7ad7ff", "#e8fbff"], "even"), box(2, 18, 52, 20), [{ x: 29, y: 27 }]);
  book.good("light", "smith-at-the-forge", forge(true), [{ x: 35, y: 29 }]);
  book.bad("light", "smith-at-a-forge-that-lights-nothing", forge(false), box(8, 4, 15, 36), [{ x: 35, y: 29 }]);
  book.bad("light", "smith-at-a-forge-no-outline", forge(false, false), box(8, 4, 15, 36), [{ x: 35, y: 29 }]);
  book.good("light", "red-beacon-on-a-roof", beacon(true), [{ x: 18, y: 18 }]);
  book.bad("light", "red-beacon-that-lights-nothing", beacon(false), box(3, 26, 30, 17), [{ x: 18, y: 18 }]);
  book.good("light", "chick", layer(28, 28, (c) => { ball(c, 13, 16, 9, 8, ramp("#fff07a", "#f7cf3c", "#c98f22"), UP_LEFT); ball(c, 19, 8, 5, 5, ramp("#fff07a", "#f7cf3c", "#c98f22"), UP_LEFT); c.rect(24, 8, 2, 2, rgb("#e07b2e")).set(20, 7, LINE); }, LINE));
  book.good("light", "snowman-with-a-carrot", layer(28, 40, (c) => { ball(c, 14, 28, 9, 9, ramp("#ffffff", "#dfe9f2", "#a9bccd"), UP_LEFT); ball(c, 14, 13, 6.5, 6.5, ramp("#ffffff", "#dfe9f2", "#a9bccd"), UP_LEFT); c.rect(16, 13, 5, 2, rgb("#f08a2c")); }, NIGHT));
  book.good("light", "statue-with-a-ruby", stack(statue(), layer(40, 52, (c) => { c.rect(19, 25, 3, 3, rgb("#ff4060")); })));

  for (const { name, lit, bare, region, at } of laterLights()) {
    book.good("light", `later-${name}`, lit, [at]);
    book.bad("light", `later-${name}-with-no-effect`, bare, region, [at]);
  }

  book.good("volume", "statue", statue());
  book.good("volume", "statue-lit-from-the-left", statue({ head: UP_LEFT, body: UP_LEFT, plinth: UP_LEFT }));
  book.bad("volume", "statue-with-a-flat-body", statue({}, "body"), box(11, 19, 18, 20));
  book.bad("volume", "statue-with-a-flat-plinth", statue({}, "plinth"), box(5, 40, 30, 10));
  book.bad("volume", "statue-body-lit-from-the-other-side", statue({ body: DOWN_LEFT }), box(11, 19, 18, 20));
  book.good("volume", "boat", boat(SAND, LEFT));
  book.bad("volume", "boat-with-a-flat-sail", boat([SAND[1]], LEFT), box(27, 4, 21, 24));
  book.bad("volume", "boat-sail-lit-from-the-other-side", boat(SAND, RIGHT, LEFT), box(27, 4, 21, 24));
  book.good("volume", "snail", snail(CLAY));
  book.bad("volume", "snail-with-a-flat-shell", snail([CLAY[1]]), box(7, 3, 21, 20));
  book.bad("volume", "snail-shell-lit-from-below", snail(CLAY, [0.6, 0.8]), box(7, 3, 21, 20));
  book.good("volume", "flat-icon", layer(28, 28, (c) => { c.ellipse(14, 14, 11, 11, PLUM[1]).rect(8, 12, 12, 4, SAND[0]); }, NIGHT));
  book.good("volume", "statue-with-a-plain-head", statue({}, "head"));
  book.good("volume", "striped-flag", layer(40, 30, (c) => { c.rect(4, 3, 2, 25, BRASS[2]).rect(6, 4, 28, 15, (_x, y) => (y - 4) % 6 < 3 ? CLAY[1] : SAND[0]); }, LINE));
  return book;
}
