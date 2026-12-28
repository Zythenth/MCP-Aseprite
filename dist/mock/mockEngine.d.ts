import type { AsepriteStatusResult, BridgeDocumentRef } from "../bridge/protocol.js";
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
    /** Position from the bottom, from 0. Commands count from 1. */
    index: number;
    /** Given as soon as the layer is in the sprite. */
    uuid?: string;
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
    /** Positions that a person set by hand in other frames. */
    keys?: Array<{
        frameNumber: number;
        bounds: MockCelBounds;
        pivot: {
            x: number;
            y: number;
        } | null;
    }>;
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
export interface MockTransaction {
    id: string;
    name: string;
    revisionBefore: number;
    revisionAfter: number;
    before: MockDocumentSnapshot;
    after: MockDocumentSnapshot;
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
    /** The window where a person decides, which only `pressApproval` answers. */
    approvalOnScreen: {
        approvalId: string;
        contentHash: string;
        review: any;
    } | null;
    readonly approvalAnswers: Map<string, any>;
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
    /** Identifies the open sprite. Only one is open at a time here. */
    documentId: string;
    private savedRevision;
    private lastCopy;
    private commandDepth;
    /** Colors that the running command could not write as asked, in the color mode of the sprite. */
    private approximatedColors;
    private snapshotBefore;
    private client;
    private reservation;
    private savedDocuments;
    constructor(width?: number, height?: number);
    /** What a person does with the window. Without a decision, they close it. */
    pressApproval(decision?: "approved" | "changes_requested" | "rejected", feedback?: string, reason?: string): void;
    reset(width?: number, height?: number): void;
    getCelPixel(cel: MockCel, canvasX: number, canvasY: number): number;
    /** The color that the sprite can hold: a palette entry, a gray, or the color itself. */
    private encodeColor;
    /** The points that would really change: the last color asked for each one, inside the canvas. */
    private planPixelEdit;
    /** Grows the cel to hold the edit, never shrinks it, and changes every cel linked to it. */
    private applyPixelEdit;
    private pushUndo;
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
    private refuseExistingFile;
    private writeFile;
    private sheet;
    private mirrored;
    private keepSavedCopy;
    private restoreSnapshot;
    getCompositeBuffer(frameNumber?: number): Uint32Array;
    private frameRgbaBase64;
    private preview;
    exportFramePngBase64(frameNumber?: number, targetLayer?: MockLayer): string;
    private frameBuffer;
    resolveTargetLayer(params: Record<string, any>, forWriting?: boolean): MockLayer;
    /** A lock protects everything below it, so a locked group protects its layers too. */
    private requireUnlocked;
    /** For commands that consume a group or the whole sprite, with everything inside. */
    private requireNothingLocked;
    private requirePixelLayer;
    private resolvePixelLayer;
    resolveTargetFrame(rawFrame: any): MockFrame;
    /** By name, or by the identifier that every reading gives. */
    private findLayer;
    private findGroup;
    private idOf;
    private sharesName;
    /** In the order of the editor: by the first frame, and the longer ones first. */
    private listTags;
    private describeNewLayer;
    /** The cel and the ones linked to it. */
    private linkedCels;
    /** Frames that show the same linked cel, so that they changed too. */
    private linkedFrames;
    private wroteTo;
    resolveAnyLayer(params: Record<string, any>, nameKey?: string, indexKey?: string): MockLayer;
    private refusal;
    private recordChange;
    private finishMutation;
    private selectionBounds;
    getStatus(): AsepriteStatusResult;
    clientLeft(client: string): void;
    /** The same refusals that the bridge gives before running a command that comes from a server. */
    requireDocument(command: string, params: Record<string, any>, wanted?: BridgeDocumentRef, client?: string): void;
    /** Runs a command that comes from a server, on the layer and the frame that the server knows as the active ones. */
    runFor(command: string, params: Record<string, any>, wanted?: BridgeDocumentRef): any;
    executeCommand(command: string, params: Record<string, any>): any;
    /** Paints the points of a shape that fall inside the canvas, however large the shape is. */
    private paintShape;
    private describeDocument;
    private runCommand;
}
//# sourceMappingURL=mockEngine.d.ts.map