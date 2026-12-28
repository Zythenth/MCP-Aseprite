import { execFileSync } from "node:child_process";
import fs from "node:fs";

const isRoot = process.getuid?.() === 0;

function privileged(command: string, args: string[]): void {
  if (isRoot) execFileSync(command, args, { stdio: "ignore" });
  else execFileSync("sudo", ["-n", command, ...args], { stdio: "ignore" });
}

/** True when this machine lets the tests mount small filesystems. */
export const canMount = ((): boolean => {
  if (process.platform !== "linux") return false;
  const directory = fs.mkdtempSync("/tmp/ase-mount-");
  try {
    privileged("mount", ["-t", "tmpfs", "-o", "size=64k", "tmpfs", directory]);
    privileged("umount", [directory]);
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
})();

/** A directory inside `parent` with a fixed capacity, used to run out of space for real. */
export function mountSmallDisk(directory: string, sizeKb: number): () => void {
  fs.mkdirSync(directory, { recursive: true });
  privileged("mount", ["-t", "tmpfs", "-o", `size=${sizeKb}k,mode=0777`, "tmpfs", directory]);
  return () => privileged("umount", ["-l", directory]);
}

/** Turns a mounted directory read-only, so that nobody (root included) can write to it. */
export function remountReadOnly(directory: string): void {
  privileged("mount", ["-o", "remount,ro", directory]);
}
