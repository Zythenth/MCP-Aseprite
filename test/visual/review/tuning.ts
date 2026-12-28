import { ball, block, box, glowOn, layer, LEFT, ramp, ReviewBook, rgb, skirt, stack, UP_LEFT, UP_RIGHT, DOWN_RIGHT, RIGHT, UP, type Canvas } from "./shapes.js";

const INK = rgb("#20182a");
const STEEL = ramp("#e2e8f0", "#a9b4c6", "#6c7890"), SKIN = ramp("#f3c9a0", "#dba277", "#b37552"), RED = ramp("#d9574f", "#a93845", "#732640");
const BLUE = ramp("#7fa9dc", "#4c74b4", "#304a82"), WOOD = ramp("#c28d55", "#95613a", "#63402c"), LEAF = ramp("#9ccc62", "#5f9a4c", "#38693f");
const STONE = ramp("#a7a6b4", "#7b7a8c", "#545367"), CREAM = ramp("#fbf0d2", "#e3cfa3", "#b99d74"), VIOLET = ramp("#b48be0", "#7f5ab4", "#523a80");

/** A squire with an arm to the right. The fist is at (22 to 24, 17 to 19). */
function squire(draw: (canvas: Canvas) => unknown = () => undefined, over = false): Canvas {
  const body = layer(40, 36, (c) => {
    block(c, 9, 27, 3, 5, STEEL, UP_LEFT); block(c, 14, 27, 3, 5, STEEL, UP_LEFT);
    block(c, 8, 14, 10, 13, BLUE, UP_LEFT); ball(c, 13, 8, 6, 6, SKIN, UP_LEFT);
    block(c, 17, 16, 5, 4, BLUE, UP_LEFT); block(c, 22, 17, 3, 3, SKIN, UP_LEFT);
  }, INK);
  const thing = layer(40, 36, draw, INK);
  return over ? stack(body, thing) : stack(thing, body);
}
/** A pail. Its bottom is always whole, and its handle goes up to `handle`. */
const pail = (x: number, y: number, handle?: number) => (c: Canvas): void => {
  if (handle !== undefined) { c.limb(x + 1, y, x + 1, handle, 1, STEEL[1]).limb(x + 6, y, x + 6, handle, 1, STEEL[1]).rect(x + 1, handle, 6, 1, STEEL[0]); }
  block(c, x, y, 8, 7, WOOD, UP_LEFT);
};

function campfire(lit: "near" | "none" | "far"): Canvas {
  const logs = layer(48, 32, (c) => { block(c, 14, 26, 14, 3, WOOD, UP); }, INK);
  const flame = layer(48, 32, (c) => { c.ellipse(21, 20, 4.5, 6.5, rgb("#f59b33")).ellipse(21, 22, 2.5, 4, rgb("#fff0a8")); });
  let hare = layer(48, 32, (c) => { ball(c, 37, 23, 6, 6.5, STONE, UP_RIGHT); ball(c, 35, 13, 4.2, 4.2, STONE, UP_RIGHT); block(c, 33, 4, 2, 6, STONE, UP_RIGHT); block(c, 37, 4, 2, 6, STONE, UP_RIGHT); });
  if (lit === "near") hare = glowOn(hare, [22, 20], rgb("#ffb050"), 14);
  if (lit === "far") hare = glowOn(hare, [47, 20], rgb("#ffb050"), 8);
  return stack(logs, flame, hare.outlined(INK));
}

function wizard(lit: boolean, wand: readonly string[]): Canvas {
  let robe = layer(36, 40, (c) => { skirt(c, 14, 17, 7, 17, 18, VIOLET, UP_LEFT); ball(c, 14, 12, 5, 5, SKIN, UP_LEFT); skirt(c, 14, 1, 1, 13, 9, VIOLET, UP_LEFT); block(c, 18, 20, 7, 3, VIOLET, UP_LEFT); });
  if (lit) robe = glowOn(robe, [27, 14], rgb("#8ff5e6"), 13);
  const staff = layer(36, 40, (c) => { c.rect(26, 17, 2, 19, WOOD[1]); }, INK);
  const orb = layer(36, 40, (c) => { c.ellipse(26.5, 13, 4, 4, rgb(wand[0])).ellipse(26.5, 13, 2.2, 2.2, rgb(wand[1])); });
  return stack(robe.outlined(INK), staff, orb);
}

function streetLamp(lit: boolean, ink = true): Canvas {
  let wall = layer(32, 40, (c) => { for (let row = 0; row < 5; row++) for (let column = 0; column < 2; column++) block(c, 2 + column * 6, 6 + row * 6, 5, 5, STONE, UP); });
  if (lit) wall = glowOn(wall, [18, 13], rgb("#ffd070"), 14);
  const lamp = layer(32, 40, (c) => { c.rect(16, 8, 7, 1, STEEL[2]).rect(16, 9, 7, 8, rgb("#ffcf4a")).rect(18, 11, 3, 4, rgb("#fff6c8")).rect(16, 17, 7, 1, STEEL[2]).rect(19, 18, 1, 20, STEEL[2]); });
  return ink ? stack(wall, lamp.outlined(INK)) : stack(wall, lamp);
}

/** Head, body and legs with the light of each one chosen. */
function monk(head = UP_LEFT, body = UP_LEFT, options: { flat?: "body" | "head"; low?: "flat" } = {}): Canvas {
  const flat = (tones: readonly (readonly [number, number, number, number])[]) => [tones[1]];
  return layer(32, 36, (c) => {
    block(c, 11, 29, 3, 4, WOOD, body); block(c, 17, 29, 3, 4, WOOD, body);
    skirt(c, 16, 14, 10, 20, 15, options.flat === "body" ? flat(RED) : RED, body);
    ball(c, 16, 8, 6.5, 6.5, options.flat === "head" ? flat(SKIN) : SKIN, head);
  }, INK);
}

/** Lights of other colors, sizes and places, softer or stronger, with and without outline. */
function lightScenes(): Record<string, { image: Canvas; bare: Canvas; region: ReturnType<typeof box>; at: { x: number; y: number } }> {
  const scene = (width: number, height: number, things: (c: Canvas) => unknown, light: (c: Canvas) => unknown, at: readonly [number, number], color: string, reach: number, strength: number, region: ReturnType<typeof box>, ink = true) => {
    const plain = layer(width, height, things), source = layer(width, height, light);
    const finish = (under: Canvas) => ink ? stack(under.outlined(INK), source.outlined(INK)) : stack(under, source);
    return { image: finish(glowOn(plain, at, rgb(color), reach, [], strength)), bare: finish(plain), region, at: { x: at[0], y: at[1] } };
  };
  return {
    "candle-and-book": scene(40, 32, (c) => { block(c, 20, 20, 16, 7, BLUE, UP_LEFT); }, (c) => { c.rect(9, 16, 5, 12, CREAM[0]).ellipse(11.5, 11, 2, 4, rgb("#ffd45c")); }, [11, 11], "#ffd45c", 20, 0.4, box(20, 20, 16, 7)),
    "lava-under-a-rock": scene(44, 36, (c) => { ball(c, 22, 13, 15, 10, STONE, UP_LEFT); }, (c) => { c.rect(3, 28, 38, 6, rgb("#ff6a2a")).rect(8, 30, 20, 2, rgb("#ffc24a")); }, [22, 30], "#ff6a2a", 16, 0.5, box(7, 3, 30, 20)),
    "alarm-on-a-door": scene(32, 44, (c) => { block(c, 6, 13, 20, 28, STEEL, UP_LEFT); }, (c) => { c.ellipse(16, 7, 4, 3.5, rgb("#ff3b4e")); }, [16, 7], "#ff3b4e", 14, 0.5, box(6, 13, 20, 12), false),
    "sign-over-a-cat": scene(40, 40, (c) => { ball(c, 17, 30, 9, 7, WOOD, UP_LEFT); ball(c, 26, 23, 5, 5, WOOD, UP_LEFT); }, (c) => { c.rect(8, 5, 24, 6, rgb("#ff62d0")).rect(10, 7, 20, 2, rgb("#ffe1f7")); }, [20, 8], "#ff62d0", 20, 0.45, box(8, 18, 24, 20)),
    "moonstone-on-a-table": scene(40, 34, (c) => { block(c, 3, 21, 34, 5, WOOD, UP); block(c, 6, 26, 4, 7, WOOD, UP); block(c, 30, 26, 4, 7, WOOD, UP); }, (c) => { c.ellipse(20, 15, 5, 5, rgb("#dff4ff")); }, [20, 15], "#dff4ff", 13, 0.5, box(3, 21, 34, 5), false),
    "jar-of-fireflies": scene(40, 36, (c) => { block(c, 24, 12, 12, 21, VIOLET, UP_LEFT); }, (c) => { c.rect(7, 17, 10, 14, rgb("#c8f25a")).rect(10, 21, 4, 5, rgb("#f8ffd6")); }, [12, 24], "#c8f25a", 20, 0.4, box(24, 12, 12, 21)),
  };
}

/** Drawings used while the review is being written. */
export function buildReviewTuning(): ReviewBook {
  const book = new ReviewBook("tuning");

  // Parts that should meet
  book.good("contact", "pail-by-its-handle", squire(pail(20, 24, 19)));
  book.bad("contact", "pail-without-handle", squire(pail(20, 22)), box(20, 19, 8, 4));
  book.good("contact", "sword-in-the-fist", squire((c) => { c.rect(23, 4, 2, 17, STEEL[0]).rect(21, 15, 6, 1, WOOD[0]).rect(23, 20, 2, 3, WOOD[1]); }));
  book.bad("contact", "sword-over-the-fist", squire((c) => { c.rect(23, 1, 2, 12, STEEL[0]).rect(21, 13, 6, 1, WOOD[0]); }), box(21, 13, 6, 4));
  book.bad("contact", "shield-beside-the-fist", squire((c) => { ball(c, 31, 18, 4.5, 7, RED, UP_LEFT); }), box(24, 16, 5, 5));
  book.good("contact", "shield-over-the-fist", squire((c) => { ball(c, 27, 18, 5, 7, RED, UP_LEFT); }, true));
  const mushroom = (gap: number, ink = true) => { const c = stack(layer(28, 30, (d) => { block(d, 11, 15 + gap, 6, 11, CREAM, UP_LEFT); }), layer(28, 30, (d) => { ball(d, 14, 9, 10, 6, RED, UP_LEFT); })); return ink ? c.outlined(INK) : c; };
  book.good("contact", "mushroom", mushroom(-2));
  book.good("contact", "mushroom-without-outline", mushroom(-2, false));
  book.bad("contact", "mushroom-cap-floats", mushroom(2, false), box(11, 14, 6, 3));
  const crane = (length: number) => stack(layer(30, 40, (c) => { block(c, 4, 2, 22, 4, STEEL, UP); }, INK), layer(30, 40, (c) => { c.rect(14, 6, 2, length, STEEL[2]); }), layer(30, 40, (c) => { block(c, 8, 26, 14, 10, WOOD, UP_LEFT); }, INK));
  book.good("contact", "crate-on-a-chain", crane(20));
  book.bad("contact", "crate-under-a-short-chain", crane(16), box(13, 21, 4, 5));
  const bird = (lift: number) => stack(layer(32, 28, (c) => { block(c, 1, 21, 30, 3, WOOD, UP); }), layer(32, 28, (c) => { c.rect(14, 18 - lift, 1, 3, CREAM[2]).rect(18, 18 - lift, 1, 3, CREAM[2]); ball(c, 16, 12 - lift, 7, 6, BLUE, UP_LEFT); ball(c, 22, 6 - lift, 3.5, 3.5, BLUE, UP_LEFT); }));
  book.good("contact", "bird-on-a-branch", bird(0));
  book.bad("contact", "bird-over-the-branch", bird(2), box(13, 18, 7, 4));
  // Things that are apart, or dark, on purpose
  book.good("contact", "orb-that-floats", squire((c) => { ball(c, 32, 10, 3.5, 3.5, VIOLET, UP_LEFT); }));
  book.good("contact", "black-boots", stack(layer(32, 36, (c) => { c.rect(10, 29, 5, 5, INK).rect(17, 29, 5, 5, INK); }), layer(32, 36, (c) => { skirt(c, 16, 14, 10, 20, 15, RED, UP_LEFT); ball(c, 16, 8, 6.5, 6.5, SKIN, UP_LEFT); }, INK)));
  book.good("contact", "ghost-over-its-shadow", stack(layer(28, 32, (c) => { c.ellipse(14, 29, 8, 2, rgb("#3a3350")); }), layer(28, 32, (c) => { ball(c, 14, 12, 8, 9, CREAM, UP_LEFT); }, INK)));
  book.good("contact", "thick-outline", stack(layer(32, 36, (c) => { skirt(c, 16, 14, 10, 18, 15, RED, UP_LEFT); ball(c, 16, 9, 6, 6, SKIN, UP_LEFT); }, INK).outlined(INK)));

  // Light that comes from something in the picture
  book.good("light", "campfire-and-hare", campfire("near"), [{ x: 21, y: 20 }]);
  book.bad("light", "campfire-that-lights-nothing", campfire("none"), box(29, 8, 10, 20), [{ x: 21, y: 20 }]);
  book.bad("light", "campfire-lights-the-far-side", campfire("far"), box(29, 8, 14, 20), [{ x: 21, y: 20 }]);
  book.good("light", "wizard-with-a-lit-wand", wizard(true, ["#5fe0d0", "#e6fffb"]), [{ x: 26, y: 13 }]);
  book.bad("light", "wizard-wand-lights-nothing", wizard(false, ["#5fe0d0", "#e6fffb"]), box(14, 8, 12, 20), [{ x: 26, y: 13 }]);
  book.good("light", "lamp-and-wall", streetLamp(true), [{ x: 19, y: 12 }]);
  book.bad("light", "lamp-and-dark-wall", streetLamp(false), box(2, 6, 14, 20), [{ x: 19, y: 12 }]);
  book.bad("light", "lamp-and-dark-wall-no-outline", streetLamp(false, false), box(2, 6, 14, 20), [{ x: 19, y: 12 }]);
  // Bright things that give no light
  book.good("light", "sunflower", layer(28, 34, (c) => { c.rect(13, 16, 2, 16, LEAF[1]); ball(c, 18, 24, 4, 2.5, LEAF, UP_LEFT); c.ellipse(14, 10, 8, 8, rgb("#f5c22c")); ball(c, 14, 10, 4, 4, WOOD, UP_LEFT); }, INK));
  book.good("light", "knight-with-golden-belt", stack(squire(), layer(40, 36, (c) => { c.rect(8, 22, 10, 2, rgb("#f0b429")).rect(12, 22, 2, 2, rgb("#ffe58a")); })));
  book.good("light", "eyes-that-shine", stack(monk(), layer(32, 36, (c) => { c.rect(13, 8, 2, 1, rgb("#fff48a")).rect(18, 8, 2, 1, rgb("#fff48a")); })));
  book.good("light", "coin", layer(24, 24, (c) => { ball(c, 12, 12, 9, 9, ramp("#ffe88c", "#f0b429", "#b57a1c"), UP_LEFT); c.rect(11, 8, 2, 8, rgb("#b57a1c")); }, INK));

  for (const [name, { image, bare, region, at }] of Object.entries(lightScenes())) {
    book.good("light", name, image, [at]);
    book.bad("light", `${name}-with-no-effect`, bare, region, [at]);
  }

  // Shade that turns the parts
  book.good("volume", "monk", monk());
  book.good("volume", "monk-lit-from-the-right", monk(UP_RIGHT, UP_RIGHT));
  book.bad("volume", "monk-with-a-flat-robe", monk(UP_LEFT, UP_LEFT, { flat: "body" }), box(6, 14, 20, 15));
  book.bad("volume", "robe-lit-from-the-other-side", monk(UP_LEFT, DOWN_RIGHT), box(6, 14, 20, 15));
  book.bad("volume", "head-lit-from-the-other-side", monk(DOWN_RIGHT, UP_LEFT), box(9, 2, 13, 13));
  const tree = (crown = UP_LEFT, trunk = UP_LEFT, flat = false) => layer(36, 44, (c) => { block(c, 15, 24, 6, 17, WOOD, trunk); ball(c, 18, 14, 14, 12, flat ? [LEAF[1]] : LEAF, crown); });
  book.good("volume", "tree", tree());
  book.bad("volume", "tree-with-a-flat-crown", tree(UP_LEFT, UP_LEFT, true), box(4, 2, 28, 24));
  book.bad("volume", "trunk-lit-from-the-other-side", tree(LEFT, RIGHT), box(15, 25, 6, 16));
  const bottle = (cork = UP_LEFT, glass = UP_LEFT, flat = false) => layer(24, 34, (c) => { ball(c, 12, 22, 9, 9, flat ? [BLUE[1]] : BLUE, glass); block(c, 9, 8, 6, 7, STEEL, cork); block(c, 9, 3, 6, 4, WOOD, cork); }, INK);
  book.good("volume", "bottle", bottle());
  book.bad("volume", "bottle-with-flat-glass", bottle(UP_LEFT, UP_LEFT, true), box(3, 13, 18, 18));
  // Flat on purpose
  book.good("volume", "everything-flat", layer(32, 36, (c) => { c.rect(8, 14, 16, 16, RED[1]).ellipse(16, 8, 6.5, 6.5, SKIN[1]).rect(10, 30, 4, 4, WOOD[1]).rect(18, 30, 4, 4, WOOD[1]); }, INK));
  book.good("volume", "monk-with-a-plain-face", monk(UP_LEFT, UP_LEFT, { flat: "head" }));
  book.good("volume", "banner-with-a-flat-emblem", layer(30, 36, (c) => { block(c, 4, 3, 22, 28, BLUE, UP_LEFT); c.ellipse(15, 15, 5, 6, CREAM[1]); }, INK));
  book.good("volume", "checked-cloth", layer(32, 32, (c) => { c.rect(4, 4, 24, 24, (x, y) => (x >> 2) + (y >> 2) & 1 ? RED[0] : CREAM[0]); }, INK));
  return book;
}
