import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeMockFile } from "../../src/mock/mockFiles.js";
import { checkBeforeOpening, checkWrittenFile } from "../../src/security/fileIntegrity.js";
import { writeFilesSafely, writeTextSafely } from "../../src/security/safeWrite.js";

let folder: string;
beforeEach(() => { folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "safe-write-"))); });
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));
const at = (name: string) => path.join(folder, name);
const art = { width: 8, height: 6, frames: 3 };

describe("files read back from the disk", () => {
  it.each(["art.aseprite", "art.png", "art.gif"])("accepts a whole %s and refuses it cut anywhere or with extra bytes", (name) => {
    writeMockFile(at(name), art);
    const whole = fs.readFileSync(at(name));
    expect(checkWrittenFile(at(name), { width: 8, height: 6 })).toMatchObject({ width: 8, height: 6, sizeBytes: whole.length });
    for (const cut of [0, 1, 5, 20, Math.floor(whole.length / 2), whole.length - 1]) {
      fs.writeFileSync(at(name), whole.subarray(0, cut));
      expect(() => checkWrittenFile(at(name)), `cut at ${cut}`).toThrow(/incomplete or damaged/);
    }
    fs.writeFileSync(at(name), Buffer.concat([whole, Buffer.alloc(3)]));
    expect(() => checkWrittenFile(at(name))).toThrow(/incomplete or damaged/);
  });

  it("refuses a file with another size or number of frames, and one that does not exist", () => {
    writeMockFile(at("art.aseprite"), art);
    expect(() => checkWrittenFile(at("art.aseprite"), { width: 9 })).toThrow(/width 8 instead of 9/);
    expect(() => checkWrittenFile(at("art.aseprite"), { frames: 4 })).toThrow(/frames 3 instead of 4/);
    expect(() => checkWrittenFile(at("missing.png"))).toThrow(/did not create/);
  });
});

describe("files about to be opened", () => {
  const checked = (bytes: Buffer): void => { fs.writeFileSync(at("art.aseprite"), bytes); checkBeforeOpening(at("art.aseprite")); };

  it("accepts what another program wrote with other sizes, and refuses what the editor would only read in part", () => {
    writeMockFile(at("art.aseprite"), art);
    const whole = fs.readFileSync(at("art.aseprite"));
    expect(() => checked(whole)).not.toThrow();
    const otherSizes = Buffer.concat([whole, Buffer.alloc(3)]);
    otherSizes.writeUInt32LE(1, 0);
    expect(() => checked(otherSizes)).not.toThrow();
    expect(() => checked(whole.subarray(0, whole.length - 5))).toThrow(/was not opened.*up to the user/);
    const unknown = Buffer.concat([whole.subarray(0, 144), Buffer.from("060000000130", "hex"), whole.subarray(144)]);
    unknown.writeUInt32LE(22, 128);
    unknown.writeUInt16LE(1, 134);
    expect(() => checked(unknown)).toThrow(/unknown type \(0x3001\)/);
    fs.writeFileSync(at("photo.png"), "left to the editor");
    expect(() => checkBeforeOpening(at("photo.png"))).not.toThrow();
  });
});

describe("what the parts of a sprite file say about themselves", () => {
  const word = (value: number) => { const bytes = Buffer.alloc(2); bytes.writeUInt16LE(value); return bytes; };
  const long = (value: number) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes; };
  const text = (value: string, length = value.length) => Buffer.concat([word(length), Buffer.from(value)]);
  const zeros = (size: number) => Buffer.alloc(size);
  const property = (name: string, type: number, value: Buffer) => Buffer.concat([text(name), word(type), value]);
  const properties = (count: number, ...items: Buffer[]) => Buffer.concat([long(4), long(0), long(1), long(0), long(count), ...items]);
  const tileset = (count: number, width: number, image: Buffer, flags = 2) =>
    Buffer.concat([long(0), long(flags), long(count), word(width), word(width), zeros(16), text("tiles"), long(image.length), image]);
  const packed = (size: number) => zlib.deflateSync(zeros(size));
  /** A sprite with a tileset, a layer of pixels, one of tiles and a group, and then the chunk. */
  const check = (type: number, ...parts: Buffer[]): void => {
    writeMockFile(at("art.aseprite"), { width: 8, height: 8, frames: 1 });
    const chunks: Array<[number, Buffer]> = [
      [0x2023, tileset(2, 2, packed(32))], [0x2004, Buffer.concat([zeros(16), text("Ink")])],
      [0x2004, Buffer.concat([word(3), word(2), zeros(12), text("Map"), long(0)])], [0x2004, Buffer.concat([word(3), word(1), zeros(12), text("Group")])],
      [type, Buffer.concat(parts)],
    ];
    const bytes = Buffer.concat([fs.readFileSync(at("art.aseprite")), ...chunks.map(([kind, content]) => Buffer.concat([long(content.length + 6), word(kind), content]))]);
    bytes.writeUInt32LE(bytes.length - 128, 128);
    bytes.writeUInt16LE(chunks.length, 134);
    fs.writeFileSync(at("art.aseprite"), bytes);
    checkBeforeOpening(at("art.aseprite"));
  };
  const nested = property("list", 17, Buffer.concat([long(2), word(0), word(13), text("a"), word(18), long(1), property("b", 16, zeros(16))]));

  it.each<[string, number, Buffer[]]>([
    ["a layer", 0x2004, [zeros(16), text("Ink")]],
    ["a layer of tiles", 0x2004, [word(3), word(2), zeros(12), text("Map"), long(0)]],
    ["a linked cel", 0x2005, [zeros(7), word(1), zeros(7), word(1)]],
    ["two tags", 0x2018, [word(2), zeros(8), zeros(17), text("walk"), zeros(17), text("run")]],
    ["a palette with a name", 0x2019, [long(2), long(0), long(1), zeros(8), word(1), zeros(4), text("red"), word(0), zeros(4)]],
    ["an old palette", 0x4, [word(1), Buffer.from([0, 0]), zeros(768)]],
    ["a note and a color", 0x2020, [long(3), text("note"), zeros(4)]],
    ["properties inside others", 0x2020, [properties(2, property("a", 1, zeros(1)), nested)]],
    ["a slice with a center and a pivot", 0x2022, [long(1), long(3), long(0), text("button"), zeros(44)]],
    ["a tileset", 0x2023, [tileset(3, 4, packed(192))]],
    ["a compressed cel", 0x2005, [zeros(7), word(2), zeros(7), word(2), word(3), packed(24)]],
    ["a cel of tiles", 0x2005, [word(1), zeros(5), word(3), zeros(7), word(2), word(1), word(32), zeros(26), packed(8)]],
    ["a color profile", 0x2007, [word(2), zeros(14), long(3), zeros(3)]],
    ["the name of another file", 0x2008, [long(1), zeros(8), zeros(12), text("tiles.aseprite")]],
    ["more at the end, from a newer editor", 0x2004, [zeros(16), text("Ink"), zeros(16)]],
  ])("accepts %s", (_name, type, parts) => { expect(() => check(type, ...parts)).not.toThrow(); });

  it("refuses an old palette with more colors than the header says", () => {
    const palette = [word(1), Buffer.from([0, 0]), zeros(768)];
    expect(() => check(0x4, ...palette)).not.toThrow();
    const bytes = fs.readFileSync(at("art.aseprite"));
    bytes.writeUInt16LE(2, 32);
    fs.writeFileSync(at("art.aseprite"), bytes);
    expect(() => checkBeforeOpening(at("art.aseprite"))).toThrow(/a color outside the palette/);
  });

  it.each<[string, number, Buffer[], RegExp]>([
    ["a name longer than its layer", 0x2004, [zeros(16), text("Ink", 300)], /does not fit/],
    ["a layer that does not exist", 0x2004, [word(0), word(9), zeros(12), text("Ink")], /a layer of an unknown type/],
    ["a cel that does not exist", 0x2005, [zeros(7), word(7), zeros(20)], /a cel of an unknown type/],
    ["an image larger than its cel", 0x2005, [zeros(16), word(8), word(8), zeros(20)], /does not fit/],
    ["tiles of 8 bits", 0x2005, [word(1), zeros(5), word(3), zeros(7), word(1), word(1), word(8), zeros(26), packed(4)], /tiles of an unknown type/],
    ["fewer tiles than the cel says", 0x2005, [word(1), zeros(5), word(3), zeros(7), word(2), word(2), word(32), zeros(26), packed(8)], /a cut image/],
    ["tiles in a layer of pixels", 0x2005, [zeros(7), word(3), zeros(7), word(1), word(1), word(32), zeros(26), packed(4)], /not of the type of its layer/],
    ["pixels in a layer of tiles", 0x2005, [word(1), zeros(5), word(2), zeros(7), word(1), word(1), packed(4)], /not of the type of its layer/],
    ["a cel in a group", 0x2005, [word(2), zeros(5), word(1), zeros(9)], /outside the layers/],
    ["a cel in no layer", 0x2005, [word(9), zeros(5), word(1), zeros(9)], /outside the layers/],
    ["a color profile that does not exist", 0x2007, [word(3), zeros(14)], /a color profile of an unknown type/],
    ["more files than there are", 0x2008, [long(0xffffff), zeros(8), zeros(12), text("a")], /does not fit/],
    ["another file for something unknown", 0x2008, [long(1), zeros(12), Buffer.from([4]), zeros(7), text("a")], /another file of an unknown type/],
    ["a layer of tiles without its tileset", 0x2004, [word(3), word(2), zeros(12), text("Map"), long(7)], /without its tileset/],
    ["more tiles than the image has", 0x2023, [tileset(0xffffffff, 2, packed(32))], /a cut image/],
    ["tiles without size", 0x2023, [tileset(2, 0, packed(0))], /a cut image/],
    ["a tileset without its image", 0x2023, [tileset(0xffffffff, 2, packed(32), 0)], /without its image/],
    ["an endless palette", 0x2019, [long(0xffffffff), long(0), long(0), zeros(8), zeros(6)], /a color/],
    ["more tags than there are", 0x2018, [word(200), zeros(8), zeros(17), text("walk")], /does not fit/],
    ["more properties than there are", 0x2020, [properties(0xffffffff, property("a", 1, zeros(1)))], /does not fit/],
    ["a property that does not exist", 0x2020, [properties(1, property("a", 77, zeros(8)))], /a property of an unknown type/],
    ["lists without end", 0x2020, [properties(1, property("a", 17, Buffer.concat(Array.from({ length: 40 }, () => Buffer.concat([long(1), word(17)])))))], /unknown type/],
    ["more slice keys than there are", 0x2022, [long(9), long(0), long(0), text("s"), zeros(20)], /does not fit/],
    ["an old palette with too many colors", 0x4, [word(1), Buffer.from([1, 0]), zeros(768)], /a color/],
    ["an old palette with more runs than there are", 0x4, [word(255), Buffer.from([0, 0]), zeros(768)], /does not fit/],
    ["a palette longer than itself", 0x2019, [long(2), long(0), long(2), zeros(8), zeros(18)], /a color/],
    ["a tileset cut", 0x2023, [tileset(2, 2, packed(32)).subarray(0, 45)], /does not fit/],
  ])("refuses %s", (_name, type, parts, reason) => { expect(() => check(type, ...parts)).toThrow(reason); });
});

describe("writing through temporary files", () => {
  const targets = (overwrite: boolean) => ["a.txt", "b.txt"].map((name) => ({ path: at(name), overwrite }));

  it("changes nothing when any of the files fails", async () => {
    fs.writeFileSync(at("a.txt"), "old");
    await expect(writeFilesSafely(targets(true), async ([first]) => { fs.writeFileSync(first, "new"); })).rejects.toMatchObject({ code: "WRITE_INCOMPLETE" });
    await expect(writeFilesSafely(targets(true), async ([first]) => { fs.writeFileSync(first, "new"); throw new Error("timeout"); })).rejects.toThrow("timeout");
    expect(fs.readFileSync(at("a.txt"), "utf8")).toBe("old");
    expect(fs.readdirSync(folder)).toEqual(["a.txt"]);
  });

  it("says which files changed when the last step fails between two of them", async () => {
    for (const name of ["a.txt", "b.txt"]) fs.writeFileSync(at(name), "old");
    const failed = writeFilesSafely(targets(true), async (files) => {
      for (const file of files) fs.writeFileSync(file, "new");
      fs.rmSync(at("b.txt"));
      fs.mkdirSync(at("b.txt"));
    });
    await expect(failed).rejects.toMatchObject({ code: "PARTLY_WRITTEN", message: expect.stringMatching(/Already written: \S+a\.txt\. Not written: \S+b\.txt\./) });
    expect(fs.readFileSync(at("a.txt"), "utf8")).toBe("new");
    expect(fs.readdirSync(folder)).toEqual(["a.txt", "b.txt"]);
  });

  it("removes what a save closed by force left there long ago, and nothing else", async () => {
    const abandoned = ".mcp-0123456789abcdef.tmp.aseprite", recent = ".mcp-fedcba9876543210.tmp.aseprite";
    const others = [".mcp-notes.tmp", ".mcp-0123456789abcdef.aseprite", "art.tmp", `my${abandoned}`];
    for (const name of [abandoned, recent, ...others]) fs.writeFileSync(at(name), "x");
    fs.mkdirSync(at(".mcp-1111111111111111.tmp"));
    const longAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
    for (const name of [abandoned, ".mcp-1111111111111111.tmp", ...others]) fs.utimesSync(at(name), longAgo, longAgo);
    await writeTextSafely({ path: at("a.txt"), overwrite: false }, "text");
    expect(fs.readdirSync(folder).sort()).toEqual(["a.txt", recent, ".mcp-1111111111111111.tmp", ...others].sort());
  });

  it("does not replace a file created by someone else in the meantime", async () => {
    await expect(writeFilesSafely(targets(false), async (files) => {
      for (const file of files) fs.writeFileSync(file, "mine");
      fs.writeFileSync(at("b.txt"), "theirs");
    })).rejects.toMatchObject({ code: "FILE_EXISTS" });
    expect(fs.readdirSync(folder)).toEqual(["b.txt"]);
    expect(fs.readFileSync(at("b.txt"), "utf8")).toBe("theirs");
  });

  it.skipIf(process.platform === "win32")("refuses a target or a folder swapped for a link while writing", async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "safe-write-outside-"));
    try {
      fs.writeFileSync(path.join(outside, "secret.txt"), "private");
      await expect(writeFilesSafely([{ path: at("a.txt"), overwrite: true }], async ([file]) => {
        fs.writeFileSync(file, "mine");
        fs.symlinkSync(path.join(outside, "secret.txt"), at("a.txt"));
      })).rejects.toMatchObject({ code: "TARGET_CHANGED" });
      fs.mkdirSync(at("inner"));
      await expect(writeFilesSafely([{ path: at("inner/a.txt"), overwrite: true }], async () => {
        fs.rmdirSync(at("inner"));
        fs.symlinkSync(outside, at("inner"));
        for (const file of fs.readdirSync(outside)) if (file !== "secret.txt") throw new Error("unexpected");
      })).rejects.toBeDefined();
      expect(fs.readdirSync(outside)).toEqual(["secret.txt"]);
      expect(fs.readFileSync(path.join(outside, "secret.txt"), "utf8")).toBe("private");
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }
  });

  it("writes text with the same guarantees", async () => {
    await writeTextSafely({ path: at("a.txt"), overwrite: false }, "text");
    await expect(writeTextSafely({ path: at("a.txt"), overwrite: false }, "other")).rejects.toMatchObject({ code: "FILE_EXISTS" });
    expect(fs.readFileSync(at("a.txt"), "utf8")).toBe("text");
  });
});
