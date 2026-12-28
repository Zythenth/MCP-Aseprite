/**
 * src/bridge/state.ts
 * Connection state tracker, and what the editor last told about the active sprite. The bridge
 * alone counts revisions; this only repeats its numbers.
 */
import { EventEmitter } from "node:events";
import { logger } from "../logger.js";
import { isBridgeProtocolCompatible, } from "./protocol.js";
export class BridgeState extends EventEmitter {
    _connected = false;
    _clientAddress = null;
    _connectedAt = null;
    _documentId = null;
    _revision = 0;
    _openDocuments = [];
    _activeSprite = null;
    _bridgeProtocolVersion = null;
    _asepriteVersion = null;
    _apiVersion = null;
    _sessionId = null;
    _previousSessionId = null;
    _capabilities = {};
    _resyncRequired = true;
    _gap = true;
    _connectionIssue = null;
    _extension = null;
    _simulated = false;
    _daemon = null;
    isConnected() {
        return this._connected;
    }
    getClientAddress() {
        return this._clientAddress;
    }
    getConnectedAt() {
        return this._connectedAt;
    }
    /** Identifier of the active sprite, or null when none is active. */
    getDocumentId() {
        return this._documentId;
    }
    /** Identifiers of every open sprite. */
    getOpenDocuments() {
        return this._openDocuments;
    }
    /** Revision of the active sprite. */
    getRevision() {
        return this._revision;
    }
    getActiveSprite() {
        return this._activeSprite ? { ...this._activeSprite } : null;
    }
    getSessionId() {
        return this._sessionId;
    }
    getCapabilities() {
        return { ...this._capabilities };
    }
    getConnectionIssue() {
        return this._connectionIssue;
    }
    setConnectionIssue(issue) {
        if (this._connectionIssue?.message === issue?.message)
            return;
        this._connectionIssue = issue;
        this.emit("connection_issue", { issue });
    }
    /** The program in the middle, when this state is of an MCP server that joined one. */
    setDaemon(daemon) {
        this._daemon = daemon;
    }
    getDaemon() {
        return this._daemon;
    }
    getExtension() {
        return this._extension;
    }
    isSimulated() {
        return this._simulated;
    }
    isCompatible() {
        return isBridgeProtocolCompatible(this._bridgeProtocolVersion);
    }
    handleHello(data) {
        const previousSession = this._sessionId;
        const reconnecting = previousSession !== null;
        const sessionChanged = reconnecting && previousSession !== data.sessionId;
        if (sessionChanged)
            this._previousSessionId = previousSession;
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
    setConnected(connected, clientAddress) {
        if (this._connected === connected)
            return;
        this._connected = connected;
        if (connected) {
            this.setConnectionIssue(null);
            this._clientAddress = clientAddress || null;
            this._connectedAt = new Date();
            logger.info(`BridgeState: Connected to client at ${this._clientAddress}`);
        }
        else {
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
    setDocument(documentId, revision, sprite = this._activeSprite, open) {
        const switched = documentId !== this._documentId;
        const moved = switched || revision !== this._revision;
        this._documentId = documentId;
        this._revision = revision;
        this._activeSprite = documentId === null ? null : sprite;
        this._openDocuments = open ?? (documentId === null || this._openDocuments.includes(documentId) ? this._openDocuments : [...this._openDocuments, documentId]);
        this.emit("document");
        if (switched)
            this.emit("sprite_change", this._activeSprite);
        if (moved)
            this.emit("revision_change", { documentId, revision });
    }
    markSynchronized(sessionId, revision) {
        if (sessionId !== this._sessionId || revision !== this._revision)
            return false;
        this._resyncRequired = false;
        this._gap = false;
        this.emit("sync_change", { sessionId, revision, resyncRequired: false, gap: false });
        return true;
    }
    applyStatus(status, clientAddress) {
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
        this.setDocument(status.hasActiveSprite ? status.documentId : null, status.revision, status.hasActiveSprite ? { filename, width, height, colorMode, layersCount, framesCount, activeLayer, activeFrame } : null, status.openDocuments?.map((document) => document.documentId));
    }
    handleBridgeEvent(eventName, data) {
        if (data?.documentId === undefined || typeof data.revision !== "number")
            return;
        this.setDocument(data.documentId, data.revision, data.activeSprite ?? null, data.openDocuments);
        if (eventName === "frame_changed" || eventName === "layer_changed")
            this.emit("selection_change", this._activeSprite);
    }
    getStatus() {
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
//# sourceMappingURL=state.js.map