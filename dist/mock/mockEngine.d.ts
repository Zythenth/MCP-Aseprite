import type { AsepriteStatusResult } from "../bridge/protocol.js";
export declare const MAX_CHANGE_JOURNAL_ENTRIES = 128;
export interface PixelJournalEntry {
    revision: number;
    pixelsChanged: number;
    bounds: {
        x: number;
        y: number;
        width: number;
        height: number;
    } | null;
    scope?: string;
    fullRefreshRequired?: boolean;
    reason?: string;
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
    pixels: Uint32Array;
    opacity?: number;
    imageId?: string;
    zIndex?: number;
    color?: string;
    data?: string;
}
export interface MockLayer {
    index: number;
    name: string;
    isVisible: boolean;
    isEditable: boolean;
    isLocked: boolean;
    opacity: number;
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
    pivot: {
        x: number;
        y: number;
    } | null;
    color: string | null;
    data: string;
}
export interface MockTileset {
    name: string;
    tileWidth: number;
    tileHeight: number;
    baseIndex: number;
    tiles: Array<{
        pixels: Uint32Array;
        color: string | null;
        data: string;
    }>;
}
export interface MockTilemapCel {
    layerIndex: number;
    frameNumber: number;
    width: number;
    height: number;
    origin: {
        x: number;
        y: number;
    };
    values: Uint32Array;
}
export interface MockFrame {
    frameNumber: number;
    duration: number;
}
export interface PixelDelta {
    layerIndex: number;
    frameNumber: number;
    x: number;
    y: number;
    prevColor: number;
    newColor: number;
}
export interface CelSnapshotEntry {
    key: string;
    cel: MockCel | null;
}
export interface FrameDurationSnapshot {
    frameNumber: number;
    duration: number;
}
export interface MockTransaction {
    id: string;
    name: string;
    revisionBefore: number;
    revisionAfter: number;
    pixelDeltas: PixelDelta[];
    batchData?: {
        celsBefore: CelSnapshotEntry[];
        celsAfter: CelSnapshotEntry[];
        frameDurationsBefore: FrameDurationSnapshot[];
        frameDurationsAfter: FrameDurationSnapshot[];
    };
    structure?: {
        before: MockDocumentSnapshot;
        after: MockDocumentSnapshot;
    };
}
/** Everything an undo step may restore, apart from the pixels that pixel deltas already cover. */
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
export declare function packRgba(r: number, g: number, b: number, a: number): number;
export declare function unpackRgba(color: number): {
    r: number;
    g: number;
    b: number;
    a: number;
};
export declare function hexToRgba(hex: string): number;
export declare function rgbaToHex(color: number): string;
export declare class MockAsepriteEngine {
    readonly sessionId: `${string}-${string}-${string}-${string}-${string}`;
    hasActiveSprite: boolean;
    filename: string;
    width: number;
    height: number;
    colorMode: "rgb" | "indexed" | "grayscale";
    layers: MockLayer[];
    frames: MockFrame[];
    cels: Map<string, MockCel>;
    activeLayerIndex: number;
    activeFrameNumber: number;
    revision: number;
    undoStack: MockTransaction[];
    redoStack: MockTransaction[];
    changeJournal: PixelJournalEntry[];
    palette: Uint32Array;
    tags: Array<{
        name: string;
        from: number;
        to: number;
        color?: string;
        direction: "forward" | "reverse" | "pingpong" | "pingpong_reverse";
        repeats: number;
        data?: string;
    }>;
    slices: MockSlice[];
    selectionPixels: Set<number>;
    tilesets: MockTileset[];
    tilemaps: Map<string, MockTilemapCel>;
    mockExistingFiles: Set<string>;
    private commandDepth;
    private snapshotBefore;
    private savedDocuments;
    constructor(width?: number, height?: number);
    reset(width?: number, height?: number): void;
    getOrCreateCel(layerIndex: number, frameNumber: number): MockCel;
    getCelPixel(cel: MockCel, canvasX: number, canvasY: number): number;
    setCelPixel(cel: MockCel, canvasX: number, canvasY: number, color: number): void;
    private getLayerPixel;
    /** A layer inside a hidden group does not show, even when its own eye is open. */
    private isShown;
    private parentOf;
    private siblingsOf;
    /**
     * Puts the layers back in the order the editor lists them (each group followed by its
     * children) and makes every index the position in that list, as layerIndex means there.
     */
    private reindexLayers;
    /** Moves a layer among its siblings and returns the position it got, from 0. */
    private placeLayer;
    private nextLayerIndex;
    /** Numbers the frames from 1 in their current order and moves the cels along with them. */
    private reindexFrames;
    private takeSnapshot;
    private keepSavedCopy;
    private restoreSnapshot;
    getCompositeBuffer(frameNumber?: number): Uint32Array;
    private frameRgbaBase64;
    private preview;
    exportFramePngBase64(frameNumber?: number, targetLayer?: MockLayer): string;
    private frameBuffer;
    resolveTargetLayer(params: Record<string, any>, forWriting?: boolean): MockLayer;
    resolveTargetFrame(rawFrame: any): MockFrame;
    resolveAnyLayer(params: Record<string, any>, nameKey?: string, indexKey?: string): MockLayer;
    private refusal;
    private recordChange;
    private finishMutation;
    private selectionBounds;
    getStatus(): AsepriteStatusResult;
    executeCommand(command: string, params: Record<string, any>): any;
    /** Paints the points of a shape that fall inside the canvas, however large the shape is. */
    private paintShape;
    private runCommand;
}
//# sourceMappingURL=mockEngine.d.ts.map