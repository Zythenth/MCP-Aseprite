// Copies src/bridge/contracts/commands.ts (compiled) into the Lua bridge, so that the
// bridge checks names, parameters and access classes by itself. Run after `npm run build`.
// With --check it only reports whether the bridge is up to date.
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bridgePath = path.join(root, "lua", "aseprite-bridge.lua");
const BEGIN = "-- BEGIN GENERATED CONTRACT (npm run generate:contract; do not edit by hand)";
const END = "-- END GENERATED CONTRACT";

const { COMMAND_CONTRACTS, SHEET_LIMITS, isReadOnlyCommand, needsDocument } = await import(pathToFileURL(path.join(root, "dist/bridge/contracts/commands.js")));

const { version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));

const lines = Object.entries(COMMAND_CONTRACTS).map(([name, contract]) => {
  const params = Object.entries(contract.params).map(([field, type]) => `${field} = ${JSON.stringify(type)}`);
  return `  ${name} = { access = "${contract.access}", ${isReadOnlyCommand(name, contract.params) ? "readOnly = true, " : ""}${needsDocument(name, contract.params) ? "needsDocument = true, " : ""}params = { ${params.join(", ")}${params.length ? " " : ""}} },`;
});
const makeBlock = (build) => [BEGIN, `local BRIDGE_VERSION, BRIDGE_BUILD = "${version}", "${build}"`, "local COMMAND_CONTRACT = {", ...lines, "}",
  `COMMAND_CONTRACT.export_sprite_sheet.limits = { ${Object.entries(SHEET_LIMITS).map(([name, value]) => `${name} = ${value}`).join(", ")} }`, END].join("\n");

const source = await readFile(bridgePath, "utf8");
const start = source.indexOf(BEGIN);
const end = source.indexOf(END);
if (start < 0 || end < 0) throw new Error("The Lua bridge does not contain the generated contract markers.");
const withBuild = (build) => source.slice(0, start) + makeBlock(build) + source.slice(end + END.length);
// Identifies this exact bridge, so that aseprite_status can tell when Aseprite runs another one.
const updated = withBuild(createHash("sha256").update(withBuild("")).digest("hex").slice(0, 12));

if (process.argv.includes("--check")) {
  if (updated !== source) {
    process.stderr.write("lua/aseprite-bridge.lua is out of date with src/bridge/contracts/commands.ts. Run: npm run generate:contract\n");
    process.exitCode = 1;
  }
} else if (updated !== source) {
  await writeFile(bridgePath, updated);
  process.stdout.write(`${bridgePath}\n`);
}
