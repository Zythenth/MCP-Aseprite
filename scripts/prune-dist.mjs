// Removes from dist/ what was compiled from files that no longer exist in src/, and the simulated editor, which is only for tests.
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMPILED = /\.(?:js|js\.map|d\.ts|d\.ts\.map)$/;

for (const entry of readdirSync(path.join(root, "dist"), { recursive: true })) {
  if (!COMPILED.test(entry) || !entry.startsWith("mock") && existsSync(path.join(root, "src", entry.replace(COMPILED, ".ts")))) continue;
  rmSync(path.join(root, "dist", entry));
  process.stdout.write(`removed dist/${entry}\n`);
}
