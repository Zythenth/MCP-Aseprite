/**
 * src/bridge/state.ts
 * Connection state tracker, and what the editor last told about the active sprite. The bridge
 * alone counts revisions; this only repeats its numbers.
 */

import { EventEmitter } from "node:events";
import { logger } from "../logger.js";
import type { BuildInfo } from "./build.js";
import {
  type ActiveSpriteMetadata,
  type BridgeEventData,
  type BridgeHelloData,
  type BridgeStatusResult,
  type ConnectionIssue,
  type ExtensionInfo,
  isBridgeProtocolCompatible,
} from "./protocol.js";

export type { ActiveSpriteMetadata };

export class BridgeState extends EventEmitter {
  private _connected: boolean = false;
  private _clientAddress: string | null = null;
  private _connectedAt: Date | null = null;
  private _documentId: string | null = null;
  private _revision: number = 0;
  private _openDocuments: readonly string[] = [];
  private _activeSprite: ActiveSpriteMetadata | null = null;
  private _bridgeProtocolVersion: string | null = null;
  private _asepriteVersion: string | null = null;
  private _apiVersion: number | null = null;
  private _sessionId: string | null = null;
  private _previousSessionId: string | null = null;
  private _capabilities: Record<string, boolean> = {};
  private _resyncRequired: boolean = true;
  private _gap: boolean = true;
  private _connectionIssue: ConnectionIssue | null = null;
  private _extension: ExtensionInfo | null = null;
  private _simulated = false;
  private _daemon: BuildInfo | null = null;

  public isConnected(): boolean {
    return this._connected;
  }

  public getClientAddress(): string | null {
    return this._clientAddress;
  }

  public getConnectedAt(): Date | null {
    return this._connectedAt;
  }

  /** Identifier of the active sprite, or null when none is active. */
  public getDocumentId(): string | null {
    return this._documentId;
  }

  /** Identifiers of every open sprite. */
  public getOpenDocuments(): readonly string[] {
    return this._openDocuments;
  }

  /** Revision of the active sprite. */
  public getRevision(): number {
    return this._revision;
  }

  public getActiveSprite(): ActiveSpriteMetadata | null {
    return this._activeSprite ? { ...this._activeSprite } : null;
  }

  public getSessionId(): string | null {
    return this._sessionId;
  }

  public getCapabilities(): Record<string, boolean> {
    return { ...this._capabilities };
  }

  public getConnectionIssue(): ConnectionIssue | null {
    return this._connectionIssue;
  }

  public setConnectionIssue(issue: ConnectionIssue | null): void {
    if (this._connectionIssue?.message === issue?.message) return;

    this._connectionIssue = issue;
    this.emit("connection_issue", { issue });
  }

  /** The program in the middle, when this state is of an MCP server that joined one. */
  public setDaemon(daemon: BuildInfo | null): void {
    this._daemon = daemon;
  }

  public getDaemon(): BuildInfo | null {
    return this._daemon;
  }

  public getExtension(): ExtensionInfo | null {
    return this._extension;
  }

  public isSimulated(): boolean {
    return this._simulated;
  }

  public isCompatible(): boolean {
    return isBridgeProtocolCompatible(this._bridgeProtocolVersion);
  }

  public handleHello(data: BridgeHelloData): { resyncRequired: boolean } {
    const previousSession = this._sessionId;
    const reconnecting = previousSession !== null;
    const sessionChanged = reconnecting && previousSession !== data.sessionId;

    if (sessionChanged) this._previousSessionId = previousSession;
    this._sessionId = data.sessionId;
    this._bridgeProtocolVersion = data.bridgeProtocolVersion;
    this._asepriteVersion = data.asepriteVersion;
    this._apiVersion = data.apiVersion;
    this._capabilities = { ...data.capabilities };
    this._extension = data.extension ?? null;
    this._simulated = data.simulated === true;
    this._revision = data.revision;
    this._resyncRequired = reconnecting;
    this._gap = sessionChanged;

    this.emit("hello", {
      ...data,
      previousSessionId: this._previousSessionId,
      resyncRequired: this._resyncRequired,
      gap: this._gap,
    });
    return { resyncRequired: this._resyncRequired };
  }

  public setConnected(connected: boolean, clientAddress?: string): void {
    if (this._connected === connected) return;

    this._connected = connected;
    if (connected) {
      this.setConnectionIssue(null);
      this._clientAddress = clientAddress || null;
      this._connectedAt = new Date();
      logger.info(`BridgeState: Connected to client at ${this._clientAddress}`);
    } else {
      this._clientAddress = null;
      this._connectedAt = null;
      this._activeSprite = null;
      this._documentId = null;
      this._openDocuments = [];
      this._resyncRequired = this._sessionId !== null;
      logger.info("BridgeState: Disconnected from client");
    }

    this.emit("connection_change", { connected, clientAddress: this._clientAddress });
  }

  /** The active sprite and its revision, as the bridge tells them. */
  public setDocument(documentId: string | null, revision: number, sprite: ActiveSpriteMetadata | null = this._activeSprite, open?: readonly string[]): void {
    const switched = documentId !== this._documentId;
    const moved = switched || revision !== this._revision;
    this._documentId = documentId;
    this._revision = revision;
    this._activeSprite = documentId === null ? null : sprite;
    this._openDocuments = open ?? (documentId === null || this._openDocuments.includes(documentId) ? this._openDocuments : [...this._openDocuments, documentId]);
    this.emit("document");
    if (switched) this.emit("sprite_change", this._activeSprite);
    if (moved) this.emit("revision_change", { documentId, revision });
  }

  public markSynchronized(sessionId: string, revision: number): boolean {
    if (sessionId !== this._sessionId || revision !== this._revision) return false;
    this._resyncRequired = false;
    this._gap = false;
    this.emit("sync_change", { sessionId, revision, resyncRequired: false, gap: false });
    return true;
  }

  public applyStatus(status: BridgeStatusResult, clientAddress?: string): void {
    const wasConnected = this._connected;
    const previousSessionId = this._sessionId;
    const reportedSessionId = status.sessionId === undefined ? previousSessionId : status.sessionId;
    const sessionChanged = reportedSessionId !== null && reportedSessionId !== previousSessionId;

    this._connected = status.connected;
    this._clientAddress = status.connected ? clientAddress || this._clientAddress : null;
    this._connectedAt = status.connected ? this._connectedAt || new Date() : null;
    this._bridgeProtocolVersion = status.bridgeProtocolVersion === undefined ? this._bridgeProtocolVersion : status.bridgeProtocolVersion;
    this._asepriteVersion = status.asepriteVersion === undefined ? this._asepriteVersion : status.asepriteVersion;
    this._apiVersion = status.apiVersion === undefined ? this._apiVersion : status.apiVersion;
    this._sessionId = reportedSessionId;
    this._previousSessionId = status.previousSessionId ?? (sessionChanged ? previousSessionId : this._previousSessionId);
    this._capabilities = status.capabilities === undefined ? this._capabilities : { ...status.capabilities };
    this._extension = status.extension === undefined ? this._extension : status.extension;
    this._simulated = status.simulated ?? this._simulated;
    this._resyncRequired = status.sync?.resyncRequired ?? !status.connected;
    this._gap = status.sync?.gap ?? !status.connected;
    this.setConnectionIssue(status.connected ? null : status.connectionIssue ?? null);
    if (wasConnected !== status.connected) {
      this.emit("connection_change", {
        connected: status.connected,
        clientAddress: this._clientAddress,
      });
    }
    if (sessionChanged && this._sessionId) {
      this.emit("hello", {
        bridgeProtocolVersion: this._bridgeProtocolVersion,
        asepriteVersion: this._asepriteVersion,
        apiVersion: this._apiVersion,
        sessionId: this._sessionId,
        revision: this._revision,
        capabilities: { ...this._capabilities },
        previousSessionId: this._previousSessionId,
        resyncRequired: this._resyncRequired,
        gap: this._gap,
      });
    }
    const { filename, width, height, colorMode, layersCount, framesCount, activeLayer, activeFrame } = status;
    this.setDocument(
      status.hasActiveSprite ? status.documentId : null,
      status.revision,
      status.hasActiveSprite ? { filename, width, height, colorMode, layersCount, framesCount, activeLayer, activeFrame } : null,
      status.openDocuments?.map((document) => document.documentId)
    );
  }

  public handleBridgeEvent(eventName: string, data: BridgeEventData): void {
    if (data?.documentId === undefined || typeof data.revision !== "number") return;
    this.setDocument(data.documentId, data.revision, data.activeSprite ?? null, data.openDocuments);
    if (eventName === "frame_changed" || eventName === "layer_changed") this.emit("selection_change", this._activeSprite);
  }

  public getStatus(): BridgeStatusResult {
    return {
      connected: this._connected,
      documentId: this._documentId,
      openDocuments: this._openDocuments.map((documentId) => ({ documentId, isActive: documentId === this._documentId })),
      hasActiveSprite: this._activeSprite !== null,
      filename: this._activeSprite?.filename || "",
      width: this._activeSprite?.width || 0,
      height: this._activeSprite?.height || 0,
      colorMode: this._activeSprite?.colorMode || "",
      layersCount: this._activeSprite?.layersCount || 0,
      framesCount: this._activeSprite?.framesCount || 0,
      activeLayer: this._activeSprite?.activeLayer || "",
      activeFrame: this._activeSprite?.activeFrame || 1,
      revision: this._revision,
      bridgeProtocolVersion: this._bridgeProtocolVersion,
      asepriteVersion: this._asepriteVersion,
      apiVersion: this._apiVersion,
      sessionId: this._sessionId,
      previousSessionId: this._previousSessionId,
      compatible: this.isCompatible(),
      capabilities: { ...this._capabilities },
      connectionIssue: this._connectionIssue,
      extension: this._extension,
      simulated: this._simulated,
      sync: {
        revision: this._revision,
        sessionId: this._sessionId,
        previousSessionId: this._previousSessionId,
        resyncRequired: !this._connected || this._resyncRequired,
        gap: this._gap,
      },
    };
  }
}

export { BridgeState as ConnectionStateTracker };
