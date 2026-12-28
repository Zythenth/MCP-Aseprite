/**
 * src/bridge/protocol.ts
 * Wire protocol interfaces, envelopes, error codes, and payload contracts
 * for communication between Node.js MCP Server and Aseprite Bridge (Lua / Mock).
 */

export const DEFAULT_BRIDGE_PORT = 32123;
export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
export const BRIDGE_PROTOCOL_VERSION = "2.0.0";
export const SHARED_BRIDGE_PROTOCOL_VERSION = "2.0.0";

export function isBridgeProtocolCompatible(version: unknown): version is string {
  if (typeof version !== "string") return false;
  const candidate = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  const current = /^(\d+)\.(\d+)\.(\d+)$/.exec(BRIDGE_PROTOCOL_VERSION);
  return candidate !== null && current !== null && candidate[1] === current[1];
}

export enum BridgeErrorCode {
  NO_ACTIVE_SPRITE = "NO_ACTIVE_SPRITE",
  INVALID_PARAMS = "INVALID_PARAMS",
  OUT_OF_BOUNDS = "OUT_OF_BOUNDS",
  LOCKED_LAYER = "LOCKED_LAYER",
  INVALID_LAYER = "INVALID_LAYER",
  INVALID_FRAME = "INVALID_FRAME",
  EXECUTION_ERROR = "EXECUTION_ERROR",
  TIMEOUT = "TIMEOUT",
  DISCONNECTED = "DISCONNECTED",
  UNKNOWN_COMMAND = "UNKNOWN_COMMAND",
  DOCUMENT_REQUIRED = "DOCUMENT_REQUIRED",
  DOCUMENT_NOT_ACTIVE = "DOCUMENT_NOT_ACTIVE",
  DOCUMENT_CLOSED = "DOCUMENT_CLOSED",
  REVISION_CHANGED = "REVISION_CHANGED",
  DOCUMENT_RESERVED = "DOCUMENT_RESERVED",
  EDITOR_WAITING = "EDITOR_WAITING",
  USER_DRAWING = "USER_DRAWING",
  /** Painting in steps: there is no authorization, or it does not count any more. */
  OBSERVE_FIRST = "OBSERVE_FIRST",
  /** The result of the last intervention was not evaluated yet. */
  EVALUATION_REQUIRED = "EVALUATION_REQUIRED",
  INTENTION_REQUIRED = "INTENTION_REQUIRED",
  INTERVENTION_TOO_LARGE = "INTERVENTION_TOO_LARGE",
  /** It paints whole frames at once. */
  NOT_IN_STEPS = "NOT_IN_STEPS",
  /** Another painting is being shown to the user. */
  PAINTING = "PAINTING",
  /** The user, or the client, stopped it. */
  PAINTING_STOPPED = "PAINTING_STOPPED",
  /** It was sent, and no answer says yet whether it was done. */
  OPERATION_UNKNOWN = "OPERATION_UNKNOWN",
  CANCELLED = "CANCELLED",
  IMAGE_TOO_LARGE = "IMAGE_TOO_LARGE",
  RESPONSE_TOO_LARGE = "RESPONSE_TOO_LARGE",
  NO_SELECTION = "NO_SELECTION",
  NOTHING_TO_UNDO = "NOTHING_TO_UNDO",
  NOTHING_TO_REDO = "NOTHING_TO_REDO",
  STEP_OF_OTHERS = "STEP_OF_OTHERS",
  STEP_FORGOTTEN = "STEP_FORGOTTEN",
  AMBIGUOUS_LAYER = "AMBIGUOUS_LAYER",
  READ_ONLY = "READ_ONLY",
  PATH_NOT_ALLOWED = "PATH_NOT_ALLOWED",
  CONFIRMATION_REQUIRED = "CONFIRMATION_REQUIRED",
  CANNOT_DELETE_LAST_LAYER = "CANNOT_DELETE_LAST_LAYER",
  CANNOT_DELETE_LAST_FRAME = "CANNOT_DELETE_LAST_FRAME",
}

/** A sprite and the revision of it that a command was written for. */
export interface BridgeDocumentRef {
  id: string;
  revision?: number;
  /** Layer and frame for a command that does not name them. The active ones when absent. */
  layer?: string;
  frame?: number;
}

export interface BridgeRequestMessage {
  id: string; // e.g. "req_1694432000000_1_a1b2c"
  command: string; // e.g. "aseprite_status", "set_pixels", "get_canvas"
  params: Record<string, unknown>;
  timeoutMs?: number;
  /** Added by the daemon, never by a client: the bridge checks the same rules again. */
  access?: { readOnly: boolean; folders: string[] };
  /** Who asks. Added by the daemon, never by a client. */
  client?: string;
  /** Commands that change something are refused without it. See needsDocument. */
  document?: BridgeDocumentRef;
  /** The same change is never made twice with the same one, and get_operation tells what became of it. */
  operation?: string;
}

export interface BridgeResponseError {
  code: string;
  message: string;
  details?: unknown;
}

export interface BridgeResponseMessage<T = unknown> {
  id: string;
  success: boolean;
  result?: T;
  error?: BridgeResponseError;
}

export type BridgeEventType =
  | "revision_changed"
  | "sprite_switched"
  | "frame_changed"
  | "layer_changed";

/** What the editor tells about the active sprite. */
export interface ActiveSpriteMetadata {
  filename: string;
  width: number;
  height: number;
  colorMode: string;
  layersCount: number;
  framesCount: number;
  activeLayer: string;
  activeLayerId?: string;
  activeFrame: number;
}

/** Every event tells the whole situation; its name only says what is new. */
export interface BridgeEventData {
  documentId?: string | null;
  revision?: number;
  sessionId?: string;
  fromUndo?: boolean;
  activeSprite?: ActiveSpriteMetadata | null;
  /** Identifiers of every open sprite. */
  openDocuments?: string[];
  [key: string]: unknown;
}

/** "bridge" is the Aseprite extension, which runs commands; "client" is an MCP server, which sends them. */
export type BridgeRole = "bridge" | "client";

export interface BridgeHelloMessage {
  event: "hello";
  data: {
    bridgeProtocolVersion: string;
    role: BridgeRole;
    nonce: string;
  };
}

export interface BridgeChallengeMessage {
  event: "challenge";
  data: {
    bridgeProtocolVersion: string;
    nonce: string;
    proof: string;
  };
}

export interface BridgeAuthenticateMessage<T extends object> {
  event: "authenticate";
  data: T & { proof: string };
}

/** What an authenticated extension says about itself. */
export interface BridgeHelloData {
  bridgeProtocolVersion: string;
  asepriteVersion: string;
  apiVersion: number;
  sessionId: string;
  revision: number;
  capabilities: Record<string, boolean>;
  extension?: ExtensionInfo;
  /** Not the editor: an imitation of it, for tests. */
  simulated?: boolean;
}

export interface ExtensionInfo {
  version: string;
  build: string;
  /** "extension" when the editor starts it, "script" when the user runs it from File > Scripts. */
  installedAs: "extension" | "script";
}

/** What an authenticated MCP server says about itself. */
export interface BridgePeerData {
  sharedBridgeProtocolVersion: string;
  clientId: string;
  /** The rules that this server follows. Without them it may not touch files. */
  access?: { readOnly: boolean; folders: string[] };
}

export interface BridgeHelloAckMessage {
  event: "hello_ack";
  data: {
    bridgeProtocolVersion: string;
    sessionId: string;
    resyncRequired: boolean;
  };
}

export interface BridgeHelloRejectedMessage {
  event: "hello_rejected";
  data: {
    code: "BRIDGE_BUSY" | "INCOMPATIBLE_PROTOCOL" | "AUTHENTICATION_FAILED" | "TOKEN_UNAVAILABLE" | "INVALID_HANDSHAKE";
    retryAfterMs: number;
  };
}

export interface BridgePeerAckMessage {
  event: "peer_ack";
  data: {
    bridgeProtocolVersion: string;
    sharedBridgeProtocolVersion: string;
    /** Absent in daemons from before it existed. */
    daemon?: { version: string; build: string };
    status: BridgeStatusResult;
  };
}

export interface BridgePeerStateMessage {
  event: "peer_state";
  data: {
    status: BridgeStatusResult;
  };
}

export interface BridgeEventMessage {
  event: BridgeEventType | string;
  data?: BridgeEventData;
  params?: BridgeEventData; // Compatibility alias
}

export type BridgeRequest = BridgeRequestMessage;
export type BridgeResponse<T = unknown> = BridgeResponseMessage<T>;
export type BridgeEvent = BridgeEventMessage;

export type IncomingBridgeMessage = BridgeResponseMessage | BridgeEventMessage;

export function isBridgeResponseMessage(msg: unknown): msg is BridgeResponseMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    "id" in msg &&
    typeof (msg as any).id === "string" &&
    "success" in msg &&
    typeof (msg as any).success === "boolean"
  );
}

function isDocumentRef(value: unknown): value is BridgeDocumentRef {
  if (typeof value !== "object" || value === null) return false;
  const { id, revision, layer, frame } = value as Record<string, unknown>;
  return typeof id === "string" && id.length <= 64 && (layer === undefined || typeof layer === "string")
    && [revision, frame].every((number) => number === undefined || Number.isSafeInteger(number));
}

export function isBridgeRequestMessage(msg: unknown): msg is BridgeRequestMessage {
  if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return false;
  const request = msg as Record<string, unknown>;
  return (
    typeof request.id === "string" &&
    request.id.length >= 1 &&
    request.id.length <= 160 &&
    typeof request.command === "string" &&
    request.command.length >= 1 &&
    request.command.length <= 128 &&
    typeof request.params === "object" &&
    request.params !== null &&
    !Array.isArray(request.params) &&
    (request.timeoutMs === undefined ||
      (Number.isSafeInteger(request.timeoutMs) && (request.timeoutMs as number) > 0)) &&
    (request.operation === undefined || (typeof request.operation === "string" && /^[\w-]{8,64}$/.test(request.operation))) &&
    (request.document === undefined || isDocumentRef(request.document))
  );
}

export function isBridgeEventMessage(msg: unknown): msg is BridgeEventMessage {
  return (
    typeof msg === "object" &&
    msg !== null &&
    "event" in msg &&
    typeof (msg as any).event === "string"
  );
}

export class BridgeError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, code: string = BridgeErrorCode.EXECUTION_ERROR, details?: unknown) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, BridgeError.prototype);
  }
}

/** Why there is no connection, and what the user can do about it. */
export interface ConnectionIssue {
  code: string;
  message: string;
}

// Common Payload Models
export interface BridgeBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BridgeStatusResult {
  connected: boolean;
  /** Of the active sprite. Null when none is active. */
  documentId: string | null;
  openDocuments?: Array<{ documentId: string; isActive: boolean; filename?: string; isModified?: boolean }>;
  hasActiveSprite: boolean;
  filename: string;
  width: number;
  height: number;
  colorMode: string;
  layersCount: number;
  framesCount: number;
  activeLayer: string;
  activeLayerId?: string;
  activeFrame: number;
  revision: number;
  bridgeProtocolVersion?: string | null;
  asepriteVersion?: string | null;
  apiVersion?: number | null;
  sessionId?: string | null;
  previousSessionId?: string | null;
  compatible?: boolean;
  capabilities?: Record<string, boolean>;
  /** Why the extension is not connected, when the daemon knows it. */
  connectionIssue?: ConnectionIssue | null;
  extension?: ExtensionInfo | null;
  simulated?: boolean;
  sync?: {
    revision: number;
    sessionId: string | null;
    previousSessionId: string | null;
    resyncRequired: boolean;
    gap: boolean;
  };
  /** Whether each change needs a look at the sprite before it, and how large one may be. The user decides it in Aseprite. */
  painting?: { steps: boolean; limits?: { pixels: number; fill: number; area: number } };
}

export type AsepriteStatusResult = BridgeStatusResult;

export interface BridgeLayerInfo {
  index: number;
  name: string;
  isVisible: boolean;
  isEditable: boolean;
  isLocked?: boolean;
  opacity: number;
  blendMode: string;
  isGroup: boolean;
  isBackground: boolean;
  parentIndex?: number | null;
}

export interface BridgeFrameInfo {
  frameNumber: number;
  duration: number; // in milliseconds
}

export interface BridgeSpriteInfoResult {
  width: number;
  height: number;
  colorMode: string;
  layers: BridgeLayerInfo[];
  frames: BridgeFrameInfo[];
  activeLayer: string;
  activeLayerId?: string;
  activeFrame: number;
  revision: number;
}

export interface BridgeCanvasResult {
  width: number;
  height: number;
  frameNumber: number;
  pngBase64?: string;
  rgbaBase64?: string;
  revision: number;
}

export interface BridgePixelGridResult {
  width: number;
  height: number;
  format: "hex" | "rgba" | "indexed" | "compact";
  grid: unknown[][];
  palette?: string[] | Record<string, string>;
  rows?: string[];
  revision: number;
}

export interface BridgeInspectResult {
  width: number;
  height: number;
  pngBase64?: string;
  rgbaBase64?: string;
  activeLayer: string;
  activeFrame: number;
  pixelGrid: BridgePixelGridResult;
  revision: number;
}

export interface BridgeSetPixelsResult {
  pixelsModified: number;
  bounds: BridgeBounds;
  revision: number;
  pngBase64?: string;
  rgbaBase64?: string;
  preview?: {
    width: number;
    height: number;
    pngBase64?: string;
    rgbaBase64?: string;
  };
}
