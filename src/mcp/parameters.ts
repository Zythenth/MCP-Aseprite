import { z } from "zod";
import { MAX_FRAME_DURATION_MS } from "../bridge/contracts/commands.js";
import { PARAMETER_TEXT } from "./parameterText.js";
import { HEX_COLOR, closestName } from "../bridge/contracts/validate.js";
import { issueText, plainIssues, type Issue } from "../schemaIssues.js";

export const hexColor = (): z.ZodString =>
  z.string().regex(HEX_COLOR, "Use a hex color: #RGB, #RGBA, #RRGGBB or #RRGGBBAA, for example #FF8800FF");

/** Every tool that takes a layer takes any of these. */
export const layerName = (role = "Layer") => z.string().min(1).max(256).describe(`${role}: its name, or its layerId`);
export const layerIndex = (role = "Layer") => z.number().int().min(1).describe(`${role} by its layerIndex, which counts from 1 at the bottom`);

export const frameEvent = () => z.object({
  frameNumber: z.number().int().positive().describe("Frame where it happens"), name: z.string().min(1).max(128), payload: z.string().max(1024).optional(),
}).strict();

export const frameDuration = (description = "Frame duration in milliseconds") => z.number().int().min(1).max(MAX_FRAME_DURATION_MS).describe(description);

/** One name for each concept. The older ones are still accepted, with a warning. */
const FORMER_NAMES: Record<string, readonly string[]> = {
  frameNumber: ["frameIndex", "frame"],
  layerName: ["name", "layer"],
  pixels: ["points"],
  tagName: ["tag"],
};

const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The description of a parameter may be outside or inside of what makes it optional. */
function described(name: string, field: any): any {
  for (let level = field; level; level = level.def?.innerType) if (level.description || level.def?.type === "literal") return field;
  const known = Object.hasOwn(PARAMETER_TEXT, name) ? PARAMETER_TEXT[name] : undefined;
  // What has to be given has no default to tell about.
  const text = field.isOptional() ? known : known?.replace(/\s*Default: [^.]*\.?$/, "");
  if (!text) throw new Error(`The parameter '${name}' has no description. Give it one in its tool or in src/mcp/parameterText.ts.`);
  return field.describe(text);
}

/** Rebuilds a schema so that every object in it refuses names it does not know. */
function strict(schema: any): any {
  const definition = schema?.def;
  if (!definition) return schema;
  // With its parent, the new one keeps the description. A default is made again at each reading, and has to stay so:
  // copied as a value, every call would share the same list.
  const rebuild = (changes: object) => schema.clone(Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(definition), ...Object.getOwnPropertyDescriptors(changes) }), { parent: true });
  if (definition.innerType) return rebuild({ innerType: strict(definition.innerType) });
  switch (definition.type) {
    case "object": return rebuild({ shape: Object.fromEntries(Object.entries(schema.shape).map(([name, field]) => [name, described(name, strict(field))])), catchall: z.never() });
    case "array": return rebuild({ element: strict(definition.element) });
    case "pipe": return rebuild({ in: strict(definition.in), out: strict(definition.out) });
    case "union": return rebuild({ options: definition.options.map(strict) });
    default: return schema;
  }
}

/** Of the kinds of operation that a list takes, the one that the input names. */
function optionOf(definition: any, input: any): any {
  return definition.options.find((option: any) => option.shape[definition.discriminator].def.values.includes(input?.[definition.discriminator]));
}

/** Moves former names to the current ones, at the top level and inside lists of operations. */
function renameFormer(schema: any, input: unknown, warnings: Set<string>, problems: string[]): unknown {
  const definition = schema?.def;
  if (!definition || input === null || typeof input !== "object") return input;
  if (definition.innerType) return renameFormer(definition.innerType, input, warnings, problems);
  if (Array.isArray(input)) {
    // Long lists hold plain points, which have no former names.
    const item = definition.type === "array" ? definition.element : undefined;
    return item && input.length <= 1024 ? input.map((entry) => renameFormer(item, entry, warnings, problems)) : input;
  }
  if (definition.discriminator) {
    const option = optionOf(definition, input);
    return option ? renameFormer(option, input, warnings, problems) : input;
  }
  if (definition.type !== "object") return input;
  const shape = schema.shape as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(input)) {
    const current = Object.hasOwn(shape, name) ? name
      : Object.keys(shape).find((known) => plain(known) === plain(name) || FORMER_NAMES[known]?.some((former) => plain(former) === plain(name))) ?? name;
    if (current !== name) {
      if (Object.hasOwn(input, current)) problems.push(`'${name}' and '${current}' are the same parameter; send only '${current}'`);
      else warnings.add(`'${name}' was read as '${current}'; use '${current}'`);
    }
    output[current] = Object.hasOwn(shape, current) ? renameFormer(shape[current], value, warnings, problems) : value;
  }
  return output;
}

function describeIssue(issue: Issue, schema: any, input: unknown): string {
  const where = issue.path.join(".");
  if (issue.code !== "unrecognized_keys") return where ? `${where}: ${issueText(issue)}` : issueText(issue);
  let known: string[] = [];
  let level = schema;
  let value: any = input;
  for (const step of [...issue.path, undefined]) {
    while (level?.def.innerType) level = level.def.innerType;
    if (level?.def.discriminator) level = optionOf(level.def, value);
    if (step === undefined) known = Object.keys(level?.shape ?? {});
    else level = typeof step === "number" ? level?.def.element : level?.shape?.[step as string];
    if (step !== undefined) value = value?.[step];
  }
  return issue.keys.map((key) => {
    const near = closestName(key, known);
    return `unknown parameter '${where ? `${where}.` : ""}${key}'${near ? `; did you mean '${near}'?` : known.length > 0 ? `; this accepts ${known.join(", ")}` : "; this accepts none"}`;
  }).join("; ");
}

export interface CheckedInput {
  args: Record<string, unknown>;
  warnings: string[];
  problems: string[];
}

/** The strict schema of a tool, and the check that its arguments go through. */
export function toolParameters(shape: z.ZodRawShape): { schema: z.ZodObject<z.ZodRawShape>; check: (input: unknown) => Promise<CheckedInput> } {
  const schema = strict(z.object(shape)) as z.ZodObject<z.ZodRawShape>;
  return {
    schema,
    check: async (input) => {
      const warnings = new Set<string>();
      const problems: string[] = [];
      const renamed = renameFormer(schema, input ?? {}, warnings, problems);
      const result = await schema.safeParseAsync(renamed);
      if (!result.success) {
        const unknown = (issue: Issue) => issue.code === "unrecognized_keys" ? 0 : 1;
        const issues = plainIssues(result.error.issues).sort((left, right) => unknown(left) - unknown(right));
        problems.push(...issues.slice(0, 5).map((issue) => describeIssue(issue, schema, renamed)));
        if (issues.length > 5) problems.push(`and ${issues.length - 5} more`);
      }
      return { args: result.success ? result.data : {}, warnings: [...warnings], problems };
    },
  };
}
