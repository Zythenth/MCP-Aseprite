// src/mock/mockClient.ts
import WebSocket from "ws";
import { MockAsepriteEngine } from "./mockEngine.js";
import {
  BRIDGE_PROTOCOL_VERSION,
  type BridgeHelloAckMessage,
  type BridgeHelloData,
  type BridgeRequestMessage,
  type BridgeResponseMessage,
} from "../bridge/protocol.js";
import { ConnectionHandshake } from "../bridge/handshake.js";
import { ensureBridgeToken } from "../bridge/token.js";
import { logger } from "../logger.js";

export interface MockClientOptions {
  host?: string;
  port?: number;
  autoReconnect?: boolean;
  token?: string;
}

export class MockClient {
  /** What became of the changes asked for, as the bridge remembers it. */
  private readonly operations = new Map<string, { client: string; status: "done" | "failed" | "cancelled"; result?: unknown; error?: BridgeResponseMessage["error"] }>();
  private readonly startedAt = Math.floor(Date.now() / 1000);
  private engine: MockAsepriteEngine;
  private ws: WebSocket | null = null;
  private host: string;
  private port: number;
  private autoReconnect: boolean;
  private token?: string;
  private shouldRun = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isConnectedState = false;
  private reported: { documentId: string | null; revision: number; frame: number; layer: string } | null = null;
  private readonly sessionId: string;

  constructor(engine: MockAsepriteEngine, options: MockClientOptions = {}) {
    this.engine = engine;
    this.host = options.host ?? "127.0.0.1";
    this.port = options.port ?? 32123;
    this.autoReconnect = options.autoReconnect ?? false;
    this.token = options.token;
    this.sessionId = engine.sessionId;
  }

  public isConnected(): boolean {
    return this.isConnectedState && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public async connect(): Promise<void> {
    this.shouldRun = true;
    const url = `ws://${this.host}:${this.port}`;

    return new Promise((resolve, reject) => {
      let resolved = false;
      const handshakeTimer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          this.ws?.terminate();
          reject(new Error(`Timed out waiting for bridge hello acknowledgement from ${this.host}:${this.port}`));
        }
      }, 6000);

      const resolveOnce = () => {
        if (resolved) return;
        resolved = true;
        clearTimeout(handshakeTimer);
        resolve();
      };

      const rejectOnce = (error: Error) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(handshakeTimer);
        reject(error);
      };

      try {
        this.ws = new WebSocket(url);
      } catch (err) {
        rejectOnce(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      const handshake = new ConnectionHandshake("bridge", this.port, this.token ?? ensureBridgeToken());
      let authenticating = false;
      this.ws.on("open", () => this.ws?.send(JSON.stringify(handshake.hello())));

      this.ws.on("message", (raw: WebSocket.RawData) => {
        if (!this.isConnectedState && !authenticating) {
          const identity: BridgeHelloData = {
            bridgeProtocolVersion: BRIDGE_PROTOCOL_VERSION,
            asepriteVersion: "mock",
            simulated: true,
            apiVersion: 0,
            sessionId: this.sessionId,
            revision: this.engine.hasActiveSprite ? this.engine.revision : 0,
            capabilities: {
              mock: true,
              animationBatch: true,
              changeJournal: true,
              animationGif: true,
              animationInspection: true,
              referenceImageDecode: true,
              timelineEditing: true,
            },
          };
          try {
            this.ws?.send(JSON.stringify(handshake.answer(JSON.parse(raw.toString()), identity)));
            authenticating = true;
          } catch (error) {
            rejectOnce(error as Error);
            this.ws?.close(1008, "Untrusted daemon");
          }
          return;
        }
        if (!this.isConnectedState) {
          try {
            const acknowledgement = JSON.parse(raw.toString()) as BridgeHelloAckMessage;
            if (
              acknowledgement.event === "hello_ack" &&
              acknowledgement.data?.bridgeProtocolVersion === BRIDGE_PROTOCOL_VERSION &&
              acknowledgement.data?.sessionId === this.sessionId
            ) {
              this.isConnectedState = true;
              this.reported = null;
              this.report();
              logger.info(`[MockClient] Authenticated with ${this.host}:${this.port}`);
              resolveOnce();
              return;
            }
          } catch {
            // The server will close the connection if the handshake is invalid.
          }
          rejectOnce(new Error("Bridge returned an invalid hello acknowledgement"));
          this.ws?.close(1002, "Invalid hello acknowledgement");
          return;
        }
        this.handleRawMessage(raw);
      });

      this.ws.on("close", (code, reason) => {
        this.isConnectedState = false;
        this.ws = null;
        const reasonStr = reason ? reason.toString() : "";
        logger.debug(`[MockClient] Disconnected (code: ${code}, reason: ${reasonStr})`);

        if (!resolved) {
          rejectOnce(new Error(`Failed to connect to ${this.host}:${this.port}: connection closed with code ${code}`));
        }

        if (this.shouldRun && this.autoReconnect) {
          this.reconnectTimer = setTimeout(() => {
            if (this.shouldRun) {
              this.connect().catch((e) => logger.debug(`[MockClient] Reconnect attempt failed: ${e.message}`));
            }
          }, 500);
        }
      });

      this.ws.on("error", (err) => {
        logger.debug(`[MockClient] Socket error: ${err.message}`);
        rejectOnce(err);
      });
    });
  }

  public async disconnect(): Promise<void> {
    this.shouldRun = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws) {
      return new Promise((resolve) => {
        if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
          this.ws = null;
          this.isConnectedState = false;
          return resolve();
        }
        this.ws.once("close", () => {
          this.ws = null;
          this.isConnectedState = false;
          resolve();
        });
        this.ws.close();
      });
    }
  }

  /** Tells the server what changed in the active sprite, as the bridge does. */
  public report(): void {
    const { documentId, revision, openDocuments: _open, connected: _connected, hasActiveSprite, ...sprite } = this.engine.getStatus();
    const now = { documentId, revision, frame: sprite.activeFrame, layer: sprite.activeLayer };
    const known = this.reported;
    const event = known?.documentId !== documentId ? "sprite_switched" : known.revision !== revision ? "revision_changed"
      : known.frame !== now.frame ? "frame_changed" : known.layer !== now.layer ? "layer_changed" : null;
    if (!event || !this.isConnected()) return;
    this.reported = now;
    this.ws!.send(JSON.stringify({ event, data: { documentId, revision, sessionId: this.sessionId, activeSprite: hasActiveSprite ? sprite : null, openDocuments: documentId === null ? [] : [documentId] } }));
  }

  private handleRawMessage(raw: WebSocket.RawData): void {
    let msg: BridgeRequestMessage;
    try {
      msg = JSON.parse(raw.toString());
    } catch (e: any) {
      logger.error(`[MockClient] Received invalid JSON message: ${e.message}`);
      return;
    }

    const { event, data } = msg as { event?: string; data?: { client: string } };
    if (event === "client_left") {
      this.engine.clientLeft(data!.client);
      return;
    }
    if (!msg.id || !msg.command) {
      logger.warn("[MockClient] Received envelope missing id or command", msg);
      return;
    }

    let response: BridgeResponseMessage;
    const { operation, client = "daemon" } = msg;
    const known = this.operations.get(operation ?? String(msg.params?.operation));
    if (msg.command === "get_operation" || msg.command === "cancel_operation") {
      const mine = known?.client === client ? known : undefined;
      if (msg.command === "cancel_operation" && !mine) this.operations.set(String(msg.params.operation), { client, status: "cancelled" });
      const { client: _client, ...told } = mine ?? { client, status: msg.command === "get_operation" ? "unknown" as const : "cancelled" as const };
      const result = msg.command === "get_operation" ? { ...told, startedAt: this.startedAt } : { status: told.status };
      this.ws?.send(JSON.stringify({ id: msg.id, success: true, result: { success: true, ...result, documentId: this.engine.getStatus().documentId, revision: this.engine.getStatus().revision } }));
      return;
    }
    if (operation && known) {
      const error = known.error ?? { code: "CANCELLED", message: "Nothing was done: the request was cancelled." };
      this.ws?.send(JSON.stringify(known.status === "done" ? { id: msg.id, success: true, result: known.result } : { id: msg.id, success: false, error }));
      return;
    }
    try {
      this.engine.requireDocument(msg.command, msg.params ?? {}, msg.document, msg.client);
      const result = this.engine.runFor(msg.command, msg.params ?? {}, msg.document);
      response = {
        id: msg.id,
        success: true,
        result,
      };
    } catch (err: any) {
      response = {
        id: msg.id,
        success: false,
        error: {
          code: err.code ?? "MOCK_EXECUTION_ERROR",
          message: err.message ?? String(err),
        },
      };
    }

    if (operation) this.operations.set(operation, { client, status: response.success ? "done" : "failed", result: response.result, error: response.error });
    this.report();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(response));
    }
  }
}
