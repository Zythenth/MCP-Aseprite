// Fails when a package that users install has a known vulnerability that nobody evaluated.
// `npm audit` alone cannot ignore a single advisory.
import { execSync } from "node:child_process";

const EVALUATED = {
  "GHSA-mrhx-c7xc-m3w5": "zod 3: memory while validating oversized collections. Only the MCP client that started this server sends arguments to it. The fix needs zod 4.",
};

let output;
try {
  output = execSync("npm audit --omit=dev --json", { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
} catch (error) {
  // npm exits with an error when it finds something.
  output = error.stdout;
}
const report = JSON.parse(output);
if (!report.vulnerabilities) throw new Error(`npm audit did not answer: ${report.message ?? output}`);

const pending = new Map();
const found = new Set();
for (const { name, via } of Object.values(report.vulnerabilities)) {
  for (const advisory of via) {
    if (typeof advisory !== "object") continue;
    const id = advisory.url.split("/").pop();
    found.add(id);
    if (!EVALUATED[id]) pending.set(id, `${name} ${advisory.range}: ${advisory.title} (${advisory.severity}, ${advisory.url})`);
  }
}
for (const [id, reason] of Object.entries(EVALUATED)) {
  console.log(found.has(id) ? `Evaluated ${id}: ${reason}` : `${id} no longer applies: remove it from scripts/check-audit.mjs.`);
}
for (const line of pending.values()) console.error(line);
if (pending.size > 0) process.exitCode = 1;
