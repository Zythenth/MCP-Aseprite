import type { RealEditor } from "./editor.js";
import { sleep } from "./editor.js";

/** A person in front of the window where art is judged: everything here is a real mouse or keyboard event. */
export class Person {
  constructor(private readonly editor: RealEditor) {}

  /** Bounds on the screen, or null without a window. */
  public async window(): Promise<{ x: number; y: number; width: number; height: number } | null> {
    // Without a window manager, the editor is in the middle of the screen.
    const text = await this.editor.lua(`
      local window, scale = _G.__ASEPRITE_MCP_BRIDGE.approvalWindow, app.preferences.general.screen_scale
      if not window then return "" end
      local b, left, top = window.bounds, (1280 - app.window.width * scale) / 2, (800 - app.window.height * scale) / 2
      return string.format("%d,%d,%d,%d", math.floor(left + b.x * scale), math.floor(top + b.y * scale), math.floor(b.width * scale), math.floor(b.height * scale))`);
    if (text === "") return null;
    const [x, y, width, height] = text.split(",").map(Number);
    return { x, y, width, height };
  }

  /** Waits until its buttons can be pressed. */
  public async waitWindow(): Promise<{ x: number; y: number; width: number; height: number }> {
    for (let attempt = 0; attempt < 200; attempt++) {
      const bounds = await this.window();
      if (bounds) { await sleep(1_100); return bounds; }
      await sleep(50);
    }
    throw new Error("The window did not open.");
  }

  /** Presses a button of the last row, counting from the left. */
  public async press(index: number, count: number): Promise<void> {
    const { x, y, width, height } = await this.waitWindow();
    this.editor.input(`move ${Math.round(x + 12 + (width - 24) * (index + 0.5) / count)} ${y + height - 30}`, "sleep 0.1", "click");
  }

  public async pressX(): Promise<void> {
    const { x, y, width } = await this.waitWindow();
    this.editor.input(`move ${x + width - 14} ${y + 14}`, "sleep 0.1", "click");
  }

  /** Letters without accents, in the field of the comment. */
  public async write(text: string): Promise<void> {
    const { x, y, height } = await this.waitWindow();
    this.editor.input(`move ${x + 200} ${y + height - 68}`, "sleep 0.1", "click", ...[...text].map((letter) => `key ${letter === " " ? "space" : letter}`));
  }

  /** Opens the list of reasons and takes one, from 1. */
  public async chooseReason(position: number): Promise<void> {
    const { x, y, height } = await this.waitWindow();
    this.editor.input(`move ${x + 200} ${y + height - 124}`, "sleep 0.1", "click", "sleep 0.3", ...Array.from({ length: position }, () => "key Down"), "sleep 0.1", "key Return", "sleep 0.2");
  }
}
