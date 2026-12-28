import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const fail = (reason) => { throw new Error(`the file is incomplete or damaged: ${reason}`); };
/** The parts of a file that the editor knows. For any other it opens a window, and waits for a click. */
const KNOWN_CHUNKS = new Set([0x4, 0xb, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2016, 0x2017, 0x2018, 0x2019, 0x2020, 0x2021, 0x2022, 0x2023]);
/** Goes over the fields of a chunk, and fails when one of them would go past its end. */
class ChunkReader {
    bytes;
    at;
    end;
    where;
    constructor(bytes, at, end, where) {
        this.bytes = bytes;
        this.at = at;
        this.end = end;
        this.where = where;
    }
    skip(size) {
        if (this.at + size > this.end)
            fail(`${this.where} has a part that does not fit in it`);
        this.at += size;
    }
    byte() { this.skip(1); return this.bytes[this.at - 1]; }
    word() { this.skip(2); return this.bytes.readUInt16LE(this.at - 2); }
    long() { this.skip(4); return this.bytes.readUInt32LE(this.at - 4); }
    text() { this.skip(this.word()); }
    /** A compressed image, which has to have exactly the pixels that the file says. */
    image(size, packed = this.end - this.at) {
        const from = this.at;
        this.skip(packed);
        let unpacked = -1;
        try {
            unpacked = zlib.inflateSync(this.bytes.subarray(from, from + packed), { maxOutputLength: size + 1 }).length;
        }
        catch { /* Reported below. */ }
        if (size === 0 || unpacked !== size)
            this.wrong("a cut image");
    }
    /** As many as the file says, unless they cannot fit: each one takes some bytes. */
    times(count, read) {
        if (count > this.end - this.at)
            fail(`${this.where} has a part that does not fit in it`);
        for (let index = 0; index < count; index++)
            read();
    }
    wrong(what) { return fail(`${this.where} has ${what}`); }
    unknown(what) { return this.wrong(`${what} of an unknown type`); }
    /** Values that programs and extensions keep in a sprite, which can hold one another. */
    property(type, depth = 0) {
        if (depth > 32)
            this.unknown("a property");
        const size = PROPERTY_SIZES[type];
        if (size !== undefined)
            this.skip(size);
        else if (type === 13)
            this.text();
        else if (type === 17) {
            const [count, shared] = [this.long(), this.word()];
            this.times(count, () => this.property(shared === 0 ? this.word() : shared, depth + 1));
        }
        else if (type === 18)
            this.properties(depth + 1);
        else
            this.unknown("a property");
    }
    properties(depth = 0) {
        this.times(this.long(), () => { this.text(); this.property(this.word(), depth); });
    }
}
const PROPERTY_SIZES = { 1: 1, 2: 1, 3: 1, 4: 2, 5: 2, 6: 4, 7: 4, 8: 8, 9: 8, 10: 4, 11: 4, 12: 8, 14: 8, 15: 8, 16: 16, 19: 16 };
/** The colors of a palette in the format of old versions: runs, of at most 256 entries in all. */
const oldPalette = (chunk, { colors }) => {
    let entry = 0;
    chunk.times(chunk.word(), () => {
        entry += chunk.byte();
        const count = chunk.byte() || 256;
        entry += count;
        if (entry > colors)
            chunk.wrong("a color outside the palette");
        chunk.skip(count * 3);
    });
};
const [GROUP, TILEMAP] = [1, 2];
const MAX_PALETTE = 65536;
/** What each chunk says about itself has to fit in it, or the editor reads the bytes of the next ones as its own. */
const CHUNK_FIELDS = {
    0x4: oldPalette,
    0xb: oldPalette,
    0x2004: (chunk, { layers, tilesets }) => {
        chunk.skip(2);
        const type = chunk.word();
        if (type > TILEMAP)
            chunk.unknown("a layer");
        chunk.skip(12);
        chunk.text();
        if (type === TILEMAP && !tilesets.has(chunk.long()))
            chunk.wrong("a layer of tiles without its tileset");
        layers.push(type);
    },
    0x2005: (chunk, { bytesPerPixel, layers }) => {
        const layer = layers[chunk.word()];
        chunk.skip(5);
        const type = chunk.word();
        if (type > 3)
            chunk.unknown("a cel");
        if (layer === undefined || layer === GROUP)
            chunk.wrong("a cel outside the layers");
        if (type !== 1 && (type === 3) !== (layer === TILEMAP))
            chunk.wrong("a cel that is not of the type of its layer");
        chunk.skip(7);
        if (type === 1)
            return chunk.skip(2);
        const pixels = chunk.word() * chunk.word();
        if (type === 0)
            return chunk.skip(pixels * bytesPerPixel);
        if (type === 2)
            return chunk.image(pixels * bytesPerPixel);
        if (chunk.word() !== 32)
            chunk.unknown("tiles");
        chunk.skip(26);
        chunk.image(pixels * 4);
    },
    0x2007: (chunk) => {
        const type = chunk.word();
        if (type > 2)
            chunk.unknown("a color profile");
        chunk.skip(14);
        if (type === 2)
            chunk.skip(chunk.long());
    },
    0x2008: (chunk) => {
        const count = chunk.long();
        chunk.skip(8);
        chunk.times(count, () => {
            chunk.skip(4);
            if (chunk.byte() > 3)
                chunk.unknown("another file");
            chunk.skip(7);
            chunk.text();
        });
    },
    0x2018: (chunk) => {
        const count = chunk.word();
        chunk.skip(8);
        chunk.times(count, () => { chunk.skip(17); chunk.text(); });
    },
    0x2019: (chunk, known) => {
        // From here on the editor ignores the ones of old versions.
        known.colors = 256;
        const [size, first, last] = [chunk.long(), chunk.long(), chunk.long()];
        if (last >= size || size > MAX_PALETTE)
            chunk.wrong("a color outside the palette");
        chunk.skip(8);
        chunk.times(Math.max(0, last - first + 1), () => { const named = chunk.word() & 1; chunk.skip(4); if (named)
            chunk.text(); });
    },
    0x2020: (chunk) => {
        const flags = chunk.long();
        if (flags & 1)
            chunk.text();
        if (flags & 2)
            chunk.skip(4);
        if (flags & 4) {
            chunk.skip(4);
            chunk.times(chunk.long(), () => { chunk.skip(4); chunk.properties(); });
        }
    },
    0x2022: (chunk) => {
        const [count, flags] = [chunk.long(), chunk.long()];
        chunk.skip(4);
        chunk.text();
        chunk.times(count, () => chunk.skip(20 + (flags & 1 ? 16 : 0) + (flags & 2 ? 8 : 0)));
    },
    0x2023: (chunk, { bytesPerPixel, tilesets }) => {
        const [index, flags, count] = [chunk.long(), chunk.long(), chunk.long()];
        const pixels = count * chunk.word() * chunk.word();
        chunk.skip(16);
        chunk.text();
        if (flags & 1)
            chunk.skip(8);
        // Without its image, the editor would make as many empty tiles as the file asks for.
        if ((flags & 2) === 0)
            chunk.wrong("a tileset without its image");
        chunk.image(pixels * bytesPerPixel, chunk.long());
        tilesets.add(index);
    },
};
/**
 * Walks every frame and chunk and unpacks the images, so that a file cut anywhere is refused.
 * A file that was `writtenNow` also has the exact sizes that the editor gives to it.
 */
function checkAseprite(bytes, writtenNow) {
    if (bytes.length < 128 || bytes.readUInt16LE(4) !== 0xa5e0)
        fail("it has no Aseprite header");
    if (writtenNow && bytes.readUInt32LE(0) !== bytes.length)
        fail(`its header says ${bytes.readUInt32LE(0)} bytes and it has ${bytes.length}`);
    const [frames, width, height, depth] = [6, 8, 10, 12].map((offset) => bytes.readUInt16LE(offset));
    if (![8, 16, 32].includes(depth) || width === 0 || height === 0 || frames === 0)
        fail("its header has impossible values");
    const known = { bytesPerPixel: depth / 8, colors: bytes.readUInt16LE(32) || 256, layers: [], tilesets: new Set() };
    let at = 128;
    for (let frame = 1; frame <= frames; frame++) {
        if (at + 16 > bytes.length || bytes.readUInt16LE(at + 4) !== 0xf1fa)
            fail(`frame ${frame} is missing`);
        const end = at + bytes.readUInt32LE(at);
        // The first field was too small for some files, and then it has its largest value.
        const [few, many] = [bytes.readUInt16LE(at + 6), bytes.readUInt32LE(at + 12)];
        const chunks = few === 0xffff && many > few ? many : few;
        if (end > bytes.length)
            fail(`frame ${frame} is cut`);
        at += 16;
        for (let index = 0; index < chunks; index++) {
            const size = at + 6 <= end ? bytes.readUInt32LE(at) : 0;
            if (size < 6 || at + size > end)
                fail(`frame ${frame} has a cut chunk`);
            const type = bytes.readUInt16LE(at + 4);
            if (!KNOWN_CHUNKS.has(type))
                fail(`frame ${frame} has content of an unknown type (0x${type.toString(16)})`);
            CHUNK_FIELDS[type]?.(new ChunkReader(bytes, at + 6, at + size, `frame ${frame}`), known);
            at += size;
        }
        if (writtenNow && at !== end)
            fail(`frame ${frame} does not end where it says`);
        at = end;
    }
    if (writtenNow && at !== bytes.length)
        fail("it has data after the last frame");
    return { format: "aseprite", width, height, frames };
}
function checkPng(bytes) {
    if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE))
        fail("it has no PNG signature");
    let at = 8;
    let last = "";
    const data = [];
    while (at < bytes.length) {
        if (at + 12 > bytes.length || at + 12 + bytes.readUInt32BE(at) > bytes.length)
            fail("its last block is cut");
        const size = bytes.readUInt32BE(at);
        last = bytes.toString("latin1", at + 4, at + 8);
        if (last === "IDAT")
            data.push(bytes.subarray(at + 8, at + 8 + size));
        at += 12 + size;
    }
    if (last !== "IEND")
        fail("it has no end mark");
    // The compressed stream carries its own checksum.
    try {
        zlib.inflateSync(Buffer.concat(data));
    }
    catch {
        fail("its pixels are cut");
    }
    return { format: "png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), frames: 1 };
}
function checkGif(bytes) {
    if (!/^GIF8[79]a$/.test(bytes.toString("latin1", 0, 6)) || bytes.length < 14)
        fail("it has no GIF header");
    const tableSize = (flags) => flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0;
    const skipBlocks = (from) => {
        let next = from;
        while (next < bytes.length && bytes[next] !== 0)
            next += bytes[next] + 1;
        return next + 1;
    };
    let at = 13 + tableSize(bytes[10]);
    let frames = 0;
    while (at < bytes.length && bytes[at] !== 0x3b) {
        if (bytes[at] === 0x21)
            at = skipBlocks(at + 2);
        else if (bytes[at] === 0x2c && at + 10 < bytes.length) {
            frames++;
            at = skipBlocks(at + 11 + tableSize(bytes[at + 9]));
        }
        else
            fail("it has an unknown block");
    }
    if (at !== bytes.length - 1)
        fail("it has no end mark");
    return { format: "gif", width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8), frames };
}
/** Reads a file back from the disk and refuses it unless it is whole and matches what was asked. */
export function checkWrittenFile(file, expected = {}) {
    let bytes;
    try {
        bytes = fs.readFileSync(file);
    }
    catch {
        throw new Error("the editor did not create the file");
    }
    if (bytes.length === 0)
        fail("it is empty");
    const extension = path.extname(file).toLowerCase();
    const content = extension === ".png" ? checkPng(bytes)
        : extension === ".gif" ? checkGif(bytes)
            : extension === ".ase" || extension === ".aseprite" ? checkAseprite(bytes, true) : { format: "text" };
    const summary = { ...content, sizeBytes: bytes.length };
    for (const name of ["width", "height", "frames"]) {
        if (expected[name] !== undefined && summary[name] !== undefined && summary[name] !== expected[name]) {
            throw new Error(`the file has ${name} ${summary[name]} instead of ${expected[name]}`);
        }
    }
    return summary;
}
/**
 * Refuses a sprite that the editor could only open in part. It would show a window about it, and
 * nothing else would work until the user closed that window.
 */
export function checkBeforeOpening(file) {
    if (![".ase", ".aseprite"].includes(path.extname(file).toLowerCase()))
        return;
    try {
        checkAseprite(fs.readFileSync(file), false);
    }
    catch (error) {
        throw new Error(`'${file}' was not opened, because ${error instanceof Error ? error.message : String(error)}. Aseprite may recover a part of it, or close and lose what is not saved, so opening it is up to the user, with everything saved.`);
    }
}
//# sourceMappingURL=fileIntegrity.js.map