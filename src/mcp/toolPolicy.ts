import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BridgeDocumentRef } from "../bridge/protocol.js";
import { contractOf } from "../bridge/contracts/commands.js";
import { LIVE_PAINTING_STAGES } from "./livePaintingState.js";
import type { Toolset } from "../config.js";
import type { DocumentSession } from "./documentSession.js";
import type { DocumentWork } from "./documentWork.js";
import type { LessonsInUse } from "./lessonsInUse.js";
import { Questions, showPainted, type PaintedPart } from "./paintingResult.js";
import { toolParameters } from "./parameters.js";
import { isAboutNoSprite, isReadOnlyTool, toolClass, toolHints, toolNeedsDocument } from "./toolClasses.js";

export interface ToolRegistrationPolicy {
  readOnly: boolean;
  toolsets: ReadonlySet<Toolset>;
}

function failure(code: string | undefined, error: unknown, details?: unknown): any {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ success: false, code, error: error instanceof Error ? error.message : String(error), details }) }],
    isError: true,
  };
}

/** Adds fields to the JSON text of a result, where the client already looks. */
function withFields(result: any, document: BridgeDocumentRef | null, warnings: string[], active: object | null = null): any {
  if ((!document && !active && warnings.length === 0) || !Array.isArray(result?.content)) return result;
  const about = document ? { documentId: document.id, revision: document.revision, ...active } : { ...active };
  const content = [...result.content];
  for (let index = content.length - 1; index >= 0; index--) {
    if (content[index].type !== "text") continue;
    try {
      const data = JSON.parse(content[index].text);
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const all = [...(data.warnings ?? []), ...warnings];
        content[index] = { ...content[index], text: JSON.stringify({ ...data, ...about, ...(all.length > 0 ? { warnings: all } : {}) }) };
        return { ...result, content };
      }
    } catch { /* Not JSON: the fields go in a text of their own. */ }
  }
  return { ...result, content: [...content, { type: "text" as const, text: JSON.stringify({ ...about, ...(warnings.length > 0 ? { warnings } : {}) }) }] };
}

/** The picture that the next decision is made from goes with every intervention. */
function withPainting(result: any, painted: PaintedPart, ask: Parameters<typeof showPainted>[1]): any {
  if (result?.isError || !Array.isArray(result?.content)) return result;
  const { images, about } = showPainted(painted, ask);
  const others = result.content.filter((item: any) => item.type !== "image");
  return withFields({ ...result, content: [...images, ...others] }, null, [], about);
}

/** The MCP library closes the connection of a client that gets more than 10 MB in one answer. */
const MAX_ANSWER_BYTES = 8 * 1024 * 1024;

function withinAnswer(result: any, changed: boolean): any {
  if (!Array.isArray(result?.content)) return result;
  const size = result.content.reduce((total: number, item: any) => total + (item.data?.length ?? 0) + (item.text?.length ?? 0), 0);
  if (size < MAX_ANSWER_BYTES / 2 || Buffer.byteLength(JSON.stringify(result)) <= MAX_ANSWER_BYTES) return result;
  const problem = "The answer is too large for one message. Ask for a region, or for fewer frames or pixels.";
  return changed && !result.isError
    ? { content: [{ type: "text" as const, text: JSON.stringify({ success: true, warnings: [`The change was made. ${problem}`] }) }] }
    : failure("RESPONSE_TOO_LARGE", problem);
}

/** Every tool that changes a sprite takes them. Without them it is for the sprite of the last answer. */
const DOCUMENT_PARAMETERS = {
  documentId: z.string().max(64).optional().describe("Default: the sprite of the last answer"),
  expectedRevision: z.number().int().positive().optional().describe("Default: the last revision you read or left"),
};

const intention = z.string().max(500).optional();
/** Painting in steps is imposed by the bridge, and these are what it asks for. */
const PERMIT_PARAMETERS = {
  authorization: z.string().max(64).optional().describe("From the last observe_painting, for one call"),
  intention: intention.describe("What this is for, in the drawing"),
};
const WHY_PARAMETERS = { intention: intention.describe("Why this changes the art that is there") };

function permitParameters(name: string): z.ZodRawShape {
  if (name === "paint_intervention") return { ...PERMIT_PARAMETERS, pass: z.enum(LIVE_PAINTING_STAGES).optional() };
  if (toolClass(name) === "paint" || toolClass(name) === "fill") return PERMIT_PARAMETERS;
  const { access, params } = contractOf(name) ?? {};
  // A new cel is painting when it comes with a color.
  if (access !== "structure" || !params?.intention) return {};
  return params.authorization ? PERMIT_PARAMETERS : WHY_PARAMETERS;
}

/** The agent decided that the next intervention corrects a part of the drawing. */
const saysToCorrect = (name: string, args: Record<string, any>): boolean =>
  name === "observe_painting" ? args.decision === "correct" : name === "review_artwork" && Boolean(args.answers?.some(({ verdict }: { verdict: string }) => verdict === "fix"));

/**
 * The single place where tools are registered. Every tool needs a class, a description of itself
 * and of each parameter, and gets hints for the client, a strict
 * schema, the former parameter names, the read-only filter, the live painting guard and the
 * sprite it is for.
 */
export function createPolicyToolRegistrar(server: McpServer, { readOnly, offers = () => true }: { readOnly: boolean; offers?: (name: string) => boolean }, work: DocumentWork, documents: DocumentSession, lessons?: LessonsInUse): McpServer {
  const questions = new Questions((document, image, pass) => lessons?.next(document, image, pass) ?? null);
  const register = (name: string, ...rest: any[]): unknown => {
    const changesWork = !isReadOnlyTool(name);
    if ((readOnly && changesWork) || !offers(name)) return undefined;
    const handler = rest.pop() as (args: any, extra: any) => Promise<any>;
    const description = typeof rest[0] === "string" ? rest.shift() as string : undefined;
    if (!description) throw new Error(`Tool '${name}' has no description.`);
    const needsDocument = toolNeedsDocument(name);
    const ownDocument = rest[0]?.documentId?.isOptional() === true;
    const { schema, check } = toolParameters({ ...(rest[0] ?? {}), ...(needsDocument ? DOCUMENT_PARAMETERS : {}), ...permitParameters(name) });
    // Only what can be seen in the art belongs to a stage. Saving, exporting and selecting do not.
    const guarded = changesWork && !["control", "document", "file", "context"].includes(toolClass(name)) && !isAboutNoSprite(name) ? work.livePainting : undefined;
    // The SDK gets the schema to publish it, and leaves the arguments to the check below.
    const published = schema.strict();
    published._zod.run = (input) => input;
    const answer = async (input: any, extra: any): Promise<any> => {
      const { args: checked, warnings, problems } = await check(input);
      if (problems.length > 0) return failure("INVALID_PARAMS", `Invalid parameters for '${name}': ${problems.join("; ")}`, { problems });
      try {
        // It may have waited for its turn for longer than the client did.
        if (extra?.signal?.aborted) return failure("CANCELLED", "Nothing was done: the request was cancelled.");
        guarded?.beforeSpriteMutation(name);
      } catch (error) {
        return failure(undefined, error);
      }
      const { authorization, intention, pass, ...rest } = checked as Record<string, any>;
      const permit = Object.keys(permitParameters(name)).length > 0 ? { authorization, intention, pass } : undefined;
      let args: Record<string, unknown> = permit ? rest : checked;
      let target: BridgeDocumentRef | null = null;
      if (needsDocument) {
        const { documentId, expectedRevision, ...others } = args as { documentId?: string; expectedRevision?: number };
        args = others;
        target = documents.target(documentId, expectedRevision);
        if (!target) return failure("DOCUMENT_REQUIRED", `Nothing was done: read the active sprite first, for example with aseprite_status or get_canvas, so that '${name}' is for the sprite you saw.`);
      }
      if (ownDocument && args.documentId === undefined) args = { ...args, documentId: documents.lastDocumentId ?? undefined };
      const previous = documents.lastDocumentId;
      const { result: answered, document, userDrawing, painted } = await documents.run(target, () => handler(args, extra), extra?.signal, permit);
      const result = withinAnswer(painted && permit ? withPainting(answered, painted, (image, bounds) => questions.next(document?.id ?? "", image, bounds, permit.pass)) : answered, changesWork);
      if (!result?.isError) guarded?.recordSpriteMutation(name);
      if (!result?.isError && document && saysToCorrect(name, args)) questions.correctsNext(document.id, name === "review_artwork");
      work.save();
      if (result?.isError) return withFields(result, null, warnings);
      if (document && previous !== null && document.id !== previous && toolClass(name) === "read") {
        warnings.push("Another sprite is active now, not the one of your last answer. The next changes will be for this one.");
      }
      if (userDrawing) warnings.push("The user is in the middle of a stroke or of moving pixels in Aseprite. What is being moved may be missing here: read it again when they finish.");
      const active = document && documents.remember(document);
      if (active && toolClass(name) === "read" && document.id === previous) {
        warnings.push(`The user is on another layer or frame now: '${active.activeLayer}', frame ${active.activeFrame}. The next changes that name no layer or frame go there.`);
      }
      return withFields(result, document, warnings, active);
    };
    return server.registerTool(name, { description, inputSchema: published as any, annotations: toolHints(name) },
      (input: any, extra: any) => needsDocument ? documents.inTurn(() => answer(input, extra)) : answer(input, extra));
  };
  return new Proxy(server, {
    get(target, property) {
      if (property === "tool") return register;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
