import fs from "node:fs";
import type { ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRealEditor, RealEditor, SLACK } from "./harness/editor.js";

/** The work of a day in one session, and shorter where every push runs it. */
const OPERATIONS = Number(process.env.LONG_SESSION ?? 2000);

describe.skipIf(!hasRealEditor)("a long session in the real editor", () => {
  let editor: RealEditor;
  beforeAll(async () => { editor = await RealEditor.start({ env: { ASEPRITE_PAINTING_INTERVAL: "0" } }); });
  afterAll(async () => { await editor?.stop(); });

  it("answers as fast in the end as in the beginning, and no process keeps growing", async () => {
    await editor.ok("new_sprite", { width: 64, height: 64 });
    await editor.ok("create_frame");
    // The editor keeps every step of the undo history unless it has a limit, and that is memory of the user.
    await editor.lua("app.preferences.undo.size_limit = 4 return ''");
    const server = { pid: (editor.client.transport as any).pid } as ChildProcess;
    const memory = () => ({ editor: editor.memoryOf(editor.aseprite), daemon: editor.memoryOf(editor.daemon!), server: editor.memoryOf(server) });

    const spent = new Map<string, number[]>();
    const timed = async (name: string, args: Record<string, unknown>, quarter: number): Promise<void> => {
      const { isError, ms, text } = await editor.call(name, args);
      expect(isError, `${name}: ${text}`).toBe(false);
      const key = `${name} ${quarter}`;
      spent.set(key, [...(spent.get(key) ?? []), ms]);
    };
    const color = (step: number) => `#${((step * 7919) % 0xffffff).toString(16).padStart(6, "0")}`;
    const samples: Array<ReturnType<typeof memory>> = [];
    let step = 0;
    for (let quarter = 0; quarter < 4; quarter++) {
      for (; step < ((quarter + 1) * OPERATIONS) / 4; step++) {
        const at = { x: (step * 5) % 56, y: (step * 3) % 56 }, frameNumber = 1 + (step % 2);
        switch (step % 10) {
          case 0: await timed("inspect_sprite", {}, quarter); break;
          case 1: await timed("get_canvas", { frameNumber, scale: 4 }, quarter); break;
          case 2: await timed("observe_painting", { frameNumber }, quarter); break;
          case 3: await timed("draw_rectangle", { ...at, width: 8, height: 8, color: color(step), filled: true, frameNumber }, quarter); break;
          case 4: await timed("undo", {}, quarter); break;
          case 5: await timed("redo", {}, quarter); break;
          case 6: await timed("create_layer", { name: `Layer ${step}` }, quarter); break;
          case 7: await timed("delete_layer", { layerName: `Layer ${step - 1}`, confirm: true }, quarter); break;
          default: await timed("set_pixels", { rows: { [color(step)]: `${at.y}-${at.y + 7}:${at.x}-${at.x + 7}` }, frameNumber }, quarter);
        }
      }
      samples.push(memory());
    }

    const median = (name: string, quarter: number): number => {
      const times = [...spent.get(`${name} ${quarter}`)!].sort((left, right) => left - right);
      return times[times.length >> 1];
    };
    const names = [...new Set([...spent.keys()].map((key) => key.slice(0, -2)))];
    const report = { operations: OPERATIONS, memory: samples, medians: Object.fromEntries(names.map((name) => [name, [0, 1, 2, 3].map((quarter) => Number(median(name, quarter).toFixed(1)))])) };
    if (process.env.PERFORMANCE_REPORT) fs.writeFileSync(process.env.PERFORMANCE_REPORT, JSON.stringify(report, null, 1));

    // The first quarter warms the programs up. What stays after it is what a session of any length needs.
    for (const name of ["editor", "daemon", "server"] as const) expect(samples[3][name] - samples[1][name], `${name}: ${JSON.stringify(samples)}`).toBeLessThan((name === "editor" ? 40 : 30) * SLACK);
    for (const name of names) expect(median(name, 3), `${name}: ${JSON.stringify(report.medians)}`).toBeLessThan(2 * median(name, 0) + 15 * SLACK);
    expect((await editor.sprite()).layers).toHaveLength(1);
  }, 180_000 * SLACK);

  it("reads large canvases without making the user wait", async () => {
    const size = 512;
    await editor.ok("new_sprite", { width: size, height: size });
    await editor.lua(`local cel = app.sprite.cels[1] local image = Image(${size}, ${size}) for y = 0, ${size - 1} do for x = 0, ${size - 1} do image:drawPixel(x, y, app.pixelColor.rgba((x // 4 * 16) % 256, (y // 4 * 16) % 256, ((x // 8 + y // 8) * 32) % 256)) end end cel.image = image return ''`);
    const middle = async (name: string, args = {}): Promise<number> => {
      const times: number[] = [];
      for (let turn = 0; turn < 3; turn++) {
        const { isError, ms, text } = await editor.call(name, args);
        expect(isError, text).toBe(false);
        times.push(ms);
      }
      return times.sort((left, right) => left - right)[1];
    };
    // Far above what they take, because a shared computer can be slow, and below what a person notices as a stop.
    expect(await middle("get_canvas")).toBeLessThan(500 * SLACK);
    expect(await middle("inspect_sprite")).toBeLessThan(3000 * SLACK);
  }, 60_000);
});
