// src/mock/mockEngine.ts
import fs from "node:fs";
import { PNG } from "pngjs";
import { MAX_FRAME_DURATION_MS, canBeStep, contractOf, needsDocument, SHEET_LIMITS } from "../bridge/contracts/commands.js";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { AsepriteStatusResult, BridgeDocumentRef } from "../bridge/protocol.js";
import {
  MAX_PIXELS_BATCH,
  MAX_TILESET_PIXELS,
  MAX_ANIMATION_BATCH_OPERATIONS,
  MAX_ANIMATION_BATCH_FRAMES,
  MAX_ANIMATION_BATCH_PAYLOAD_BYTES,
} from "../config.js";
import { HEX_COLOR, checkCommandParams } from "../bridge/contracts/validate.js";
import { writeMockFile, type MockFile } from "./mockFiles.js";

interface TagEvent { frameNumber: number; name: string; payload?: string }

export const MAX_CHANGE_JOURNAL_ENTRIES = 128;

export interface PixelJournalEntry {
  revision: number;
  pixelsChanged: number;
  bounds: { x: number; y: number; width: number; height: number } | null;
  scope?: string;
  fullRefreshRequired?: boolean;
  reason?: string;
  layerId?: string;
  frameNumber?: number;
}

export interface MockCelBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MockCel {
  layerIndex: number;
  frameNumber: number;
  bounds: MockCelBounds;
  pixels: Uint32Array; // width * height little-endian RGBA
  opacity?: number;
  imageId?: string;
  zIndex?: number;
  color?: string;
  data?: string;
}

export interface MockLayer {
  /** Position from the bottom, from 0. Commands count from 1. */
  index: number;
  /** Given as soon as the layer is in the sprite. */
  uuid?: string;
  name: string;
  isVisible: boolean;
  isEditable: boolean;
  isLocked: boolean;
  opacity: number; // 0-255
  blendMode: string;
  isGroup: boolean;
  isBackground: boolean;
  parentIndex: number | null;
  isTilemap?: boolean;
  tilesetIndex?: number;
}

export interface MockSlice {
  name: string;
  bounds: MockCelBounds;
  center: MockCelBounds | null;
  pivot: { x: number; y: number } | null;
  color: string | null;
  data: string;
  /** Positions that a person set by hand in other frames. */
  keys?: Array<{ frameNumber: number; bounds: MockCelBounds; pivot: { x: number; y: number } | null }>;
}

export interface MockTileset {
  name: string;
  tileWidth: number;
  tileHeight: number;
  baseIndex: number;
  tiles: Array<{ pixels: Uint32Array; color: string | null; data: string }>;
}

export interface MockTilemapCel {
  layerIndex: number;
  frameNumber: number;
  width: number;
  height: number;
  origin: { x: number; y: number };
  values: Uint32Array;
}

export interface MockFrame {
  frameNumber: number; // 1-indexed
  duration: number;    // seconds (e.g. 0.1 for 100ms)
}

export interface MockTransaction {
  id: string;
  name: string;
  revisionBefore: number;
  revisionAfter: number;
  before: MockDocumentSnapshot;
  after: MockDocumentSnapshot;
  serial: number;
  /** Null when the user did it by hand. */
  client: string | null;
  undoneBy?: string | null;
  command: string;
}

/** The whole document. Pixel arrays are shared, because edits replace them instead of changing them. */
export interface MockDocumentSnapshot {
  width: number;
  height: number;
  layers: MockLayer[];
  frames: MockFrame[];
  cels: Map<string, MockCel>;
  tilemaps: Map<string, MockTilemapCel>;
  tilesets: MockTileset[];
  tags: MockAsepriteEngine["tags"];
  slices: MockSlice[];
  selectionPixels: Set<number>;
  palette: Uint32Array;
  activeLayerIndex: number;
  activeFrameNumber: number;
}

export function packRgba(r: number, g: number, b: number, a: number): number {
  return (((a & 0xff) << 24) | ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff)) >>> 0;
}

type Rgba = { r: number; g: number; b: number; a: number };

/** Where each row of an ellipse starts in the box around it. The same algorithm as in the bridge. */
function ellipseStarts(width: number, height: number): number[] {
  const starts: number[] = [];
  const across = width - 1, down = height - 1, odd = (height - 1) % 2;
  let x = 0, last = width - 1, lower = Math.floor(height / 2), upper = lower - odd;
  let dx = 4 * (1 - across) * down * down, dy = 4 * (odd + 1) * across * across;
  let miss = dx + dy + odd * across * across;
  const stepX = 8 * down * down, stepY = 8 * across * across;
  const reach = (start: number) => { if (starts[lower] === undefined) starts[lower] = starts[upper] = start; };
  do {
    reach(x);
    const double = 2 * miss;
    if (double <= dy) { lower++; upper--; dy += stepY; miss += dy; }
    if (double >= dx || 2 * miss > dy) { x++; last--; dx += stepX; miss += dx; }
  } while (x <= last);
  for (; lower - upper <= height - 1; lower++, upper--) reach(x - 1);
  return starts;
}

/** No channel is farther than the tolerance. What is transparent is close only to what is transparent. */
function isClose(left: Rgba, right: Rgba, tolerance: number): boolean {
  if (left.a === 0 || right.a === 0) return left.a === right.a;
  return (["r", "g", "b", "a"] as const).every((channel) => Math.abs(left[channel] - right[channel]) <= tolerance);
}

export function unpackRgba(color: number): { r: number; g: number; b: number; a: number } {
  return {
    r: color & 0xff,
    g: (color >> 8) & 0xff,
    b: (color >> 16) & 0xff,
    a: (color >>> 24) & 0xff,
  };
}

function alphaComposite(dstColor: number, srcColor: number, opacity = 255): number {
  const src = unpackRgba(srcColor);
  const dst = unpackRgba(dstColor);
  const sa = (src.a / 255) * (opacity / 255);
  const da = dst.a / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return 0;
  return packRgba(
    Math.round((src.r * sa + dst.r * da * (1 - sa)) / outA),
    Math.round((src.g * sa + dst.g * da * (1 - sa)) / outA),
    Math.round((src.b * sa + dst.b * da * (1 - sa)) / outA),
    Math.round(outA * 255)
  );
}

const TILE_INDEX_MASK = 0x1fffffff;
const TILE_X_FLIP = 0x80000000;
const TILE_Y_FLIP = 0x40000000;
const TILE_DIAGONAL_FLIP = 0x20000000;

function packTileReference(index: number, xFlip = false, yFlip = false, diagonalFlip = false): number {
  return ((index & TILE_INDEX_MASK) |
    (xFlip ? TILE_X_FLIP : 0) |
    (yFlip ? TILE_Y_FLIP : 0) |
    (diagonalFlip ? TILE_DIAGONAL_FLIP : 0)) >>> 0;
}

function unpackTileReference(value: number): { tileIndex: number; xFlip: boolean; yFlip: boolean; diagonalFlip: boolean } {
  return {
    tileIndex: value & TILE_INDEX_MASK,
    xFlip: (value & TILE_X_FLIP) !== 0,
    yFlip: (value & TILE_Y_FLIP) !== 0,
    diagonalFlip: (value & TILE_DIAGONAL_FLIP) !== 0,
  };
}

/** Commands that may add an undo step. */
function isUndoable(command: string): boolean {
  const access = contractOf(command)?.access;
  return access !== undefined && access !== "read" && access !== "history" && access !== "file";
}

interface PixelEdit {
  changes: Array<{ x: number; y: number; color: number }>;
  bounds: MockCelBounds;
}

/** Copies an item but shares its pixels, which edits replace instead of changing. */
function structuredCopy<T extends object>(item: T): T {
  const copy: any = { ...item };
  for (const name of ["bounds", "origin"]) if (copy[name]) copy[name] = { ...copy[name] };
  return copy;
}

/** The bridge sends raw RGBA; the server is the one that encodes PNG. */
function rgbaBase64(pixels: Uint32Array): string {
  return Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength).toString("base64");
}

function encodePixelBufferPng(width: number, height: number, pixels: Uint32Array): string {
  const png = new PNG({ width, height });
  const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  png.data.set(bytes);
  return PNG.sync.write(png).toString("base64");
}

export function hexToRgba(hex: string): number {
  if (typeof hex !== "string" || !HEX_COLOR.test(hex)) {
    throw Object.assign(new Error(`Invalid color '${hex}'. Use #RGB, #RGBA, #RRGGBB or #RRGGBBAA.`), { code: "INVALID_COLOR" });
  }
  let digits = hex.slice(1);
  if (digits.length < 6) digits = [...digits].map((digit) => digit + digit).join("");
  const channel = (index: number) => parseInt(digits.slice(index * 2, index * 2 + 2), 16);
  return packRgba(channel(0), channel(1), channel(2), digits.length === 8 ? channel(3) : 255);
}

export function rgbaToHex(color: number): string {
  const { r, g, b, a } = unpackRgba(color);
  const toHex = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}${toHex(a)}`;
}

/** The palette of a new indexed sprite, after its transparent entry. */
const STARTING_COLORS = "000000 222034 45283C 663931 8F563B DF7126 D9A066 EEC39A FBF236 99E550 6ABE30 37946E 4B692F 524B24 323C39 3F3F74 306082 5B6EE1 639BFF 5FCDE4 CBDBFC FFFFFF 9BADB7 847E87 696A6A 595652 76428A AC3232 D95763 D77BBA 8F974A 8A6F30".split(" ");

export class MockAsepriteEngine {
  public readonly sessionId = randomUUID();
  public hasActiveSprite = true;
  public filename = "Sprite";
  public width = 32;
  public height = 32;
  public colorMode: "rgb" | "indexed" | "grayscale" = "rgb";

  public layers: MockLayer[] = [];
  public frames: MockFrame[] = [];
  public cels: Map<string, MockCel> = new Map(); // key: `${layerIndex}:${frameNumber}`
  public activeLayerIndex = 0;
  public activeFrameNumber = 1;
  public revision = 1;

  public undoStack: MockTransaction[] = [];
  /** The window where a person decides, which only `pressApproval` answers. */
  public approvalOnScreen: { approvalId: string; contentHash: string; review: any } | null = null;
  public readonly approvalAnswers = new Map<string, any>();
  public redoStack: MockTransaction[] = [];
  public changeJournal: PixelJournalEntry[] = [];
  public palette: Uint32Array = new Uint32Array(256);
  public tags: Array<{ name: string; from: number; to: number; color?: string; direction: "forward" | "reverse" | "pingpong" | "pingpong_reverse"; repeats: number; data?: string; events?: TagEvent[] }> = [];
  public slices: MockSlice[] = [];
  public selectionPixels = new Set<number>();
  public tilesets: MockTileset[] = [];
  public tilemaps = new Map<string, MockTilemapCel>();
  public mockExistingFiles: Set<string> = new Set();
  /** Identifies the open sprite. Only one is open at a time here. */
  public documentId: string = randomUUID();
  private savedRevision = 1;
  private lastCopy = "";

  private commandDepth = 0;
  /** Colors that the running command could not write as asked, in the color mode of the sprite. */
  private approximatedColors = new Map<number, { requested: string; used: string; index?: number }>();
  private snapshotBefore: MockDocumentSnapshot | null = null;
  private client: string | null = "daemon";
  private runningCommand = "";
  private serial = 0;
  private paintingArea = false;
  /** Where the pixels of the strokes of an intervention go, instead of the sprite. */
  private collecting: Array<{ x: number; y: number; color: string }> | null = null;
  private reservation: { client: string; reason: string; until: number } | null = null;
  private savedDocuments = new Map<string, MockDocumentSnapshot>();

  constructor(width = 32, height = 32) {
    this.reset(width, height);
  }

  /** What a person does with the window. Without a decision, they close it. */
  public pressApproval(decision?: "approved" | "changes_requested" | "rejected", feedback = "", reason?: string): void {
    if (!this.approvalOnScreen) throw new Error("No window waits for a person.");
    const { approvalId, contentHash } = this.approvalOnScreen;
    this.approvalOnScreen = null;
    this.approvalAnswers.set(approvalId, decision ? { state: "decided", decision, feedback, reason, zoom: 8, contentHash } : { state: "later", contentHash });
  }

  public reset(width = 32, height = 32): void {
    this.mockExistingFiles = new Set<string>();
    this.documentId = randomUUID();
    this.savedRevision = 1;
    this.width = width;
    this.height = height;
    this.hasActiveSprite = true;
    this.filename = "Sprite";
    this.colorMode = "rgb";
    this.revision = 1;
    this.activeLayerIndex = 0;
    this.activeFrameNumber = 1;

    this.layers = [
      {
        index: 0,
        name: "Layer 1",
        isVisible: true,
        isEditable: true,
        isLocked: false,
        opacity: 255,
        blendMode: "normal",
        isGroup: false,
        isBackground: false,
        parentIndex: null,
      },
    ];

    this.frames = [
      {
        frameNumber: 1,
        duration: 0.1,
      },
    ];

    this.tags = [];
    this.slices = [];
    this.selectionPixels = new Set<number>();
    this.tilesets = [];
    this.tilemaps = new Map<string, MockTilemapCel>();
    this.cels = new Map<string, MockCel>();
    const initialCel: MockCel = {
      layerIndex: 0,
      frameNumber: 1,
      bounds: { x: 0, y: 0, width, height },
      pixels: new Uint32Array(width * height), // all transparent 0x00000000
      opacity: 255,
      imageId: randomUUID(),
    };
    this.cels.set("0:1", initialCel);

    this.undoStack = [];
    this.redoStack = [];
    this.changeJournal = [];

    // Initialize fresh basic palette
    this.palette = new Uint32Array(256);
    this.palette[0] = packRgba(0, 0, 0, 0); // transparent
    this.palette[1] = packRgba(0, 0, 0, 255); // black
    this.palette[2] = packRgba(255, 255, 255, 255); // white
    this.palette[3] = packRgba(255, 0, 0, 255); // red
    this.palette[4] = packRgba(0, 0, 255, 255); // blue
    this.palette[5] = packRgba(0, 255, 0, 255); // green
    this.palette[6] = packRgba(255, 255, 0, 255); // yellow
    this.palette[7] = packRgba(255, 0, 255, 255); // magenta
    this.palette[8] = packRgba(0, 255, 255, 255); // cyan
  }

  public getCelPixel(cel: MockCel, canvasX: number, canvasY: number): number {
    const relX = canvasX - cel.bounds.x;
    const relY = canvasY - cel.bounds.y;
    if (relX < 0 || relX >= cel.bounds.width || relY < 0 || relY >= cel.bounds.height) {
      return 0; // outside cel is transparent
    }
    return cel.pixels[relY * cel.bounds.width + relX];
  }

  /** The color that the sprite can hold: a palette entry, a gray, or the color itself. */
  private encodeColor(hex: string): number {
    const requested = hexToRgba(hex);
    const { r, g, b, a } = unpackRgba(requested);
    if (this.colorMode === "rgb") return requested;
    let used: number;
    let index: number | undefined;
    if (this.colorMode === "grayscale") {
      const gray = Math.floor((Math.max(r, g, b) + Math.min(r, g, b)) / 2);
      used = packRgba(gray, gray, gray, a);
    } else {
      if (a === 0) return 0;
      const distances = [...this.palette].map((entry, position) => {
        const color = unpackRgba(entry);
        return position === 0 ? Infinity : (color.r - r) ** 2 + (color.g - g) ** 2 + (color.b - b) ** 2 + (color.a - a) ** 2;
      });
      index = distances.indexOf(Math.min(...distances));
      used = this.palette[index];
    }
    if (used !== requested && a > 0) this.approximatedColors.set(requested, { requested: rgbaToHex(requested), used: rgbaToHex(used), ...(index === undefined ? {} : { index }) });
    return used;
  }

  private frameSeconds(milliseconds: number): number {
    if (milliseconds < 1 || milliseconds > MAX_FRAME_DURATION_MS) throw new Error(`A frame lasts between 1 and ${MAX_FRAME_DURATION_MS} milliseconds.`);
    return milliseconds / 1000;
  }

  /** The points that would really change: the last color asked for each one, inside the canvas. */
  private planPixelEdit(cel: MockCel | undefined, points: Array<{ x: number; y: number; color: number }>): PixelEdit {
    const wanted = new Map<number, number>();
    for (const { x, y, color } of points) {
      if (x >= 0 && x < this.width && y >= 0 && y < this.height) wanted.set(y * this.width + x, color);
    }
    const changes: PixelEdit["changes"] = [];
    let minX = this.width, minY = this.height, maxX = -1, maxY = -1;
    for (const [key, color] of wanted) {
      const x = key % this.width;
      const y = Math.floor(key / this.width);
      if ((cel ? this.getCelPixel(cel, x, y) : 0) === color) continue;
      changes.push({ x, y, color });
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    return {
      changes,
      bounds: changes.length > 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : { x: 0, y: 0, width: 0, height: 0 },
    };
  }

  /** Grows the cel to hold the edit, never shrinks it, and changes every cel linked to it. */
  private applyPixelEdit(layerIndex: number, frameNumber: number, edit: PixelEdit): void {
    const cel = this.cels.get(`${layerIndex}:${frameNumber}`);
    const old = cel?.bounds ?? edit.bounds;
    const left = Math.min(old.x, edit.bounds.x);
    const top = Math.min(old.y, edit.bounds.y);
    const width = Math.max(old.x + old.width, edit.bounds.x + edit.bounds.width) - left;
    const height = Math.max(old.y + old.height, edit.bounds.y + edit.bounds.height) - top;
    const pixels = new Uint32Array(width * height);
    for (let row = 0; cel && row < old.height; row++) {
      pixels.set(cel.pixels.subarray(row * old.width, (row + 1) * old.width), (row + old.y - top) * width + old.x - left);
    }
    for (const change of edit.changes) pixels[(change.y - top) * width + change.x - left] = change.color;
    const bounds = { x: left, y: top, width, height };
    if (!cel) {
      this.cels.set(`${layerIndex}:${frameNumber}`, { layerIndex, frameNumber, bounds, pixels, opacity: 255, imageId: randomUUID() });
      return;
    }
    for (const [key, item] of this.cels) {
      if (item === cel || (item.imageId !== undefined && item.imageId === cel.imageId)) this.cels.set(key, { ...item, bounds: { ...bounds }, pixels });
    }
  }

  private describeStep(step: MockTransaction, mine: Array<string | null | undefined>): { command?: string; by: string } {
    if (step.client === null) return { by: "user" };
    return { command: step.command, by: mine.includes(step.client) ? "you" : "another conversation" };
  }

  private mark(): string {
    return `${this.undoStack.at(-1)?.serial ?? 0}@${this.client}`;
  }

  private since(mark: string): { count: number; client: string } {
    const [serial, client] = mark.split(/@(.*)/);
    const all = [...this.undoStack, ...[...this.redoStack].reverse()];
    const start = Number(serial) === 0 ? 0 : all.findIndex((step) => step.serial === Number(serial)) + 1;
    if (start === 0 && Number(serial) !== 0) throw this.refusal("STEP_FORGOTTEN", "Nothing was done: that point is not in the undo history of the sprite any more.");
    return { count: Math.max(0, this.undoStack.length - start), client };
  }

  /** What the user does by hand in the editor. */
  public byUser(command: string, params: Record<string, any>): any {
    const { client } = this;
    this.client = null;
    try { return this.executeCommand(command, params); } finally { this.client = client; }
  }

  private pushUndo(name: string): void {
    if (!this.snapshotBefore) return;
    this.undoStack.push({
      id: randomUUID(),
      name,
      revisionBefore: this.revision - 1,
      revisionAfter: this.revision,
      before: this.snapshotBefore,
      after: this.takeSnapshot(),
      serial: ++this.serial,
      client: this.client,
      command: this.runningCommand,
    });
    this.redoStack = [];
  }

  private getLayerPixel(layer: MockLayer, frameNumber: number, canvasX: number, canvasY: number): { color: number; celOpacity: number } {
    if (layer.isTilemap) {
      const map = this.tilemaps.get(`${layer.index}:${frameNumber}`);
      const tileset = layer.tilesetIndex === undefined ? undefined : this.tilesets[layer.tilesetIndex];
      if (!map || !tileset) return { color: 0, celOpacity: 255 };
      const relativeX = canvasX - map.origin.x;
      const relativeY = canvasY - map.origin.y;
      if (relativeX < 0 || relativeY < 0) return { color: 0, celOpacity: 255 };
      const cellX = Math.floor(relativeX / tileset.tileWidth);
      const cellY = Math.floor(relativeY / tileset.tileHeight);
      if (cellX >= map.width || cellY >= map.height) return { color: 0, celOpacity: 255 };
      const reference = unpackTileReference(map.values[cellY * map.width + cellX]);
      const tile = tileset.tiles[reference.tileIndex];
      if (!tile) return { color: 0, celOpacity: 255 };
      let x = relativeX % tileset.tileWidth;
      let y = relativeY % tileset.tileHeight;
      if (reference.diagonalFlip) [x, y] = [y, x];
      if (reference.xFlip) x = tileset.tileWidth - 1 - x;
      if (reference.yFlip) y = tileset.tileHeight - 1 - y;
      if (x < 0 || y < 0 || x >= tileset.tileWidth || y >= tileset.tileHeight) return { color: 0, celOpacity: 255 };
      return { color: tile.pixels[y * tileset.tileWidth + x] ?? 0, celOpacity: 255 };
    }
    const cel = this.cels.get(`${layer.index}:${frameNumber}`);
    return { color: cel ? this.getCelPixel(cel, canvasX, canvasY) : 0, celOpacity: cel?.opacity ?? 255 };
  }

  /** A layer inside a hidden group does not show, even when its own eye is open. */
  private isShown(layer: MockLayer): boolean {
    for (let cursor: MockLayer | undefined = layer; cursor; cursor = this.parentOf(cursor)) {
      if (!cursor.isVisible) return false;
    }
    return true;
  }

  private parentOf(layer: MockLayer): MockLayer | undefined {
    return layer.parentIndex === null ? undefined : this.layers.find((item) => item.index === layer.parentIndex);
  }

  private siblingsOf(parentIndex: number | null): MockLayer[] {
    return this.layers.filter((item) => item.parentIndex === parentIndex);
  }

  /**
   * Puts the layers back in the order the editor lists them (each group followed by its
   * children) and makes every index the position in that list, as layerIndex means there.
   */
  private reindexLayers(active: MockLayer | undefined): void {
    const ordered: MockLayer[] = [];
    const visit = (parentIndex: number | null) => {
      for (const layer of this.siblingsOf(parentIndex)) {
        ordered.push(layer);
        if (layer.isGroup) visit(layer.index);
      }
    };
    visit(null);
    const position = new Map(ordered.map((layer, index) => [layer.index, index]));
    const move = <T extends { layerIndex: number; frameNumber: number }>(items: Map<string, T>) => {
      const moved = new Map<string, T>();
      for (const item of items.values()) {
        const layerIndex = position.get(item.layerIndex);
        if (layerIndex === undefined) continue;
        moved.set(`${layerIndex}:${item.frameNumber}`, { ...item, layerIndex });
      }
      return moved;
    };
    this.cels = move(this.cels);
    this.tilemaps = move(this.tilemaps);
    for (const layer of ordered) {
      if (layer.parentIndex !== null) layer.parentIndex = position.get(layer.parentIndex) ?? null;
    }
    ordered.forEach((layer, index) => { layer.index = index; this.idOf(layer); });
    this.layers = ordered;
    this.activeLayerIndex = active && ordered.includes(active) ? active.index : Math.min(this.activeLayerIndex, ordered.length - 1);
  }

  /** Moves a layer among its siblings and returns the position it got, from 0. */
  private placeLayer(layer: MockLayer, position: number): number {
    const active = this.layers.find((item) => item.index === this.activeLayerIndex);
    const siblings = this.siblingsOf(layer.parentIndex).filter((item) => item !== layer);
    const target = Math.max(0, Math.min(siblings.length, Math.floor(position)));
    this.layers = this.layers.filter((item) => item !== layer);
    const next = siblings[target];
    this.layers.splice(next ? this.layers.indexOf(next) : this.layers.length, 0, layer);
    this.reindexLayers(active);
    return target;
  }

  private nextLayerIndex(): number {
    return this.layers.reduce((max, layer) => Math.max(max, layer.index), -1) + 1;
  }

  /** Numbers the frames from 1 in their current order and moves the cels along with them. */
  private reindexFrames(active: MockFrame | undefined): void {
    const position = new Map(this.frames.map((frame, index) => [frame.frameNumber, index + 1]));
    const move = <T extends { layerIndex: number; frameNumber: number }>(items: Map<string, T>) => {
      const moved = new Map<string, T>();
      for (const item of items.values()) {
        const frameNumber = position.get(item.frameNumber);
        if (frameNumber !== undefined) moved.set(`${item.layerIndex}:${frameNumber}`, { ...item, frameNumber });
      }
      return moved;
    };
    this.cels = move(this.cels);
    this.tilemaps = move(this.tilemaps);
    this.frames.forEach((frame, index) => { frame.frameNumber = index + 1; });
    this.activeFrameNumber = active && this.frames.includes(active) ? active.frameNumber : Math.min(this.activeFrameNumber, this.frames.length);
  }

  private takeSnapshot(): MockDocumentSnapshot {
    const copyItems = <T extends object>(items: Map<string, T>) => new Map([...items].map(([key, item]) => [key, structuredCopy(item)]));
    return {
      width: this.width,
      height: this.height,
      layers: this.layers.map((layer) => ({ ...layer })),
      frames: this.frames.map((frame) => ({ ...frame })),
      cels: copyItems(this.cels),
      tilemaps: copyItems(this.tilemaps),
      tilesets: this.tilesets.map((tileset) => ({ ...tileset, tiles: tileset.tiles.map((tile) => ({ ...tile })) })),
      tags: this.tags.map((tag) => ({ ...tag })),
      slices: this.slices.map((slice) => structuredClone(slice)),
      selectionPixels: new Set(this.selectionPixels),
      palette: new Uint32Array(this.palette),
      activeLayerIndex: this.activeLayerIndex,
      activeFrameNumber: this.activeFrameNumber,
    };
  }

  private refuseExistingFile(file: unknown, overwrite: unknown): void {
    if (typeof file !== "string" || file.length === 0) throw this.refusal("INVALID_PARAMS", "The path of the file is required.");
    if (overwrite !== true && (this.mockExistingFiles.has(file) || fs.existsSync(file))) {
      throw this.refusal("FILE_EXISTS", `File already exists and overwrite is false: ${file}`);
    }
  }

  private writeFile(file: string, content: MockFile): void {
    this.mockExistingFiles.add(file);
    writeMockFile(file, content);
  }

  private sheet(frameNumbers: number[], columns: number, spacing: number, scale: number): Uint32Array {
    const [cellWidth, cellHeight] = [this.width * scale + spacing, this.height * scale + spacing];
    const width = columns * cellWidth - spacing;
    const pixels = new Uint32Array(width * (Math.ceil(frameNumbers.length / columns) * cellHeight - spacing));
    frameNumbers.forEach((frameNumber, index) => {
      const frame = this.getCompositeBuffer(frameNumber);
      const [left, top] = [(index % columns) * cellWidth, Math.floor(index / columns) * cellHeight];
      for (let y = 0; y < this.height * scale; y++) {
        for (let x = 0; x < this.width * scale; x++) {
          pixels[(top + y) * width + left + x] = frame[Math.floor(y / scale) * this.width + Math.floor(x / scale)];
        }
      }
    });
    return pixels;
  }

  /** What is told about frames by their number goes with them. `came` tells which frame each one was, or the one that a new one was copied from. */
  private keepFrameNotes(came: (frame: number) => { was?: number; source?: number }, mirror = false): string[] | undefined {
    const warnings: string[] = [], frames = this.frames.map((_, index) => came(index + 1));
    const now = new Map(frames.flatMap(({ was }, index) => was === undefined ? [] : [[was, index + 1]]));
    for (const tag of this.tags) if (tag.events) this.setTagEvents(tag, tag.events.map((event) => ({ ...event, frameNumber: now.get(event.frameNumber) ?? 0 })), warnings);
    for (const slice of this.slices) {
      if (!/^\s*\d+:(-?\d+,-?\d+|none)(\s+\d+:(-?\d+,-?\d+|none))*\s*$/.test(slice.data)) continue;
      const marks = new Map(slice.data.trim().split(/\s+/).map((mark) => { const [frame, x, y] = mark.split(/[:,]/); return [Number(frame), x === "none" ? null : { x: Number(x), y: Number(y) }]; }));
      const at: Array<{ x: number; y: number } | null> = [];
      for (let frame = 1; frame <= Math.max(...marks.keys(), this.frames.length + 1); frame++) at[frame] = marks.has(frame) ? marks.get(frame)! : at[frame - 1] ?? null;
      let before: { x: number; y: number } | null = null;
      slice.data = frames.flatMap(({ was, source }, index) => {
        const from = was ?? source, found = from === undefined ? before : at[from], here = found && was === undefined && source !== undefined && mirror ? { x: this.width - 1 - found.x, y: found.y } : found;
        const changed = !isDeepStrictEqual(here, before);
        before = here;
        return changed ? [`${index + 1}:${here ? `${here.x},${here.y}` : "none"}`] : [];
      }).join(" ") || "1:none";
    }
    return warnings.length ? warnings : undefined;
  }

  private setTagEvents(tag: MockAsepriteEngine["tags"][number], events: TagEvent[], warnings: string[]): void {
    const inside = events.filter(({ frameNumber }) => frameNumber >= tag.from && frameNumber <= tag.to);
    for (const event of events) if (!inside.includes(event)) warnings.push(`The event '${event.name}' was taken out of the tag '${tag.name}', because its frame is not there anymore.`);
    tag.events = inside.length ? inside.sort((left, right) => left.frameNumber - right.frameNumber || (left.name < right.name ? -1 : 1)) : undefined;
  }

  private requireTagEvents(events: TagEvent[] | undefined, from: number, to: number): void {
    for (const { name, frameNumber } of events ?? []) if (frameNumber < from || frameNumber > to) throw new Error(`The event '${name}' is on frame ${frameNumber}, and the tag has the frames ${from} to ${to}.`);
  }

  private mirrored({ bounds, pixels }: MockCel): Pick<MockCel, "bounds" | "pixels"> {
    return {
      bounds: { ...bounds, x: this.width - bounds.x - bounds.width },
      pixels: pixels.map((_, index) => pixels[index - 2 * (index % bounds.width) + bounds.width - 1]),
    };
  }

  private keepSavedCopy(file: string): void {
    const saved = this.takeSnapshot();
    for (const cel of saved.cels.values()) cel.pixels = new Uint32Array(cel.pixels);
    this.savedDocuments.set(file, saved);
    this.lastCopy = file;
  }

  private restoreSnapshot(snapshot: MockDocumentSnapshot): void {
    const { activeLayerIndex, activeFrameNumber, ...document } = snapshot;
    Object.assign(this, document);
    // The next edit changes these objects in place, and the step may be undone and redone again.
    Object.assign(this, this.takeSnapshot());
    this.activeLayerIndex = Math.min(activeLayerIndex, this.layers.length - 1);
    this.activeFrameNumber = Math.min(activeFrameNumber, this.frames.length);
  }

  public getCompositeBuffer(frameNumber = this.activeFrameNumber): Uint32Array {
    const composite = new Uint32Array(this.width * this.height);

    for (const layer of this.layers) {
      if (layer.isGroup || !this.isShown(layer)) continue;

      for (let y = 0; y < this.height; y++) {
        for (let x = 0; x < this.width; x++) {
          const layerPixel = this.getLayerPixel(layer, frameNumber, x, y);
          const srcColor = layerPixel.color;
          if (srcColor === 0) continue;

          const src = unpackRgba(srcColor);
          const effectiveSrcAlpha = src.a * (layer.opacity / 255) * (layerPixel.celOpacity / 255);
          if (effectiveSrcAlpha === 0) continue;

          const dstIdx = y * this.width + x;
          const dstColor = composite[dstIdx];

          if (dstColor === 0 || effectiveSrcAlpha === 255) {
            composite[dstIdx] = packRgba(src.r, src.g, src.b, Math.round(effectiveSrcAlpha));
            continue;
          }

          const dst = unpackRgba(dstColor);
          const da = dst.a / 255;
          const sa = effectiveSrcAlpha / 255;
          const outA = sa + da * (1 - sa);

          const outR = Math.round((src.r * sa + dst.r * da * (1 - sa)) / outA);
          const outG = Math.round((src.g * sa + dst.g * da * (1 - sa)) / outA);
          const outB = Math.round((src.b * sa + dst.b * da * (1 - sa)) / outA);

          composite[dstIdx] = packRgba(outR, outG, outB, Math.round(outA * 255));
        }
      }
    }
    return composite;
  }

  private frameRgbaBase64(frameNumber = this.activeFrameNumber, targetLayer?: MockLayer): string {
    return rgbaBase64(this.frameBuffer(frameNumber, targetLayer));
  }

  private preview(frameNumber = this.activeFrameNumber): { width: number; height: number; rgbaBase64: string } {
    return { width: this.width, height: this.height, rgbaBase64: this.frameRgbaBase64(frameNumber) };
  }

  public exportFramePngBase64(frameNumber = this.activeFrameNumber, targetLayer?: MockLayer): string {
    return encodePixelBufferPng(this.width, this.height, this.frameBuffer(frameNumber, targetLayer));
  }

  private frameBuffer(frameNumber: number, targetLayer?: MockLayer): Uint32Array {
    let buffer: Uint32Array;
    if (targetLayer) {
      buffer = new Uint32Array(this.width * this.height);
      for (let y = 0; y < this.height; y++) {
        for (let x = 0; x < this.width; x++) {
          const layerPixel = this.getLayerPixel(targetLayer, frameNumber, x, y);
          if (layerPixel.color === 0) continue;
          const src = unpackRgba(layerPixel.color);
          const effectiveSrcAlpha = Math.round(src.a * (targetLayer.opacity / 255) * (layerPixel.celOpacity / 255));
          buffer[y * this.width + x] = packRgba(src.r, src.g, src.b, effectiveSrcAlpha);
        }
      }
    } else {
      buffer = this.getCompositeBuffer(frameNumber);
    }
    return buffer;
  }

  public resolveTargetLayer(params: Record<string, any>, forWriting = false): MockLayer {
    const targetLayer = this.resolveAnyLayer(params);
    if (targetLayer.isGroup) {
      throw new Error("Cannot paint on or read from a group layer.");
    }

    if (forWriting) {
      this.requireUnlocked(targetLayer);
    }

    return targetLayer;
  }

  /** A lock protects everything below it, so a locked group protects its layers too. */
  private requireUnlocked(layer: MockLayer): void {
    for (let cursor: MockLayer | undefined = layer; cursor; cursor = this.parentOf(cursor)) {
      if (!cursor.isLocked && cursor.isEditable) continue;
      throw this.refusal("LAYER_LOCKED", cursor === layer
        ? `Layer '${layer.name}' is locked.`
        : `Layer '${layer.name}' is inside the locked group '${cursor.name}'.`);
    }
  }

  /** For commands that consume a group or the whole sprite, with everything inside. */
  private requireNothingLocked(consumed: MockLayer[]): void {
    const locked = consumed.find((layer) => layer.isLocked || !layer.isEditable);
    if (locked) throw this.refusal("LAYER_LOCKED", `This would erase the locked layer '${locked.name}'. Nothing was changed.`);
  }

  private requirePixelLayer(layer: MockLayer): void {
    if (layer.isTilemap) {
      throw this.refusal("TILEMAP_LAYER", `Layer '${layer.name}' is a tilemap. Use set_tiles to place tiles or set_tile_pixels to paint a tile.`);
    }
  }

  private resolvePixelLayer(params: Record<string, any>): MockLayer {
    const layer = this.resolveTargetLayer(params, true);
    this.requirePixelLayer(layer);
    return layer;
  }

  public resolveTargetFrame(rawFrame: any): MockFrame {
    if (rawFrame !== undefined) {
      if (typeof rawFrame !== "number" || !Number.isInteger(rawFrame) || rawFrame < 1 || rawFrame > this.frames.length) {
        throw new Error(`Invalid frame: ${rawFrame}`);
      }
      const f = this.frames.find((fr) => fr.frameNumber === rawFrame);
      if (!f) throw new Error(`Invalid frame: ${rawFrame}`);
      return f;
    }
    const current = this.frames.find((fr) => fr.frameNumber === this.activeFrameNumber);
    return current ?? this.frames[0];
  }

  /** By name, or by the identifier that every reading gives. */
  private findLayer(reference: string): MockLayer {
    const named = this.layers.filter((layer) => layer.name === reference);
    const found = this.layers.find((layer) => this.idOf(layer) === reference) ?? named[0];
    if (!found) throw new Error(`Layer '${reference}' not found.`);
    if (found.name === reference && named.length > 1) {
      const choices = named.map((layer) => `${this.idOf(layer)} (layerIndex ${layer.index + 1})`).join(", ");
      throw this.refusal("AMBIGUOUS_LAYER", `Ambiguous layer name '${reference}'. Use the layerId of one of them in its place: ${choices}.`);
    }
    return found;
  }

  private findGroup(reference: string): MockLayer {
    const group = this.findLayer(reference);
    if (!group.isGroup) throw new Error(`Layer '${group.name}' is not a group.`);
    return group;
  }

  private idOf(layer: MockLayer): string {
    return layer.uuid ??= randomUUID();
  }

  private sharesName(layer: MockLayer): boolean {
    return this.layers.some((other) => other !== layer && other.name === layer.name);
  }

  /** In the order of the editor: by the first frame, and the longer ones first. */
  private listTags(): object[] {
    return [...this.tags].sort((left, right) => left.from - right.from || right.to - left.to).map(({ data: _data, events, ...tag }) => ({ ...tag, ...(events ? { events: structuredClone(events) } : {}) }));
  }

  private describeNewLayer(layer: MockLayer): { layerId: string; warnings?: string[] } {
    const warning = `Another layer is also named '${layer.name}'. Refer to each one by its layerId.`;
    return { layerId: this.idOf(layer), ...(this.sharesName(layer) ? { warnings: [warning] } : {}) };
  }

  /** The cel and the ones linked to it. */
  private linkedCels(cel: MockCel): MockCel[] {
    return [...this.cels.values()].filter((other) => other.layerIndex === cel.layerIndex && other.imageId === cel.imageId);
  }

  /** Frames that show the same linked cel, so that they changed too. */
  private linkedFrames(layerIndex: number, frameNumber: number): number[] {
    const cel = this.cels.get(`${layerIndex}:${frameNumber}`);
    return cel ? this.linkedCels(cel).map((other) => other.frameNumber).filter((other) => other !== frameNumber).sort((left, right) => left - right) : [];
  }

  private wroteTo(layer: MockLayer, frameNumber: number, changed: boolean): object {
    const linked = changed ? this.linkedFrames(layer.index, frameNumber) : [];
    return {
      layer: layer.name, frameNumber,
      ...(this.sharesName(layer) ? { layerId: this.idOf(layer) } : {}),
      ...(linked.length > 0 ? { alsoChangedFrames: linked } : {}),
    };
  }

  public resolveAnyLayer(params: Record<string, any>, nameKey = "layerName", indexKey = "layerIndex"): MockLayer {
    const byName = params[nameKey] === undefined ? undefined : this.findLayer(params[nameKey]);
    const index = params[indexKey];
    const byIndex = index === undefined ? undefined : this.layers[index - 1];
    if (index !== undefined && !byIndex) throw new Error(`Invalid ${indexKey}: ${index}. The sprite has layers 1 to ${this.layers.length}, from the bottom.`);
    if (byName && byIndex && byName !== byIndex) throw new Error("Conflicting layer selectors.");
    const layer = byName ?? byIndex ?? this.layers.find((item) => item.index === this.activeLayerIndex) ?? this.layers[0];
    if (!layer) throw new Error("No target layer available.");
    return layer;
  }

  private refusal(code: string, message: string): Error {
    return Object.assign(new Error(message), { code });
  }

  private recordChange(entry: PixelJournalEntry): void {
    this.changeJournal.push(entry);
    if (this.changeJournal.length > MAX_CHANGE_JOURNAL_ENTRIES) this.changeJournal.shift();
  }

  private finishMutation(
    params: Record<string, any>,
    result: Record<string, any>,
    bounds: MockCelBounds,
    scope: string,
    frameNumber = this.activeFrameNumber,
    fullRefreshRequired = false
  ): Record<string, any> {
    this.revision++;
    this.pushUndo(scope === "animation" ? "batch_animation_edits" : scope);
    this.recordChange({
      revision: this.revision,
      pixelsChanged: 0,
      bounds: { ...bounds },
      scope,
      fullRefreshRequired,
      reason: "mcp_mutation",
    });
    return {
      success: true,
      changed: true,
      ...result,
      bounds: { ...bounds },
      ...(params.returnPreview ? { preview: this.preview(frameNumber) } : {}),
    };
  }

  /** What a command answers when the sprite already was as asked. */
  private nothingChanged(params: Record<string, any>, result: Record<string, any>, bounds: MockCelBounds = this.canvasBounds(), frameNumber = this.activeFrameNumber): Record<string, any> {
    return { success: true, changed: false, ...result, bounds: { ...bounds }, ...(params.returnPreview ? { preview: this.preview(frameNumber) } : {}) };
  }

  private clip({ x, y, width, height }: MockCelBounds): MockCelBounds {
    const left = Math.max(0, x), top = Math.max(0, y);
    return { x: left, y: top, width: Math.min(this.width, x + width) - left, height: Math.min(this.height, y + height) - top };
  }

  /** The limit of a batch is for lists of pixels that the client sends. */
  private paintArea(params: Record<string, any>): any {
    this.paintingArea = true;
    try { return this.executeCommand("set_pixels", params); } finally { this.paintingArea = false; }
  }

  private canvasBounds(): MockCelBounds {
    return { x: 0, y: 0, width: this.width, height: this.height };
  }

  private selectionBounds(): MockCelBounds | null {
    if (this.selectionPixels.size === 0) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const index of this.selectionPixels) {
      const x = index % this.width;
      const y = Math.floor(index / this.width);
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }

  public getStatus(): AsepriteStatusResult {
    const activeLayer = this.layers.find((l) => l.index === this.activeLayerIndex);
    return {
      connected: true,
      documentId: this.hasActiveSprite ? this.documentId : null,
      openDocuments: this.hasActiveSprite ? [{ documentId: this.documentId, filename: this.filename, isModified: this.savedRevision !== this.revision, isActive: true }] : [],
      hasActiveSprite: this.hasActiveSprite,
      filename: this.hasActiveSprite ? this.filename : "",
      width: this.hasActiveSprite ? this.width : 0,
      height: this.hasActiveSprite ? this.height : 0,
      colorMode: this.hasActiveSprite ? this.colorMode : "",
      layersCount: this.hasActiveSprite ? this.siblingsOf(null).length : 0,
      framesCount: this.hasActiveSprite ? this.frames.length : 0,
      activeLayer: this.hasActiveSprite && activeLayer ? activeLayer.name : "",
      activeLayerId: this.hasActiveSprite && activeLayer ? this.idOf(activeLayer) : "",
      activeFrame: this.hasActiveSprite ? this.activeFrameNumber : 1,
      revision: this.hasActiveSprite ? this.revision : 0,
      painting: { steps: false },
    };
  }

  public clientLeft(client: string): void {
    if (this.reservation?.client === client) this.reservation = null;
  }

  /** The same refusals that the bridge gives before running a command that comes from a server. */
  public requireDocument(command: string, params: Record<string, any>, wanted?: BridgeDocumentRef, client = "daemon"): void {
    this.client = client;
    if (!wanted) {
      if (needsDocument(command, params)) throw this.refusal("DOCUMENT_REQUIRED", `'${command}' must say which sprite it is for. Read the active sprite first.`);
      return;
    }
    if (!this.hasActiveSprite || wanted.id !== this.documentId) {
      throw this.refusal("DOCUMENT_CLOSED", "Nothing was done: the sprite that this was for is not open any more.");
    }
    if (this.reservation && Date.now() >= this.reservation.until) this.reservation = null;
    if (this.reservation && this.reservation.client !== client && needsDocument(command, params)) {
      const left = Math.ceil((this.reservation.until - Date.now()) / 1000);
      throw this.refusal("DOCUMENT_RESERVED", `Nothing was done: another conversation is working on this sprite (${this.reservation.reason}). Wait for it, and try again in up to ${left} seconds. Reading still works.`);
    }
    if (wanted.revision !== undefined && wanted.revision !== this.revision) {
      throw this.refusal("REVISION_CHANGED", `Nothing was done: the sprite is at revision ${this.revision}, and this was for revision ${wanted.revision}. Someone changed it. Read it again and decide with what it shows now.`);
    }
  }

  /** Runs a command that comes from a server, on the layer and the frame that the server knows as the active ones. */
  public runFor(command: string, params: Record<string, any>, wanted?: BridgeDocumentRef): any {
    const position = () => {
      const layer = this.layers.find((item) => item.index === this.activeLayerIndex);
      return { layer: layer ? this.idOf(layer) : "", layerName: layer?.name ?? "", frame: this.activeFrameNumber };
    };
    const user = { activeLayerIndex: this.activeLayerIndex, activeFrameNumber: this.activeFrameNumber };
    this.activeLayerIndex = this.layers.find((item) => this.idOf(item) === wanted?.layer)?.index ?? this.activeLayerIndex;
    this.activeFrameNumber = wanted?.frame ?? this.activeFrameNumber;
    const start = position();
    let moved = false;
    try {
      const result = this.executeCommand(command, params);
      const end = position();
      moved = end.layer !== start.layer || end.frame !== start.frame;
      return this.hasActiveSprite ? { ...result, active: { ...end, moved } } : result;
    } finally {
      if (!moved && wanted) Object.assign(this, user);
    }
  }

  public executeCommand(command: string, params: Record<string, any>): any {
    this.commandDepth++;
    if (this.commandDepth === 1) {
      this.runningCommand = command;
      this.snapshotBefore = isUndoable(command) ? this.takeSnapshot() : null;
      this.approximatedColors.clear();
    }
    try {
      const result = this.runCommand(command, params);
      if (this.commandDepth === 1 && this.approximatedColors.size > 0) {
        result.approximatedColors = [...this.approximatedColors.values()].slice(0, 32);
        result.approximatedColorCount = this.approximatedColors.size;
      }
      if (this.commandDepth === 1) Object.assign(result, { documentId: this.hasActiveSprite ? this.documentId : null, revision: this.hasActiveSprite ? this.revision : 0 });
      return result;
    } finally {
      this.commandDepth--;
    }
  }

  /** Paints the points of a shape that fall inside the canvas, however large the shape is. */
  /** What `withinSelection` lets a command paint. */
  private maskOf(params: Record<string, any>): (point: { x: number; y: number }) => boolean {
    if (!params.withinSelection) return () => true;
    if (this.selectionPixels.size === 0) throw this.refusal("NO_SELECTION", "Nothing was done: nothing is selected. Use set_selection first, or leave withinSelection out.");
    return ({ x, y }) => this.selectionPixels.has(y * this.width + x);
  }

  private paintShape(params: Record<string, any>, names: string[], draw: (add: (x: number, y: number) => void) => void): any {
    if (!this.hasActiveSprite) throw new Error("No active sprite open in Aseprite.");
    for (const name of names) {
      if (Math.abs(params[name]) > 1_000_000) throw this.refusal("INVALID_PARAMS", `'${name}' must be between -1000000 and 1000000.`);
    }
    const pixels = new Map<number, { x: number; y: number; color: string }>();
    const takes = this.maskOf(params);
    draw((x, y) => {
      if (x < 0 || y < 0 || x >= this.width || y >= this.height || !takes({ x, y })) return;
      pixels.set(y * this.width + x, { x, y, color: params.color });
    });
    const { layerName, layerIndex, frameNumber, returnPreview, color } = params;
    return this.paintArea({ layerName, layerIndex, frameNumber, returnPreview, pixels: pixels.size > 0 ? [...pixels.values()] : [{ x: -1, y: -1, color }] });
  }

  private describeDocument(): Record<string, unknown> {
    return { success: true, filename: this.filename, width: this.width, height: this.height, frames: this.frames.length, isModified: this.savedRevision !== this.revision };
  }

  private runCommand(command: string, params: Record<string, any>): any {
    switch (command) {
      case "aseprite_status":
        return this.getStatus();

      case "get_sprite_info":
        if (!this.hasActiveSprite) throw new Error("No active sprite open in Aseprite.");
        return {
          width: this.width,
          height: this.height,
          colorMode: this.colorMode,
          layers: this.siblingsOf(null).map((layer) => ({
            layerId: this.idOf(layer),
            layerIndex: layer.index + 1,
            name: layer.name,
            isVisible: layer.isVisible,
            isEditable: layer.isEditable && !layer.isLocked,
            opacity: layer.opacity,
            blendMode: layer.isGroup ? null : layer.blendMode,
            isGroup: layer.isGroup,
            isBackground: layer.isBackground,
          })),
          frames: this.frames.map((f) => ({ frameNumber: f.frameNumber, duration: Math.round(f.duration * 1000) })),
          activeLayer: this.layers.find((l) => l.index === this.activeLayerIndex)?.name ?? "",
          activeLayerId: this.idOf(this.layers.find((l) => l.index === this.activeLayerIndex) ?? this.layers[0]),
          activeFrame: this.activeFrameNumber,
        };

      case "get_canvas": {
        if (!this.hasActiveSprite) throw new Error("No active sprite open in Aseprite.");
        const targetFrame = this.resolveTargetFrame(params.frameNumber);
        const frameNum = targetFrame.frameNumber;
        let targetLayer: MockLayer | undefined;
        if (params.layerName !== undefined) {
          targetLayer = this.findLayer(params.layerName);
          if (targetLayer.isGroup) throw new Error("Cannot render group layer.");
        }
        const whole = Buffer.from(this.frameRgbaBase64(frameNum, targetLayer), "base64");
        const region = params.region ? this.clip(params.region) : null;
        if (region && (region.width < 1 || region.height < 1)) throw new Error("The region is outside the canvas.");
        const { x: left, y: top, width, height } = region ?? this.canvasBounds();
        const rows = Array.from({ length: height }, (_, row) => whole.subarray(((top + row) * this.width + left) * 4, ((top + row) * this.width + left + width) * 4));
        return {
          width,
          height,
          frameNumber: frameNum,
          rgbaBase64: Buffer.concat(rows).toString("base64"),
          ...(region ? { region } : {}),
          ...(targetLayer ? { layer: { layerId: this.idOf(targetLayer), name: targetLayer.name, layerIndex: targetLayer.index + 1 } } : {}),
        };
      }

      case "get_pixel_grid": {
        if (!this.hasActiveSprite) throw new Error("No active sprite open in Aseprite.");
        const targetLayer = this.resolveTargetLayer(params, false);
        const targetFrame = this.resolveTargetFrame(params.frameNumber);
        const frameNum = targetFrame.frameNumber;

        let rx = 0;
        let ry = 0;
        let rw = this.width;
        let rh = this.height;

        if (params.region !== undefined) {
          const { x, y, width, height } = params.region;
          if (typeof x !== "number" || !Number.isInteger(x) || x < 0 ||
              typeof y !== "number" || !Number.isInteger(y) || y < 0) {
            throw new Error("Region coordinates (x, y) must be non-negative integers.");
          }
          if (typeof width !== "number" || !Number.isInteger(width) || width <= 0 ||
              typeof height !== "number" || !Number.isInteger(height) || height <= 0) {
            throw new Error("Region dimensions (width, height) must be positive integers.");
          }
          if (x >= this.width || y >= this.height) {
            throw new Error("Region origin outside canvas bounds.");
          }
          rx = x;
          ry = y;
          rw = Math.min(width, this.width - x);
          rh = Math.min(height, this.height - y);
        }

        const format = params.format ?? "hex";
        const isIndexed = this.colorMode === "indexed";
        const grid: any[] = [];
        const paletteList: string[] = [];
        const paletteMap = new Map<string, number>();

        for (let y = ry; y < ry + rh; y++) {
          const row: any[] = [];
          for (let x = rx; x < rx + rw; x++) {
            const colorInt = this.getLayerPixel(targetLayer, frameNum, x, y).color;
            if (format === "hex") {
              row.push(rgbaToHex(colorInt));
            } else if (format === "rgba") {
              row.push(unpackRgba(colorInt));
            } else if (format === "indexed") {
              row.push(isIndexed ? (colorInt === 0 ? 0 : this.palette.indexOf(colorInt, 1)) : colorInt);
            } else if (format === "compact") {
              const hex = rgbaToHex(colorInt);
              if (!paletteMap.has(hex)) {
                paletteList.push(hex);
                paletteMap.set(hex, paletteList.length - 1);
              }
              row.push(paletteMap.get(hex)!);
            }
          }
          grid.push(row);
        }

        const res: any = {
          width: rw,
          height: rh,
          format,
          grid,
          indexedSource: isIndexed,
        };
        if (params.region !== undefined) {
          res.origin = { x: rx, y: ry };
          res.region = { x: rx, y: ry, width: rw, height: rh };
        }
        if (format === "compact") res.palette = paletteList;
        return res;
      }

      case "inspect_sprite": {
        const canvasRes = this.executeCommand("get_canvas", params);
        const gridRes = params.includePixels === false ? undefined : this.executeCommand("get_pixel_grid", { ...params, format: params.format ?? "compact" });
        return {
          width: canvasRes.width,
          height: canvasRes.height,
          rgbaBase64: canvasRes.rgbaBase64,
          activeLayer: this.layers.find((l) => l.index === this.activeLayerIndex)?.name ?? "",
          activeFrame: this.activeFrameNumber,
          ...(gridRes ? { pixelGrid: gridRes } : {}),
        };
      }

      case "set_pixels": {
        if (!this.hasActiveSprite) throw new Error("No active sprite open in Aseprite.");
        const pixels: Array<{ x: number; y: number; color: string }> = params.pixels;
        if (this.collecting) return void this.collecting.push(...pixels);
        if (!pixels || pixels.length === 0) throw new Error("No pixels provided.");
        if (pixels.length > MAX_PIXELS_BATCH && !this.paintingArea) {
          throw new Error(`Pixel batch size exceeds maximum allowed (${MAX_PIXELS_BATCH})`);
        }

        const targetLayer = this.resolvePixelLayer(params);
        const targetFrame = this.resolveTargetFrame(params.frameNumber);
        const layerIdx = targetLayer.index;
        const frameNum = targetFrame.frameNumber;

        const edit = this.planPixelEdit(
          this.cels.get(`${layerIdx}:${frameNum}`),
          pixels.map((pixel) => ({ x: pixel.x, y: pixel.y, color: this.encodeColor(pixel.color) }))
        );
        const modifiedCount = edit.changes.length;
        if (modifiedCount > 0) {
          this.applyPixelEdit(layerIdx, frameNum, edit);
          this.revision++;
          this.pushUndo("set_pixels");
          this.recordChange({
            revision: this.revision,
            pixelsChanged: modifiedCount,
            bounds: { ...edit.bounds },
            scope: "pixels",
            fullRefreshRequired: false,
            reason: "mcp_mutation",
            layerId: this.idOf(targetLayer),
            frameNumber: frameNum,
          });
        }

        const out: any = {
          pixelsModified: modifiedCount,
          pixelsChanged: modifiedCount,
          bounds: edit.bounds,
          ...this.wroteTo(targetLayer, frameNum, modifiedCount > 0),
        };
        if (params.returnPreview) {
          out.preview = this.preview(frameNum);
        }
        return out;
      }

      // The simulated editor lets paint without an authorization, as the user can choose in the real one.
      case "paint_intervention": {
        const strokes: Array<Record<string, any>> = params.strokes;
        const [layer, frame] = [this.resolvePixelLayer(params), this.resolveTargetFrame(params.frameNumber)];
        if (strokes.length < 1 || strokes.length > 256) throw new Error("Give between 1 and 256 strokes.");
        const pixels: Array<{ x: number; y: number; color: string }> = [];
        strokes.forEach((stroke, index) => {
          const wrong = (what: string) => this.refusal("INVALID_PARAMS", `Stroke ${index + 1} ${what}.`);
          const kinds = ["pixels", "erase", "line", "rectangle", "ellipse"].filter((name) => stroke[name] !== undefined);
          if (kinds.length > 1) throw wrong("has more than one kind");
          const [kind] = kinds;
          if (!kind) throw wrong("needs pixels, erase, line, rectangle or ellipse");
          if (kind !== "erase" && typeof stroke.color !== "string") throw wrong("needs a color");
          if (kind === "pixels" || kind === "erase") {
            for (const [x, y] of stroke[kind]) pixels.push({ x, y, color: kind === "erase" ? "#00000000" : stroke.color });
            return;
          }
          const [a, b, c, d] = stroke[kind];
          if (kind !== "line" && (c < 1 || d < 1)) throw wrong("needs a width and a height of 1 or more");
          this.collecting = pixels;
          try {
            this.executeCommand(`draw_${kind}`, kind === "line"
              ? { x1: a, y1: b, x2: c, y2: d, color: stroke.color, thickness: stroke.thickness } : { x: a, y: b, width: c, height: d, color: stroke.color });
          } finally { this.collecting = null; }
        });
        return this.paintArea({ pixels, layerName: this.idOf(layer), frameNumber: frame.frameNumber, returnPreview: params.returnPreview });
      }

      case "observe_painting": {
        if (!this.hasActiveSprite) throw new Error("No active sprite open in Aseprite.");
        const [layer, frame] = [this.resolvePixelLayer(params), this.resolveTargetFrame(params.frameNumber)];
        const rgbaBase64 = this.frameRgbaBase64(frame.frameNumber);
        return {
          width: this.width, height: this.height, rgbaBase64, layer: layer.name, layerId: this.idOf(layer), frameNumber: frame.frameNumber,
          hash: createHash("md5").update(rgbaBase64).digest("hex").slice(0, 16), steps: false,
        };
      }

      case "undo_intervention":
        throw new Error("There is no intervention of yours to undo in this sprite.");

      case "get_painting_log":
        if (!this.hasActiveSprite) throw new Error("No active sprite open in Aseprite.");
        return { success: true, steps: false, limits: { pixels: 64, fill: 4096, area: 576 }, total: 0, interventions: [] };

      case "set_pixel":
        return this.executeCommand("set_pixels", {
          ...params,
          pixels: [{ x: params.x, y: params.y, color: params.color }],
        });

      case "erase_pixels": {
        const points: Array<{ x: number; y: number }> = params.points ?? [];
        if (points.length > MAX_PIXELS_BATCH) {
          throw new Error(`Points batch size exceeds maximum allowed (${MAX_PIXELS_BATCH})`);
        }
        return this.executeCommand("set_pixels", {
          ...params,
          pixels: points.map((pt) => ({ x: pt.x, y: pt.y, color: "#00000000" })),
        });
      }

      case "batch_animation_edits": {
        if (!this.hasActiveSprite) throw new Error("No active sprite open in Aseprite.");
        if (!params || typeof params !== "object") throw new Error("params must be an object.");

        const payloadBytes = Buffer.byteLength(JSON.stringify(params), "utf8");
        if (payloadBytes > MAX_ANIMATION_BATCH_PAYLOAD_BYTES) {
          throw new Error("Payload exceeds maximum size of 4 MiB.");
        }

        const isDenseArray = (t: unknown): t is any[] => {
          if (!Array.isArray(t)) return false;
          const keys = Object.keys(t);
          if (keys.length !== t.length) return false;
          for (let i = 0; i < t.length; i++) {
            if (t[i] === undefined) return false;
          }
          return true;
        };

        const operations = params.operations;
        if (!isDenseArray(operations)) {
          throw new Error("operations must be a dense array.");
        }
        if (operations.length < 1 || operations.length > MAX_ANIMATION_BATCH_OPERATIONS) {
          throw new Error(`Operations count must be between 1 and ${MAX_ANIMATION_BATCH_OPERATIONS}.`);
        }

        const ALLOWED_OPS = new Set(["set_pixels", "erase_pixels", "set_cel_position", "set_cel_opacity", "set_frame_duration"]);

        let totalPixelsAndPoints = 0;
        const resolvedFramesSet = new Set<number>();
        const resolvedFramesList: number[] = [];
        const plans: any[] = [];
        const layerOpFlags = new Map<number, Map<number, { hasPixel: boolean; hasPosition: boolean }>>();

        for (let idx = 0; idx < operations.length; idx++) {
          const op = operations[idx];
          if (!op || typeof op !== "object") {
            throw new Error(`Operation at index ${idx} must be an object.`);
          }
          const opName = op.op;
          if (typeof opName !== "string" || !ALLOWED_OPS.has(opName)) {
            throw new Error(`Disallowed or unsupported operation '${opName}' at index ${idx}.`);
          }

          if (opName === "set_pixels" || opName === "erase_pixels") {
            const layer = this.resolvePixelLayer(op);
            const frame = this.resolveTargetFrame(op.frameNumber);
            const fn = frame.frameNumber;
            if (!resolvedFramesSet.has(fn)) {
              resolvedFramesSet.add(fn);
              resolvedFramesList.push(fn);
            }

            let layerFlags = layerOpFlags.get(layer.index);
            if (!layerFlags) {
              layerFlags = new Map();
              layerOpFlags.set(layer.index, layerFlags);
            }
            let flags = layerFlags.get(fn);
            if (!flags) {
              flags = { hasPixel: false, hasPosition: false };
              layerFlags.set(fn, flags);
            }
            if (flags.hasPosition) {
              throw new Error(`Cannot combine pixel edits and set_cel_position on the same cel at layer '${layer.name}', frame ${fn} (ambiguous semantics).`);
            }
            flags.hasPixel = true;

            if (opName === "set_pixels") {
              const pxList = op.pixels;
              if (!isDenseArray(pxList) || pxList.length < 1 || pxList.length > MAX_PIXELS_BATCH) {
                throw new Error(`set_pixels at index ${idx} requires dense pixels array between 1 and ${MAX_PIXELS_BATCH}.`);
              }
              totalPixelsAndPoints += pxList.length;
              const validatedPixels: Array<{ x: number; y: number; color: number }> = [];
              for (let pIdx = 0; pIdx < pxList.length; pIdx++) {
                const p = pxList[pIdx];
                if (!p || typeof p.x !== "number" || typeof p.y !== "number" || !Number.isInteger(p.x) || !Number.isInteger(p.y)) {
                  throw new Error(`Invalid pixel coordinates at op ${idx}, pixel ${pIdx}.`);
                }
                if (p.x < 0 || p.x >= this.width || p.y < 0 || p.y >= this.height) {
                  throw new Error(`Pixel coordinate (${p.x}, ${p.y}) out of canvas bounds at op ${idx}.`);
                }
                if (typeof p.color !== "string") {
                  throw new Error(`Pixel color must be a hex string at op ${idx}, pixel ${pIdx}.`);
                }
                const nativeColor = this.encodeColor(p.color);
                validatedPixels.push({ x: p.x, y: p.y, color: nativeColor });
              }
              plans.push({ op: "set_pixels", layer, frame, pixels: validatedPixels });
            } else {
              const ptList = op.points;
              if (!isDenseArray(ptList) || ptList.length < 1 || ptList.length > MAX_PIXELS_BATCH) {
                throw new Error(`erase_pixels at index ${idx} requires dense points array between 1 and ${MAX_PIXELS_BATCH}.`);
              }
              totalPixelsAndPoints += ptList.length;
              const validatedPoints: Array<{ x: number; y: number; color: number }> = [];
              for (let ptIdx = 0; ptIdx < ptList.length; ptIdx++) {
                const pt = ptList[ptIdx];
                if (!pt || typeof pt.x !== "number" || typeof pt.y !== "number" || !Number.isInteger(pt.x) || !Number.isInteger(pt.y)) {
                  throw new Error(`Invalid point coordinates at op ${idx}, point ${ptIdx}.`);
                }
                if (pt.x < 0 || pt.x >= this.width || pt.y < 0 || pt.y >= this.height) {
                  throw new Error(`Point coordinate (${pt.x}, ${pt.y}) out of canvas bounds at op ${idx}.`);
                }
                validatedPoints.push({ x: pt.x, y: pt.y, color: 0 });
              }
              plans.push({ op: "erase_pixels", layer, frame, points: validatedPoints });
            }
          } else if (opName === "set_cel_position") {
            const layer = this.resolveTargetLayer(op, true);
            const frame = this.resolveTargetFrame(op.frameNumber);
            const fn = frame.frameNumber;
            if (!resolvedFramesSet.has(fn)) {
              resolvedFramesSet.add(fn);
              resolvedFramesList.push(fn);
            }

            let layerFlags = layerOpFlags.get(layer.index);
            if (!layerFlags) {
              layerFlags = new Map();
              layerOpFlags.set(layer.index, layerFlags);
            }
            let flags = layerFlags.get(fn);
            if (!flags) {
              flags = { hasPixel: false, hasPosition: false };
              layerFlags.set(fn, flags);
            }
            if (flags.hasPixel) {
              throw new Error(`Cannot combine pixel edits and set_cel_position on the same cel at layer '${layer.name}', frame ${fn} (ambiguous semantics).`);
            }
            flags.hasPosition = true;

            const celKey = `${layer.index}:${fn}`;
            const cel = this.cels.get(celKey);
            if (!cel) {
              throw new Error("set_cel_position requires an existing cel at target layer and frame.");
            }
            if (typeof op.x !== "number" || typeof op.y !== "number" || !Number.isInteger(op.x) || !Number.isInteger(op.y)) {
              throw new Error(`set_cel_position requires integer x and y at op ${idx}.`);
            }
            plans.push({ op: "set_cel_position", layer, frame, celKey, x: op.x, y: op.y });
          } else if (opName === "set_cel_opacity") {
            const layer = this.resolveTargetLayer(op, true);
            const frame = this.resolveTargetFrame(op.frameNumber);
            const fn = frame.frameNumber;
            if (!resolvedFramesSet.has(fn)) {
              resolvedFramesSet.add(fn);
              resolvedFramesList.push(fn);
            }

            const celKey = `${layer.index}:${fn}`;
            const cel = this.cels.get(celKey);
            if (!cel) {
              throw new Error("set_cel_opacity requires an existing cel at target layer and frame.");
            }
            if (typeof op.opacity !== "number" || !Number.isInteger(op.opacity) || op.opacity < 0 || op.opacity > 255) {
              throw new Error(`set_cel_opacity requires integer opacity 0..255 at op ${idx}.`);
            }
            plans.push({ op: "set_cel_opacity", layer, frame, celKey, opacity: op.opacity });
          } else if (opName === "set_frame_duration") {
            if (typeof op.frameNumber !== "number" || !Number.isInteger(op.frameNumber) || op.frameNumber < 1 || op.frameNumber > this.frames.length) {
              throw new Error(`Invalid frameNumber at op ${idx}.`);
            }
            if (typeof op.durationMs !== "number" || !Number.isInteger(op.durationMs) || op.durationMs < 1 || op.durationMs > MAX_FRAME_DURATION_MS) {
              throw new Error(`durationMs must be an integer between 1 and ${MAX_FRAME_DURATION_MS} at op ${idx}.`);
            }
            const frame = this.frames.find((f) => f.frameNumber === op.frameNumber)!;
            const fn = frame.frameNumber;
            if (!resolvedFramesSet.has(fn)) {
              resolvedFramesSet.add(fn);
              resolvedFramesList.push(fn);
            }
            plans.push({ op: "set_frame_duration", frame, durationMs: op.durationMs });
          }
        }

        if (totalPixelsAndPoints > MAX_PIXELS_BATCH) {
          throw new Error(`Total pixels and points across batch operations exceeds ${MAX_PIXELS_BATCH} limit.`);
        }
        if (resolvedFramesList.length > MAX_ANIMATION_BATCH_FRAMES) {
          throw new Error(`Total resolved frames exceeds limit of ${MAX_ANIMATION_BATCH_FRAMES} frames.`);
        }

        // The result is worked out before anything changes.
        type Target = {
          layerIndex: number; frameNumber: number; points: Array<{ x: number; y: number; color: number }>;
          position?: { x: number; y: number }; opacity?: number;
        };
        const targets = new Map<string, Target>();
        const durations = new Map<number, number>();
        for (const plan of plans) {
          if (plan.op === "set_frame_duration") {
            durations.set(plan.frame.frameNumber, plan.durationMs / 1000);
            continue;
          }
          const key = `${plan.layer.index}:${plan.frame.frameNumber}`;
          const target: Target = targets.get(key) ?? { layerIndex: plan.layer.index, frameNumber: plan.frame.frameNumber, points: [] };
          targets.set(key, target);
          if (plan.op === "set_cel_position") target.position = { x: plan.x, y: plan.y };
          else if (plan.op === "set_cel_opacity") target.opacity = plan.opacity;
          else for (const point of plan.pixels ?? plan.points) target.points.push(point);
        }

        let minX = this.width, minY = this.height, maxX = -1, maxY = -1;
        const include = (bounds: MockCelBounds) => {
          minX = Math.min(minX, bounds.x); minY = Math.min(minY, bounds.y);
          maxX = Math.max(maxX, bounds.x + bounds.width - 1); maxY = Math.max(maxY, bounds.y + bounds.height - 1);
        };
        let totalPixelsChanged = 0;
        const framesTouchedSet = new Set<number>();
        const linkedFrames = new Set<number>();
        const actions: Array<() => void> = [];
        for (const [key, target] of targets) {
          const cel = this.cels.get(key);
          const edit = this.planPixelEdit(cel, target.points);
          const updateCel = (change: (cel: MockCel) => MockCel) => () => {
            for (const shown of this.linkedCels(this.cels.get(key)!)) this.cels.set(`${shown.layerIndex}:${shown.frameNumber}`, change(shown));
          };
          const before = actions.length;
          if (edit.changes.length > 0) {
            totalPixelsChanged += edit.changes.length;
            include(edit.bounds);
            actions.push(() => this.applyPixelEdit(target.layerIndex, target.frameNumber, edit));
          }
          const { position, opacity } = target;
          if (cel && position && (position.x !== cel.bounds.x || position.y !== cel.bounds.y)) {
            include(cel.bounds);
            include({ ...cel.bounds, ...position });
            actions.push(updateCel((item) => ({ ...item, bounds: { ...item.bounds, ...position } })));
          }
          if (cel && opacity !== undefined && opacity !== (cel.opacity ?? 255)) {
            include(cel.bounds);
            actions.push(updateCel((item) => ({ ...item, opacity })));
          }
          if (actions.length > before) {
            framesTouchedSet.add(target.frameNumber);
            for (const frameNumber of this.linkedFrames(target.layerIndex, target.frameNumber)) linkedFrames.add(frameNumber);
          }
        }
        for (const [frameNumber, duration] of durations) {
          const frame = this.resolveTargetFrame(frameNumber);
          if (Math.abs(frame.duration - duration) <= 0.0001) continue;
          framesTouchedSet.add(frameNumber);
          actions.push(() => { frame.duration = duration; });
        }
        const finalBounds: MockCelBounds = maxX >= minX && maxY >= minY
          ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
          : { x: 0, y: 0, width: 0, height: 0 };

        if (actions.length === 0) {
          return {
            success: true, changed: false, operationsApplied: 0, framesTouched: 0, pixelsChanged: 0,
            bounds: finalBounds,
            ...(params.returnPreview ? { preview: this.preview() } : {}),
          };
        }
        for (const action of actions) action();
        const others = [...linkedFrames].filter((frameNumber) => !framesTouchedSet.has(frameNumber)).sort((left, right) => left - right);

        const primaryFrameNumber = resolvedFramesList[0] ?? this.activeFrameNumber;
        const result = this.finishMutation(
          params,
          {
            changed: true,
            operationsApplied: operations.length,
            framesTouched: framesTouchedSet.size,
            pixelsChanged: totalPixelsChanged,
            ...(others.length > 0 ? { alsoChangedFrames: others } : {}),
          },
          finalBounds,
          "animation",
          primaryFrameNumber
        );

        // Adjust changeJournal entry for this revision to reflect totalPixelsChanged
        const journalEntry = this.changeJournal.find((e) => e.revision === this.revision);
        if (journalEntry) {
          journalEntry.pixelsChanged = totalPixelsChanged;
        }

        return result;
      }

      case "undo":
      case "redo": {
        if (!this.hasActiveSprite) throw new Error("No active sprite.");
        const back = command === "undo";
        const [from, to] = back ? [this.undoStack, this.redoStack] : [this.redoStack, this.undoStack];
        const since = params.mark ? this.since(params.mark) : null;
        const mine = [this.client, since?.client];
        const count = since?.count ?? params.steps ?? 1;
        if (count < 1 && !since) throw new Error("steps must be 1 or more.");
        const left = () => ({ undoLeft: this.undoStack.length, redoLeft: this.redoStack.length });
        if (count === 0) return this.nothingChanged(params, { steps: [], ...left() });
        if (from.length === 0) throw this.refusal(back ? "NOTHING_TO_UNDO" : "NOTHING_TO_REDO", `Nothing was done: the sprite has nothing to ${command}.`);
        if (count > from.length) throw this.refusal("INVALID_PARAMS", `Nothing was done: the sprite has only ${from.length} steps to ${command}.`);
        const steps = from.slice(-count).reverse();
        if (!params.includeOthers && steps.some((step) => !mine.includes(back ? step.client ?? undefined : step.undoneBy ?? undefined))) {
          throw this.refusal("STEP_OF_OTHERS", `Nothing was done: some of these ${count} steps were not ${back ? "made" : "undone"} by you. Use includeOthers: true only when the user asks to ${command} it.`);
        }
        const { activeFrameNumber: frame } = this;
        const layer = this.layers.find((item) => item.index === this.activeLayerIndex)?.uuid;
        for (const step of steps) {
          from.pop();
          this.restoreSnapshot(back ? step.before : step.after);
          if (back) step.undoneBy = this.client;
          to.push(step);
        }
        this.activeFrameNumber = Math.min(frame, this.frames.length);
        this.activeLayerIndex = this.layers.find((item) => item.uuid === layer)?.index ?? this.activeLayerIndex;
        return this.finishMutation(params, { steps: steps.map((step) => this.describeStep(step, mine)), ...left() }, this.canvasBounds(), command, this.activeFrameNumber, true);
      }

      case "get_history": {
        if (!this.hasActiveSprite) throw new Error("No active sprite.");
        const since = params.mark ? this.since(params.mark) : null;
        const count = since?.count ?? params.limit ?? 20;
        const steps = (count > 0 ? this.undoStack.slice(-count).reverse() : []).map((step) => this.describeStep(step, [this.client, since?.client]));
        return {
          success: true, steps, others: steps.filter((step) => step.by !== "you").length,
          undoLeft: this.undoStack.length, redoLeft: this.redoStack.length, mark: this.mark(),
        };
      }

      case "new_sprite": {
        const w = params.width ?? 32;
        const h = params.height ?? 32;
        this.reset(w, h);
        if (params.colorMode) this.colorMode = params.colorMode;
        if (this.colorMode === "indexed") this.palette = Uint32Array.from(["#0000", ...STARTING_COLORS.map((hex) => `#${hex}`)].map(hexToRgba));
        return {
          success: true,
          width: this.width,
          height: this.height,
          colorMode: this.colorMode,
          ...(params.returnPreview ? { preview: this.preview(1) } : {}),
        };
      }

      case "draw_line": {
        const { x1, y1, x2, y2, thickness = 1 } = params;
        const steep = Math.abs(y2 - y1) > Math.abs(x2 - x1);
        const [from, to, base, target, limit] = steep ? [y1, y2, x1, x2, this.height] : [x1, x2, y1, y2, this.width];
        const [length, rise] = [Math.abs(to - from), Math.abs(target - base)];
        return this.paintShape(params, ["x1", "y1", "x2", "y2"], (add) => {
          for (let offset = 0; offset <= length; offset++) {
            const main = from + Math.sign(to - from) * offset;
            if (main < 1 - thickness || main >= limit) continue;
            const cross = length === 0 ? base : base + Math.sign(target - base) * Math.floor((2 * offset * rise + length - 1) / (2 * length));
            for (let tx = 0; tx < thickness; tx++) {
              for (let ty = 0; ty < thickness; ty++) add((steep ? cross : main) + tx, (steep ? main : cross) + ty);
            }
          }
        });
      }

      case "draw_rectangle": {
        const { x, y, width, height, filled = false } = params;
        return this.paintShape(params, ["x", "y", "width", "height"], (add) => {
          for (let py = Math.max(0, y); py < Math.min(this.height, y + height); py++) {
            for (let px = Math.max(0, x); px < Math.min(this.width, x + width); px++) {
              if (filled || py === y || py === y + height - 1 || px === x || px === x + width - 1) add(px, py);
            }
          }
        });
      }

      case "draw_ellipse": {
        const { x, y, width, height, filled = false } = params;
        const starts = ellipseStarts(width, height);
        const inside = (px: number, py: number) => px >= x + starts[py - y] && px < x + width - starts[py - y];
        return this.paintShape(params, ["x", "y", "width", "height"], (add) => {
          for (let py = Math.max(0, y); py < Math.min(this.height, y + height); py++) {
            for (let px = Math.max(0, x); px < Math.min(this.width, x + width); px++) {
              const edge = !inside(px - 1, py) || !inside(px + 1, py) || !inside(px, py - 1) || !inside(px, py + 1);
              if (inside(px, py) && (filled || edge)) add(px, py);
            }
          }
        });
      }

      case "flood_fill": {
        const { x, y, color, tolerance = 0 } = params;
        if (typeof x !== "number" || typeof y !== "number" || x < 0 || x >= this.width || y < 0 || y >= this.height) {
          throw new Error(`Seed coordinate (${x}, ${y}) out of bounds`);
        }

        const targetLayer = this.resolvePixelLayer(params);
        const targetFrame = this.resolveTargetFrame(params.frameNumber);
        const cel = this.cels.get(`${targetLayer.index}:${targetFrame.frameNumber}`);
        const targetColor = (cel ? this.getCelPixel(cel, x, y) : 0);
        const newColor = this.encodeColor(color);
        this.maskOf(params);
        if (targetColor === newColor && tolerance === 0) {
          return {
            pixelsModified: 0,
            pixelsChanged: 0,
            bounds: { x: 0, y: 0, width: 0, height: 0 },
            ...this.wroteTo(targetLayer, targetFrame.frameNumber, false),
          };
        }

        const targetUnpacked = unpackRgba(targetColor);
        const pixelsToPaint: Array<{ x: number; y: number; color: string }> = [];

        if (params.contiguous === false) {
          for (let cy = 0; cy < this.height; cy++) {
            for (let cx = 0; cx < this.width; cx++) {
              const c = unpackRgba(cel ? this.getCelPixel(cel, cx, cy) : 0);
              if (isClose(c, targetUnpacked, tolerance)) {
                pixelsToPaint.push({ x: cx, y: cy, color });
              }
            }
          }
        } else {
          const visited = new Uint8Array(this.width * this.height);
          const queue: Array<[number, number]> = [[x, y]];
          let head = 0;
          visited[y * this.width + x] = 1;

          while (head < queue.length) {
            const [cx, cy] = queue[head++];
            pixelsToPaint.push({ x: cx, y: cy, color });

            const neighbors: Array<[number, number]> = [
              [cx + 1, cy],
              [cx - 1, cy],
              [cx, cy + 1],
              [cx, cy - 1],
            ];

            for (const [nx, ny] of neighbors) {
              if (nx >= 0 && nx < this.width && ny >= 0 && ny < this.height) {
                const idx = ny * this.width + nx;
                if (!visited[idx]) {
                  visited[idx] = 1;
                  const c = unpackRgba(cel ? this.getCelPixel(cel, nx, ny) : 0);
                  if (isClose(c, targetUnpacked, tolerance)) {
                    queue.push([nx, ny]);
                  }
                }
              }
            }
          }
        }

        const chosen = pixelsToPaint.filter(this.maskOf(params));
        if (chosen.length === 0) {
          return { pixelsModified: 0, pixelsChanged: 0, bounds: { x: 0, y: 0, width: 0, height: 0 }, ...this.wroteTo(targetLayer, targetFrame.frameNumber, false) };
        }
        return this.paintArea({
          ...params,
          layerIndex: targetLayer.index + 1,
          frameNumber: targetFrame.frameNumber,
          pixels: chosen,
        });
      }

      case "replace_color": {
        const { fromColor, toColor, tolerance = 0 } = params;
        const targetLayer = this.resolvePixelLayer(params);
        const targetFrame = this.resolveTargetFrame(params.frameNumber);
        const cel = this.cels.get(`${targetLayer.index}:${targetFrame.frameNumber}`);

        const fromInt = hexToRgba(fromColor);
        const fromUnpacked = unpackRgba(fromInt);

        const pixelsToPaint: Array<{ x: number; y: number; color: string }> = [];
        for (let y = 0; y < this.height; y++) {
          for (let x = 0; x < this.width; x++) {
            const current = cel ? this.getCelPixel(cel, x, y) : 0;
            const c = unpackRgba(current);
            if (isClose(c, fromUnpacked, tolerance)) {
              pixelsToPaint.push({ x, y, color: toColor });
            }
          }
        }

        const chosen = pixelsToPaint.filter(this.maskOf(params));
        if (chosen.length === 0) {
          return {
            pixelsModified: 0,
            pixelsChanged: 0,
            bounds: { x: 0, y: 0, width: 0, height: 0 },
            ...this.wroteTo(targetLayer, targetFrame.frameNumber, false),
          };
        }

        return this.paintArea({
          ...params,
          layerIndex: targetLayer.index + 1,
          frameNumber: targetFrame.frameNumber,
          pixels: chosen,
        });
      }

      case "get_changes_since": {
        const since = params.sinceRevision;
        const refreshRequired = (reason: string) => ({
          changed: true,
          sinceRevision: since,
          currentRevision: this.revision,
          sessionId: this.sessionId,
          resyncRequired: true,
          gap: true,
          fullRefreshRequired: true,
          reason,
        });
        if (params.sessionId !== undefined && params.sessionId !== this.sessionId) {
          return refreshRequired("session_changed");
        }
        if (!this.hasActiveSprite || params.documentId !== this.documentId) {
          return refreshRequired(params.documentId === undefined ? "document_unknown" : "document_changed");
        }
        if (typeof since !== "number" || !Number.isInteger(since) || since < 1) {
          return refreshRequired("invalid_revision");
        }

        if (since === this.revision) {
          return {
            changed: false,
            sinceRevision: since,
            currentRevision: this.revision,
            sessionId: this.sessionId,
            resyncRequired: false,
            gap: false,
            pixelsChanged: 0,
            bounds: null,
            changes: [],
          };
        }

        if (since > this.revision || (this.revision - since) > MAX_CHANGE_JOURNAL_ENTRIES) {
          return refreshRequired("revision_out_of_range");
        }

        const journalMap = new Map<number, PixelJournalEntry>();
        for (const entry of this.changeJournal) {
          journalMap.set(entry.revision, entry);
        }

        let totalPixels = 0;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        let fullRefreshRequired = false;
        const changes: PixelJournalEntry[] = [];

        for (let r = since + 1; r <= this.revision; r++) {
          const entry = journalMap.get(r);
          if (!entry) {
            return refreshRequired("journal_gap");
          }
          changes.push(entry);
          totalPixels += entry.pixelsChanged;
          fullRefreshRequired ||= entry.fullRefreshRequired === true;
          if (entry.bounds && entry.bounds.width > 0 && entry.bounds.height > 0) {
            minX = Math.min(minX, entry.bounds.x);
            minY = Math.min(minY, entry.bounds.y);
            maxX = Math.max(maxX, entry.bounds.x + entry.bounds.width - 1);
            maxY = Math.max(maxY, entry.bounds.y + entry.bounds.height - 1);
          }
        }

        return {
          changed: true,
          sinceRevision: since,
          currentRevision: this.revision,
          sessionId: this.sessionId,
          resyncRequired: false,
          gap: false,
          fullRefreshRequired,
          pixelsChanged: totalPixels,
          bounds: Number.isFinite(minX) ? {
            x: minX,
            y: minY,
            width: maxX - minX + 1,
            height: maxY - minY + 1,
          } : null,
          changes,
        };
      }

      // Palette tools
      case "get_palette": {
        const colors: Array<{ index: number; hex: string; rgba: { r: number; g: number; b: number; a: number } }> = [];
        for (let i = 0; i < this.palette.length; i++) {
          const colorInt = this.palette[i];
          colors.push({
            index: i,
            hex: rgbaToHex(colorInt),
            rgba: unpackRgba(colorInt),
          });
        }
        return { count: colors.length, colors };
      }

      case "set_palette_color": {
        const idx = params.index;
        if (idx < 0 || idx >= this.palette.length) throw new Error("Index out of palette bounds.");
        if (rgbaToHex(this.palette[idx]) === rgbaToHex(hexToRgba(params.color))) return this.nothingChanged(params, { index: idx, color: params.color });
        this.palette[idx] = hexToRgba(params.color);
        return this.finishMutation(params, { index: idx, color: params.color }, { x: 0, y: 0, width: this.width, height: this.height }, "palette", this.activeFrameNumber, true);
      }

      case "find_palette_color": {
        const target = unpackRgba(hexToRgba(params.color));
        const findNearest = params.findNearest !== false;
        let bestIdx = 0;
        let minDiff = Infinity;

        for (let i = 0; i < this.palette.length; i++) {
          const c = unpackRgba(this.palette[i]);
          const diff = Math.sqrt(
            Math.pow(c.r - target.r, 2) +
            Math.pow(c.g - target.g, 2) +
            Math.pow(c.b - target.b, 2) +
            Math.pow(c.a - target.a, 2)
          );
          if (diff < minDiff) {
            minDiff = diff;
            bestIdx = i;
          }
          if (diff === 0) break;
        }

        const isExact = minDiff === 0;
        if (!isExact && !findNearest) {
          return {
            success: true,
            found: false,
            exact: false,
          };
        }

        return {
          success: true,
          found: true,
          index: bestIdx,
          hex: rgbaToHex(this.palette[bestIdx]),
          exact: isExact,
          distance: isExact ? 0 : minDiff,
        };
      }

      // Several commands as one, and one writer at a time
      case "run_together": {
        const steps: Array<{ command: string; params?: Record<string, any> }> = params.steps;
        if (steps.length < 1 || steps.length > 4096) throw new Error("Give between 1 and 4096 steps.");
        for (const [index, step] of steps.entries()) {
          const problems = canBeStep(step?.command) ? checkCommandParams(step.command, step.params ?? {}) : ["it is not a command that can be done together with others"];
          if (problems.length > 0) throw this.refusal("INVALID_PARAMS", `Step ${index + 1}: ${problems.join("; ")}.`);
        }
        const { revision, snapshotBefore, undoStack, redoStack, changeJournal } = this;
        const saved = { undoStack: [...undoStack], redoStack: [...redoStack], changeJournal: [...changeJournal] };
        try {
          let { activeFrameNumber: frame } = this;
          const layer = this.layers.find((item) => item.index === this.activeLayerIndex);
          const results = steps.map((step) => {
            const result = this.executeCommand(step.command, step.params ?? {});
            if ((result.createdFrameNumber ?? result.newFrameNumber) <= frame) frame++;
            return result;
          });
          const changed = this.revision !== revision;
          Object.assign(this, saved, { revision });
          if (!changed) return this.nothingChanged(params, { results });
          const result = this.finishMutation(params, { results }, { x: 0, y: 0, width: this.width, height: this.height }, "animation", undefined, true);
          this.activeFrameNumber = Math.min(frame, this.frames.length);
          if (layer && this.layers.includes(layer)) this.activeLayerIndex = layer.index;
          return result;
        } catch (error) {
          this.restoreSnapshot(snapshotBefore!);
          Object.assign(this, saved, { revision });
          throw error;
        }
      }

      // Everything is painted at once here.
      case "control_painting":
        return { success: true, active: false };
      case "reserve_document":
        if (params.seconds < 1 || params.seconds > 600) throw new Error("seconds must be between 1 and 600.");
        this.reservation = { client: this.client!, reason: params.reason, until: Date.now() + params.seconds * 1000 };
        return { success: true, reason: params.reason, seconds: params.seconds, mark: this.mark() };

      case "release_document": {
        const released = this.reservation !== null;
        this.reservation = null;
        return { success: true, released };
      }

      // Layer tools
      case "list_layers":
        return {
          layers: this.layers.map((layer) => ({
            layerId: this.idOf(layer),
            layerIndex: layer.index + 1,
            name: layer.name,
            isVisible: layer.isVisible,
            isEditable: layer.isEditable && !layer.isLocked,
            opacity: layer.opacity,
            isGroup: layer.isGroup,
            isBackground: layer.isBackground,
            parent: this.parentOf(layer)?.name ?? null,
            stackIndex: this.siblingsOf(layer.parentIndex).indexOf(layer) + 1,
          })),
        };

      case "create_layer": {
        let parentIndex: number | null = null;
        if (params.parentGroup !== undefined && params.parentGroup !== null) {
          parentIndex = this.findGroup(params.parentGroup).index;
        }

        const newLayer: MockLayer = {
          index: this.nextLayerIndex(),
          name: params.name ?? `Layer ${this.layers.length + 1}`,
          isVisible: true,
          isEditable: true,
          isLocked: false,
          opacity: 255,
          blendMode: "normal",
          isGroup: false,
          isBackground: false,
          parentIndex,
        };
        this.layers.push(newLayer);
        this.reindexLayers(newLayer);
        return this.finishMutation(params, { name: newLayer.name, parentGroup: this.parentOf(newLayer)?.name ?? null, ...this.describeNewLayer(newLayer) }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      case "load_reference_image":
        return {
          success: true,
          width: this.width,
          height: this.height,
          colorMode: this.colorMode,
          pngBase64: this.exportFramePngBase64(),
        };

      case "rename_layer": {
        const layer = this.resolveAnyLayer({ layerName: params.oldName });
        const oldName = layer.name;
        if (oldName === params.newName) return this.nothingChanged(params, { oldName, newName: oldName, ...this.describeNewLayer(layer) });
        layer.name = params.newName;
        return this.finishMutation(params, { oldName, newName: params.newName, ...this.describeNewLayer(layer) }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      case "delete_layer": {
        const removed = this.resolveAnyLayer({ layerName: params.name });
        this.requireUnlocked(removed);
        const isInside = (layer: MockLayer | undefined): boolean => layer !== undefined && (layer === removed || isInside(this.parentOf(layer)));
        this.requireNothingLocked(this.layers.filter(isInside));
        if (!this.layers.some((layer) => !layer.isGroup && !isInside(layer))) {
          throw this.refusal("CANNOT_DELETE_LAST_LAYER", `Cannot delete '${removed.name}': the sprite would be left without any image layer.`);
        }
        const active = this.layers.find((layer) => layer.index === this.activeLayerIndex);
        this.layers = this.layers.filter((layer) => !isInside(layer));
        this.reindexLayers(active);
        return this.finishMutation(params, { deleted: removed.name }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      case "select_layer": {
        const layer = this.resolveAnyLayer({ layerName: params.name });
        this.activeLayerIndex = layer.index;
        return { success: true, activeLayer: layer.name };
      }

      case "set_layer_visibility": {
        const layer = this.resolveAnyLayer({ layerName: params.name });
        if (layer.isVisible === params.visible) return this.nothingChanged(params, { name: layer.name, visible: layer.isVisible });
        layer.isVisible = params.visible;
        return this.finishMutation(params, { name: layer.name, visible: layer.isVisible }, this.canvasBounds(), "layers", this.activeFrameNumber, true);
      }

      case "set_layer_opacity": {
        const layer = this.resolveAnyLayer({ layerName: params.name });
        if (layer.opacity === params.opacity) return this.nothingChanged(params, { name: layer.name, opacity: layer.opacity });
        layer.opacity = params.opacity;
        return this.finishMutation(params, { name: layer.name, opacity: layer.opacity }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      case "move_layer": {
        const layer = this.resolveAnyLayer({ layerName: params.name });
        const fromIndex = this.siblingsOf(layer.parentIndex).indexOf(layer) + 1;
        const targetIndex = this.placeLayer(layer, params.targetIndex - 1) + 1;
        if (targetIndex === fromIndex) return this.nothingChanged(params, { name: layer.name, fromIndex, targetIndex });
        return this.finishMutation(params, { name: layer.name, fromIndex, targetIndex }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      case "create_group": {
        let parentIndex: number | null = null;
        if (params.parentGroup) {
          const parent = this.findGroup(params.parentGroup);
          parentIndex = parent.index;
        }
        const group: MockLayer = {
          index: this.nextLayerIndex(),
          name: params.name,
          isVisible: true,
          isEditable: true,
          isLocked: false,
          opacity: 255,
          blendMode: "normal",
          isGroup: true,
          isBackground: false,
          parentIndex,
        };
        this.layers.push(group);
        this.reindexLayers(group);
        return this.finishMutation(params, { group: group.name, parentGroup: this.parentOf(group)?.name ?? null, ...this.describeNewLayer(group) }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      // Explicit cel tools
      case "get_cel": {
        const layer = this.resolveTargetLayer(params, false);
        const frame = this.resolveTargetFrame(params.frameNumber);
        const cel = this.cels.get(`${layer.index}:${frame.frameNumber}`);
        if (!cel) return { success: true, hasCel: false, layer: layer.name, frameNumber: frame.frameNumber };
        const linkedFrames = this.linkedFrames(layer.index, frame.frameNumber);
        const linkedCels = [...this.cels.values()]
          .filter((other) => other !== cel && other.imageId === cel.imageId)
          .map((other) => ({
            layer: this.layers.find((candidate) => candidate.index === other.layerIndex)?.name ?? "",
            frameNumber: other.frameNumber,
          }))
          .sort((left, right) => left.layer.localeCompare(right.layer) || left.frameNumber - right.frameNumber);
        return {
          success: true,
          hasCel: true,
          layer: layer.name,
          frameNumber: frame.frameNumber,
          cel: {
            bounds: { ...cel.bounds },
            position: { x: cel.bounds.x, y: cel.bounds.y },
            opacity: cel.opacity ?? 255,
            zIndex: 0,
            isLinked: linkedCels.length > 0,
            linkedFrames,
            linkedCels,
          },
        };
      }

      case "create_cel": {
        const layer = this.resolvePixelLayer(params);
        const frame = this.resolveTargetFrame(params.frameNumber);
        const key = `${layer.index}:${frame.frameNumber}`;
        if (this.cels.has(key)) throw new Error("Cel already exists at target layer and frame.");
        const width = params.width ?? this.width;
        const height = params.height ?? this.height;
        const color = this.encodeColor(params.color ?? "#00000000");
        const pixels = new Uint32Array(width * height);
        pixels.fill(color);
        const cel: MockCel = {
          layerIndex: layer.index,
          frameNumber: frame.frameNumber,
          bounds: { x: params.x ?? 0, y: params.y ?? 0, width, height },
          pixels,
          opacity: 255,
          imageId: randomUUID(),
        };
        this.cels.set(key, cel);
        const seen = this.clip(cel.bounds);
        return this.finishMutation(params, {
          layer: layer.name,
          frameNumber: frame.frameNumber,
          position: { x: cel.bounds.x, y: cel.bounds.y },
          ...(unpackRgba(color).a > 0 ? { pixelsChanged: Math.max(0, seen.width) * Math.max(0, seen.height) } : {}),
        }, cel.bounds, "cel", frame.frameNumber);
      }

      case "delete_cel": {
        if (params.confirm !== true) throw new Error("delete_cel requires confirm: true");
        const layer = this.resolveTargetLayer(params, true);
        const frame = this.resolveTargetFrame(params.frameNumber);
        const key = `${layer.index}:${frame.frameNumber}`;
        const cel = this.cels.get(key);
        if (!cel) throw new Error("Cel not found at target layer and frame.");
        this.cels.delete(key);
        return this.finishMutation(params, this.wroteTo(layer, frame.frameNumber, true), cel.bounds, "cel", frame.frameNumber);
      }

      case "set_cel_position": {
        const layer = this.resolveTargetLayer(params, true);
        const frame = this.resolveTargetFrame(params.frameNumber);
        const cel = this.cels.get(`${layer.index}:${frame.frameNumber}`);
        if (!cel) throw new Error("Cel not found at target layer and frame.");
        const hasAbsolute = params.x !== undefined || params.y !== undefined;
        const hasRelative = params.dx !== undefined || params.dy !== undefined;
        if (hasAbsolute === hasRelative) throw new Error("Provide either x/y or dx/dy, but not both.");
        const old = { ...cel.bounds };
        const x = hasAbsolute ? (params.x ?? cel.bounds.x) : cel.bounds.x + (params.dx ?? 0);
        const y = hasAbsolute ? (params.y ?? cel.bounds.y) : cel.bounds.y + (params.dy ?? 0);
        if (x === old.x && y === old.y) {
          return { success: true, changed: false, ...this.wroteTo(layer, frame.frameNumber, false), position: { x, y }, bounds: old };
        }
        for (const shown of this.linkedCels(cel)) Object.assign(shown.bounds, { x, y });
        const minX = Math.min(old.x, x), minY = Math.min(old.y, y);
        const maxX = Math.max(old.x + old.width, x + cel.bounds.width);
        const maxY = Math.max(old.y + old.height, y + cel.bounds.height);
        return this.finishMutation(params, {
          changed: true, ...this.wroteTo(layer, frame.frameNumber, true), position: { x, y },
        }, { x: minX, y: minY, width: maxX - minX, height: maxY - minY }, "cel", frame.frameNumber);
      }

      case "set_cel_opacity": {
        const layer = this.resolveTargetLayer(params, true);
        const frame = this.resolveTargetFrame(params.frameNumber);
        const cel = this.cels.get(`${layer.index}:${frame.frameNumber}`);
        if (!cel) throw new Error("Cel not found at target layer and frame.");
        if ((cel.opacity ?? 255) === params.opacity) {
          return { success: true, changed: false, ...this.wroteTo(layer, frame.frameNumber, false), opacity: params.opacity, bounds: { ...cel.bounds } };
        }
        for (const shown of this.linkedCels(cel)) shown.opacity = params.opacity;
        return this.finishMutation(params, {
          changed: true, ...this.wroteTo(layer, frame.frameNumber, true), opacity: params.opacity,
        }, cel.bounds, "cel", frame.frameNumber);
      }

      case "link_cel": {
        const sourceLayer = this.resolveAnyLayer(params, "sourceLayerName", "sourceLayerIndex");
        const targetLayer = this.resolveAnyLayer(params, "targetLayerName", "targetLayerIndex");
        if (sourceLayer.isGroup || targetLayer.isGroup) throw new Error("Source and target must be image layers.");
        this.requireUnlocked(targetLayer);
        const sourceFrame = this.resolveTargetFrame(params.sourceFrame);
        const targetFrame = this.resolveTargetFrame(params.targetFrame);
        if (sourceLayer.index === targetLayer.index && sourceFrame.frameNumber === targetFrame.frameNumber) {
          throw new Error("Source and target cel must be different.");
        }
        if (sourceLayer.index !== targetLayer.index) {
          throw new Error("Linked cels must belong to the same image layer.");
        }
        const source = this.cels.get(`${sourceLayer.index}:${sourceFrame.frameNumber}`);
        if (!source) throw new Error("Source cel not found.");
        const targetKey = `${targetLayer.index}:${targetFrame.frameNumber}`;
        if (this.cels.has(targetKey) && params.replaceExisting !== true) {
          throw new Error("Target cel already exists; set replaceExisting: true to replace it.");
        }
        const linked: MockCel = {
          layerIndex: targetLayer.index,
          frameNumber: targetFrame.frameNumber,
          bounds: { ...source.bounds },
          pixels: source.pixels,
          opacity: source.opacity ?? 255,
          imageId: source.imageId,
        };
        this.cels.set(targetKey, linked);
        return this.finishMutation(params, {
          sourceLayer: sourceLayer.name, sourceFrame: sourceFrame.frameNumber,
          targetLayer: targetLayer.name, targetFrame: targetFrame.frameNumber, linked: true,
        }, linked.bounds, "cel", targetFrame.frameNumber);
      }

      case "unlink_cel": {
        const layer = this.resolveTargetLayer(params, true);
        const frame = this.resolveTargetFrame(params.frameNumber);
        const cel = this.cels.get(`${layer.index}:${frame.frameNumber}`);
        if (!cel) throw new Error("Cel not found at target layer and frame.");
        const isLinked = [...this.cels.values()].some((other) => other !== cel && other.imageId === cel.imageId);
        if (!isLinked) return { success: true, changed: false, ...this.wroteTo(layer, frame.frameNumber, false), linked: false, bounds: { ...cel.bounds } };
        cel.pixels = new Uint32Array(cel.pixels);
        cel.imageId = randomUUID();
        return this.finishMutation(params, {
          changed: true, ...this.wroteTo(layer, frame.frameNumber, true), linked: false,
        }, cel.bounds, "cel", frame.frameNumber);
      }

      case "copy_cel": {
        const sourceLayer = this.resolveAnyLayer(params, "sourceLayerName", "sourceLayerIndex");
        const targetLayer = this.resolveAnyLayer(params, "targetLayerName", "targetLayerIndex");
        if (sourceLayer.isGroup || targetLayer.isGroup) throw new Error("Source and target must be image layers.");
        this.requireUnlocked(targetLayer);
        if (Boolean(sourceLayer.isTilemap) !== Boolean(targetLayer.isTilemap) || sourceLayer.tilesetIndex !== targetLayer.tilesetIndex) {
          throw this.refusal("TILEMAP_LAYER", "A cel can only be copied between two image layers or two tilemaps of the same tileset.");
        }
        const sourceFrame = this.resolveTargetFrame(params.sourceFrame);
        const targetFrame = this.resolveTargetFrame(params.targetFrame);
        if (sourceLayer.index === targetLayer.index && sourceFrame.frameNumber === targetFrame.frameNumber) {
          throw new Error("Source and target cel must be different.");
        }
        const source = this.cels.get(`${sourceLayer.index}:${sourceFrame.frameNumber}`);
        if (!source) throw new Error("Source cel not found.");
        const targetKey = `${targetLayer.index}:${targetFrame.frameNumber}`;
        if (this.cels.has(targetKey) && params.replaceExisting !== true) {
          throw new Error("Target cel already exists; set replaceExisting: true to replace it.");
        }
        const copied: MockCel = {
          layerIndex: targetLayer.index,
          frameNumber: targetFrame.frameNumber,
          bounds: { ...source.bounds },
          pixels: new Uint32Array(source.pixels),
          opacity: source.opacity ?? 255,
          imageId: randomUUID(),
          zIndex: source.zIndex,
          color: source.color,
          data: source.data,
        };
        this.cels.set(targetKey, copied);
        return this.finishMutation(params, {
          sourceLayer: sourceLayer.name,
          sourceFrame: sourceFrame.frameNumber,
          targetLayer: targetLayer.name,
          targetFrame: targetFrame.frameNumber,
          copied: true,
        }, copied.bounds, "cel", targetFrame.frameNumber);
      }

      case "move_cel": {
        const sourceLayer = this.resolveAnyLayer(params, "sourceLayerName", "sourceLayerIndex");
        const targetLayer = this.resolveAnyLayer(params, "targetLayerName", "targetLayerIndex");
        if (sourceLayer.isGroup || targetLayer.isGroup) throw new Error("Source and target must be image layers.");
        this.requireUnlocked(targetLayer);
        this.requireUnlocked(sourceLayer);
        if (sourceLayer.index !== targetLayer.index) {
          throw new Error("Cross-layer move is not supported.");
        }
        const sourceFrame = this.resolveTargetFrame(params.sourceFrame);
        const targetFrame = this.resolveTargetFrame(params.targetFrame);
        if (sourceLayer.index === targetLayer.index && sourceFrame.frameNumber === targetFrame.frameNumber) {
          throw new Error("Source and target cel must be different.");
        }
        const sourceKey = `${sourceLayer.index}:${sourceFrame.frameNumber}`;
        const source = this.cels.get(sourceKey);
        if (!source) throw new Error("Source cel not found.");
        const targetKey = `${targetLayer.index}:${targetFrame.frameNumber}`;
        if (this.cels.has(targetKey) && params.replaceExisting !== true) {
          throw new Error("Target cel already exists; set replaceExisting: true to replace it.");
        }

        if (this.cels.has(targetKey)) {
          this.cels.delete(targetKey);
        }
        this.cels.delete(sourceKey);

        source.layerIndex = targetLayer.index;
        source.frameNumber = targetFrame.frameNumber;
        this.cels.set(targetKey, source);

        return this.finishMutation(params, {
          sourceLayer: sourceLayer.name,
          sourceFrame: sourceFrame.frameNumber,
          targetLayer: targetLayer.name,
          targetFrame: targetFrame.frameNumber,
          moved: true,
        }, source.bounds, "cel", targetFrame.frameNumber);
      }

      case "list_layer_tree": {
        const visit = (parentIndex: number | null): any[] => this.siblingsOf(parentIndex).map((layer, position) => ({
          layerId: this.idOf(layer),
          layerIndex: layer.index + 1,
          name: layer.name,
          stackIndex: position + 1,
          isVisible: layer.isVisible,
          isEditable: layer.isEditable && !layer.isLocked,
          isLocked: layer.isLocked || !layer.isEditable,
          opacity: layer.opacity,
          blendMode: layer.isGroup ? null : layer.blendMode,
          isGroup: layer.isGroup,
          isImage: !layer.isGroup,
          isTilemap: layer.isTilemap ?? false,
          isBackground: layer.isBackground,
          ...(layer.isGroup ? { children: visit(layer.index) } : {}),
        }));
        return { success: true, layers: visit(null) };
      }

      case "move_layer_to_group": {
        const layer = this.resolveAnyLayer({ layerName: params.name });
        let parentIndex: number | null = null;
        if (params.parentGroup !== undefined) {
          const parent = this.findGroup(params.parentGroup);
          let cursor: MockLayer | undefined = parent;
          while (cursor) {
            if (cursor === layer) throw new Error("Cannot move a group into itself or one of its descendants.");
            cursor = cursor.parentIndex === null ? undefined : this.layers.find((item) => item.index === cursor!.parentIndex);
          }
          parentIndex = parent.index;
        }
        if (layer.parentIndex === parentIndex && (params.targetIndex === undefined || this.siblingsOf(parentIndex).indexOf(layer) + 1 === params.targetIndex)) {
          return { success: true, changed: false, name: layer.name, parentGroup: this.parentOf(layer)?.name ?? null, bounds: { x: 0, y: 0, width: this.width, height: this.height } };
        }
        const arrives = layer.parentIndex !== parentIndex;
        layer.parentIndex = parentIndex;
        if (params.targetIndex !== undefined) this.placeLayer(layer, params.targetIndex - 1);
        else if (arrives) this.placeLayer(layer, this.layers.length);
        return this.finishMutation(params, {
          changed: true, name: layer.name, parentGroup: this.parentOf(layer)?.name ?? null,
          stackIndex: this.siblingsOf(layer.parentIndex).indexOf(layer) + 1,
        }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      case "ungroup_layer": {
        const group = this.resolveAnyLayer({ layerName: params.name });
        if (!group.isGroup) throw new Error(`Layer is not a group: ${group.name}`);
        const children = this.layers.filter((layer) => layer.parentIndex === group.index);
        if (!this.layers.some((layer) => !layer.isGroup)) {
          throw this.refusal("CANNOT_DELETE_LAST_LAYER", `Cannot delete '${group.name}': the sprite would be left without any image layer.`);
        }
        const active = this.layers.find((layer) => layer.index === this.activeLayerIndex);
        for (const child of children) child.parentIndex = group.parentIndex;
        this.layers.splice(this.layers.indexOf(group), 1);
        this.reindexLayers(active === group ? children[0] : active);
        return this.finishMutation(params, {
          group: group.name, children: children.map((child) => child.name),
        }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      case "set_layer_blend_mode": {
        const layer = this.resolveTargetLayer(params, true);
        if (layer.blendMode === params.blendMode) {
          return { success: true, changed: false, name: layer.name, blendMode: layer.blendMode, bounds: { x: 0, y: 0, width: this.width, height: this.height } };
        }
        layer.blendMode = params.blendMode;
        return this.finishMutation(params, {
          changed: true, name: layer.name, blendMode: layer.blendMode,
        }, { x: 0, y: 0, width: this.width, height: this.height }, "layers");
      }

      case "merge_down_layer": {
        if (params.confirm !== true) throw new Error("merge_down_layer requires confirm: true");
        const top = this.resolveTargetLayer(params, true);
        const siblings = this.layers.filter((layer) => layer.parentIndex === top.parentIndex);
        const siblingIndex = siblings.indexOf(top);
        if (siblingIndex <= 0) throw new Error("Cannot merge the bottom layer down.");
        const bottom = siblings[siblingIndex - 1];
        if (bottom.isGroup) throw new Error("Cannot merge an image layer into a group layer.");
        this.requireUnlocked(bottom);
        this.requirePixelLayer(bottom);
        this.requirePixelLayer(top);

        for (const frame of this.frames) {
          const bottomCel = this.cels.get(`${bottom.index}:${frame.frameNumber}`);
          const topCel = this.cels.get(`${top.index}:${frame.frameNumber}`);
          if (!bottomCel && !topCel) continue;
          const pixels = new Uint32Array(this.width * this.height);
          for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
              const dst = bottomCel ? this.getCelPixel(bottomCel, x, y) : 0;
              const src = topCel ? this.getCelPixel(topCel, x, y) : 0;
              const bottomOpacity = Math.round(bottom.opacity * ((bottomCel?.opacity ?? 255) / 255));
              const topOpacity = Math.round(top.opacity * ((topCel?.opacity ?? 255) / 255));
              const bakedBottom = alphaComposite(0, dst, bottomOpacity);
              pixels[y * this.width + x] = alphaComposite(bakedBottom, src, topOpacity);
            }
          }
          this.cels.set(`${bottom.index}:${frame.frameNumber}`, {
            layerIndex: bottom.index, frameNumber: frame.frameNumber,
            bounds: { x: 0, y: 0, width: this.width, height: this.height },
            pixels, opacity: 255, imageId: randomUUID(),
          });
          this.cels.delete(`${top.index}:${frame.frameNumber}`);
        }
        bottom.opacity = 255;
        bottom.blendMode = "normal";
        this.layers.splice(this.layers.indexOf(top), 1);
        this.reindexLayers(bottom);
        return this.finishMutation(params, {
          mergedLayer: top.name, resultLayer: bottom.name,
        }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      case "flatten_layers": {
        if (params.confirm !== true) throw new Error("flatten_layers requires confirm: true");
        if (this.layers.length <= 1) {
          return { success: true, changed: false, layerCount: this.layers.length, bounds: { x: 0, y: 0, width: this.width, height: this.height } };
        }
        this.requireNothingLocked(this.layers);
        const composites = new Map<number, Uint32Array>();
        for (const frame of this.frames) composites.set(frame.frameNumber, this.getCompositeBuffer(frame.frameNumber));
        this.layers = [{
          index: 0, name: "Flattened", isVisible: true, isEditable: true, isLocked: false,
          opacity: 255, blendMode: "normal", isGroup: false, isBackground: false, parentIndex: null,
        }];
        this.cels = new Map();
        for (const [frameNumber, pixels] of composites) {
          this.cels.set(`0:${frameNumber}`, {
            layerIndex: 0, frameNumber, bounds: { x: 0, y: 0, width: this.width, height: this.height },
            pixels, opacity: 255, imageId: randomUUID(),
          });
        }
        this.activeLayerIndex = 0;
        return this.finishMutation(params, {
          changed: true, layerCount: 1, layer: "Flattened",
        }, { x: 0, y: 0, width: this.width, height: this.height }, "layers", this.activeFrameNumber, true);
      }

      // Slice tools
      case "list_slices":
        return { success: true, slices: this.slices.map(({ keys, ...slice }) => structuredClone(params.withKeys ? { ...slice, keys: keys ?? [{ frameNumber: 1, bounds: slice.bounds, pivot: slice.pivot, center: slice.center }] } : slice)) };

      case "get_slice": {
        const matches = this.slices.filter((slice) => slice.name === params.name);
        if (matches.length === 0) throw new Error(`Slice not found: ${params.name}`);
        if (matches.length > 1) throw new Error(`Ambiguous slice name: ${params.name}`);
        return { success: true, slice: structuredClone(matches[0]) };
      }

      case "create_slice": {
        if (this.slices.some((slice) => slice.name === params.name)) throw new Error(`Slice already exists: ${params.name}`);
        const bounds = { ...params.bounds } as MockCelBounds;
        const center = params.center ? { ...params.center } as MockCelBounds : null;
        const pivot = params.pivot ? { ...params.pivot } : null;
        if (center && (center.x < 0 || center.y < 0 || center.width < 1 || center.height < 1 || center.x + center.width > bounds.width || center.y + center.height > bounds.height)) {
          throw new Error("Slice center must be a non-empty rectangle inside the slice in local coordinates.");
        }
        if (pivot && (pivot.x < 0 || pivot.y < 0 || pivot.x >= bounds.width || pivot.y >= bounds.height)) {
          throw new Error("Slice pivot must be inside the slice in local coordinates.");
        }
        const slice: MockSlice = {
          name: params.name,
          bounds,
          center,
          pivot,
          color: params.color ? rgbaToHex(hexToRgba(params.color)) : "#00000000",
          data: params.data ?? "",
        };
        // The editor lists the newest one first.
        this.slices.unshift(slice);
        return this.finishMutation(params, { slice: structuredClone(slice) }, bounds, "slices");
      }

      case "update_slice": {
        const slice = this.slices.find((item) => item.name === params.name);
        if (!slice) throw new Error(`Slice not found: ${params.name}`);
        if (params.newName && params.newName !== params.name && this.slices.some((item) => item.name === params.newName)) {
          throw new Error(`Slice already exists: ${params.newName}`);
        }
        const oldBounds = { ...slice.bounds };
        const nextBounds = params.bounds ? { ...params.bounds } : { ...slice.bounds };
        const nextCenter = params.center === undefined ? slice.center : params.center;
        const nextPivot = params.pivot === undefined ? slice.pivot : params.pivot;
        if (nextCenter && (nextCenter.x < 0 || nextCenter.y < 0 || nextCenter.width < 1 || nextCenter.height < 1 || nextCenter.x + nextCenter.width > nextBounds.width || nextCenter.y + nextCenter.height > nextBounds.height)) {
          throw new Error("Slice center must be a non-empty rectangle inside the slice in local coordinates.");
        }
        if (nextPivot && (nextPivot.x < 0 || nextPivot.y < 0 || nextPivot.x >= nextBounds.width || nextPivot.y >= nextBounds.height)) {
          throw new Error("Slice pivot must be inside the slice in local coordinates.");
        }
        const wanted = {
          ...slice, name: params.newName ?? slice.name, bounds: nextBounds, center: nextCenter ?? null, pivot: nextPivot ?? null,
          color: params.color === undefined ? slice.color : rgbaToHex(hexToRgba(params.color)), data: params.data ?? slice.data,
        };
        if (isDeepStrictEqual(wanted, slice)) return this.nothingChanged(params, { slice: structuredClone(slice) }, slice.bounds);
        slice.name = params.newName ?? slice.name;
        slice.bounds = nextBounds;
        slice.center = nextCenter ? { ...nextCenter } : null;
        slice.pivot = nextPivot ? { ...nextPivot } : null;
        if (params.color !== undefined) slice.color = rgbaToHex(hexToRgba(params.color));
        if (params.data !== undefined) slice.data = params.data;
        const minX = Math.min(oldBounds.x, slice.bounds.x), minY = Math.min(oldBounds.y, slice.bounds.y);
        const maxX = Math.max(oldBounds.x + oldBounds.width, slice.bounds.x + slice.bounds.width);
        const maxY = Math.max(oldBounds.y + oldBounds.height, slice.bounds.y + slice.bounds.height);
        return this.finishMutation(params, { slice: structuredClone(slice) }, {
          x: minX, y: minY, width: maxX - minX, height: maxY - minY,
        }, "slices");
      }

      case "delete_slice": {
        if (params.confirm !== true) throw new Error("delete_slice requires confirm: true");
        const index = this.slices.findIndex((slice) => slice.name === params.name);
        if (index < 0) throw new Error(`Slice not found: ${params.name}`);
        const [slice] = this.slices.splice(index, 1);
        return this.finishMutation(params, { deleted: slice.name }, slice.bounds, "slices");
      }

      // Persistent selection tools
      case "get_selection": {
        const bounds = this.selectionBounds();
        return { success: true, isEmpty: bounds === null, bounds, origin: bounds ? { x: bounds.x, y: bounds.y } : { x: 0, y: 0 } };
      }

      case "set_selection": {
        const left = Math.max(0, params.x);
        const top = Math.max(0, params.y);
        const right = Math.min(this.width, params.x + params.width);
        const bottom = Math.min(this.height, params.y + params.height);
        if (left >= right || top >= bottom) throw new Error("Selection rectangle does not intersect the sprite canvas.");
        const rectangle = new Set<number>();
        for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) rectangle.add(y * this.width + x);
        const operation = params.operation ?? "replace";
        let selected = new Set(this.selectionPixels);
        if (operation === "replace") selected = rectangle;
        else if (operation === "add") for (const pixel of rectangle) selected.add(pixel);
        else if (operation === "subtract") for (const pixel of rectangle) selected.delete(pixel);
        else if (operation === "intersect") selected = new Set([...selected].filter((pixel) => rectangle.has(pixel)));
        else throw new Error(`Unsupported selection operation: ${operation}`);
        const same = selected.size === this.selectionPixels.size && [...selected].every((pixel) => this.selectionPixels.has(pixel));
        this.selectionPixels = selected;
        const bounds = this.selectionBounds();
        const result = { isEmpty: bounds === null, origin: bounds ? { x: bounds.x, y: bounds.y } : { x: 0, y: 0 } };
        if (same) return this.nothingChanged(params, result, { x: left, y: top, width: right - left, height: bottom - top });
        return this.finishMutation(params, result, { x: left, y: top, width: right - left, height: bottom - top }, "selection");
      }

      case "clear_selection": {
        const oldBounds = this.selectionBounds();
        if (!oldBounds) return { success: true, changed: false, isEmpty: true, bounds: null, origin: { x: 0, y: 0 } };
        this.selectionPixels.clear();
        return this.finishMutation(params, { changed: true, isEmpty: true, origin: { x: 0, y: 0 } }, oldBounds, "selection");
      }

      case "invert_selection": {
        const inverted = new Set<number>();
        for (let index = 0; index < this.width * this.height; index++) if (!this.selectionPixels.has(index)) inverted.add(index);
        this.selectionPixels = inverted;
        const bounds = this.selectionBounds();
        return this.finishMutation(params, {
          changed: true, isEmpty: bounds === null, origin: bounds ? { x: bounds.x, y: bounds.y } : { x: 0, y: 0 },
        }, { x: 0, y: 0, width: this.width, height: this.height }, "selection");
      }

      // Tileset and tilemap tools
      case "list_tilesets":
        return {
          success: true,
          tilesets: this.tilesets.map((tileset, index) => ({
            index, name: tileset.name, baseIndex: tileset.baseIndex, tileCount: tileset.tiles.length,
            grid: { x: 0, y: 0, tileWidth: tileset.tileWidth, tileHeight: tileset.tileHeight }, data: "",
          })),
        };

      case "create_tileset": {
        const tileCount = params.tileCount ?? 1;
        if (
          !Number.isInteger(params.tileWidth) || params.tileWidth < 1 || params.tileWidth > 1024
          || !Number.isInteger(params.tileHeight) || params.tileHeight < 1 || params.tileHeight > 1024
          || !Number.isInteger(tileCount) || tileCount < 1 || tileCount > 4096
        ) throw new Error("Invalid tileset dimensions or tile count.");
        if (params.tileWidth * params.tileHeight * tileCount > MAX_TILESET_PIXELS) {
          throw new Error(`Tileset exceeds the ${MAX_TILESET_PIXELS.toLocaleString()} pixel safety limit.`);
        }
        const tiles: MockTileset["tiles"] = [];
        for (let i = 0; i < tileCount; i++) {
          tiles.push({ pixels: new Uint32Array(params.tileWidth * params.tileHeight), color: null, data: "" });
        }
        const tileset: MockTileset = {
          name: params.name, tileWidth: params.tileWidth, tileHeight: params.tileHeight,
          baseIndex: params.baseIndex ?? 1, tiles,
        };
        this.tilesets.push(tileset);
        return this.finishMutation(params, {
          tileset: {
            index: this.tilesets.length - 1, name: tileset.name, baseIndex: tileset.baseIndex,
            tileCount: tiles.length, grid: { x: 0, y: 0, tileWidth: tileset.tileWidth, tileHeight: tileset.tileHeight }, data: "",
          },
        }, { x: 0, y: 0, width: this.width, height: this.height }, "tilesets", this.activeFrameNumber, true);
      }

      case "delete_tileset": {
        if (params.confirm !== true) throw new Error("delete_tileset requires confirm: true");
        const tileset = this.tilesets[params.tilesetIndex];
        if (!tileset) throw new Error(`Tileset not found at index ${params.tilesetIndex}`);
        if (this.layers.some((layer) => layer.isTilemap && layer.tilesetIndex === params.tilesetIndex)) {
          throw new Error("Cannot delete a tileset while a tilemap layer references it.");
        }
        this.tilesets.splice(params.tilesetIndex, 1);
        for (const layer of this.layers) {
          if (layer.tilesetIndex !== undefined && layer.tilesetIndex > params.tilesetIndex) layer.tilesetIndex--;
        }
        return this.finishMutation(params, { deletedTilesetIndex: params.tilesetIndex },
          { x: 0, y: 0, width: this.width, height: this.height }, "tilesets", this.activeFrameNumber, true);
      }

      case "get_tile": {
        const tileset = this.tilesets[params.tilesetIndex];
        if (!tileset) throw new Error(`Tileset not found at index ${params.tilesetIndex}`);
        const tile = tileset.tiles[params.tileIndex];
        if (!tile) throw new Error(`Tile not found at index ${params.tileIndex}`);
        return {
          success: true, tilesetIndex: params.tilesetIndex, tileIndex: params.tileIndex,
          width: tileset.tileWidth, height: tileset.tileHeight, color: tile.color ?? "#00000000", data: tile.data,
          pngBase64: encodePixelBufferPng(tileset.tileWidth, tileset.tileHeight, tile.pixels),
        };
      }

      case "set_tile_pixels": {
        const tileset = this.tilesets[params.tilesetIndex];
        if (!tileset) throw new Error(`Tileset not found at index ${params.tilesetIndex}`);
        if (params.tileIndex === 0) throw new Error("Tile 0 is reserved as the empty tile.");
        const tile = tileset.tiles[params.tileIndex];
        if (!tile) throw new Error(`Tile not found at index ${params.tileIndex}`);
        const nextPixels = new Uint32Array(tile.pixels);
        let minX = tileset.tileWidth, minY = tileset.tileHeight, maxX = -1, maxY = -1, changed = 0;
        for (const pixel of params.pixels) {
          if (pixel.x < 0 || pixel.y < 0 || pixel.x >= tileset.tileWidth || pixel.y >= tileset.tileHeight) {
            throw new Error("Tile pixel outside tile bounds.");
          }
          const index = pixel.y * tileset.tileWidth + pixel.x;
          const color = this.encodeColor(pixel.color);
          if (nextPixels[index] !== color) {
            nextPixels[index] = color; changed++;
            minX = Math.min(minX, pixel.x); minY = Math.min(minY, pixel.y);
            maxX = Math.max(maxX, pixel.x); maxY = Math.max(maxY, pixel.y);
          }
        }
        if (changed === 0) return { success: true, changed: false, pixelsChanged: 0, bounds: { x: 0, y: 0, width: 0, height: 0 } };
        tile.pixels = nextPixels;
        const result = this.finishMutation({}, {
          changed: true, pixelsChanged: changed, tilesetIndex: params.tilesetIndex, tileIndex: params.tileIndex,
        }, { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, "tilesets", this.activeFrameNumber, true);
        if (params.returnPreview) result.pngBase64 = encodePixelBufferPng(tileset.tileWidth, tileset.tileHeight, tile.pixels);
        return result;
      }

      case "create_tilemap_layer": {
        const tileset = this.tilesets[params.tilesetIndex];
        if (!tileset) throw new Error(`Tileset not found at index ${params.tilesetIndex}`);
        const frame = this.resolveTargetFrame(params.frameNumber);
        let parentIndex: number | null = null;
        if (params.parentGroup) {
          const parent = this.findGroup(params.parentGroup);
          parentIndex = parent.index;
        }
        const nextIndex = this.nextLayerIndex();
        const layer: MockLayer = {
          index: nextIndex, name: params.name, isVisible: true, isEditable: true, isLocked: false,
          opacity: 255, blendMode: "normal", isGroup: false, isBackground: false, parentIndex,
          isTilemap: true, tilesetIndex: params.tilesetIndex,
        };
        this.layers.push(layer);
        this.tilemaps.set(`${layer.index}:${frame.frameNumber}`, {
          layerIndex: layer.index, frameNumber: frame.frameNumber,
          width: Math.ceil(this.width / tileset.tileWidth), height: Math.ceil(this.height / tileset.tileHeight),
          origin: { x: 0, y: 0 },
          values: new Uint32Array(Math.ceil(this.width / tileset.tileWidth) * Math.ceil(this.height / tileset.tileHeight)),
        });
        this.reindexLayers(this.layers.find((item) => item.index === this.activeLayerIndex));
        return this.finishMutation(params, {
          name: layer.name, tilesetIndex: params.tilesetIndex, frameNumber: frame.frameNumber, ...this.describeNewLayer(layer),
        }, { x: 0, y: 0, width: this.width, height: this.height }, "tilemaps", frame.frameNumber, true);
      }

      case "get_tilemap": {
        const layer = this.resolveAnyLayer(params);
        if (!layer.isTilemap || layer.tilesetIndex === undefined) throw new Error("Target layer is not a tilemap.");
        const frame = this.resolveTargetFrame(params.frameNumber);
        const map = this.tilemaps.get(`${layer.index}:${frame.frameNumber}`);
        if (!map) return { success: true, hasCel: false, layer: layer.name, frameNumber: frame.frameNumber };
        const tiles = Array.from({ length: map.height }, (_, y) => Array.from({ length: map.width }, (_, x) =>
          unpackTileReference(map.values[y * map.width + x])
        ));
        const tileset = this.tilesets[layer.tilesetIndex];
        return {
          success: true, hasCel: true, layer: layer.name, frameNumber: frame.frameNumber,
          width: map.width, height: map.height, tileWidth: tileset.tileWidth, tileHeight: tileset.tileHeight,
          origin: { ...map.origin }, tiles,
        };
      }

      case "set_tiles": {
        const layer = this.resolveAnyLayer(params);
        this.requireUnlocked(layer);
        if (!layer.isTilemap || layer.tilesetIndex === undefined) throw new Error("Target layer is not a tilemap.");
        const frame = this.resolveTargetFrame(params.frameNumber);
        const tileset = this.tilesets[layer.tilesetIndex];
        const mapKey = `${layer.index}:${frame.frameNumber}`;
        const existingMap = this.tilemaps.get(mapKey);
        const map = existingMap ?? {
            layerIndex: layer.index, frameNumber: frame.frameNumber,
            width: Math.ceil(this.width / tileset.tileWidth), height: Math.ceil(this.height / tileset.tileHeight),
            origin: { x: 0, y: 0 },
            values: new Uint32Array(Math.ceil(this.width / tileset.tileWidth) * Math.ceil(this.height / tileset.tileHeight)),
          };
        const nextValues = new Uint32Array(map.values);
        let minX = map.width, minY = map.height, maxX = -1, maxY = -1, changed = 0;
        for (const item of params.tiles) {
          if (item.x < 0 || item.y < 0 || item.x >= map.width || item.y >= map.height) throw new Error("Tile cell outside tilemap bounds.");
          if (item.tileIndex < 0 || item.tileIndex >= tileset.tiles.length) throw new Error("tileIndex outside tileset bounds.");
          const index = item.y * map.width + item.x;
          const value = packTileReference(item.tileIndex, item.xFlip, item.yFlip, item.diagonalFlip);
          if (nextValues[index] !== value) {
            nextValues[index] = value; changed++;
            minX = Math.min(minX, item.x); minY = Math.min(minY, item.y);
            maxX = Math.max(maxX, item.x); maxY = Math.max(maxY, item.y);
          }
        }
        if (changed === 0) return { success: true, changed: false, ...this.wroteTo(layer, frame.frameNumber, false), tilesChanged: 0, bounds: { x: 0, y: 0, width: 0, height: 0 } };
        map.values = nextValues;
        if (!existingMap) this.tilemaps.set(mapKey, map);
        return this.finishMutation(params, {
          changed: true, tilesChanged: changed, ...this.wroteTo(layer, frame.frameNumber, true),
        }, {
          x: map.origin.x + minX * tileset.tileWidth, y: map.origin.y + minY * tileset.tileHeight,
          width: (maxX - minX + 1) * tileset.tileWidth, height: (maxY - minY + 1) * tileset.tileHeight,
        }, "tilemaps", frame.frameNumber);
      }

      // Frame tools
      case "inspect_animation": {
        const frames = this.frames.map((frame) => ({
          frameNumber: frame.frameNumber,
          durationMs: Math.round(frame.duration * 1000),
          celCount: [...this.cels.values()].filter((cel) => cel.frameNumber === frame.frameNumber).length,
        }));
        const visit = (parentIndex: number | null, parentPath: string): any[] => this.siblingsOf(parentIndex).map((layer) => {
          const layerCels = [...this.cels.values()]
            .filter((cel) => cel.layerIndex === layer.index)
            .sort((left, right) => left.frameNumber - right.frameNumber);
          const layerPath = parentPath === "" ? layer.name : `${parentPath}/${layer.name}`;
          return {
            layerId: this.idOf(layer),
            name: layer.name,
            path: layerPath,
            isVisible: layer.isVisible,
            opacity: layer.opacity,
            blendMode: layer.isGroup ? null : layer.blendMode,
            isGroup: layer.isGroup,
            isImage: !layer.isGroup,
            isTilemap: layer.isTilemap ?? false,
            celCount: layerCels.length,
            celFrames: layerCels.map((cel) => cel.frameNumber),
            ...(layer.isGroup ? { children: visit(layer.index, layerPath) } : {
              cels: layerCels.map((cel) => ({
                frameNumber: cel.frameNumber,
                x: cel.bounds.x,
                y: cel.bounds.y,
                bounds: { ...cel.bounds },
                position: { x: cel.bounds.x, y: cel.bounds.y },
              })),
            }),
          };
        });
        const layers = visit(null, "");
        return {
          success: true,
          width: this.width,
          height: this.height,
          colorMode: this.colorMode,
          frames,
          tags: this.listTags(),
          layers,
          totalLayers: this.layers.length,
          totalCels: this.cels.size,
          totalDurationMs: frames.reduce((sum, frame) => sum + frame.durationMs, 0),
        };
      }

      case "list_frames":
        return { frames: this.frames.map((f) => ({ frameNumber: f.frameNumber, durationMs: Math.round(f.duration * 1000) })) };

      case "select_frame": {
        const f = this.frames.find((fr) => fr.frameNumber === params.frameNumber);
        if (!f) throw new Error(`Frame ${params.frameNumber} does not exist.`);
        this.activeFrameNumber = f.frameNumber;
        return { success: true, activeFrame: f.frameNumber };
      }

      case "create_frame": {
        if (params.durationMs !== undefined) {
          throw new Error("create_frame accepts 'duration', not 'durationMs'");
        }
        if (params.afterFrame !== undefined && params.afterFrame !== null) {
          if (typeof params.afterFrame !== "number" || !Number.isInteger(params.afterFrame) || params.afterFrame < 1 || params.afterFrame > this.frames.length) {
            throw new Error(`Invalid afterFrame: ${params.afterFrame}`);
          }
        }
        if (params.copyFrom !== undefined) this.resolveTargetFrame(params.copyFrom);
        const targetPos = params.afterFrame ? params.afterFrame + 1 : this.frames.length + 1;
        const durMs = params.duration ?? 100;
        const dur = this.frameSeconds(durMs);
        const newFrame: MockFrame = { frameNumber: targetPos, duration: dur };

        if (targetPos <= this.frames.length) {
          this.frames.splice(targetPos - 1, 0, newFrame);
          for (let i = targetPos; i < this.frames.length; i++) {
            this.frames[i].frameNumber = i + 1;
          }
          const updatedCels = new Map<string, MockCel>();
          for (const cel of this.cels.values()) {
            if (cel.frameNumber >= targetPos) {
              cel.frameNumber += 1;
            }
            updatedCels.set(`${cel.layerIndex}:${cel.frameNumber}`, cel);
          }
          this.cels = updatedCels;
        } else {
          this.frames.push(newFrame);
        }

        const source = params.copyFrom >= targetPos ? params.copyFrom + 1 : params.copyFrom;
        for (const cel of [...this.cels.values()].filter((item) => item.frameNumber === source)) {
          this.cels.set(`${cel.layerIndex}:${targetPos}`, {
            ...structuredCopy(cel), frameNumber: targetPos, pixels: new Uint32Array(cel.pixels), imageId: randomUUID(), ...(params.mirror ? this.mirrored(cel) : {}),
          });
        }
        for (const tag of this.tags) {
          if (tag.from >= targetPos) tag.from++;
          if (tag.to >= targetPos || (tag.to === targetPos - 1 && !params.keepTags)) tag.to++;
        }
        this.activeFrameNumber = targetPos;
        const warnings = this.keepFrameNotes((frame) => frame === targetPos ? { source: params.copyFrom } : { was: frame < targetPos ? frame : frame - 1 }, params.mirror);

        return this.finishMutation(params, {
          frameNumber: targetPos,
          createdFrameNumber: targetPos,
          totalFrames: this.frames.length,
          durationMs: durMs,
          warnings,
        }, { x: 0, y: 0, width: this.width, height: this.height }, "frames", targetPos, true);
      }

      case "duplicate_frame": {
        const srcFrame = this.frames.find((fr) => fr.frameNumber === params.frameNumber);
        if (!srcFrame) throw new Error(`Frame ${params.frameNumber} not found.`);
        const newFrame: MockFrame = { frameNumber: this.frames.length + 1, duration: srcFrame.duration };
        for (const cel of [...this.cels.values()].filter((item) => item.frameNumber === srcFrame.frameNumber)) {
          this.cels.set(`${cel.layerIndex}:${newFrame.frameNumber}`, {
            ...structuredCopy(cel), frameNumber: newFrame.frameNumber, pixels: new Uint32Array(cel.pixels), imageId: randomUUID(),
          });
        }
        this.frames.splice(this.frames.indexOf(srcFrame) + 1, 0, newFrame);
        this.reindexFrames(newFrame);
        for (const tag of this.tags) {
          if (tag.from > params.frameNumber) tag.from++;
          if (tag.to >= params.frameNumber) tag.to++;
        }
        const warnings = this.keepFrameNotes((frame) => frame === params.frameNumber + 1 ? { source: params.frameNumber } : { was: frame <= params.frameNumber ? frame : frame - 1 });
        return this.finishMutation(params, {
          copiedFrom: params.frameNumber, newFrameNumber: newFrame.frameNumber, totalFrames: this.frames.length, warnings,
        }, { x: 0, y: 0, width: this.width, height: this.height }, "frames", newFrame.frameNumber, true);
      }

      case "delete_frame": {
        if (this.frames.length <= 1) {
          throw this.refusal("CANNOT_DELETE_LAST_FRAME", "Cannot delete the only remaining frame in the sprite.");
        }
        const idx = this.frames.findIndex((fr) => fr.frameNumber === params.frameNumber);
        if (idx === -1) throw new Error(`Frame ${params.frameNumber} not found.`);
        const activeFrame = this.frames.find((frame) => frame.frameNumber === this.activeFrameNumber);
        this.frames.splice(idx, 1);
        this.reindexFrames(activeFrame);
        const gone = this.tags.filter((tag) => tag.from === tag.to && tag.from === params.frameNumber).map(({ name, events = [] }) => `The tag '${name}' went away with its only frame${events.length ? `, and ${events.length} event${events.length > 1 ? "s" : ""} with it` : ""}.`);
        this.tags = this.tags.filter((tag) => tag.from !== tag.to || tag.from !== params.frameNumber);
        for (const tag of this.tags) {
          if (tag.from > params.frameNumber) tag.from--;
          if (tag.to >= params.frameNumber) tag.to--;
        }
        gone.push(...this.keepFrameNotes((frame) => ({ was: frame < params.frameNumber ? frame : frame + 1 })) ?? []);
        const warnings = gone.length ? gone : undefined;
        return this.finishMutation(params, { deletedFrame: params.frameNumber, warnings }, { x: 0, y: 0, width: this.width, height: this.height }, "frames", this.activeFrameNumber, true);
      }

      case "set_frame_duration": {
        const f = this.frames.find((fr) => fr.frameNumber === params.frameNumber);
        if (!f) throw new Error(`Frame ${params.frameNumber} not found.`);
        if (f.duration === params.durationMs / 1000) return this.nothingChanged(params, { frameNumber: f.frameNumber, durationMs: params.durationMs }, undefined, f.frameNumber);
        f.duration = this.frameSeconds(params.durationMs);
        return this.finishMutation(params, { frameNumber: f.frameNumber, durationMs: params.durationMs }, { x: 0, y: 0, width: this.width, height: this.height }, "frames", f.frameNumber);
      }

      case "move_frame": {
        const fromFrame = params.fromFrame;
        const toFrame = params.toFrame;
        if (typeof fromFrame !== "number" || !Number.isInteger(fromFrame) || fromFrame < 1 || fromFrame > this.frames.length) {
          throw new Error(`Invalid fromFrame: ${fromFrame}`);
        }
        if (typeof toFrame !== "number" || !Number.isInteger(toFrame) || toFrame < 1 || toFrame > this.frames.length) {
          throw new Error(`Invalid toFrame: ${toFrame}`);
        }

        if (fromFrame === toFrame) {
          return { success: true, fromFrame, toFrame, changed: false, moved: false };
        }

        const srcFrameIdx = fromFrame - 1;
        const [movedFrame] = this.frames.splice(srcFrameIdx, 1);
        this.frames.splice(toFrame - 1, 0, movedFrame);
        for (let i = 0; i < this.frames.length; i++) {
          this.frames[i].frameNumber = i + 1;
        }

        const remap = (f: number): number => {
          if (fromFrame < toFrame) {
            if (f === fromFrame) return toFrame;
            if (f > fromFrame && f <= toFrame) return f - 1;
            return f;
          } else {
            if (f === fromFrame) return toFrame;
            if (f >= toFrame && f < fromFrame) return f + 1;
            return f;
          }
        };

        const changedTags = this.tags.flatMap((tag) => {
          const inside = (frame: number) => frame >= tag.from && frame <= tag.to;
          const before = Array.from({ length: this.frames.length }, (_, index) => index + 1);
          const entered = before.find((frame) => !inside(frame) && inside(remap(frame))), left = before.find((frame) => inside(frame) && !inside(remap(frame)));
          return entered === undefined || left === undefined ? [] : [{ name: tag.name, fromFrame: tag.from, toFrame: tag.to, entered: remap(entered), left: remap(left) }];
        });
        const newCels = new Map<string, MockCel>();
        for (const [key, cel] of this.cels.entries()) {
          const [lStr, fStr] = key.split(":");
          const l = Number(lStr);
          const oldF = Number(fStr);
          const newF = remap(oldF);
          cel.frameNumber = newF;
          newCels.set(`${l}:${newF}`, cel);
        }
        this.cels = newCels;

        this.activeFrameNumber = remap(this.activeFrameNumber);
        const cameFrom = new Map(this.frames.map((_, index) => [remap(index + 1), index + 1]));
        const leftBehind = this.keepFrameNotes((frame) => ({ was: cameFrom.get(frame) })) ?? [];

        return this.finishMutation(params, {
          fromFrame,
          toFrame,
          moved: true,
          changedTags,
          warnings: changedTags.length > 0 || leftBehind.length > 0 ? [...changedTags.map((tag) => `Tag '${tag.name}' is still on frames ${tag.fromFrame} to ${tag.toFrame}, and has other art now: frame ${tag.entered} came in, and frame ${tag.left} went out. Use update_tag if the tag should follow the art.`), ...leftBehind] : undefined,
          totalFrames: this.frames.length,
        }, { x: 0, y: 0, width: this.width, height: this.height }, "frames", toFrame, true);
      }

      case "set_frame_durations": {
        const hasDurations = params.durations !== undefined;
        const hasRangePart = params.fromFrame !== undefined || params.toFrame !== undefined || params.durationMs !== undefined;

        if (hasDurations && hasRangePart) {
          throw new Error("Cannot mix 'durations' and range parameters ('fromFrame', 'toFrame', 'durationMs').");
        }
        if (!hasDurations && !hasRangePart) {
          throw new Error("Must provide either 'durations' or range parameters ('fromFrame', 'toFrame', 'durationMs').");
        }

        let normalizedDurations: Array<{ frameNumber: number; durationMs: number }>;

        if (hasRangePart) {
          const { fromFrame, toFrame, durationMs } = params;
          if (fromFrame === undefined || toFrame === undefined || durationMs === undefined) {
            throw new Error("Range mode requires all of 'fromFrame', 'toFrame', and 'durationMs'.");
          }
          if (typeof fromFrame !== "number" || !Number.isInteger(fromFrame) || fromFrame < 1 || fromFrame > this.frames.length) {
            throw new Error(`Invalid fromFrame: ${fromFrame}`);
          }
          if (typeof toFrame !== "number" || !Number.isInteger(toFrame) || toFrame < 1 || toFrame > this.frames.length) {
            throw new Error(`Invalid toFrame: ${toFrame}`);
          }
          if (fromFrame > toFrame) {
            throw new Error("fromFrame must be <= toFrame");
          }
          if ((toFrame - fromFrame + 1) > 256) {
            throw new Error("Range exceeds maximum of 256 frames.");
          }
          if (typeof durationMs !== "number" || !Number.isInteger(durationMs) || durationMs < 1 || durationMs > MAX_FRAME_DURATION_MS) {
            throw new Error(`durationMs must be an integer between 1 and ${MAX_FRAME_DURATION_MS}.`);
          }
          normalizedDurations = [];
          for (let fn = fromFrame; fn <= toFrame; fn++) {
            normalizedDurations.push({ frameNumber: fn, durationMs });
          }
        } else {
          if (!Array.isArray(params.durations) || params.durations.length < 1 || params.durations.length > 256) {
            throw new Error("durations must be an array between 1 and 256 entries.");
          }
          normalizedDurations = params.durations;
        }

        const seenFrames = new Set<number>();
        for (const item of normalizedDurations) {
          const fn = item.frameNumber;
          const dur = item.durationMs;
          if (typeof fn !== "number" || !Number.isInteger(fn) || fn < 1 || fn > this.frames.length) {
            throw new Error(`Invalid frameNumber: ${fn}`);
          }
          if (seenFrames.has(fn)) {
            throw new Error(`Duplicate frameNumber: ${fn}`);
          }
          seenFrames.add(fn);
          if (typeof dur !== "number" || !Number.isInteger(dur) || dur < 1 || dur > MAX_FRAME_DURATION_MS) {
            throw new Error(`durationMs must be an integer between 1 and ${MAX_FRAME_DURATION_MS}.`);
          }
        }

        const different = normalizedDurations.filter((item) => this.frames[item.frameNumber - 1].duration !== item.durationMs / 1000);
        if (different.length === 0) return this.nothingChanged(params, { updatedFrames: 0, durations: normalizedDurations });
        for (const item of different) this.frames[item.frameNumber - 1].duration = item.durationMs / 1000;

        return this.finishMutation(params, {
          updatedFrames: different.length,
          durations: normalizedDurations,
        }, { x: 0, y: 0, width: this.width, height: this.height }, "frames");
      }

      case "create_tag": {
        const from = params.fromFrame;
        const to = params.toFrame;
        if (typeof from !== "number" || !Number.isInteger(from) || from < 1 || from > this.frames.length) {
          throw new Error(`Frame ${from} out of range`);
        }
        if (typeof to !== "number" || !Number.isInteger(to) || to < 1 || to > this.frames.length) {
          throw new Error(`Frame ${to} out of range`);
        }
        if (from > to) {
          throw new Error("fromFrame must be <= toFrame");
        }
        const normalizedColor = rgbaToHex(hexToRgba(params.color ?? "#000000FF"));
        const direction = params.direction ?? "forward";
        if (!["forward", "reverse", "pingpong", "pingpong_reverse"].includes(direction)) {
          throw new Error(`Invalid tag direction: ${direction}`);
        }
        const repeats = params.repeats ?? 0;
        if (!Number.isInteger(repeats) || repeats < 0 || repeats > 65535) {
          throw new Error("repeats must be an integer between 0 and 65535.");
        }
        this.requireTagEvents(params.events, from, to);
        this.tags.push({
          name: params.name,
          from,
          to,
          color: normalizedColor,
          direction,
          repeats,
        });
        this.setTagEvents(this.tags.at(-1)!, params.events ?? [], []);
        return this.finishMutation(params, { tag: params.name, repeats }, { x: 0, y: 0, width: this.width, height: this.height }, "tags");
      }

      case "list_tags":
        return {
          tags: this.listTags(),
        };

      case "update_tag": {
        const tag = this.tags.find((t) => t.name === params.name);
        if (!tag) throw new Error(`Tag not found: ${params.name}`);
        if (params.newName && params.newName !== tag.name && this.tags.some((t) => t !== tag && t.name === params.newName)) {
          throw new Error(`Tag already exists: ${params.newName}`);
        }
        const from = params.fromFrame ?? tag.from;
        const to = params.toFrame ?? tag.to;
        if (typeof from !== "number" || !Number.isInteger(from) || from < 1 || from > this.frames.length) {
          throw new Error(`Frame ${from} out of range`);
        }
        if (typeof to !== "number" || !Number.isInteger(to) || to < 1 || to > this.frames.length) {
          throw new Error(`Frame ${to} out of range`);
        }
        if (from > to) throw new Error("fromFrame must be <= toFrame");
        if (params.direction && !["forward", "reverse", "pingpong", "pingpong_reverse"].includes(params.direction)) {
          throw new Error(`Invalid tag direction: ${params.direction}`);
        }
        if (params.repeats !== undefined && (!Number.isInteger(params.repeats) || params.repeats < 0 || params.repeats > 65535)) {
          throw new Error("repeats must be an integer between 0 and 65535.");
        }

        const finalName = params.newName ?? tag.name;
        const finalFrom = from;
        const finalTo = to;
        const finalDirection = params.direction ?? tag.direction;
        const finalRepeats = params.repeats !== undefined ? params.repeats : (tag.repeats ?? 0);

        let colorChanged = false;
        let finalColor = tag.color;
        if (params.color !== undefined) {
          const normalizedNewColor = rgbaToHex(hexToRgba(params.color));
          const currentColor = tag.color ? rgbaToHex(hexToRgba(tag.color)) : undefined;
          if (normalizedNewColor !== currentColor) {
            colorChanged = true;
          }
          finalColor = normalizedNewColor;
        }

        const nameChanged = finalName !== tag.name;
        const rangeChanged = finalFrom !== tag.from || finalTo !== tag.to;
        const directionChanged = finalDirection !== tag.direction;
        const repeatsChanged = finalRepeats !== (tag.repeats ?? 0);

        this.requireTagEvents(params.events, finalFrom, finalTo);
        const sorted = (events: TagEvent[]): string[] => events.map(({ frameNumber, name, payload }) => JSON.stringify([frameNumber, name, payload])).sort();
        const eventsChanged = params.events !== undefined && !isDeepStrictEqual(sorted(params.events), sorted(tag.events ?? []));

        if (!nameChanged && !rangeChanged && !directionChanged && !repeatsChanged && !colorChanged && !eventsChanged) {
          return {
            success: true,
            changed: false,
            tag: tag.name,
            fromFrame: tag.from,
            toFrame: tag.to,
            repeats: tag.repeats ?? 0,
          };
        }

        tag.name = finalName;
        tag.from = finalFrom;
        tag.to = finalTo;
        tag.direction = finalDirection;
        tag.repeats = finalRepeats;
        if (params.color !== undefined) {
          tag.color = finalColor;
        }
        const warnings: string[] = [];
        this.setTagEvents(tag, params.events ?? tag.events ?? [], warnings);

        return this.finishMutation(params, {
          changed: true,
          tag: tag.name,
          fromFrame: tag.from,
          toFrame: tag.to,
          repeats: tag.repeats ?? 0,
          ...(warnings.length ? { warnings } : {}),
        }, { x: 0, y: 0, width: this.width, height: this.height }, "tags");
      }

      case "delete_tag": {
        if (params.confirm !== true) throw new Error("delete_tag requires confirm: true");
        const idx = this.tags.findIndex((t) => t.name === params.name);
        if (idx === -1) throw new Error(`Tag not found: ${params.name}`);
        const [removed] = this.tags.splice(idx, 1);
        const metadata = {
          name: removed.name,
          fromFrame: removed.from,
          toFrame: removed.to,
          repeats: removed.repeats ?? 0,
        };
        return this.finishMutation(params, { tag: removed.name, deleted: true, metadata }, { x: 0, y: 0, width: this.width, height: this.height }, "tags");
      }

      case "render_animation_gif": {
        const frameNumbers = params.frameNumbers;
        if (!Array.isArray(frameNumbers) || frameNumbers.length < 1 || frameNumbers.length > 64) {
          throw new Error("frameNumbers must contain between 1 and 64 entries.");
        }
        for (const frameNumber of frameNumbers) this.resolveTargetFrame(frameNumber);
        const scale = params.scale ?? 1;
        if (!Number.isInteger(scale) || scale < 1 || scale > 8) {
          throw new Error("scale must be an integer between 1 and 8.");
        }
        if (params.outputPath) {
          this.refuseExistingFile(params.outputPath, params.overwrite);
          this.writeFile(params.outputPath, { width: this.width * scale, height: this.height * scale, frames: frameNumbers.length });
        }
        const durationsMs = frameNumbers.map((frameNumber: number) =>
          Math.round(this.resolveTargetFrame(frameNumber).duration * 1000)
        );
        let source = 0;
        let gif = 0;
        const gifDurationsMs = durationsMs.map((duration: number) => {
          source += duration;
          const rounded = Math.max(20, Math.round((source - gif) / 10) * 10);
          gif += rounded;
          return rounded;
        });
        return {
          success: true,
          outputPath: params.outputPath,
          frameNumbers,
          durationsMs,
          totalDurationMs: source,
          gifDurationsMs,
          gifTotalDurationMs: gif,
          width: this.width * scale,
          height: this.height * scale,
          scale,
          loop: params.loop === true,
          ...(params.outputPath ? {} : {
            gifBase64: "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
            sizeBytes: 34,
          }),
        };
      }

      case "show_human_approval": {
        const { approvalId, contentHash, review } = params;
        if (this.approvalOnScreen?.approvalId === approvalId) return { state: "open" };
        const answer = this.approvalAnswers.get(approvalId);
        if (!review) return answer ?? { state: "unknown" };
        if (answer?.state === "decided") return answer;
        if (this.approvalOnScreen) return { state: "busy", openApprovalId: this.approvalOnScreen.approvalId };
        this.approvalOnScreen = { approvalId, contentHash, review };
        return { state: "open" };
      }

      // File / Canvas tools
      case "open_sprite": {
        const alreadyOpen = this.hasActiveSprite && this.filename === params.filePath;
        if (!alreadyOpen) {
          // A path never saved here opens as the current drawing, so that tests can start from any name.
          if (this.savedDocuments.has(params.filePath)) this.restoreSnapshot(this.savedDocuments.get(params.filePath)!);
          this.undoStack = [];
          this.redoStack = [];
          this.hasActiveSprite = true;
          this.filename = params.filePath;
          this.mockExistingFiles.add(params.filePath);
          this.documentId = randomUUID();
          this.savedRevision = 1;
          this.revision = 1;
          this.changeJournal = [];
        }
        return { ...this.describeDocument(), alreadyOpen };
      }

      case "select_document":
        if (!this.hasActiveSprite || params.documentId !== this.documentId) throw this.refusal("DOCUMENT_CLOSED", "No open sprite has this documentId. aseprite_status lists the open ones.");
        return this.describeDocument();

      case "save_sprite_copy":
        this.refuseExistingFile(params.filePath, false);
        if (params.expectedFilePath && params.expectedFilePath.replace(/\\/g, "/") !== this.filename.replace(/\\/g, "/")) {
          throw this.refusal("SPRITE_CHANGED", `Sprite filename mismatch: expected '${params.expectedFilePath}', but active sprite is '${this.filename}'.`);
        }
        if (/\.png$/i.test(params.filePath)) {
          const counts = [[this.layers.filter((layer) => !layer.isGroup).length, 1, "layers"], [this.frames.length, 1, "frames"], [this.tags.length, 0, "tags"]] as const;
          const lost = counts.filter(([count, limit]) => count > limit).map(([count, , name]) => `${count} ${name}`);
          if (lost.length > 0) throw this.refusal("FORMAT_LOSES_DATA", `A PNG cannot hold the ${lost.join(", ")} of this sprite.`);
        }
        this.writeFile(params.filePath, { width: this.width, height: this.height, frames: this.frames.length, pixels: this.getCompositeBuffer(1) });
        this.keepSavedCopy(params.filePath);
        return {
          success: true, filePath: params.filePath,
          width: this.width, height: this.height, frames: this.frames.length,
        };

      case "mark_sprite_saved":
        if (params.documentId !== this.documentId) throw this.refusal("DOCUMENT_CLOSED", "The sprite was closed before it could be marked as saved.");
        this.filename = params.filePath;
        this.mockExistingFiles.add(params.filePath);
        this.savedDocuments.set(params.filePath, this.savedDocuments.get(this.lastCopy) ?? this.takeSnapshot());
        if (params.expectedRevision === this.revision) this.savedRevision = this.revision;
        return { success: true, filename: this.filename, isModified: this.savedRevision !== this.revision };

      case "export_png": {
        this.refuseExistingFile(params.outputPath, params.overwrite);
        let frameNumber = params.frameNumber ?? this.activeFrameNumber;
        if (typeof frameNumber !== "number" || !Number.isInteger(frameNumber) || frameNumber < 1 || frameNumber > this.frames.length) {
          throw new Error(`Invalid frame: ${frameNumber}`);
        }
        const scale = params.scale ?? 1;
        if (typeof scale !== "number" || !Number.isInteger(scale) || scale < 1 || scale > 32) {
          throw new Error(`Invalid scale: ${scale}. Must be an integer between 1 and 32.`);
        }
        this.writeFile(params.outputPath, { width: this.width * scale, height: this.height * scale, frames: 1, pixels: this.sheet([frameNumber], 1, 0, scale) });
        return {
          success: true,
          outputPath: params.outputPath,
          frameNumber,
          scale,
          width: this.width * scale,
          height: this.height * scale,
        };
      }

      case "inspect_file": {
        const file = this.savedDocuments.get(params.filePath), shown = this.takeSnapshot();
        try {
          if (file) this.restoreSnapshot(file);
          return { success: true, inspection: this.runCommand("inspect_animation", {}), slices: this.runCommand("list_slices", { withKeys: true }).slices };
        } finally { this.restoreSnapshot(shown); }
      }

      case "export_file": {
        const open = this.filename === params.filePath && this.hasActiveSprite;
        const file = this.savedDocuments.get(params.filePath);
        const [shown, unsavedInEditor] = [this.takeSnapshot(), open && this.savedRevision !== this.revision];
        try {
          if (file) this.restoreSnapshot(file);
          const { outputPath, scale, spacing, overwrite } = params;
          const frameNumbers: number[] = params.frameNumbers ?? this.frames.map((_, index) => index + 1);
          const oneRow = frameNumbers.length <= 64 && frameNumbers.length * (this.width * (scale ?? 1) + (spacing ?? 0)) <= SHEET_LIMITS.side;
          const { width, height, scale: used, columns } = params.format === "png"
            ? this.runCommand("export_png", { outputPath, scale, overwrite, frameNumber: 1 })
            : this.runCommand("export_sprite_sheet", { outputPath, scale, spacing, overwrite, frameNumbers, layout: "grid", columns: params.columns ?? (oneRow ? frameNumbers.length : undefined) });
          return { success: true, outputPath, width, height, scale: used, columns, frames: frameNumbers.length, unsavedInEditor };
        } finally { this.restoreSnapshot(shown); }
      }

      case "export_sprite_sheet": {
        this.refuseExistingFile(params.outputPath, params.overwrite);
        if (params.frameNumbers && (params.tagName || params.fromFrame !== undefined || params.toFrame !== undefined)) {
          throw new Error("frameNumbers is mutually exclusive with tagName/fromFrame/toFrame.");
        }
        if (params.tagName && (params.fromFrame !== undefined || params.toFrame !== undefined)) {
          throw new Error("tagName is mutually exclusive with fromFrame/toFrame.");
        }
        if ((params.fromFrame === undefined) !== (params.toFrame === undefined)) {
          throw new Error("fromFrame and toFrame must be provided together.");
        }
        let frameNumbers: number[] = [];
        let tag: typeof this.tags[number] | undefined;
        if (params.frameNumbers) {
          if (!Array.isArray(params.frameNumbers)) throw new Error("frameNumbers must be an array.");
          frameNumbers = params.frameNumbers.map((frameNumber: number) => this.resolveTargetFrame(frameNumber).frameNumber);
        } else if (params.tagName) {
          tag = this.tags.find((item) => item.name === params.tagName);
          if (!tag) throw new Error(`Tag not found: ${params.tagName}`);
          const forward = Array.from({ length: tag.to - tag.from + 1 }, (_, index) => tag!.from + index);
          if (tag.direction === "reverse") frameNumbers = [...forward].reverse();
          else if (tag.direction === "pingpong") frameNumbers = [...forward, ...forward.slice(1, -1).reverse()];
          else if (tag.direction === "pingpong_reverse") frameNumbers = [...forward].reverse().concat(forward.slice(1, -1));
          else frameNumbers = forward;
        } else {
          const from = params.fromFrame ?? this.activeFrameNumber;
          const to = params.toFrame ?? from;
          if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > this.frames.length || from > to) {
            throw new Error("Invalid frame range.");
          }
          frameNumbers = Array.from({ length: to - from + 1 }, (_, index) => from + index);
        }
        if (frameNumbers.length < 1 || frameNumbers.length > SHEET_LIMITS.frames) throw new Error(`A sheet holds between 1 and ${SHEET_LIMITS.frames} frames.`);
        if (params.layerNames) {
          for (const name of params.layerNames) {
            const layer = this.resolveAnyLayer({ layerName: name });
            if (layer.isGroup) throw new Error(`Group layers cannot be exported directly: ${name}`);
          }
        }
        const scale = params.scale ?? 1;
        const spacing = params.spacing ?? 0;
        if (!Number.isInteger(scale) || scale < 1 || scale > 32) throw new Error("scale must be an integer between 1 and 32.");
        if (!Number.isInteger(spacing) || spacing < 0 || spacing > 64) throw new Error("spacing must be an integer between 0 and 64.");
        const layout = params.layout ?? "horizontal";
        let columns = layout === "vertical" ? 1 : layout === "horizontal" ? frameNumbers.length : (params.columns ?? Math.ceil(Math.sqrt(frameNumbers.length)));
        if (!["horizontal", "vertical", "grid"].includes(layout)) throw new Error(`Invalid layout: ${layout}`);
        if (!Number.isInteger(columns) || columns < 1 || (layout === "grid" && columns > SHEET_LIMITS.columns)) throw new Error(`columns must be an integer between 1 and ${SHEET_LIMITS.columns}.`);
        columns = Math.min(columns, frameNumbers.length);
        const rows = Math.ceil(frameNumbers.length / columns);
        const frameWidth = this.width * scale;
        const frameHeight = this.height * scale;
        const width = columns * frameWidth + (columns - 1) * spacing;
        const height = rows * frameHeight + (rows - 1) * spacing;
        if (width > SHEET_LIMITS.side || height > SHEET_LIMITS.side || width * height > SHEET_LIMITS.pixels) throw new Error(`The sheet would have ${width}x${height} pixels, and it goes up to ${SHEET_LIMITS.side} on each side.`);
        this.writeFile(params.outputPath, { width, height, frames: 1, pixels: this.sheet(frameNumbers, columns, spacing, scale) });
        return {
          success: true,
          outputPath: params.outputPath,
          frameNumbers,
          tagName: tag?.name,
          layerNames: params.layerNames,
          layout,
          columns,
          rows,
          scale,
          spacing,
          width,
          height,
        };
      }

      case "resize_canvas": {
        const { width, height } = params;
        if (typeof width !== "number" || !Number.isInteger(width) || width < 1 || width > 4096 ||
            typeof height !== "number" || !Number.isInteger(height) || height < 1 || height > 4096) {
          throw new Error("Canvas dimensions must be integers between 1 and 4096");
        }
        const validAnchors = new Set(["top_left", "center", "top_right", "bottom_left", "bottom_right"]);
        const anchor = params.anchor ?? "top_left";
        if (!validAnchors.has(anchor)) {
          throw new Error(`Invalid anchor: ${anchor}`);
        }

        const oldW = this.width;
        const oldH = this.height;

        let x = 0;
        let y = 0;
        if (anchor === "top_left") {
          x = 0;
          y = 0;
        } else if (anchor === "center") {
          x = Math.floor((oldW - width) / 2);
          y = Math.floor((oldH - height) / 2);
        } else if (anchor === "top_right") {
          x = oldW - width;
          y = 0;
        } else if (anchor === "bottom_left") {
          x = 0;
          y = oldH - height;
        } else if (anchor === "bottom_right") {
          x = oldW - width;
          y = oldH - height;
        }

        const dx = -x;
        const dy = -y;

        if (width === oldW && height === oldH) {
          const size = { width, height };
          return this.nothingChanged(params, { previousWidth: width, previousHeight: height, ...size, oldDimensions: size, newDimensions: size, anchor, contentOffset: { x: 0, y: 0 } });
        }
        this.width = width;
        this.height = height;

        for (const cel of this.cels.values()) {
          cel.bounds.x += dx;
          cel.bounds.y += dy;
        }

        const ox = -x === 0 ? 0 : -x;
        const oy = -y === 0 ? 0 : -y;
        return this.finishMutation(params, {
          previousWidth: oldW,
          previousHeight: oldH,
          width: this.width,
          height: this.height,
          oldDimensions: { width: oldW, height: oldH },
          newDimensions: { width: this.width, height: this.height },
          anchor,
          contentOffset: { x: ox, y: oy },
        }, { x: 0, y: 0, width: this.width, height: this.height }, "canvas", this.activeFrameNumber, true);
      }

      default:
        throw new Error(`Command '${command}' not implemented in MockEngine.`);
    }
  }
}
