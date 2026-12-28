import { rgbaToHex } from "./color.js";
import { findOutline, looksEmissive, SpriteMap } from "./spriteMap.js";
export const BODY_RULES = [
    "body_jitter",
    "proportion_change",
    "missing_part",
    "part_color_change",
    "body_gap",
    "outline_loss",
    "blended_frame",
    "facing_flip",
    "foot_sliding",
];
const MAX_SAMPLES = 1200;
const MAX_SEARCH = 12;
/** Visible pixels, thinned evenly when the figure is large. */
function samplesOf(map) {
    const visible = [];
    for (let index = 0; index < map.ids.length; index++)
        if (map.solid(index))
            visible.push(index);
    const stride = Math.max(1, Math.ceil(visible.length / MAX_SAMPLES));
    return visible.filter((_, position) => position % stride === 0);
}
function centerOf(map) {
    let x = 0, y = 0;
    for (let index = 0; index < map.ids.length; index++)
        if (map.solid(index)) {
            x += map.x(index);
            y += map.y(index);
        }
    return { x: x / Math.max(1, map.area), y: y / Math.max(1, map.area) };
}
function idAt(map, x, y) {
    return x < 0 || y < 0 || x >= map.width || y >= map.height ? 0 : map.ids[y * map.width + x];
}
/**
 * Best whole-pixel move from one frame to the other, judged by how many pixels keep their color.
 * Every move is tried on a few pixels first, and only the promising ones on all of them.
 */
function register(from, to) {
    const samples = samplesOf(from);
    if (samples.length === 0 || to.area === 0)
        return { shift: { x: 0, y: 0 }, match: 0 };
    const xs = Int32Array.from(samples, (index) => from.x(index)), ys = Int32Array.from(samples, (index) => from.y(index)), colors = Uint32Array.from(samples, (index) => from.ids[index]);
    const { ids, width, height } = to;
    const score = (dx, dy, stride) => {
        let same = 0;
        for (let sample = 0; sample < samples.length; sample += stride) {
            const x = xs[sample] + dx, y = ys[sample] + dy;
            if (x >= 0 && y >= 0 && x < width && y < height && ids[y * width + x] === colors[sample])
                same++;
        }
        return same;
    };
    const a = centerOf(from), b = centerOf(to);
    const guess = { x: Math.round(b.x - a.x), y: Math.round(b.y - a.y) };
    const body = from.regionOf(samples);
    const reach = Math.max(3, Math.min(MAX_SEARCH, Math.ceil(Math.max(body.width, body.height) * 0.3)));
    const stride = Math.max(1, Math.floor(samples.length / 300));
    const moves = [];
    for (let y = guess.y - reach; y <= guess.y + reach; y++)
        for (let x = guess.x - reach; x <= guess.x + reach; x++)
            moves.push({ x, y, rough: score(x, y, stride) });
    moves.sort((left, right) => right.rough - left.rough);
    let best = { shift: { x: 0, y: 0 }, match: score(0, 0, 1) };
    for (const { x, y } of stride === 1 ? moves : moves.slice(0, 40)) {
        const match = score(x, y, 1);
        const closer = Math.abs(x) + Math.abs(y) < Math.abs(best.shift.x) + Math.abs(best.shift.y);
        if (match > best.match || match === best.match && closer)
            best = { shift: { x, y }, match };
    }
    return { shift: best.shift, match: best.match / samples.length };
}
function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length === 0 ? 0 : sorted[Math.floor((sorted.length - 1) / 2)];
}
/**
 * How far the values of a run stand outside every other frame.
 * A cycle that repeats the same change elsewhere, or a change that stays, gives zero.
 */
function standsOut(values, { steps, before, after, others }) {
    const around = [...others, before, after].map((step) => values[step]);
    const low = Math.min(...around), high = Math.max(...around);
    const inside = steps.map((step) => values[step]);
    if (inside.every((value) => value < low))
        return Math.max(...inside) - low;
    if (inside.every((value) => value > high))
        return Math.min(...inside) - high;
    return 0;
}
const spread = (values, { others }) => {
    const around = others.map((step) => values[step]);
    return around.length ? Math.max(...around) - Math.min(...around) : 0;
};
const lasting = ({ steps }) => steps.length === 1 ? "for a single frame" : "for two frames";
const inThis = ({ steps }) => steps.length === 1 ? "in this frame only" : "in these two frames only";
/** How far a size ranges, compared with its middle value. With enough frames, one odd frame does not count. */
function steadyRange(values) {
    if (values.length === 0)
        return 0;
    const sorted = [...values].sort((a, b) => a - b), last = sorted.length - 1;
    const range = sorted.length < 4 ? sorted[last] - sorted[0] : Math.min(sorted[last] - sorted[1], sorted[last - 1] - sorted[0]);
    return range / Math.max(1, median(values));
}
class Sequence {
    loop;
    frames;
    area;
    size;
    ink;
    /** Light that only passes by, such as a muzzle flash. */
    effects = new Set();
    /** Colors of a shadow on the ground. They are taken out before anything else, because the shadow is not part of the body. */
    ground;
    /** Box around the body in each frame, without passing light and without small things that float beside it. */
    boxes;
    /** Mostly light or vivid colors and no drawn line: fire, or a yellow figure. */
    isVivid;
    /** Fire, smoke or energy. A yellow figure is vivid too, but it keeps its size from frame to frame and this does not. */
    isEffect;
    /** Every frame moved onto the reference one, so that the same place has the same index in all of them. */
    aligned;
    runs;
    /** Share of the figure that changes from one frame to the next, as a rule. */
    liveliness;
    space;
    steps = new Map();
    constructor(images, loop) {
        this.loop = loop;
        const drawn = images.map((image) => new SpriteMap(image));
        this.ground = groundShadow(drawn);
        const maps = this.ground.size === 0 ? drawn : images.map((image, step) => {
            const data = new Uint8Array(image.data);
            drawn[step].ids.forEach((id, index) => { if (this.ground.has(id))
                data[index * 4 + 3] = 0; });
            return new SpriteMap({ width: image.width, height: image.height, data });
        });
        const visible = maps.filter((map) => map.area > 0);
        const presence = new Map();
        for (const map of maps)
            for (const id of map.colors.keys())
                presence.set(id, (presence.get(id) ?? 0) + 1);
        for (const map of maps)
            for (const color of map.colors.values()) {
                if (looksEmissive(color) && presence.get(color.id) < visible.length / 2)
                    this.effects.add(color.id);
            }
        const outlines = visible.map((map) => findOutline(map)?.ink).filter((ink) => ink !== undefined);
        const ink = outlines.sort((a, b) => outlines.filter((other) => other === b).length - outlines.filter((other) => other === a).length)[0];
        this.ink = outlines.filter((other) => other === ink).length > visible.length / 2 ? ink : null;
        const areaOf = (map, wanted) => [...map.colors.values()].reduce((sum, color) => sum + (wanted(color) ? color.count : 0), 0);
        const effectArea = maps.map((map) => areaOf(map, (color) => this.effects.has(color.id)));
        const flashes = maps.map((map, index) => map.area > 0 && effectArea[index] / Math.max(1, map.area - (this.ink === null ? 0 : map.colors.get(this.ink)?.count ?? 0)) >= 0.6);
        this.isVivid = this.ink === null && visible.filter((map) => areaOf(map, (color) => looksEmissive(color) || color.lab.l >= 50 && color.chroma >= 60) >= 0.5 * map.area).length > visible.length / 2;
        const reference = visible[Math.floor((visible.length - 1) / 2)] ?? maps[0];
        // A flash hides the colors, so its frame is placed by its box.
        const box = reference.area ? reference.regionOf(reference.visible()) : null;
        const shifts = maps.map((map, step) => {
            if (map === reference || !box || map.area === 0)
                return { x: 0, y: 0 };
            if (!flashes[step])
                return register(reference, map).shift;
            const own = map.regionOf(map.visible());
            return { x: Math.round(own.x + own.width / 2 - box.x - box.width / 2), y: own.y + own.height - box.y - box.height };
        });
        this.boxes = maps.map((map) => mainBox(map, this.effects));
        const wholes = maps.map((map) => map.area ? map.regionOf(map.visible()) : null);
        this.space = around(wholes.flatMap((box, step) => box ? [{ ...box, x: box.x - shifts[step].x, y: box.y - shifts[step].y }] : []), 5);
        this.aligned = maps.map((map, step) => this.align(map, shifts[step]));
        // Light that lands on the figure recolors it. Only the light beyond its edge adds to it.
        const settled = maps.map((map, step) => map.area > 0 && !flashes[step] && effectArea[step] === 0);
        const painted = new Set();
        const bodies = maps.map((map, step) => {
            if (flashes[step] || effectArea[step] === 0)
                return map.area;
            const calm = nearest(settled, step);
            if (calm === null)
                return map.area - effectArea[step];
            const mine = this.aligned[step], base = this.aligned[calm];
            let beyond = 0;
            const landed = new Map();
            for (let place = 0; place < mine.length; place++)
                if (this.effects.has(mine[place])) {
                    if (base[place] === 0)
                        beyond++;
                    else
                        landed.set(mine[place], (landed.get(mine[place]) ?? 0) + 1);
                }
            // A vivid color that covers a part of the body instead of shining beside it is paint.
            for (const [id, count] of landed)
                if (count >= Math.max(12, 0.05 * map.area) && count >= 0.7 * map.colors.get(id).count)
                    painted.add(id);
            return map.area - beyond;
        });
        painted.forEach((id) => this.effects.delete(id));
        this.area = median(bodies.filter((_, index) => maps[index].area > 0));
        this.size = median(this.boxes.flatMap((box) => box.width ? [Math.max(box.width, box.height)] : []));
        const variation = Math.max(steadyRange(visible.map((map) => map.area)), steadyRange(this.boxes.filter((box) => box.height).map((box) => box.height)));
        this.isEffect = this.isVivid && variation >= 0.2;
        this.frames = maps.map((map, index) => ({ map, body: bodies[index], flash: flashes[index], shift: shifts[index] }));
        this.runs = this.findRuns();
        const changes = Array.from({ length: loop ? this.length : this.length - 1 }, (_, step) => this.changedShare(step, (step + 1) % this.length)).filter((share) => share !== null);
        this.liveliness = median(changes);
    }
    get length() { return this.frames.length; }
    align(map, shift) {
        const { x: left, y: top, width, height } = this.space;
        const result = new Uint32Array(width * height);
        for (let y = 0; y < height; y++) {
            const row = y + top + shift.y;
            if (row < 0 || row >= map.height)
                continue;
            for (let x = Math.max(0, -left - shift.x); x < width && x + left + shift.x < map.width; x++)
                result[y * width + x] = map.ids[row * map.width + x + left + shift.x];
        }
        return result;
    }
    usable(step) { return this.frames[step].map.area > 0 && !this.frames[step].flash; }
    /** Runs of one frame come first. Runs of two need enough frames around them to say what is normal. */
    findRuns() {
        const result = [];
        for (const size of [1, 2]) {
            if (this.length < size * 2 + (size === 1 ? 1 : 2))
                continue;
            for (let start = 0; start < this.length; start++) {
                const steps = Array.from({ length: size }, (_, offset) => (start + offset) % this.length);
                const before = start - 1, after = start + size;
                if (!this.loop && (before < 0 || after >= this.length))
                    continue;
                const others = this.frames.map((_, step) => step).filter((step) => !steps.includes(step) && this.usable(step));
                result.push({ steps, before: (before + this.length) % this.length, after: after % this.length, others });
            }
        }
        return result;
    }
    /** Whether the run and the frames beside it can be compared color by color. */
    isComparable({ steps, before, after }) { return [...steps, before, after].every((step) => this.usable(step)); }
    changedShare(left, right) {
        if (!this.usable(left) || !this.usable(right))
            return null;
        const a = this.aligned[left], b = this.aligned[right];
        let changed = 0;
        for (let place = 0; place < a.length; place++)
            if (a[place] !== b[place])
                changed++;
        return changed / Math.max(1, this.frames[left].map.area + this.frames[right].map.area);
    }
    /** How much of two frames is the same drawing, once one is moved onto the other. */
    likeness(left, right) { return 1 - (this.changedShare(left, right) ?? 1); }
    /** Whether a value reaches its far end in steps and leaves it in steps, instead of jumping there and back. */
    isPeak(values, { steps, before, after }) {
        const earlier = this.loop ? (before + this.length - 1) % this.length : before - 1;
        const later = this.loop ? (after + 1) % this.length : after + 1;
        if (earlier < 0 || later >= this.length)
            return false;
        const arrive = values[steps[0]] - values[before], leave = values[after] - values[steps.at(-1)];
        if (arrive * leave >= 0)
            return false;
        const rise = values[before] - values[earlier], fall = values[later] - values[after];
        return rise * arrive > 0 && Math.abs(rise) >= 0.4 * Math.abs(arrive) && fall * leave > 0 && Math.abs(fall) >= 0.4 * Math.abs(leave);
    }
    /** The figure turns, stretches or squashes through this run instead of keeping its box. */
    isReshaping(run) {
        const change = (side, step, near) => this.boxes[step][side] - this.boxes[near][side];
        // Wider and shorter at once, or the other way around, is squash and stretch. One pixel is only the bob of a walk.
        const squashes = [run.before, run.after].every((near) => {
            const wider = change("width", run.steps[0], near), taller = change("height", run.steps[0], near);
            return wider * taller < 0 && Math.min(Math.abs(wider), Math.abs(taller)) >= 2;
        });
        return squashes || ["width", "height"].some((side) => {
            const values = this.boxes.map((box) => box[side]);
            return this.isPeak(values, run) || Math.abs(values[run.before] - values[run.after]) >= Math.max(3, 0.12 * this.size);
        });
    }
    /**
     * How much of a change of silhouette is a part that went elsewhere: 0 when the figure only grew or only shrank,
     * 1 when it left as many places as it took.
     */
    displacement(step, near, upperOnly) {
        const mine = this.aligned[step], other = this.aligned[near];
        const box = this.boxes[step], floor = box.y + box.height * 0.66 - this.space.y - this.frames[step].shift.y;
        const end = upperOnly ? Math.max(0, Math.ceil(floor)) * this.space.width : mine.length;
        let taken = 0, left = 0;
        for (let place = 0; place < end; place++) {
            if (mine[place] !== 0 && other[place] === 0)
                taken++;
            else if (mine[place] === 0 && other[place] !== 0)
                left++;
        }
        return Math.max(taken, left) === 0 ? 0 : Math.min(taken, left) / Math.max(taken, left);
    }
    /** How many pixels of a color a run has beyond the most, or below the least, that the other frames show. */
    surplus(id, { steps, others }, direction) {
        const amount = (step) => id === 0 ? -this.frames[step].map.area : this.count(id, step);
        const edge = direction === 1 ? Math.max(...others.map(amount)) : Math.min(...others.map(amount));
        return Math.min(...steps.map((step) => direction * (amount(step) - edge)));
    }
    width() { return this.space.width; }
    count(id, step) { return this.frames[step].map.colors.get(id)?.count ?? 0; }
    colorOf(id) { return this.frames.find(({ map }) => map.colors.has(id)).map.colors.get(id); }
    nameOf(id) { return id === 0 ? "transparent" : rgbaToHex(this.colorOf(id)); }
    /** Box of some places, in the canvas of one frame. */
    regionAt(step, places) {
        const { width, x: left, y: top } = this.space, { shift, map } = this.frames[step];
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
        for (const place of places) {
            const x = place % width + left + shift.x, y = Math.floor(place / width) + top + shift.y;
            x1 = Math.min(x1, x);
            x2 = Math.max(x2, x);
            y1 = Math.min(y1, y);
            y2 = Math.max(y2, y);
        }
        x1 = Math.max(0, x1);
        y1 = Math.max(0, y1);
        return { x: x1, y: y1, width: Math.max(1, Math.min(map.width - 1, x2) - x1 + 1), height: Math.max(1, Math.min(map.height - 1, y2) - y1 + 1) };
    }
    /** Splits places into connected groups, corners included. */
    group(places) {
        const { width } = this.space;
        const pending = new Set(places), groups = [];
        for (const start of pending) {
            pending.delete(start);
            const group = [start];
            for (let cursor = 0; cursor < group.length; cursor++)
                for (const step of [1, -1, width, -width, width + 1, width - 1, -width + 1, -width - 1]) {
                    const near = group[cursor] + step;
                    if (pending.delete(near))
                        group.push(near);
                }
            groups.push(group);
        }
        return groups;
    }
    /** Share of a group that is at least two pixels thick. Edges that move by one pixel leave thin strips. */
    thickness(group) {
        const { width } = this.space, own = new Set(group);
        const thick = group.filter((place) => [[1, width], [-1, width], [1, -width], [-1, -width]].some(([dx, dy]) => own.has(place + dx) && own.has(place + dy) && own.has(place + dx + dy)));
        return thick.length / group.length;
    }
    /**
     * Finds the move of up to four pixels that explains the new place of a part, or null.
     * The part is what one frame shows around the changed places.
     */
    slipOf(part, from, to, needed) {
        const { width } = this.space, source = this.aligned[from], target = this.aligned[to];
        const match = (dx, dy) => part.filter((place) => target[place + dy * width + dx] === source[place]).length / part.length;
        const still = match(0, 0);
        let best = null, bestMatch = Math.max(needed, still + 0.15);
        for (let dy = -4; dy <= 4; dy++)
            for (let dx = -4; dx <= 4; dx++) {
                const value = match(dx, dy);
                if (value > bestMatch) {
                    best = { x: dx, y: dy };
                    bestMatch = value;
                }
            }
        return best;
    }
    /** Move of the figure from one step to the next one, or null at the end of a sequence that does not repeat. */
    travel(step) {
        if (step < 0 || step >= this.length) {
            if (!this.loop)
                return null;
            step = (step + this.length) % this.length;
        }
        const next = this.loop ? (step + 1) % this.length : step + 1;
        if (next >= this.length)
            return null;
        const known = this.steps.get(step);
        if (known)
            return known;
        const from = this.frames[step], to = this.frames[next];
        // Colors say nothing during a flash or a blank frame, so nothing moved as far as this rule can tell.
        const shift = from.map.area === 0 || to.map.area === 0 || from.flash !== to.flash ? { x: 0, y: 0 } : register(from.map, to.map).shift;
        this.steps.set(step, shift);
        return shift;
    }
    /** Both sides of the figure moved together, which tells a jump from a change of shape. */
    movedWhole(from, to, axis, move) {
        const a = this.boxes[from], b = this.boxes[to];
        const [near, far] = axis === "x" ? [b.x - a.x, b.x + b.width - a.x - a.width] : [b.y - a.y, b.y + b.height - a.y - a.height];
        if (near * move > 0 && far * move > 0 && Math.min(Math.abs(near), Math.abs(far)) >= 0.5 * Math.abs(move))
            return true;
        // Legs and arms change the box while they swing, so the drawing itself can prove the move too.
        const source = this.frames[from].map, target = this.frames[to].map, pixels = samplesOf(source);
        const kept = (distance) => pixels.filter((index) => idAt(target, source.x(index) + (axis === "x" ? distance : 0), source.y(index) + (axis === "y" ? distance : 0)) === source.ids[index]).length / Math.max(1, pixels.length);
        const stretched = axis === "x" ? Math.abs(b.width - a.width) : Math.abs(b.height - a.height);
        return stretched < Math.abs(move) && kept(move) >= Math.max(0.5, kept(0) + 0.25);
    }
}
/** Whether at most one empty line of pixels separates two boxes. */
const nearlyTouch = (left, right) => left.x <= right.x + right.width + 1 && right.x <= left.x + left.width + 1
    && left.y <= right.y + right.height + 1 && right.y <= left.y + left.height + 1;
/** Box around the large shapes of a frame. An orb, a spark or a pet beside the body has its own movement and does not count. */
function mainBox(map, effects) {
    const all = map.shapes((index) => !effects.has(map.ids[index]));
    // A head drawn one pixel away from the neck still belongs to the body.
    const shapes = all.filter(({ pixels, region }) => pixels.length >= 0.3 * all[0].pixels.length || pixels.length >= 0.08 * all[0].pixels.length && nearlyTouch(region, all[0].region));
    return shapes.length ? map.regionOf(shapes.flatMap((shape) => shape.pixels)) : { x: 0, y: 0, width: 0, height: 0 };
}
/**
 * Finds the colors of a flat patch on the ground: used only there, wider than the feet that stand on it, and under
 * them in nearly every frame. Returns how many pixels of each color every frame has.
 */
function groundShadow(maps) {
    const visible = maps.filter((map) => map.area > 0);
    const found = new Map();
    if (visible.length < 2)
        return found;
    // One pass over each frame gives the box of every color, which already rules out nearly all of them.
    const boxes = new Map(visible.map((map) => [map, colorBoxes(map)]));
    const isFlat = (map, id) => {
        const own = boxes.get(map), patch = own.get(id);
        if (!patch || map.colors.get(id).count < 8 || patch.width < 3 * patch.height || patch.height > 0.25 * map.height + 3)
            return false;
        const rest = [...own].filter(([other]) => other !== id).map(([, box]) => box);
        if (rest.length === 0)
            return false;
        const body = around(rest, 0), bottom = body.y + body.height - 1;
        if (patch.height > Math.max(3, 0.25 * around([body, patch], 0).height) || bottom > patch.y + patch.height)
            return false;
        // What stands on the patch has to be narrower than it.
        let left = map.width, right = -1;
        for (let index = Math.min(patch.y, bottom) * map.width; index < map.ids.length; index++)
            if (map.ids[index] !== 0 && map.ids[index] !== id) {
                left = Math.min(left, map.x(index));
                right = Math.max(right, map.x(index));
            }
        return patch.x < left && patch.x + patch.width > right + 1;
    };
    const candidates = [...new Set(visible.flatMap((map) => [...map.colors.keys()]))];
    const countIn = (id) => maps.map((map) => map.colors.get(id)?.count ?? 0);
    for (const id of candidates) {
        let misses = 0;
        for (const map of visible)
            if (!isFlat(map, id) && ++misses > 0.2 * visible.length)
                break;
        if (misses <= 0.2 * visible.length)
            found.set(id, countIn(id));
    }
    if (found.size === 0)
        return found;
    // The darker core of a shadow lies inside it and can be narrower than the feet.
    const shadows = new Map(visible.map((map) => { const parts = [...found.keys()].flatMap((id) => boxes.get(map).get(id) ?? []); return [map, parts.length ? around(parts, 0) : null]; }));
    const isCore = (map, id) => {
        const own = boxes.get(map).get(id), whole = shadows.get(map);
        return !own || Boolean(whole && own.x > whole.x && own.x + own.width < whole.x + whole.width && own.y >= whole.y && own.y + own.height <= whole.y + whole.height && own.width >= 3 * own.height);
    };
    for (const id of candidates)
        if (!found.has(id) && visible.every((map) => isCore(map, id)))
            found.set(id, countIn(id));
    return found;
}
function colorBoxes(map) {
    const edges = new Map();
    for (let index = 0; index < map.ids.length; index++) {
        const id = map.ids[index];
        if (id === 0)
            continue;
        const x = map.x(index), y = map.y(index), known = edges.get(id);
        if (!known) {
            edges.set(id, [x, y, x, y]);
            continue;
        }
        if (x < known[0])
            known[0] = x;
        else if (x > known[2])
            known[2] = x;
        known[3] = y;
    }
    return new Map([...edges].map(([id, [left, top, right, bottom]]) => [id, { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }]));
}
function around(boxes, margin) {
    if (boxes.length === 0)
        return { x: 0, y: 0, width: 1, height: 1 };
    // Without spreading the list, which can hold a box for each color of a large painting.
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const box of boxes) {
        left = Math.min(left, box.x);
        top = Math.min(top, box.y);
        right = Math.max(right, box.x + box.width);
        bottom = Math.max(bottom, box.y + box.height);
    }
    return { x: left - margin, y: top - margin, width: right - left + 2 * margin, height: bottom - top + 2 * margin };
}
function nearest(allowed, step) {
    for (let distance = 1; distance < allowed.length; distance++)
        for (const other of [step - distance, step + distance])
            if (allowed[other])
                return other;
    return null;
}
/** The shadow on the ground is judged by itself: here one moment, gone the next, and back. */
function checkGround(sequence, add) {
    for (const [id, counts] of sequence.ground)
        for (const run of sequence.runs) {
            const others = counts.filter((_, step) => !run.steps.includes(step));
            if (run.steps.some((step) => counts[step] > 0) || others.some((count) => count === 0))
                continue;
            add({
                rule: "missing_part", severity: "warning", confidence: "high", steps: run.steps, metrics: { color: rgbaToHex({ r: id >>> 24, g: id >>> 16 & 255, b: id >>> 8 & 255, a: id & 255 }), usualPixels: median(others) },
                description: `The shadow on the ground disappears ${lasting(run)}.`, suggestion: "Draw the shadow in this frame too.",
            });
        }
}
/** The whole figure in a color of light. White reads as a hit; another color may be a wrong fill. */
function checkFlashes(sequence, add) {
    for (const run of sequence.runs) {
        if (sequence.isEffect || !run.steps.every((step) => sequence.frames[step].flash) || [run.before, run.after].some((step) => sequence.frames[step].flash))
            continue;
        const [step] = run.steps, { map } = sequence.frames[step];
        const main = [...map.colors.values()].filter((color) => color.id !== sequence.ink).sort((a, b) => b.count - a.count)[0];
        const white = main.lab.l >= 88 && main.chroma < 25;
        add({
            rule: "part_color_change", severity: white ? "info" : "warning", confidence: white ? "low" : "medium", steps: run.steps, region: sequence.boxes[step].width ? sequence.boxes[step] : map.regionOf(map.visible()),
            metrics: { mainColor: sequence.nameOf(main.id), pixels: main.count },
            description: `The whole figure turns ${sequence.nameOf(main.id)} ${lasting(run)}.`,
            suggestion: white ? "Nothing to do if this is a hit flash." : "Use the colors of the frames beside it, unless this is a flash of light.",
        });
    }
}
function checkJitter(sequence, add) {
    const flagged = new Set();
    if (sequence.length < 3)
        return flagged;
    const axisOf = { x: "sideways", y: "vertically" };
    for (const axis of ["x", "y"]) {
        const moves = Array.from({ length: sequence.length }, (_, step) => sequence.travel(step)?.[axis] ?? null);
        const known = moves.filter((move) => move !== null);
        const pairs = known.map((move, index) => [move, index + 1 < known.length ? known[index + 1] : sequence.loop ? known[0] : 0]);
        const reversals = pairs.filter(([a, b]) => a * b < 0).length;
        if (sequence.length >= 5 && reversals >= Math.max(4, Math.ceil(0.6 * known.length))) {
            // Going up and down is how hovering looks, recoil comes with its own flashes, and a shape that changes has no fixed place.
            const shaking = axis === "x" && sequence.effects.size === 0 && !sequence.isEffect
                && moves.every((move, step) => !move || sequence.movedWhole(step, (step + 1) % sequence.length, axis, move));
            add({
                rule: "body_jitter", severity: shaking ? "warning" : "info", confidence: "medium",
                steps: Array.from({ length: sequence.length }, (_, step) => step),
                metrics: { axis, reversals, movesPx: known },
                description: `The whole figure changes direction ${axisOf[axis]} in ${reversals} of ${known.length} steps, which reads as shaking.`,
                suggestion: "Align the figure between frames, or spread the movement over more frames.",
            });
            if (axis === "x")
                for (let step = 0; step < sequence.length; step++)
                    flagged.add(step);
            continue;
        }
        const kickOf = ({ steps, before, after }) => {
            const arrive = moves[before] ?? 0, leave = moves[steps.at(-1)] ?? 0;
            if (arrive * leave >= 0 || Math.min(Math.abs(arrive), Math.abs(leave)) < 0.6 * Math.max(Math.abs(arrive), Math.abs(leave)))
                return 0;
            if (steps.length === 2 && Math.abs(moves[steps[0]] ?? 0) > 0.34 * Math.abs(arrive))
                return 0;
            // The top of a planned arc is reached and left through frames that already move the same way.
            const earlier = sequence.travel(before - 1)?.[axis] ?? 0, later = sequence.travel(after)?.[axis] ?? 0;
            const rising = earlier * arrive > 0 && Math.abs(earlier) >= 0.34 * Math.abs(arrive);
            const falling = later * leave > 0 && Math.abs(later) >= 0.34 * Math.abs(leave);
            return rising && falling ? 0 : Math.abs(arrive - leave) / 2;
        };
        const kicks = sequence.runs.map((run) => ({ run, value: kickOf(run) }));
        for (const { run, value } of kicks) {
            const usual = Math.max(0, ...kicks.filter((other) => !other.run.steps.some((step) => run.steps.includes(step))).map((other) => other.value));
            if (value < Math.max(2, 0.05 * sequence.size) || value < 1.8 * usual || run.steps.some((step) => flagged.has(step)))
                continue;
            const arrive = moves[run.before];
            if (!run.steps.every((step) => sequence.movedWhole(run.before, step, axis, arrive)))
                continue;
            run.steps.forEach((step) => flagged.add(step));
            // Two frames aside can be a planned dodge when the animation plays once.
            const planned = sequence.isEffect || run.steps.length === 2 && !sequence.loop;
            add({
                rule: "body_jitter", severity: planned ? "info" : "warning", confidence: "medium", steps: run.steps, region: figureBox(sequence, run.steps[0]),
                metrics: { axis, displacementPx: Number(value.toFixed(1)), usualPx: usual },
                description: `The figure jumps ${value.toFixed(1)}px ${axisOf[axis]} ${lasting(run)} and comes back.`,
                suggestion: "Align it with the frames beside it, unless the shake is a planned effect with its own easing.",
            });
        }
    }
    return flagged;
}
const figureBox = (sequence, step) => {
    const { map } = sequence.frames[step], box = sequence.boxes[step];
    return box.width ? box : map.regionOf(map.visible());
};
function checkProportion(sequence, add) {
    const flagged = new Set();
    const bodies = sequence.frames.map((frame) => frame.body);
    // Legs hide behind each other during a stride, so the part above them allows a tighter limit.
    const uppers = sequence.frames.map(({ map }, step) => {
        if (map.area === 0)
            return 0;
        const box = sequence.boxes[step];
        let count = 0;
        for (let index = 0; index < map.ids.length; index++)
            if (map.solid(index) && map.y(index) < box.y + box.height * 0.66)
                count++;
        return count;
    });
    for (const run of sequence.runs) {
        const [step] = run.steps;
        if (run.steps.some((other) => flagged.has(other)))
            continue;
        const empty = run.steps.every((other) => sequence.frames[other].map.area === 0);
        const lit = run.steps.some((other) => sequence.frames[other].flash || [...sequence.effects].some((id) => sequence.count(id, other) > 0));
        const restless = (values) => Math.max(0.75 * spread(values, run), 0.25 * sequence.liveliness * sequence.area);
        // The tight limit is for figures whose upper part stays calm. A wing that crosses the line below it is not a change of size.
        const steady = sequence.liveliness <= 0.22 && [run.before, run.after].every((near) => run.steps.every((other) => Math.abs(sequence.boxes[other].height - sequence.boxes[near].height) <= Math.max(2, 0.08 * sequence.size)));
        const whole = standsOut(bodies, run), upper = lit || !steady ? 0 : standsOut(uppers, run);
        // A calm flame is told from a figure only by its size, so there a small change proves little.
        const least = sequence.isVivid ? 2 : 1;
        const wholeLimit = Math.max(8, least * 0.12 * sequence.area, restless(bodies)), upperLimit = Math.max(6, least * 0.06 * sequence.area, restless(uppers));
        const useWhole = Math.abs(whole) / wholeLimit >= Math.abs(upper) / upperLimit;
        const change = useWhole ? whole : upper, limit = useWhole ? wholeLimit : upperLimit;
        if (Math.abs(change) < limit || !empty && sequence.isPeak(useWhole ? bodies : uppers, run))
            continue;
        // A limb that swings out of the way, or a blade that comes into view, moves the silhouette instead of scaling it.
        const posed = !empty && Math.min(sequence.displacement(step, run.before, !useWhole), sequence.displacement(step, run.after, !useWhole)) >= (useWhole ? 0.45 : 0.3);
        run.steps.forEach((other) => flagged.add(other));
        add({
            rule: "proportion_change", severity: sequence.isEffect || posed ? "info" : "warning", confidence: Math.abs(change) >= 2 * limit ? "high" : "medium", steps: run.steps,
            region: empty ? undefined : sequence.boxes[step],
            metrics: { bodyPixels: bodies[step], neighborPixels: [bodies[run.before], bodies[run.after]], changeRatio: Number((change / sequence.area).toFixed(3)), box: sequence.boxes[step] },
            description: empty
                ? `The canvas is empty ${lasting(run)} while the frames around are not.`
                : `The figure ${change > 0 ? "gains" : "loses"} ${Math.abs(Math.round(change))}px of area ${lasting(run)} (${Math.abs(change / sequence.area * 100).toFixed(0)}% of the body).`,
            suggestion: "Compare volume and silhouette with the frames beside it. Squash and stretch keeps the area; this does not.",
        });
    }
    return flagged;
}
/**
 * A part that keeps its size through the sequence, such as a head, and is larger or smaller in a run.
 * Parts are followed by their patches of color, so one that others keep covering cannot be judged.
 */
function checkPartSize(sequence, add, skipSteps) {
    const flagged = new Set();
    if (sequence.isEffect || sequence.length < 5)
        return flagged;
    const usual = (id) => median(sequence.frames.map((_, step) => sequence.count(id, step)));
    const colors = [...new Set(sequence.frames.flatMap(({ map }) => [...map.colors.keys()]))]
        .filter((id) => id !== sequence.ink && !sequence.effects.has(id) && usual(id) >= Math.max(12, 0.025 * sequence.area)).sort((a, b) => usual(b) - usual(a)).slice(0, 12);
    for (const id of colors) {
        const patches = sequence.frames.map(({ map }) => map.shapes((index) => map.ids[index] === id)[0]);
        if (patches.some((patch) => !patch))
            continue;
        const sizes = patches.map((patch) => patch.pixels.length);
        for (const run of sequence.runs) {
            if (run.others.length < 4 || run.others.length < sequence.length - run.steps.length || run.steps.some((step) => flagged.has(step) || skipSteps.has(step)) || sequence.isReshaping(run))
                continue;
            const typical = median(run.others.map((step) => sizes[step])), change = standsOut(sizes, run), varies = spread(sizes, run);
            if (varies > Math.max(3, 0.1 * typical) || Math.abs(change) < Math.max(5, 0.15 * typical, 1.5 * varies))
                continue;
            // Two patches that only touch in this frame make a larger patch out of the same amount of color.
            const total = standsOut(sequence.frames.map((_, step) => sequence.count(id, step)), run);
            if (total * Math.sign(change) < 0.6 * Math.abs(change))
                continue;
            const grows = (step, near) => {
                const mine = patches[step].region, other = patches[near].region, wider = (mine.width - other.width) * Math.sign(change), taller = (mine.height - other.height) * Math.sign(change);
                // A limb that covers an edge of the part shortens one side of it. A change of size reaches both.
                return wider >= 1 && taller >= 1;
            };
            if (!run.steps.every((step) => grows(step, run.before) && grows(step, run.after)))
                continue;
            // When another color enters the place of the part, something passes in front of it.
            const inside = (step) => {
                const { x, y, width, height } = patches[step].region, { map } = sequence.frames[step], found = new Set();
                for (let row = y; row < y + height; row++)
                    for (let column = x; column < x + width; column++)
                        found.add(idAt(map, column, row));
                return found;
            };
            const usualColors = new Set([...inside(run.before), ...inside(run.after), sequence.ink, 0]);
            if (change < 0 && run.steps.some((step) => [...inside(step)].some((color) => !usualColors.has(color))))
                continue;
            run.steps.forEach((step) => flagged.add(step));
            add({
                rule: "proportion_change", severity: "warning", confidence: "medium", steps: run.steps, region: patches[run.steps[0]].region,
                metrics: { color: sequence.nameOf(id), patchPixels: sizes[run.steps[0]], usualPixels: typical },
                description: `A part that keeps its size through the sequence is ${change > 0 ? "larger" : "smaller"} ${inThis(run)} (${sizes[run.steps[0]]}px of ${sequence.nameOf(id)}, usually ${typical}px).`,
                suggestion: "Give the part the size that it has in the other frames.",
            });
        }
    }
    return flagged;
}
/** A color that nearly runs out in a run, although the rest of the sequence always shows about as much of it. */
function checkColorMass(sequence, add, reported) {
    const ids = [...new Set(sequence.frames.flatMap((frame) => [...frame.map.colors.keys()]))].filter((id) => !sequence.effects.has(id));
    const counts = new Map(ids.map((id) => [id, sequence.frames.map((_, step) => sequence.count(id, step))]));
    const floor = Math.max(4, 0.012 * sequence.area);
    for (const run of sequence.runs) {
        if (!sequence.isComparable(run) || run.others.length < 2 || run.steps.some((step) => reported.has(step)))
            continue;
        const reshaping = sequence.isReshaping(run);
        const lost = [], gained = [];
        for (const id of ids) {
            const values = counts.get(id), change = standsOut(values, run), around = run.others.map((step) => values[step]);
            const usual = Math.min(...around), varies = spread(values, run);
            // A shape that turns or stretches changes every count. Only a color it always shows, and now lost, says something.
            if (reshaping && change < 0 && (-change < 0.8 * usual || varies > 0.35 * usual))
                continue;
            if (change < 0 && -change >= Math.max(floor, 0.35 * usual, varies))
                lost.push({ id, pixels: -change });
            if (change > 0 && change >= Math.max(floor, 0.35 * Math.max(...around), varies))
                gained.push({ id, pixels: change });
        }
        if (lost.length === 0) {
            checkForeignColor(sequence, run, gained, floor, add, reported);
            continue;
        }
        const total = lost.reduce((sum, color) => sum + color.pixels, 0);
        const missing = new Set(lost.map(({ id }) => id));
        const [step] = run.steps, before = sequence.aligned[run.before], now = sequence.aligned[step];
        const places = [], gone = [];
        before.forEach((id, place) => { if (missing.has(id) && now[place] !== id) {
            places.push(place);
            if (now[place] === 0)
                gone.push(place);
        } });
        if (places.length === 0)
            continue;
        const replaced = gained.reduce((sum, color) => sum + color.pixels, 0) >= 0.6 * total;
        // A small spot that takes another color inside the figure is an eye or a lamp doing its job.
        const blink = gone.length === 0 && total <= Math.max(9, 0.03 * sequence.area);
        // The colors of a limb also vanish when it passes behind the body, so a loss that leaves no gap proves less.
        // It also proves less when a flash or a blank hides the frame that would show the same pose.
        const unread = run.others.length < sequence.length - run.steps.length;
        const hidden = !replaced && (unread || gone.length < 0.25 * places.length && (run.others.length < 4 || sequence.liveliness > 0.12));
        if (blink || sequence.isEffect || hidden) {
            add(note(sequence, run, places, blink ? "A small detail changes color" : "Some colors go out of view", replaced ? "part_color_change" : "missing_part"));
            continue;
        }
        run.steps.forEach((other) => reported.add(other));
        const list = (colors) => colors.map(({ id, pixels }) => ({ color: sequence.nameOf(id), pixels }));
        add({
            rule: replaced ? "part_color_change" : "missing_part", severity: "warning", confidence: "medium", steps: run.steps, region: sequence.regionAt(step, places),
            metrics: { lostColors: list(lost), gainedColors: list(gained) },
            description: replaced
                ? `Part of the figure changes color ${lasting(run)} and then goes back.`
                : `About ${Math.round(total)}px of ${lost.map(({ id }) => sequence.nameOf(id)).join(", ")} vanish ${lasting(run)} and come back.`,
            suggestion: replaced ? "Use the same colors as the neighboring frames, unless this is a flash of light." : "Check whether a limb, weapon or accessory was left out of this frame.",
        });
    }
}
/** Where many frames bring colors of their own, as metal that heats up does, the color itself is what is being animated. */
function hasMovingColors(sequence, run) {
    const floor = Math.max(4, 0.012 * sequence.area);
    const colorful = run.others.filter((step) => [...sequence.frames[step].map.colors.values()]
        .some(({ id, count }) => count >= floor && sequence.frames.filter((_, other) => sequence.count(id, other) > 0).length <= 2)).length;
    return colorful >= 0.34 * run.others.length;
}
/** A color that no other frame has, on a part that looks the same before and after. */
function checkForeignColor(sequence, run, gained, floor, add, reported) {
    const isForeign = (id, steps) => sequence.frames.every((_, step) => steps.includes(step) || sequence.count(id, step) === 0);
    const foreign = gained.filter(({ id }) => isForeign(id, run.steps));
    const pixels = foreign.reduce((sum, color) => sum + color.pixels, 0);
    if (sequence.isEffect || pixels < Math.max(floor, 0.025 * sequence.area))
        return;
    if (hasMovingColors(sequence, run))
        return;
    const [step] = run.steps, wanted = new Set(foreign.map(({ id }) => id));
    const places = [];
    sequence.aligned[step].forEach((id, place) => { if (wanted.has(id))
        places.push(place); });
    if (places.filter((place) => sequence.aligned[run.before][place] !== 0 && sequence.aligned[run.after][place] !== 0).length < 0.6 * places.length)
        return;
    run.steps.forEach((other) => reported.add(other));
    add({
        rule: "part_color_change", severity: "warning", confidence: "medium", steps: run.steps, region: sequence.regionAt(step, places),
        metrics: { gainedColors: foreign.map(({ id, pixels: count }) => ({ color: sequence.nameOf(id), pixels: count })) },
        description: `${foreign.map(({ id }) => sequence.nameOf(id)).join(", ")} covers part of the figure ${inThis(run)} and appears nowhere else.`,
        suggestion: "Use the same colors as the neighboring frames, unless this is a flash of light.",
    });
}
const note = (sequence, run, places, what, rule) => ({
    rule, severity: "info", confidence: "low", steps: run.steps, region: sequence.regionAt(run.steps[0], places), metrics: { pixels: places.length },
    description: `${what} ${lasting(run)}.`, suggestion: "Nothing to do if this is part of the movement.",
});
/** Compares each run with what the frames on both sides agree on, in places that stay still during the rest of the sequence. */
function checkQuietPlaces(sequence, add, skipSteps, reported) {
    const { aligned } = sequence;
    for (const run of sequence.runs) {
        if (!sequence.isComparable(run) || run.others.length === 0)
            continue;
        const [step] = run.steps, before = aligned[run.before], after = aligned[run.after], shown = run.steps.map((other) => aligned[other]);
        const expected = [];
        for (let place = 0; place < before.length; place++) {
            const color = before[place];
            if (color !== after[place] || shown.some((frame) => frame[place] === color))
                continue;
            if (run.others.filter((other) => aligned[other][place] === color).length >= 0.7 * run.others.length)
                expected.push(place);
        }
        const changing = new Set(expected);
        for (const group of sequence.group(expected)) {
            const now = group.map((place) => shown[0][place]), was = group.map((place) => before[place]);
            if (group.length <= Math.max(4, Math.min(9, 0.02 * sequence.area))) {
                if (!run.steps.some((other) => reported.has(other) && run.steps.length === 2))
                    checkSpot(sequence, run, group, now, was, changing, add);
                continue;
            }
            if (run.steps.some((other) => skipSteps.has(other) || reported.has(other)) || sequence.isEffect)
                continue;
            const share = group.length / sequence.area;
            const vanished = now.filter((id) => id === 0).length / now.length;
            // Something gone is clearer than something moved, and few frames to compare with ask for more.
            const care = run.others.length < 4 ? 1.6 : 1;
            if (group.length < (vanished >= 0.6 ? 8 : 10) * care || share < (vanished >= 0.6 ? 0.017 : 0.025) * care)
                continue;
            if (now.filter((id) => sequence.effects.has(id)).length / now.length >= 0.5)
                continue;
            const part = withSurroundings(sequence, group, before);
            const slip = part.length >= 8 ? sequence.slipOf(part, run.before, step, 0.85) : null;
            if (slip && !sequence.isReshaping(run)) {
                // Only a part that keeps its shape and rests in the same place on the other frames can be said to have slipped.
                const rests = run.others.filter((other) => part.filter((place) => aligned[other][place] === before[place]).length >= 0.8 * part.length).length;
                const slipped = Math.abs(slip.x) >= 2 && rests >= 0.8 * run.others.length && run.others.length >= 4;
                add({
                    rule: "body_jitter", severity: slipped ? "warning" : "info", confidence: slipped ? "medium" : "low", steps: run.steps, region: sequence.regionAt(step, group),
                    metrics: { pixels: group.length, shareOfBody: Number(share.toFixed(3)), slipPx: slip },
                    description: slipped
                        ? `A part that stays in place on the other frames slips by (${slip.x}, ${slip.y}) ${inThis(run)}.`
                        : `A part of the figure moves by (${slip.x}, ${slip.y}) ${inThis(run)}.`,
                    suggestion: slipped ? "Compare this region with the frames before and after, shown beside it." : "Nothing to do if this is part of the movement.",
                });
                if (slipped) {
                    run.steps.forEach((other) => reported.add(other));
                    break;
                }
                continue;
            }
            const repainted = now.filter((id, position) => id !== 0 && was[position] !== 0).length / now.length;
            const thick = sequence.thickness(group) >= 0.6;
            const reshaping = sequence.isReshaping(run);
            if (reshaping && (repainted < 0.85 || share >= 0.35))
                continue;
            const rule = vanished >= 0.6 ? "missing_part" : repainted >= 0.85 && now.length >= 12 ? "part_color_change" : null;
            if (!rule || !thick)
                continue;
            // What moves keeps its amount of each color. What is left out or repainted does not.
            const amounts = [...new Set(now)].reduce((sum, id) => sum + Math.max(0, sequence.surplus(id, run, 1)), 0);
            if (amounts < (reshaping ? 0.8 : 0.5) * group.length && (vanished < 0.8 || reshaping))
                continue;
            if (rule === "part_color_change" && hasMovingColors(sequence, run))
                continue;
            // Three frames are too few to know every color that a turning limb shows.
            if (rule === "part_color_change" && run.others.length < 4 && now.some((id) => run.others.some((other) => sequence.count(id, other) > 0)))
                continue;
            run.steps.forEach((other) => reported.add(other));
            add({
                rule, severity: "warning", confidence: "medium", steps: run.steps, region: sequence.regionAt(step, group),
                metrics: { pixels: group.length, shareOfBody: Number(share.toFixed(3)), vanishedShare: Number(vanished.toFixed(2)) },
                description: rule === "missing_part"
                    ? `${group.length}px that stay in place through the sequence are gone ${inThis(run)}.`
                    : `${group.length}px that keep their colors through the sequence are painted differently ${inThis(run)}.`,
                suggestion: "Compare this region with the frames before and after, shown beside it.",
            });
            break;
        }
    }
}
/** The changed places and the drawing one or two pixels around them. */
function withSurroundings(sequence, group, frame) {
    const width = sequence.width(), result = new Set();
    for (const place of group)
        for (let dy = -2; dy <= 2; dy++)
            for (let dx = -2; dx <= 2; dx++)
                if (frame[place + dy * width + dx])
                    result.add(place + dy * width + dx);
    return [...result];
}
/** A few pixels that differ: dirt left on the frame, or a light doing its job. */
function checkSpot(sequence, run, group, now, was, changing, add) {
    const [step] = run.steps, width = sequence.width(), before = sequence.aligned[run.before], mine = sequence.aligned[step];
    // The same dirt stays put. Pixels that differ from one frame of the run to the other are movement.
    if (run.steps.length === 2 && group.some((place, position) => sequence.aligned[run.steps[1]][place] !== now[position]))
        return;
    const ring = new Set();
    for (const place of group)
        for (const near of [1, -1, width, -width, width + 1, width - 1, -width + 1, -width - 1])
            if (!changing.has(place + near))
                ring.add(place + near);
    if ([...ring].filter((place) => before[place] === mine[place]).length < 0.95 * ring.size)
        return;
    const light = (id) => id === 0 ? -1 : sequence.colorOf(id).lab.l;
    const mean = (ids) => ids.reduce((sum, id) => sum + light(id), 0) / ids.length;
    const outside = was.every((id) => id === 0);
    const brighter = !outside && now.every((id) => id !== 0) && mean(now) >= mean(was) + 8;
    const usual = (id) => median(sequence.frames.map((_, other) => sequence.count(id, other)));
    const lampOff = now.every((id) => id !== 0) && was.every((id) => id !== 0 && light(id) >= 60 && usual(id) <= Math.max(6, 0.02 * sequence.area));
    const spark = outside && now.every((id) => id !== 0 && looksEmissive(sequence.colorOf(id)));
    const lightEffect = brighter || lampOff || spark || sequence.isEffect;
    // Loose pixels are dirt. Beside the figure they may be a hand passing, which brings no new amount of its color.
    const loose = outside && [...ring].every((place) => mine[place] === 0);
    if (outside && !loose && now.every((id) => run.others.some((other) => sequence.count(id, other) > 0)))
        return;
    if (!lightEffect && !loose && [...new Set(now)].reduce((sum, id) => sum + Math.max(0, sequence.surplus(id, run, 1)), 0) < 0.5 * group.length)
        return;
    // A detail or a border that shifts by a pixel or two brings a color that was already beside it.
    const beside = (place, id) => { for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
            if ((before[place + dy * width + dx] ?? 0) === id)
                return true; return false; };
    if (!lightEffect && now.every((id) => group.some((place) => beside(place, id))))
        return;
    const region = sequence.regionAt(step, group);
    add({
        rule: "isolated_pixel_flicker", severity: lightEffect ? "info" : "warning", confidence: lightEffect ? "low" : "high", steps: run.steps, comparedWith: [run.before, run.after], region,
        metrics: { pixels: group.length, x: region.x, y: region.y, colorCurr: sequence.nameOf(now[0]), colorPrev: sequence.nameOf(was[0]) },
        description: lightEffect
            ? `A small light changes ${lasting(run)} at (${region.x}, ${region.y}), as a glint or a blinking lamp does.`
            : `${group.length}px at (${region.x}, ${region.y}) differ ${lasting(run)} from what the frames before and after show.`,
        suggestion: lightEffect ? "Keep it if the glint is intended." : "Check whether these pixels are leftovers.",
    });
}
/** Pixels apart from the figure that only this run has. Where limbs pass, the places around it are never quiet enough for the other check. */
function checkSpecks(sequence, add, known) {
    if (sequence.isEffect || sequence.effects.size > 0)
        return;
    const specks = sequence.frames.map(({ map }) => {
        const shapes = map.shapes();
        return shapes.length > 1 && shapes[0].pixels.length >= 0.5 * map.area ? shapes.slice(1).filter((shape) => shape.pixels.length <= 4) : [];
    });
    for (const run of sequence.runs) {
        if (run.others.some((step) => specks[step].length) || run.steps.some((step) => specks[step].length === 0))
            continue;
        if (known.some((finding) => finding.rule === "isolated_pixel_flicker" && finding.severity === "warning" && finding.steps.some((step) => run.steps.includes(step))))
            continue;
        const [step] = run.steps, { map } = sequence.frames[step];
        const pixels = specks[step].flatMap((shape) => shape.pixels), region = map.regionOf(pixels);
        if (pixels.length > 6 || pixels.every((index) => looksEmissive(map.color(index))))
            continue;
        add({
            rule: "isolated_pixel_flicker", severity: "warning", confidence: "high", steps: run.steps, comparedWith: [run.before, run.after], region,
            metrics: { pixels: pixels.length, x: region.x, y: region.y, colorCurr: sequence.nameOf(map.ids[pixels[0]]), colorPrev: "transparent" },
            description: `${pixels.length}px apart from the figure at (${region.x}, ${region.y}) appear ${lasting(run)}.`,
            suggestion: "Check whether these pixels are leftovers.",
        });
    }
}
/** Two halves of a walk mirror each other, so the silhouette of a frame matches the one half a cycle later. */
function checkHalfCycle(sequence, add, reported) {
    const count = sequence.length;
    if (!sequence.loop || count < 6 || count % 2 !== 0 || sequence.isEffect || sequence.frames.some((frame) => frame.flash))
        return;
    const half = count / 2;
    const differences = Array.from({ length: half }, (_, step) => {
        const mine = sequence.aligned[step], other = sequence.aligned[step + half];
        const only = [], extra = [];
        for (let place = 0; place < mine.length; place++) {
            if (mine[place] !== 0 && other[place] === 0)
                only.push(place);
            if (mine[place] === 0 && other[place] !== 0)
                extra.push(place);
        }
        return { only, extra, ratio: (only.length + extra.length) / sequence.area };
    });
    const ratios = differences.map((difference) => difference.ratio);
    differences.forEach(({ only, extra, ratio }, step) => {
        const usual = Math.max(...ratios.filter((_, other) => other !== step));
        if (usual > 0.12 || ratio < Math.max(0.05, 2 * usual))
            return;
        const poorer = only.length < extra.length ? step : step + half, richer = poorer === step ? step + half : step;
        if (reported.has(step) || reported.has(step + half) || Math.abs(only.length - extra.length) < 0.6 * (only.length + extra.length))
            return;
        // The odd one of the pair is the one that also differs from its own neighbors.
        const places = [...only, ...extra], shown = (other, place) => sequence.aligned[other][place] !== 0;
        const alone = (frame) => places.filter((place) => [frame - 1, frame + 1].every((near) => shown((near + count) % count, place) !== shown(frame, place))).length / places.length;
        const [lacking, exceeding] = [alone(poorer), alone(richer)];
        const suspect = lacking >= 1.5 * exceeding && lacking >= 0.3 ? poorer : exceeding >= 1.5 * lacking && exceeding >= 0.3 ? richer : null;
        add({
            rule: suspect === richer ? "proportion_change" : "missing_part", severity: "warning", confidence: suspect === null ? "low" : "medium",
            steps: suspect === null ? [step, step + half] : [suspect], region: sequence.regionAt(suspect ?? step, places),
            comparedWith: suspect === null ? undefined : [suspect === step ? step + half : step],
            metrics: { differenceShare: Number(ratio.toFixed(3)), usualShare: Number(usual.toFixed(3)) },
            description: suspect === richer
                ? "The silhouette has an area that the matching pose half a cycle away, and the frames beside it, do not have."
                : suspect === null
                    ? "These two frames are the same pose of opposite steps, and one of them has an area that the other lacks."
                    : "The silhouette is missing an area that the matching pose half a cycle away has.",
            suggestion: suspect === richer ? "Check whether something is drawn twice or too large in this frame." : "Check whether a leg or an arm was left out.",
        });
    });
}
/** Small see-through spots inside the figure whose border is fill, not drawn line. */
function rawHoles(map, ink, area) {
    const outside = new Uint8Array(map.ids.length);
    const queue = [];
    for (let index = 0; index < map.ids.length; index++) {
        const x = map.x(index), y = map.y(index);
        if (!map.solid(index) && (x === 0 || y === 0 || x === map.width - 1 || y === map.height - 1)) {
            outside[index] = 1;
            queue.push(index);
        }
    }
    for (let cursor = 0; cursor < queue.length; cursor++)
        for (const near of map.edges(queue[cursor])) {
            if (!map.solid(near) && outside[near] === 0) {
                outside[near] = 1;
                queue.push(near);
            }
        }
    const inside = [];
    for (let index = 0; index < map.ids.length; index++)
        if (!map.solid(index) && outside[index] === 0)
            inside.push(index);
    return map.group(inside).filter((hole) => {
        if (hole.pixels.length > Math.max(4, 0.03 * area))
            return false;
        const border = hole.pixels.flatMap((index) => map.edges(index)).filter((near) => map.solid(near));
        return ink === null || border.filter((near) => map.ids[near] === ink).length < 0.6 * border.length;
    }).flatMap((hole) => hole.pixels);
}
function checkConstruction(sequence, add) {
    const { ink } = sequence;
    const holes = sequence.frames.map(({ map }) => rawHoles(map, ink, sequence.area));
    const coverage = sequence.frames.map(({ map }) => {
        const rim = map.rim().filter((index) => !sequence.effects.has(map.ids[index]));
        return ink === null || rim.length === 0 ? 1 : rim.filter((index) => map.ids[index] === ink).length / rim.length;
    });
    const strange = sequence.frames.map(({ map }, step) => {
        const known = new Set(sequence.frames.filter((_, other) => other !== step).flatMap((frame) => [...frame.map.colors.keys()]));
        const colors = [...map.colors.values()].filter((color) => !known.has(color.id) && !sequence.effects.has(color.id));
        return { colors: colors.length, share: map.area === 0 ? 0 : colors.reduce((sum, color) => sum + color.count, 0) / map.area };
    });
    for (const { steps, before, after, others: rest } of sequence.runs) {
        const [step] = steps, near = [before, after];
        const frame = sequence.frames[step];
        if (steps.length > 1 || frame.map.area === 0)
            continue;
        const opened = holes[step].length - Math.max(...near.map((other) => holes[other].length));
        if (opened >= Math.max(2, 0.5 * holes[step].length))
            add({
                rule: "body_gap", severity: "warning", confidence: "high", steps: [step], region: frame.map.regionOf(holes[step]),
                metrics: { holePixels: holes[step].length, neighborHolePixels: near.map((other) => holes[other].length) },
                description: `${holes[step].length} see-through pixels open inside the figure in this frame.`,
                suggestion: "Fill the gaps with the colors of the part that covers them.",
            });
        const others = rest.map((other) => coverage[other]);
        if (ink !== null && !frame.flash && coverage[step] < Math.min(...others) - 0.1) {
            const rim = frame.map.rim().filter((index) => frame.map.ids[index] !== ink && !sequence.effects.has(frame.map.ids[index]));
            add({
                rule: "outline_loss", severity: "warning", confidence: "medium", steps: [step], region: frame.map.regionOf(rim),
                metrics: { outlineCoverage: Number(coverage[step].toFixed(2)), usualCoverage: Number(median(others).toFixed(2)) },
                description: `Only ${(coverage[step] * 100).toFixed(0)}% of the border keeps the outline that the other frames have.`,
                suggestion: "Redraw the outline of this frame.",
            });
        }
        const usual = median(rest.map((other) => strange[other].share));
        if (!frame.flash && strange[step].colors >= 5 && strange[step].share >= 0.08 && usual < 0.04)
            add({
                rule: "blended_frame", severity: "warning", confidence: "high", steps: [step], region: frame.map.regionOf(frame.map.visible()),
                metrics: { exclusiveColors: strange[step].colors, shareOfFigure: Number(strange[step].share.toFixed(2)) },
                description: `${strange[step].colors} colors exist only in this frame and cover ${(strange[step].share * 100).toFixed(0)}% of it, as in a cross-fade between two poses.`,
                suggestion: "Redraw this pose with the colors of the sequence instead of blending its neighbors.",
            });
    }
}
/** The figure looks the other way in one frame. */
function checkFacing(sequence, add) {
    const flagged = new Set();
    for (const run of sequence.runs) {
        const [step] = run.steps, near = [run.before, run.after];
        const { map } = sequence.frames[step];
        if (run.steps.length > 1 || !sequence.isComparable(run))
            continue;
        // A frame that already matches its neighbors is not mirrored.
        if (near.some((other) => sequence.likeness(step, other) >= 0.8))
            continue;
        const data = new Uint8Array(map.ids.length * 4);
        for (let index = 0; index < map.ids.length; index++) {
            const color = map.color(index);
            if (color)
                data.set([color.r, color.g, color.b, color.a], (map.y(index) * map.width + map.width - 1 - map.x(index)) * 4);
        }
        const flipped = new SpriteMap({ width: map.width, height: map.height, data });
        const wrong = near.every((other) => {
            const target = sequence.frames[other].map;
            return target.area > 0 && register(flipped, target).match > register(map, target).match + 0.2;
        });
        if (!wrong)
            continue;
        flagged.add(step);
        add({
            rule: "facing_flip", severity: "warning", confidence: "high", steps: [step], region: map.regionOf(map.visible()), metrics: {},
            description: "The figure faces the opposite way in this frame only.",
            suggestion: "Flip this frame back, unless a turn is intended and lasts more than one frame.",
        });
    }
    return flagged;
}
/** The lower part of the figure moves apart from the rest. */
function checkLowerBody(sequence, add, skipSteps) {
    const lows = [];
    const offsets = sequence.frames.map(({ map }, step) => {
        const box = sequence.boxes[step];
        if (box.width === 0) {
            lows.push(0);
            return 0;
        }
        const cut = box.y + box.height * 0.66;
        let low = 0, lowCount = 0, high = 0, highCount = 0;
        for (let index = 0; index < map.ids.length; index++)
            if (map.solid(index) && map.x(index) >= box.x && map.x(index) < box.x + box.width) {
                if (map.y(index) >= cut) {
                    low += map.x(index);
                    lowCount++;
                }
                else {
                    high += map.x(index);
                    highCount++;
                }
            }
        lows.push(lowCount ? low / lowCount : 0);
        return lowCount && highCount ? low / lowCount - high / highCount : 0;
    });
    if (sequence.isEffect)
        return;
    for (const run of sequence.runs) {
        const [step] = run.steps;
        if (run.steps.some((other) => skipSteps.has(other)) || !sequence.isComparable(run) || sequence.isReshaping(run) || run.others.length < 4)
            continue;
        const change = standsOut(offsets, run);
        if (Math.abs(change) < Math.max(2, 0.06 * sequence.size, spread(offsets, run)) || sequence.isPeak(offsets, run))
            continue;
        // When the upper part moved over legs that stay, as in a recoil or a lean, the legs are fine.
        if ([run.before, run.after].some((near) => (lows[step] - lows[near]) * change < 0.6 * change * change))
            continue;
        const { map } = sequence.frames[step];
        run.steps.forEach((other) => skipSteps.add(other));
        add({
            rule: "body_jitter", severity: "warning", confidence: "medium", steps: run.steps, region: map.regionOf(map.visible()),
            metrics: { part: "lower body", displacementPx: Number(change.toFixed(1)) },
            description: `The lower part of the figure is ${Math.abs(change).toFixed(1)}px away from where the other frames keep it under the body.`,
            suggestion: "Check whether the legs still connect to the body.",
        });
    }
}
/** Follows each planted foot from one frame to the next and compares its move with the speed of the unit. */
function checkFeet(sequence, locomotion, add) {
    const bottoms = sequence.frames.map(({ map }) => { const all = samplesOf(map); return all.length ? map.regionOf(map.rim()).y + map.regionOf(map.rim()).height - 1 : -1; });
    const ground = [...bottoms].sort((a, b) => bottoms.filter((other) => other === b).length - bottoms.filter((other) => other === a).length)[0];
    const direction = locomotion.facing === "right" ? 1 : -1;
    const expected = locomotion.kind === "in_place" ? -direction * locomotion.stridePx : 0;
    const soles = sequence.frames.map(({ map }) => {
        if (ground < 0)
            return [];
        const row = [];
        for (let x = 0; x < map.width; x++)
            if (idAt(map, x, ground) !== 0)
                row.push(ground * map.width + x);
        return map.group(row).map((sole) => sole.region);
    });
    const height = Math.max(2, Math.min(4, Math.round(sequence.size * 0.06)));
    const reach = Math.max(4, Math.ceil(Math.abs(expected) * 2 + 3));
    const likeness = (from, to, sole, dx) => {
        let same = 0, total = 0;
        for (let y = ground - height + 1; y <= ground; y++)
            for (let x = sole.x; x < sole.x + sole.width; x++) {
                const color = idAt(from, x, y);
                if (color === 0)
                    continue;
                total++;
                if (idAt(to, x + dx, y) === color)
                    same++;
            }
        return total === 0 ? 0 : same / total;
    };
    const slips = [];
    let evaluated = 0;
    const last = sequence.loop ? sequence.length : sequence.length - 1;
    for (let step = 0; step < last; step++) {
        const next = (step + 1) % sequence.length;
        const from = sequence.frames[step].map, to = sequence.frames[next].map;
        let best = null;
        for (const sole of soles[step]) {
            let own = null;
            for (let slip = -reach; slip <= reach; slip++) {
                const dx = expected + slip;
                // The foot has to be planted on both frames, not only pass by.
                if (!soles[next].some((other) => Math.abs(other.x - sole.x - dx) <= 1 && Math.abs(other.width - sole.width) <= 2))
                    continue;
                const match = likeness(from, to, sole, dx);
                if (match < 0.75)
                    continue;
                if (!own || match > own.match || match === own.match && Math.abs(slip) < Math.abs(own.slip))
                    own = { slip, match };
            }
            // Any foot that moves as expected clears the step, because the other one may be landing or leaving.
            if (own && (!best || Math.abs(own.slip) < Math.abs(best.slip)))
                best = { slip: own.slip, region: sole };
        }
        if (!best)
            continue;
        evaluated++;
        if (best.slip !== 0)
            slips.push({ step, slip: best.slip, region: best.region });
    }
    if (evaluated === 0)
        return "No foot could be followed between two frames on the ground line.";
    // One pixel of rounding is normal; two at once, or one that keeps adding up, is not.
    const forward = slips.filter((entry) => entry.slip > 0).reduce((sum, entry) => sum + entry.slip, 0);
    const backward = slips.filter((entry) => entry.slip < 0).reduce((sum, entry) => sum - entry.slip, 0);
    const large = slips.some((entry) => Math.abs(entry.slip) >= 2);
    if (large || Math.abs(forward - backward) >= 2)
        add({
            rule: "foot_sliding", severity: "warning", confidence: "medium",
            steps: [...new Set(slips.flatMap(({ step }) => [step, (step + 1) % sequence.length]))].sort((a, b) => a - b),
            region: slips[0].region,
            metrics: { kind: locomotion.kind, expectedMovePx: expected, slips: slips.map(({ step, slip }) => ({ step: step + 1, movedPx: expected + slip })), evaluatedSteps: evaluated },
            description: locomotion.kind === "in_place"
                ? `The planted foot should move ${expected}px per frame to match the speed of the unit, and does not in ${slips.length} of ${evaluated} steps.`
                : `The planted foot should stay still while the figure travels, and moves in ${slips.length} of ${evaluated} steps.`,
            suggestion: "Move the planted foot by the expected distance on each frame until it leaves the ground.",
        });
    return null;
}
/** Rules that look at the figure itself: they measure against its size and against the neighboring frames. */
export function analyzeBody(images, loop, locomotion) {
    const findings = [];
    const notEvaluated = [];
    const add = (finding) => { findings.push(finding); };
    const sequence = new Sequence(images, loop);
    const skipAll = (reason) => {
        for (const rule of BODY_RULES)
            if (rule !== "foot_sliding")
                notEvaluated.push({ rule, reason });
    };
    if (sequence.area === 0)
        skipAll("Every frame is empty.");
    else if (images.length < 3)
        skipAll("At least three frames are needed to compare a frame with its neighbors.");
    else {
        checkFlashes(sequence, add);
        checkGround(sequence, add);
        const flipped = checkFacing(sequence, add);
        const reported = new Set(flipped);
        const jitter = checkJitter(sequence, (finding) => { if (!finding.steps.every((step) => flipped.has(step)))
            add(finding); });
        const volume = checkProportion(sequence, add);
        checkColorMass(sequence, add, reported);
        checkPartSize(sequence, add, new Set([...jitter, ...flipped, ...volume, ...reported])).forEach((step) => volume.add(step));
        checkQuietPlaces(sequence, add, new Set([...jitter, ...flipped, ...volume]), reported);
        checkSpecks(sequence, add, findings);
        checkHalfCycle(sequence, add, new Set([...reported, ...volume, ...jitter]));
        checkConstruction(sequence, add);
        checkLowerBody(sequence, add, new Set([...jitter, ...flipped, ...volume, ...reported]));
        // Nothing that was skipped or only noted may read as passed.
        if (sequence.isEffect)
            for (const rule of ["body_jitter", "proportion_change", "missing_part", "part_color_change", "isolated_pixel_flicker"]) {
                notEvaluated.push({ rule, reason: "The art reads as fire, smoke or energy without an outline, so its changes of shape and color are at most notes." });
            }
        else if (sequence.effects.size > 0)
            notEvaluated.push({ rule: "isolated_pixel_flicker", reason: "Light that passes by hides loose pixels." });
        if (sequence.ink === null)
            notEvaluated.push({ rule: "outline_loss", reason: "The frames have no dominant dark outline." });
    }
    if (!locomotion)
        notEvaluated.push({ rule: "foot_sliding", reason: "The kind of cycle and the stride were not given." });
    else if (images.length < 2 || sequence.area === 0)
        notEvaluated.push({ rule: "foot_sliding", reason: "At least two frames with a figure are needed." });
    else {
        const reason = checkFeet(sequence, locomotion, add);
        if (reason)
            notEvaluated.push({ rule: "foot_sliding", reason });
    }
    return { findings, notEvaluated };
}
//# sourceMappingURL=motionRules.js.map