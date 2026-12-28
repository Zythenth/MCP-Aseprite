import { rgbToLab } from "./color.js";
const EDGES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
/**
 * Read-only view of one image with the measurements that the still and temporal rules share.
 * Pixels are addressed by index (y * width + x).
 */
export class SpriteMap {
    width;
    height;
    ids;
    colors = new Map();
    /** Number of visible pixels. */
    area;
    constructor(image) {
        this.width = image.width;
        this.height = image.height;
        this.ids = new Uint32Array(image.width * image.height);
        let area = 0;
        for (let index = 0; index < this.ids.length; index++) {
            const offset = index * 4;
            const a = image.data[offset + 3];
            // Every invisible pixel is the same nothing, whatever color hides behind it.
            if (a === 0)
                continue;
            area++;
            const r = image.data[offset], g = image.data[offset + 1], b = image.data[offset + 2];
            const id = (r << 24 | g << 16 | b << 8 | a) >>> 0;
            this.ids[index] = id;
            const known = this.colors.get(id);
            if (known)
                known.count++;
            else {
                const lab = rgbToLab({ r, g, b, a });
                this.colors.set(id, { id, r, g, b, a, lab, chroma: Math.hypot(lab.a, lab.b), count: 1 });
            }
        }
        this.area = area;
    }
    x(index) { return index % this.width; }
    y(index) { return Math.floor(index / this.width); }
    solid(index) { return this.ids[index] !== 0; }
    color(index) { return this.colors.get(this.ids[index]); }
    lightness(index) { return this.color(index)?.lab.l ?? 0; }
    collect(index, steps) {
        const x = this.x(index), y = this.y(index);
        const result = [];
        for (const [dx, dy] of steps) {
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < this.width && ny < this.height)
                result.push(ny * this.width + nx);
        }
        return result;
    }
    visible() {
        const result = [];
        for (let index = 0; index < this.ids.length; index++)
            if (this.ids[index] !== 0)
                result.push(index);
        return result;
    }
    /** Neighbors that share an edge and are inside the canvas. */
    edges(index) { return this.collect(index, EDGES); }
    /** Neighbors that share an edge or a corner and are inside the canvas. */
    around(index) { return this.collect(index, AROUND); }
    /** Visible pixels next to transparency. A shape cropped by the canvas has no rim on that side. */
    rim() {
        const result = [];
        for (let index = 0; index < this.ids.length; index++) {
            if (this.solid(index) && this.edges(index).some((near) => !this.solid(near)))
                result.push(index);
        }
        return result;
    }
    regionOf(pixels) {
        let left = this.width, top = this.height, right = -1, bottom = -1;
        for (const index of pixels) {
            const x = this.x(index), y = this.y(index);
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
        }
        return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
    }
    /** Splits pixels into groups whose members are at most `reach` pixels apart. */
    group(pixels, reach = 1) {
        const pending = new Set(pixels);
        const groups = [];
        for (const start of [...pending].sort((a, b) => a - b)) {
            if (!pending.delete(start))
                continue;
            const members = [start];
            for (let cursor = 0; cursor < members.length; cursor++) {
                const x = this.x(members[cursor]), y = this.y(members[cursor]);
                for (let ny = Math.max(0, y - reach); ny <= Math.min(this.height - 1, y + reach); ny++) {
                    for (let nx = Math.max(0, x - reach); nx <= Math.min(this.width - 1, x + reach); nx++) {
                        const near = ny * this.width + nx;
                        if (pending.delete(near))
                            members.push(near);
                    }
                }
            }
            members.sort((a, b) => a - b);
            groups.push({ pixels: members, region: this.regionOf(members) });
        }
        return groups;
    }
    /** Connected shapes, the largest first. */
    shapes(accept = () => true) {
        const pending = Uint8Array.from(this.ids, (id, index) => id !== 0 && accept(index) ? 1 : 0);
        const shapes = [];
        for (let start = 0; start < pending.length; start++) {
            if (pending[start] === 0)
                continue;
            pending[start] = 0;
            const pixels = [start];
            for (let cursor = 0; cursor < pixels.length; cursor++) {
                const x = pixels[cursor] % this.width, y = (pixels[cursor] - x) / this.width;
                for (let ny = Math.max(0, y - 1); ny <= Math.min(this.height - 1, y + 1); ny++)
                    for (let nx = Math.max(0, x - 1); nx <= Math.min(this.width - 1, x + 1); nx++) {
                        const near = ny * this.width + nx;
                        if (pending[near] === 1) {
                            pending[near] = 0;
                            pixels.push(near);
                        }
                    }
            }
            shapes.push({ pixels, region: this.regionOf(pixels) });
        }
        return shapes.sort((a, b) => b.pixels.length - a.pixels.length);
    }
}
/** Colors that read as light being given off, not as a material: very bright, or bright and vivid. */
export function looksEmissive(color) {
    return color.lab.l >= 88 || color.lab.l >= 60 && color.chroma >= 45;
}
/** Finds the dark line drawn around the figure, or null when the art has no outline. */
export function findOutline(map, rim = map.rim(), thin = 0.75) {
    if (rim.length < 8)
        return null;
    const counts = new Map();
    for (const index of rim)
        counts.set(map.ids[index], (counts.get(map.ids[index]) ?? 0) + 1);
    const [ink, count] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    const coverage = count / rim.length;
    const inkColor = map.colors.get(ink);
    let light = 0, inside = 0;
    for (const color of map.colors.values())
        if (color.id !== ink) {
            light += color.lab.l * color.count;
            inside += color.count;
        }
    // One flat color has a rim but no outline, and a light border is not a drawn line.
    if (inside === 0 || coverage < 0.65 || inkColor.lab.l + 8 > light / inside)
        return null;
    // The same dark color may also fill clothes or armor. An outline is one pixel wide almost everywhere.
    const onRim = new Set(rim);
    let line = 0;
    for (let index = 0; index < map.ids.length; index++) {
        if (map.ids[index] !== ink)
            continue;
        const x = map.x(index), y = map.y(index);
        const other = (dx, dy) => x + dx < 0 || y + dy < 0 || x + dx >= map.width || y + dy >= map.height || map.ids[(y + dy) * map.width + x + dx] !== ink;
        if (onRim.has(index) || other(1, 0) && other(-1, 0) || other(0, 1) && other(0, -1))
            line++;
    }
    return line / inkColor.count >= thin ? { ink, coverage } : null;
}
//# sourceMappingURL=spriteMap.js.map