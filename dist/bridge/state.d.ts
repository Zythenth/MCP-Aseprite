/**
 * src/bridge/state.ts
 * Connection state tracker, and what the editor last told about the active sprite. The bridge
 * alone counts revisions; this only repeats its numbers.
 */
import { EventEmitter } from "node:events";
import type { BuildInfo } from "./build.js";
import { type ActiveSpriteMetadata, type BridgeEventData, type BridgeHelloData, type BridgeStatusResult, type ConnectionIssue, type ExtensionInfo } from "./protocol.js";
export type { ActiveSpriteMetadata };
export declare class BridgeState extends EventEmitter {
    private _connected;
    private _clientAddress;
    private _connectedAt;
    private _documentId;
    private _revision;
    private _openDocuments;
    private _activeSprite;
    private _bridgeProtocolVersion;
    private _asepriteVersion;
    private _apiVersion;
    private _sessionId;
    private _previousSessionId;
    private _capabilities;
    private _resyncRequired;
    private _gap;
    private _connectionIssue;
    private _extension;
    private _simulated;
    private _daemon;
    isConnected(): boolean;
    getClientAddress(): string | null;
    getConnectedAt(): Date | null;
    /** Identifier of the active sprite, or null when none is active. */
    getDocumentId(): string | null;
    /** Identifiers of every open sprite. */
    getOpenDocuments(): readonly string[];
    /** Revision of the active sprite. */
    getRevision(): number;
    getActiveSprite(): ActiveSpriteMetadata | null;
    getSessionId(): string | null;
    getCapabilities(): Record<string, boolean>;
    getConnectionIssue(): ConnectionIssue | null;
    setConnectionIssue(issue: ConnectionIssue | null): void;
    /** The program in the middle, when this state is of an MCP server that joined one. */
    setDaemon(daemon: BuildInfo | null): void;
    getDaemon(): BuildInfo | null;
    getExtension(): ExtensionInfo | null;
    isSimulated(): boolean;
    isCompatible(): boolean;
    handleHello(data: BridgeHelloData): {
        resyncRequired: boolean;
    };
    setConnected(connected: boolean, clientAddress?: string): void;
    /** The active sprite and its revision, as the bridge tells them. */
    setDocument(documentId: string | null, revision: number, sprite?: ActiveSpriteMetadata | null, open?: readonly string[]): void;
    markSynchronized(sessionId: string, revision: number): boolean;
    applyStatus(status: BridgeStatusResult, clientAddress?: string): void;
    handleBridgeEvent(eventName: string, data: BridgeEventData): void;
    getStatus(): BridgeStatusResult;
}
export { BridgeState as ConnectionStateTracker };
//# sourceMappingURL=state.d.ts.map