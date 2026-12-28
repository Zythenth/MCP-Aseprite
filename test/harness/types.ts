/**
 * Type definitions for E2E Test Harness & MCP Server Interface Contracts.
 */

export interface ImageContent {
  type: "image";
  data: string; // Base64-encoded image data
  mimeType: string; // e.g. "image/png"
}

export interface TextContent {
  type: "text";
  text: string; // JSON stringified metadata or textual information
}

export type ToolCallContent = ImageContent | TextContent;

export interface ToolCallResult {
  content: ToolCallContent[];
  isError?: boolean;
}

export interface Pixel {
  x: number;
  y: number;
  color: string; // "#RRGGBBAA" or "#RRGGBB"
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpriteStatus {
  connected: boolean;
  width: number;
  height: number;
  activeLayer: string;
  activeFrame: number;
  revision: number;
}

export interface SpriteInfo {
  width: number;
  height: number;
  layers: Array<{ index: number; name: string }>;
}

export interface PixelGridResult {
  width: number;
  height: number;
  format: "hex" | "rgba" | "indexed" | "compact";
  grid: Array<Array<string | number | { r: number; g: number; b: number; a: number }>>;
  palette?: string[];
}
