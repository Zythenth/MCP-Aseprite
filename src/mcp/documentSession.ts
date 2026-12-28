/**
 * src/mcp/documentSession.ts
 * Which sprite, and which revision of it, each tool call is for. A tool that changes something
 * works on the sprite of the last answer that this server gave, or on the one named in the
 * call, and the editor refuses it when another sprite is active or when somebody changed it.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { contractOf } from "../bridge/contracts/commands.js";
import type { CommandDispatcher } from "../bridge/dispatcher.js";
import { runOperation } from "../bridge/operations.js";
import type { BridgeDocumentRef } from "../bridge/protocol.js";
import type { BridgeCanvasPayload } from "../image/bridgeCanvas.js";

/** Documents remembered; more than that were surely closed. */
const MAX_REMEMBERED = 100;

/** A sprite as the client knows it. */
interface Seen extends BridgeDocumentRef {
  layerName?: string;
}

export interface Permit {
  authorization?: string;
  intention?: string;
  pass?: string;
}

export interface Painted {
  intervention: object;
  bounds?: { x: number; y: number; width: number; height: number };
  preview?: BridgeCanvasPayload;
}

interface Call {
  document: Seen | null;
  /** A tool that changes something keeps the layer and the frame that the client knows. */
  readonly changes: boolean;
  /** What the client said for painting in steps. */
  readonly permit?: Permit;
  /** What came back from an intervention: the picture of its result, and where it was. */
  painted?: Painted;
  /** Ends when the client gives up on the request. */
  readonly signal?: AbortSignal;
  /** The user was drawing while it ran. */
  userDrawing?: boolean;
}

export class DocumentSession {
  /** The dispatcher that the tools use: it says the document of the call in every command. */
  public readonly dispatcher: CommandDispatcher;
  /** Each document as in the last answer about it. */
  private readonly seen = new Map<string, Seen>();
  private last: string | null = null;
  private turn: Promise<unknown> = Promise.resolve();
  private readonly calls = new AsyncLocalStorage<Call>();

  /** `paintingInterval` is for the commands that the user can see being painted. */
  constructor(dispatcher: CommandDispatcher, paintingInterval: () => number = () => 0) {
    const send: CommandDispatcher["send"] = async <T>(command: string, asked?: Record<string, unknown>, timeoutMs?: number, extras?: Parameters<CommandDispatcher["send"]>[3]): Promise<T> => {
      const call = this.calls.getStore();
      const known = contractOf(command)?.params ?? {};
      const permit = Object.fromEntries(Object.entries(call?.permit ?? {}).filter(([name, value]) => name in known && value !== undefined));
      const intervalMs = known.intervalMs ? paintingInterval() : 0;
      const params = { ...asked, ...permit, ...(intervalMs > 0 ? { intervalMs } : {}) };
      if (!call) return runOperation<T>(dispatcher, command, params ?? {}, timeoutMs, extras);
      const choosesDocument = ["new_sprite", "open_sprite", "select_document"].includes(command);
      let document: BridgeDocumentRef | undefined;
      if (call.document && !choosesDocument && command !== "mark_sprite_saved") {
        const { id, revision, layer, frame } = call.document;
        document = call.changes ? { id, revision, layer, frame } : { id, revision };
      }
      const answer = await runOperation<any>(dispatcher, command, params ?? {}, timeoutMs, { ...extras, document }, { signal: call.signal });
      if (!answer || typeof answer !== "object" || Array.isArray(answer)) return answer;
      const { active, ...result } = answer as { documentId?: string | null; revision?: number; active?: { layer: string; layerName: string; frame: number; moved: boolean; userDrawing?: boolean } };
      if (active?.userDrawing) call.userDrawing = true;
      if (answer.intervention) call.painted = { intervention: answer.intervention, bounds: answer.bounds, preview: answer.preview };
      const { documentId, revision } = result;
      if (documentId === null) call.document = null;
      else if (documentId !== undefined && (choosesDocument || !call.document || call.document.id === documentId)) {
        const known = !choosesDocument && call.changes && !active?.moved ? call.document : null;
        call.document = known?.layer !== undefined
          ? { ...known, revision } : { id: documentId, revision, layer: active?.layer, layerName: active?.layerName, frame: active?.frame };
      }
      return result as T;
    };
    this.dispatcher = new Proxy(dispatcher, {
      get(target, property) {
        if (property === "send") return send;
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  /** The document that a tool is for, or null when nothing was read yet. */
  public target(documentId?: string, expectedRevision?: number): BridgeDocumentRef | null {
    const id = documentId ?? this.last;
    if (id === null) return null;
    const seen = this.seen.get(id);
    const revision = expectedRevision ?? seen?.revision;
    return revision === undefined ? null : { ...seen, id, revision };
  }

  /** The sprite that the running tool is about, once it read or changed something. */
  public get documentOfCall(): string | null {
    return this.calls.getStore()?.document?.id ?? null;
  }

  public get lastDocumentId(): string | null {
    return this.last;
  }

  /** Runs a tool. `document` is null for tools that only read: they are about the active sprite. */
  public async run<T>(document: BridgeDocumentRef | null, action: () => Promise<T>, signal?: AbortSignal, permit?: Permit): Promise<{ result: T; document: BridgeDocumentRef | null; userDrawing?: boolean; painted?: Painted }> {
    const call: Call = { document, changes: document !== null, signal, permit };
    const result = await this.calls.run(call, action);
    return { result, document: call.document, userDrawing: call.userDrawing, painted: call.painted };
  }

  /**
   * Called with what an answer is about, once the client is going to get it. Answers with the
   * active layer and frame when they are not the ones that the client knew.
   */
  public remember(document: BridgeDocumentRef): { activeLayer?: string; activeFrame?: number } | null {
    const { id, revision, layer, layerName, frame } = document as Seen;
    if (revision === undefined) return null;
    const known = this.seen.get(id);
    this.last = id;
    // Answers may come out of order.
    if (known?.revision !== undefined && known.revision > revision) return null;
    this.seen.delete(id);
    this.seen.set(id, document);
    if (this.seen.size > MAX_REMEMBERED) this.seen.delete(this.seen.keys().next().value!);
    return known && (known.layer !== layer || known.frame !== frame) ? { activeLayer: layerName, activeFrame: frame } : null;
  }

  /** Runs one at a time the tools that change something: each one is for what the one before it left. */
  public inTurn<T>(action: () => Promise<T>): Promise<T> {
    const turn = this.turn.then(action);
    this.turn = turn.catch(() => undefined);
    return turn;
  }
}
