import { contractOf, type FieldMap } from "./commands.js";

/**
 * The only color format of the bridge and of every tool. It is published in the tool
 * schemas, where a regular expression has no flags.
 */
export const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isInteger = (value: unknown): boolean => Number.isSafeInteger(value);
const hasIntegers = (value: unknown, names: string[]): boolean =>
  isObject(value) && names.every((name) => isInteger(value[name]));

function matches(type: string, value: unknown): boolean {
  if (type.startsWith("enum:")) return typeof value === "string" && type.slice(5).split(",").includes(value);
  switch (type) {
    case "int": return isInteger(value);
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "string": case "path:read": case "path:write": return typeof value === "string";
    case "color": return typeof value === "string" && HEX_COLOR.test(value);
    case "bool": return typeof value === "boolean";
    case "array": return Array.isArray(value);
    case "object": return isObject(value);
    case "rect": return hasIntegers(value, ["x", "y", "width", "height"]);
    case "point": return hasIntegers(value, ["x", "y"]);
    case "any": return true;
    default: throw new Error(`Unknown contract type '${type}'.`);
  }
}

/** Closest known name, when the typed one is a likely slip. */
export function closestName(name: string, known: readonly string[]): string | undefined {
  const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const wanted = plain(name);
  const same = known.find((item) => plain(item) === wanted);
  if (same) return same;
  let best: { name: string; distance: number } | undefined;
  for (const item of known) {
    const distance = editDistance(wanted, plain(item));
    if (!best || distance < best.distance) best = { name: item, distance };
  }
  if (best && best.distance <= Math.max(1, Math.floor(wanted.length / 3))) return best.name;
  const contains = (whole: string, part: string) => part.length >= 3 && whole.includes(part);
  return known.find((item) => contains(plain(item), wanted) || contains(wanted, plain(item)));
}

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    for (let column = 1; column <= right.length; column++) {
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[right.length];
}

function checkFields(fields: FieldMap, values: Record<string, unknown>): string[] {
  const problems: string[] = [];
  const known = Object.keys(fields);
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const declared = fields[name];
    if (!declared) {
      const suggestion = closestName(name, known);
      problems.push(`unknown field '${name}'${suggestion ? `; did you mean '${suggestion}'?` : ""}`);
      continue;
    }
    const type = declared.replace(/!$/, "");
    const nullable = type.endsWith("|null");
    if (value === null ? !nullable : !matches(type.replace(/\|null$/, ""), value)) {
      problems.push(`field '${name}' must be ${type}`);
    }
  }
  for (const [name, declared] of Object.entries(fields)) {
    if (declared.endsWith("!") && values[name] === undefined) problems.push(`missing field '${name}'`);
  }
  return problems;
}

/** Problems found in the parameters of a known command. Unknown commands are left to the bridge. */
export function checkCommandParams(command: string, params: Record<string, unknown>): string[] {
  const contract = contractOf(command);
  return contract ? checkFields(contract.params, params) : [];
}

/** Problems found in the result of a known command. */
export function checkCommandResult(command: string, result: unknown): string[] {
  const contract = contractOf(command);
  if (!contract) return [];
  return isObject(result) ? checkFields(contract.result, result) : ["result must be an object"];
}
