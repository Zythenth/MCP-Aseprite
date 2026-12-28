import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { isIPv6 } from "node:net";
import { WebSocket } from "ws";
import { MAX_BRIDGE_PAYLOAD_BYTES, READ_ONLY } from "../config.js";
import { logger } from "../logger.js";
import {
  SHARED_BRIDGE_PROTOCOL_VERSION,
  isBridgeProtocolCompatible,
  type AsepriteStatusResult,
  type BridgePeerAckMessage,
  type BridgeHelloRejectedMessage,
  type BridgePeerData,
  type BridgePeerStateMessage,
  type ConnectionIssue,
} from "./protocol.js";
import { parseBuild, type BuildInfo } from "./build.js";
import { ConnectionHandshake } from "./handshake.js";
import { ensureBridgeToken } from "./token.js";
import { ownAccessRules, type AccessRules } from "./accessRules.js";
import type { CommandDispatcher } from "./dispatcher.js";
import type { BridgeState } from "./state.js";

export interface SharedBridgeClientOptions {
  /** Who comes back with the same one is the same conversation, and keeps the undo of what it did. */
  clientId?: string;
  host: string;
  port: number;
  /** Replaces the token of the current user, for tests. */
  token?: string;
  handshakeTimeoutMs?: number;
  /** Rules that the daemon must enforce on this connection. By default, the configured ones. */
  access?: AccessRules;
}

/** Why a connection to the daemon failed. The other side is not trusted, so its own words are never repeated here. */
export class ConnectionProblem extends Error implements ConnectionIssue {
  constructor(public readonly code: string, message: string) {
    super(message);
  }
}

export function newClientId(): string {
  return `mcp-${process.pid}-${randomUUID()}`;
}

function isStatusResult(value: unknown): value is AsepriteStatusResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const status = value as Record<string, unknown>;
  return (
    typeof status.connected === "boolean" &&
    typeof status.hasActiveSprite === "boolean" &&
    typeof status.filename === "string" &&
    typeof status.width === "number" &&
    typeof status.height === "number" &&
    typeof status.colorMode === "string" &&
    (status.documentId === null || typeof status.documentId === "string") &&
    typeof status.layersCount === "number" &&
    typeof status.framesCount === "number" &&
    typeof status.activeLayer === "string" &&
    typeof status.activeFrame === "number" &&
    Number.isSafeInteger(status.revision) &&
    (status.revision as number) >= 0
  );
}

export class SharedBridgeClient extends EventEmitter {
  private socket: WebSocket | null = null;
  private closing = false;
  private daemon: BuildInfo | null = null;
  private readonly clientId: string;
  private readonly dispatcher: CommandDispatcher;
  private readonly state: BridgeState;
  private readonly host: string;
  private readonly port: number;
  private readonly token?: string;
  private readonly handshakeTimeoutMs: number;
  private readonly access?: AccessRules;

  constructor(
    dispatcher: CommandDispatcher,
    state: BridgeState,
    options: SharedBridgeClientOptions
  ) {
    super();
    this.dispatcher = dispatcher;
    this.state = state;
    this.host = options.host;
    this.port = options.port;
    this.token = options.token;
    this.access = options.access;
    this.clientId = options.clientId ?? newClientId();
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 5_000;
  }

  public async connect(): Promise<void> {
    if (this.socket?.readyState === WebSocket.OPEN) return;

    this.closing = false;
    const access = this.access ?? ownAccessRules(READ_ONLY);
    const handshake = new ConnectionHandshake("client", this.port, this.token ?? ensureBridgeToken());
    const socket = new WebSocket(`ws://${isIPv6(this.host) ? `[${this.host}]` : this.host}:${this.port}`, {
      maxPayload: MAX_BRIDGE_PAYLOAD_BYTES,
    });
    this.socket = socket;

    await new Promise<void>((resolve, reject) => {
      let authenticating = false;
      let acknowledged = false;
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(handshakeTimer);
        if (error) reject(error);
        else resolve();
      };
      const handshakeTimer = setTimeout(() => {
        socket.close(1008, "Shared bridge handshake timeout");
        finish(new ConnectionProblem("PORT_IN_USE", `The program on port ${this.port} accepts connections and does not answer. ${this.otherPort()}`));
      }, this.handshakeTimeoutMs);

      socket.on("open", () => socket.send(JSON.stringify(handshake.hello())));

      socket.on("message", (data: WebSocket.RawData, isBinary: boolean) => {
        if (isBinary) {
          socket.close(1003, "Shared bridge messages must be text JSON");
          return;
        }

        const raw = data.toString("utf-8");
        let message: unknown;
        try {
          message = JSON.parse(raw);
        } catch {
          socket.close(1002, "Invalid shared bridge JSON");
          return;
        }

        if (!acknowledged) {
          const rejection = message as Partial<BridgeHelloRejectedMessage> | null;
          if (rejection?.event === "hello_rejected") {
            finish(this.explainRejection(rejection.data?.code));
            return;
          }
          if (!authenticating) {
            const identity: BridgePeerData = {
              sharedBridgeProtocolVersion: SHARED_BRIDGE_PROTOCOL_VERSION,
              clientId: this.clientId,
              access,
            };
            try {
              socket.send(JSON.stringify(handshake.answer(message, identity)));
              authenticating = true;
            } catch (error) {
              finish(new ConnectionProblem("TOKEN_DIFFERS", `${(error as Error).message} Check that ASEPRITE_BRIDGE_TOKEN is the same everywhere or not set at all. If it is another program, choose another port with ASEPRITE_PORT.`));
              socket.close(1008, "Untrusted daemon");
            }
            return;
          }
          const ack = message as Partial<BridgePeerAckMessage> | null;
          if (
            ack?.event !== "peer_ack" ||
            !ack.data ||
            !isBridgeProtocolCompatible(ack.data.bridgeProtocolVersion) ||
            ack.data.sharedBridgeProtocolVersion !== SHARED_BRIDGE_PROTOCOL_VERSION ||
            !isStatusResult(ack.data.status)
          ) {
            socket.close(1002, "Invalid shared bridge acknowledgement");
            finish(this.explainRejection("INCOMPATIBLE_PROTOCOL"));
            return;
          }

          acknowledged = true;
          this.daemon = parseBuild(ack.data.daemon) ?? null;
          this.applyOwnerStatus(ack.data.status);
          finish();
          return;
        }

        const stateMessage = message as Partial<BridgePeerStateMessage> | null;
        if (stateMessage?.event === "peer_state") {
          if (!stateMessage.data || !isStatusResult(stateMessage.data.status)) {
            socket.close(1002, "Invalid shared bridge state update");
            return;
          }
          this.applyOwnerStatus(stateMessage.data.status);
          return;
        }

        this.dispatcher.handleIncomingMessage(raw);
      });

      socket.on("close", (code, reason) => {
        const reasonText = reason.toString("utf-8") || "connection closed";
        this.deactivate(`Shared bridge owner disconnected (${code}: ${reasonText})`);
        if (!acknowledged) {
          // Daemons before the current handshake refuse it with this text only.
          finish(this.explainRejection(/^Incompatible bridge protocol/.test(reasonText) ? "INCOMPATIBLE_PROTOCOL" : undefined));
        }
        if (!this.closing) this.emit("disconnect", { code, reason: reasonText });
      });

      socket.on("error", (error) => {
        logger.debug(`Shared bridge peer socket error: ${error.message}`);
        const refused = (error as NodeJS.ErrnoException).code === "ECONNREFUSED" || error.message.includes("ECONNREFUSED");
        // An address that cannot be used, or an answer that is not of a WebSocket server.
        if (!acknowledged) finish(refused ? error : new ConnectionProblem("PORT_IN_USE", `What is on ${this.host}:${this.port} is not the aseprite-mcp daemon. ${this.otherPort()}`));
      });
    });
  }

  private otherPort(): string {
    return "Close that program, or choose another port with ASEPRITE_PORT for Aseprite and for the MCP client.";
  }

  private explainRejection(code: string | undefined): ConnectionProblem {
    const problem = (name: string, message: string) => new ConnectionProblem(name, message);
    switch (code) {
      case "INCOMPATIBLE_PROTOCOL":
        return problem("DAEMON_INCOMPATIBLE", `The aseprite-mcp daemon running on port ${this.port} is from another version. Close Aseprite, end that Node.js process and try again.`);
      case "AUTHENTICATION_FAILED":
        return problem("TOKEN_DIFFERS", `The daemon on port ${this.port} uses another access token. Check that ASEPRITE_BRIDGE_TOKEN is the same everywhere or not set at all.`);
      case "TOKEN_UNAVAILABLE":
        return problem("TOKEN_UNAVAILABLE", `The daemon on port ${this.port} cannot read the access token. Create a new one with: npm run setup:token -- --rotate`);
      case "BRIDGE_BUSY":
        return problem("TOO_MANY_CLIENTS", `The daemon on port ${this.port} has no room for another client. Close conversations that are not used any more.`);
      default:
        return problem("PORT_IN_USE", `The program on port ${this.port} closed the connection before the handshake ended. ${this.otherPort()}`);
    }
  }

  private applyOwnerStatus(status: AsepriteStatusResult): void {
    const socket = this.socket;
    if (status.connected && socket?.readyState === WebSocket.OPEN) {
      this.dispatcher.setActiveSocket(socket);
      this.state.applyStatus(status, `shared:${this.host}:${this.port}`);
      return;
    }

    if (this.dispatcher.isConnected()) {
      this.dispatcher.clearActiveSocket("Shared bridge owner reports that Aseprite is disconnected");
    }
    this.state.applyStatus(status);
  }

  private deactivate(reason: string): void {
    // The socket may be closed by now, and the commands that were sent through it still wait.
    this.dispatcher.clearActiveSocket(reason);
    this.state.setConnected(false);
    this.socket = null;
  }

  /** Which code the daemon runs, or null when it is from before daemons told it. */
  public getDaemon(): BuildInfo | null {
    return this.daemon;
  }

  /** Asks the daemon to end, after the commands that are running, so that another one can take its place. */
  public retireDaemon(): void {
    this.socket?.send(JSON.stringify({ event: "retire" }));
  }

  public isConnected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  public async close(): Promise<void> {
    this.closing = true;
    const socket = this.socket;
    if (!socket || socket.readyState === WebSocket.CLOSED) {
      this.deactivate("Shared bridge peer stopped");
      return;
    }

    await new Promise<void>((resolve) => {
      socket.once("close", () => resolve());
      socket.close(1000, "Shared bridge peer stopped");
    });
  }
}
