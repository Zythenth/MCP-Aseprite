import { describe, expect, it } from "vitest";
import { analyzeAnimationTemporalPure, type PureTemporalAnalysisInput } from "../../src/image/temporalAnalysis.js";
import { analyzeAnimationTemporal } from "../../dist/image/temporalAnalysisTask.js";

function input(size: number, count: number): PureTemporalAnalysisInput {
  const frameBuffers = Array.from({ length: count }, (_, frame) => {
    const data = new Uint8Array(size * size * 4);
    for (let y = 20; y < size - 20; y++) for (let x = 20 + frame % 2; x < size - 20 + frame % 2; x++) data.set([90, 60 + (x >> 4) * 8, 120, 255], (y * size + x) * 4);
    return { width: size, height: size, data };
  });
  const frameNumbers = frameBuffers.map((_, frame) => frame + 1);
  return {
    width: size, height: size, frameBuffers,
    playback: { frameNumbers, frames: frameNumbers.map((frameNumber) => ({ frameNumber, durationMs: 100 })), loopsContinuously: true, tagName: "case", direction: "forward", totalDurationMs: count * 100, averageFps: 10 },
  };
}

/** Many colors in few pixels: the hardest case for its size. */
function colorful(size: number, count: number): PureTemporalAnalysisInput {
  const colors = input(size, count);
  for (const [frame, image] of colors.frameBuffers.entries()) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) image.data.set([x, y, frame * 8, 255], (y * size + x) * 4);
  return colors;
}

describe("analysis apart from the server", () => {
  it.each([["a large canvas", input(256, 16)], ["a small canvas with many colors", colorful(64, 16)]])("gives the same answer from a thread and lets the process breathe meanwhile, with %s", async (_, animation) => {
    let beats = 0;
    const beat = setInterval(() => { beats++; }, 5);
    const start = performance.now();
    const result = await analyzeAnimationTemporal(animation);
    const elapsed = performance.now() - start;
    clearInterval(beat);
    expect(result).toEqual(analyzeAnimationTemporalPure(animation));
    // A blocked process lets the timer fire once at most, when the analysis is over.
    expect(beats, `${beats} beats in ${Math.round(elapsed)} ms`).toBeGreaterThanOrEqual(5);
    expect(beats * 5, `${beats} beats in ${Math.round(elapsed)} ms`).toBeGreaterThan(0.2 * elapsed);
  }, 30_000);

  it("does not slow down with thousands of colors", () => {
    const size = 192, frames = input(size, 8);
    for (const [frame, image] of frames.frameBuffers.entries()) for (let y = 8; y < size - 8; y++) for (let x = 8; x < size - 8; x++) {
      image.data.set([(x >> 2) * 4 + (frame & 1), (y >> 2) * 4, (x + y) >> 3, 255], (y * size + x) * 4);
    }
    const start = performance.now();
    analyzeAnimationTemporalPure(frames);
    // It took more than ten seconds when every color cost a pass over the whole image.
    expect(performance.now() - start).toBeLessThan(5_000);
  }, 20_000);

  it("stops at the time limit and says what to do", async () => {
    await expect(analyzeAnimationTemporal(input(256, 16), 1)).rejects.toThrow(/Analyze fewer frames/);
  });

  it("hands on the reason when the input is refused", async () => {
    await expect(analyzeAnimationTemporal({ ...input(256, 16), locomotion: { kind: "in_place", stridePx: -1, facing: "left" } })).rejects.toThrow(/stridePx/);
  });
});
