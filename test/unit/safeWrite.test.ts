import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
    expect(() => checked(whole.subarray(0, whole.length - 5))).toThrow(/was not opened.*Ask the user/);
    const unknown = Buffer.concat([whole.subarray(0, 144), Buffer.from("060000000130", "hex"), whole.subarray(144)]);
    unknown.writeUInt32LE(22, 128);
    unknown.writeUInt16LE(1, 134);
    expect(() => checked(unknown)).toThrow(/unknown type \(0x3001\)/);
    fs.writeFileSync(at("photo.png"), "left to the editor");
    expect(() => checkBeforeOpening(at("photo.png"))).not.toThrow();
  });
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
