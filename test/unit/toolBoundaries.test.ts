// test/unit/toolBoundaries.test.ts
import { describe, it, expect } from "vitest";
import { MockAsepriteEngine } from "../../src/mock/mockEngine.js";
import { BridgeError } from "../../src/bridge/protocol.js";
import { bridgeToolError } from "../../src/mcp/tools/common.js";
import { parseHexColor } from "../../src/image/pixelArt.js";
import { buildCompactGrid, decompressCompactGrid } from "../../src/image/compact.js";
import { attachCoordinateRulers, calculateOptimalStep } from "../../src/image/rulers.js";
import { scaleNearestNeighbor } from "../../src/image/scaling.js";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = fs.existsSync(path.resolve(__dirname, "../../src"))
  ? path.resolve(__dirname, "../../")
  : process.cwd();

describe("Tool boundaries", () => {
  // =========================================================================
  // DOMAIN 1: COORDINATES & DIMENSIONS BOUNDARY VERIFICATION
  // =========================================================================
  describe("Domain 1: Coordinates & Dimensions", () => {
    it("1.1 Zod schemas reject 0 and negative dimensions for new_sprite and resize_canvas", () => {
      const filesSrc = fs.readFileSync(path.resolve(rootDir, "src/mcp/tools/files.ts"), "utf-8");
      
      // new_sprite width & height must have .positive().max(4096)
      expect(filesSrc).toMatch(/width:\s*z\.number\(\)\.int\(\)\.positive\(\)\.max\(4096\)/);
      expect(filesSrc).toMatch(/height:\s*z\.number\(\)\.int\(\)\.positive\(\)\.max\(4096\)/);

      // resize_canvas width & height must have .positive().max(4096)
      const resizeSection = filesSrc.slice(filesSrc.indexOf('"resize_canvas"'));
      expect(resizeSection).toMatch(/width:\s*z\.number\(\)\.int\(\)\.positive\(\)\.max\(4096\)/);
      expect(resizeSection).toMatch(/height:\s*z\.number\(\)\.int\(\)\.positive\(\)\.max\(4096\)/);
    });

    it("1.2 Shape tool schemas reject 0 or negative dimensions", () => {
      const shapesSrc = fs.readFileSync(path.resolve(rootDir, "src/mcp/tools/shapes.ts"), "utf-8");
      
      // draw_rectangle width & height must be positive
      expect(shapesSrc).toMatch(/width:\s*z\.number\(\)\.int\(\)\.positive\(\)/);
      expect(shapesSrc).toMatch(/height:\s*z\.number\(\)\.int\(\)\.positive\(\)/);
    });

    it("1.3 Operates cleanly on a 1x1 canvas without division by zero, NaN, or pipeline crashes", () => {
      const engine = new MockAsepriteEngine(1, 1);
      
      // Paint the single pixel
      const paintRes = engine.executeCommand("set_pixel", { x: 0, y: 0, color: "#FF55AAFF" });
      expect(paintRes.pixelsModified).toBe(1);
      expect(paintRes.bounds).toEqual({ x: 0, y: 0, width: 1, height: 1 });

      // Read back pixel grid
      const grid = engine.executeCommand("get_pixel_grid", { format: "hex" });
      expect(grid.width).toBe(1);
      expect(grid.height).toBe(1);
      expect(grid.grid[0][0]).toBe("#FF55AAFF");

      // Rulers on 1x1 canvas with 1x and 8x scale
      const raw1x1 = new Uint8Array([255, 85, 170, 255]);
      const rulers1x = attachCoordinateRulers(raw1x1, 1, 1, 1);
      expect(rulers1x.width).toBeGreaterThan(1);
      expect(rulers1x.height).toBeGreaterThan(1);
      expect(Number.isNaN(rulers1x.width)).toBe(false);

      const scaled8x = scaleNearestNeighbor(raw1x1, 1, 1, 8);
      expect(scaled8x.width).toBe(8);
      expect(scaled8x.height).toBe(8);
      const rulers8x = attachCoordinateRulers(scaled8x.data, 1, 1, 8);
      expect(rulers8x.width).toBeGreaterThan(8);

      // Optimal step calculation on 1x1 canvas
      const step1 = calculateOptimalStep(1, 0);
      expect(step1).toBeGreaterThanOrEqual(1);
      expect(Number.isFinite(step1)).toBe(true);

      // Undo on 1x1
      const undoRes = engine.executeCommand("undo", {});
      expect(undoRes).toBeDefined();
      const afterUndoGrid = engine.executeCommand("get_pixel_grid", { format: "hex" });
      expect(afterUndoGrid.grid[0][0]).toBe("#00000000");
    });

    it("1.4 Boundary coordinate: exactly (width-1, height-1) succeeds while (width, height) is out of bounds", () => {
      const engine = new MockAsepriteEngine(16, 16);
      
      // Valid boundary (15, 15)
      const resOk = engine.executeCommand("set_pixel", { x: 15, y: 15, color: "#112233FF" });
      expect(resOk.pixelsModified).toBe(1);

      // Out of bounds (16, 16)
      const resOob = engine.executeCommand("set_pixel", { x: 16, y: 16, color: "#112233FF" });
      // Mock engine clips out-of-bounds coordinates (0 pixels modified)
      expect(resOob.pixelsModified).toBe(0);
    });

    it("1.5 Empirical finding: Lua bridge vs MockBridgeHarness out-of-bounds behavior discrepancy", () => {
      const luaSrc = fs.readFileSync(path.resolve(rootDir, "lua/aseprite-bridge.lua"), "utf-8");
      
      // Verify Lua bridge clips silently:
      // if p.x >= 0 and p.x < spr.width and p.y >= 0 and p.y < spr.height then
      expect(luaSrc).toMatch(/p\.x\s*>=\s*0\s+and\s+p\.x\s*<\s*spr\.width\s+and\s+p\.y\s*>=\s*0\s+and\s+p\.y\s*<\s*spr\.height/);

      const harnessSrc = fs.readFileSync(path.resolve(rootDir, "test/harness/mockBridgeHarness.ts"), "utf-8");
      // Verify MockBridgeHarness throws OUT_OF_BOUNDS:
      expect(harnessSrc).toMatch(/throw\s*{\s*code:\s*"OUT_OF_BOUNDS"/);
    });
  });

  // =========================================================================
  // DOMAIN 2: STRUCTURAL SAFEGUARDS & MUTATION INTEGRITY
  // =========================================================================
  describe("Domain 2: Structural Safeguards", () => {
    it("2.1 Destructive operations require confirm: true in tool schema or dispatch", () => {
      const layersSrc = fs.readFileSync(path.resolve(rootDir, "src/mcp/tools/layers.ts"), "utf-8");
      const framesSrc = fs.readFileSync(path.resolve(rootDir, "src/mcp/tools/frames.ts"), "utf-8");

      // delete_layer requires confirm
      expect(layersSrc).toMatch(/confirm:\s*z\.boolean\(\)/);
      expect(layersSrc).toMatch(/if\s*\(!params\.confirm\)/);

      // delete_frame requires confirm
      expect(framesSrc).toMatch(/confirm:\s*z\.boolean\(\)/);
      expect(framesSrc).toMatch(/if\s*\(!params\.confirm\)/);
    });

    // The same rules run against the real bridge in test/real/layers.real.test.ts.
    it("2.2 The simulated editor refuses to delete the last layer with a stable code", async () => {
      const engine = new MockAsepriteEngine(16, 16);
      const [only] = engine.executeCommand("list_layers", {}).layers;
      expect(() => engine.executeCommand("delete_layer", { name: only.name })).toThrowError(
        expect.objectContaining({ code: "CANNOT_DELETE_LAST_LAYER" })
      );
      expect(engine.executeCommand("list_layers", {}).layers).toHaveLength(1);
    });

    it("2.3 The simulated editor refuses to delete the last frame with a stable code", async () => {
      const engine = new MockAsepriteEngine(16, 16);
      expect(() => engine.executeCommand("delete_frame", { frameNumber: 1 })).toThrowError(
        expect.objectContaining({ code: "CANNOT_DELETE_LAST_FRAME" })
      );
      expect(engine.executeCommand("list_frames", {}).frames).toHaveLength(1);
    });

    it("2.4 Tool errors carry the stable code of the bridge and hide the generic one", () => {
      const coded = bridgeToolError(new BridgeError("Cannot delete", "CANNOT_DELETE_LAST_LAYER"));
      expect(JSON.parse(coded.content[0].text)).toMatchObject({ success: false, code: "CANNOT_DELETE_LAST_LAYER", error: "Cannot delete" });
      const generic = bridgeToolError(new BridgeError("Something failed"));
      expect(JSON.parse(generic.content[0].text)).toEqual({ success: false, error: "Something failed" });
    });

    it("2.5 Undo/Redo empty stack handling", () => {
      const engine = new MockAsepriteEngine(16, 16);
      
      // Empty undo stack throws descriptive error
      expect(() => engine.executeCommand("undo", {})).toThrow(/No undo transactions available/);

      // Empty redo stack throws descriptive error
      expect(() => engine.executeCommand("redo", {})).toThrow(/No redo transactions available/);

      // Mutate -> Undo -> Mutate -> Redo must fail (redo stack invalidated)
      engine.executeCommand("set_pixel", { x: 0, y: 0, color: "#111111FF" });
      engine.executeCommand("undo", {});
      engine.executeCommand("set_pixel", { x: 1, y: 1, color: "#222222FF" });
      expect(() => engine.executeCommand("redo", {})).toThrow(/No redo transactions available/);
    });
  });

  // =========================================================================
  // DOMAIN 3: ALPHA COLOR & HEX STRING NORMALIZATION
  // =========================================================================
  describe("Domain 3: Alpha Color Handling & Normalization", () => {
    it("3.1 Strict differentiation between transparent #00000000 and opaque black #000000FF", () => {
      const transparent = parseHexColor("#00000000");
      expect(transparent).toEqual({ r: 0, g: 0, b: 0, a: 0 });

      const opaqueBlack = parseHexColor("#000000FF");
      expect(opaqueBlack).toEqual({ r: 0, g: 0, b: 0, a: 255 });

      expect(transparent.a).not.toBe(opaqueBlack.a);

      // Verify in MockEngine
      const engine = new MockAsepriteEngine(4, 4);
      engine.executeCommand("set_pixel", { x: 0, y: 0, color: "#000000FF" });
      engine.executeCommand("set_pixel", { x: 1, y: 0, color: "#00000000" });

      const grid = engine.executeCommand("get_pixel_grid", { format: "hex" });
      expect(grid.grid[0][0]).toBe("#000000FF");
      expect(grid.grid[0][1]).toBe("#00000000");
    });

    it("3.2 Semi-transparent alpha channels preserved accurately", () => {
      const semi = parseHexColor("#FF00007F");
      expect(semi).toEqual({ r: 255, g: 0, b: 0, a: 127 });

      const engine = new MockAsepriteEngine(4, 4);
      engine.executeCommand("set_pixel", { x: 2, y: 2, color: "#FF00007F" });
      const grid = engine.executeCommand("get_pixel_grid", { format: "hex" });
      expect(grid.grid[2][2]).toBe("#FF00007F");
    });

    it("3.3 Shorthand hex colors (#RGB, #RGBA) expand correctly", () => {
      // #F00 -> #FF0000FF
      const rgb3 = parseHexColor("#F00");
      expect(rgb3).toEqual({ r: 255, g: 0, b: 0, a: 255 });

      // #0F08 -> #00FF0088
      const rgba4 = parseHexColor("#0F08");
      expect(rgba4).toEqual({ r: 0, g: 255, b: 0, a: 136 });

      // #0000 -> #00000000
      const trans4 = parseHexColor("#0000");
      expect(trans4).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    });

    it("3.4 Malformed hex strings are rejected with descriptive error", () => {
      expect(() => parseHexColor("#ZZTOP")).toThrow(/Invalid hex color/);
      expect(() => parseHexColor("red")).toThrow(/Invalid hex color/);
      expect(() => parseHexColor("#12345")).toThrow(/Invalid hex color/);
      expect(() => parseHexColor("#123456789")).toThrow(/Invalid hex color/);
      expect(() => parseHexColor("")).toThrow(/Invalid hex color/);
    });

    it("3.5 Case normalization: uppercase and lowercase hex strings parse to identical RGBA values", () => {
      const lower = parseHexColor("#aabbccdd");
      const upper = parseHexColor("#AABBCCDD");
      expect(lower).toEqual(upper);
      expect(lower).toEqual({ r: 170, g: 187, b: 204, a: 221 });
    });

    it("3.6 Compact grid representation preserves #00000000 as '.' symbol distinct from opaque black", () => {
      const grid = [
        ["#00000000", "#000000FF"],
        ["#000000FF", "#00000000"]
      ];

      const compact = buildCompactGrid(grid, 2, 2);
      expect(compact.rows[0][0]).toBe(".");
      expect(compact.rows[0][1]).not.toBe(".");
      expect(compact.palette[compact.rows[0][1]]).toBe("#000000FF");

      // Decompress and verify identity
      const restored = decompressCompactGrid(compact);
      expect(restored[0][0]).toBe("#00000000");
      expect(restored[0][1]).toBe("#000000FF");
      expect(restored[1][0]).toBe("#000000FF");
      expect(restored[1][1]).toBe("#00000000");
    });
  });
});
