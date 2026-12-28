import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const fail = (reason) => { throw new Error(`the file is incomplete or damaged: ${reason}`); };
/** Walks every frame and chunk and unpacks the images, so that a file cut anywhere is refused. */
function checkAseprite(bytes) {
    if (bytes.length < 128 || bytes.readUInt16LE(4) !== 0xa5e0)
        fail("it has no Aseprite header");
    if (bytes.readUInt32LE(0) !== bytes.length)
        fail(`its header says ${bytes.readUInt32LE(0)} bytes and it has ${bytes.length}`);
    const [frames, width, height, depth] = [6, 8, 10, 12].map((offset) => bytes.readUInt16LE(offset));
    let at = 128;
    for (let frame = 1; frame <= frames; frame++) {
        if (at + 16 > bytes.length || bytes.readUInt16LE(at + 4) !== 0xf1fa)
            fail(`frame ${frame} is missing`);
        const end = at + bytes.readUInt32LE(at);
        const chunks = bytes.readUInt32LE(at + 12) || bytes.readUInt16LE(at + 6);
        if (end > bytes.length)
            fail(`frame ${frame} is cut`);
        at += 16;
        for (let index = 0; index < chunks; index++) {
            const size = at + 6 <= end ? bytes.readUInt32LE(at) : 0;
            if (size < 6 || at + size > end)
                fail(`frame ${frame} has a cut chunk`);
            // A cel with a compressed image: 16 bytes of cel header, the image size, then the pixels.
            if (bytes.readUInt16LE(at + 4) === 0x2005 && bytes.readUInt16LE(at + 13) === 2) {
                const pixels = bytes.readUInt16LE(at + 22) * bytes.readUInt16LE(at + 24) * (depth / 8);
                let unpacked = -1;
                try {
                    unpacked = zlib.inflateSync(bytes.subarray(at + 26, at + size)).length;
                }
                catch { /* Reported below. */ }
                if (unpacked !== pixels)
                    fail(`frame ${frame} has a cut image`);
            }
            at += size;
        }
        if (at !== end)
            fail(`frame ${frame} does not end where it says`);
    }
    if (at !== bytes.length)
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
            : extension === ".ase" || extension === ".aseprite" ? checkAseprite(bytes) : { format: "text" };
    const summary = { ...content, sizeBytes: bytes.length };
    for (const name of ["width", "height", "frames"]) {
        if (expected[name] !== undefined && summary[name] !== undefined && summary[name] !== expected[name]) {
            throw new Error(`the file has ${name} ${summary[name]} instead of ${expected[name]}`);
        }
    }
    return summary;
}
//# sourceMappingURL=fileIntegrity.js.map