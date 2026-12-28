/**
 * src/mcp/documentSession.ts
 * Which sprite, and which revision of it, each tool call is for. A tool that changes something
 * works on the sprite of the last answer that this server gave, or on the one named in the
 * call, and the editor refuses it when another sprite is active or when somebody changed it.
 */
import type { CommandDispatcher } from "../bridge/dispatcher.js";
import type { BridgeDocumentRef } from "../bridge/protocol.js";
import type { BridgeCanvasPayload } from "../image/bridgeCanvas.js";
export interface Permit {
    authorization?: string;
    intention?: string;
    pass?: string;
}
export interface Painted {
    intervention: object;
    bounds?: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    preview?: BridgeCanvasPayload;
}
export declare class DocumentSession {
    /** The dispatcher that the tools use: it says the document of the call in every command. */
    readonly dispatcher: CommandDispatcher;
    /** Each document as in the last answer about it. */
    private readonly seen;
    private last;
    private turn;
    private readonly calls;
    /** `paintingInterval` is for the commands that the user can see being painted. */
    constructor(dispatcher: CommandDispatcher, paintingInterval?: () => number);
    /** The document that a tool is for, or null when nothing was read yet. */
    target(documentId?: string, expectedRevision?: number): BridgeDocumentRef | null;
    /** The sprite that the running tool is about, once it read or changed something. */
    get documentOfCall(): string | null;
    get lastDocumentId(): string | null;
    /** Runs a tool. `document` is null for tools that only read: they are about the active sprite. */
    run<T>(document: BridgeDocumentRef | null, action: () => Promise<T>, signal?: AbortSignal, permit?: Permit): Promise<{
        result: T;
        document: BridgeDocumentRef | null;
        userDrawing?: boolean;
        painted?: Painted;
    }>;
    /**
     * Called with what an answer is about, once the client is going to get it. Answers with the
     * active layer and frame when they are not the ones that the client knew.
     */
    remember(document: BridgeDocumentRef): {
        activeLayer?: string;
        activeFrame?: number;
    } | null;
    /** Runs one at a time the tools that change something: each one is for what the one before it left. */
    inTurn<T>(action: () => Promise<T>): Promise<T>;
}
//# sourceMappingURL=documentSession.d.ts.map