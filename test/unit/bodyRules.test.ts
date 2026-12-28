import { describe, expect, it } from "vitest";
import type { LocomotionInput } from "../../src/image/motionRules.js";
import { decodePngBufferSync, type ImageBuffer } from "../../src/image/png.js";
import { analyzeAnimationTemporalPure } from "../../src/image/temporalAnalysis.js";
import type { AnimationLayerInspection } from "../../src/mcp/animationSelection.js";
import { buildTemporalEvidence } from "../../src/mcp/findingEvidence.js";
import { INK, sentry, sentryWalk, SENTRY_STRIDE, type SentryPose } from "../visual/figures/tuning.js";
import { flame, idler, render, walker } from "../visual/figures/variations.js";
import { Canvas, rgb } from "../visual/support/canvas.js";

function analyze(frames: ImageBuffer[], options: {
  loop?: boolean; locomotion?: LocomotionInput; layers?: AnimationLayerInspection[]; contacts?: number[];
} = {}) {
  const frameNumbers = frames.map((_, index) => index + 1);
  return analyzeAnimationTemporalPure({
    width: frames[0].width,
    height: frames[0].height,
    playback: {
      tagName: null, direction: "forward", frameNumbers, loopsContinuously: options.loop ?? true,
      frames: frameNumbers.map((frameNumber) => ({ frameNumber, durationMs: 100, sequenceIndex: frameNumber })),
      totalDurationMs: 100 * frames.length, averageFps: 10,
    },
    frameBuffers: frames,
    locomotion: options.locomotion,
    inspectionLayers: options.layers,
    contactPoints: options.contacts && [{ id: "foot", positions: options.contacts.map((x, index) => ({ frameNumber: index + 1, x, y: 28 })) }],
  });
}

const layer = (name: string, celFrames: number[]): AnimationLayerInspection => ({
  name, path: name, isVisible: true, opacity: 255, isGroup: false, isImage: true, isTilemap: false, celCount: celFrames.length, celFrames,
  cels: celFrames.map((frameNumber) => ({ frameNumber, x: 0, y: 0 })),
});

describe("body rules inside the temporal analysis", () => {
  it("never lists foot sliding as passed when the kind of cycle is unknown", () => {
    const { summary } = analyze(sentryWalk());
    expect(summary.passedRules).not.toContain("foot_sliding");
    expect(summary.notEvaluatedRules).toContainEqual({ rule: "foot_sliding", reason: "The kind of cycle and the stride were not given." });
  });

  it("accepts a receding contact point only in an in-place cycle with that stride", () => {
    const receding = [20, 18, 16, 14], still = [18, 18, 18, 18];
    const flagged = (contacts: number[], locomotion?: LocomotionInput): boolean =>
      analyze(sentryWalk(), { contacts, locomotion }).summary.flaggedRules.includes("contact_point_displacement");
    const inPlace: LocomotionInput = { kind: "in_place", stridePx: SENTRY_STRIDE, facing: "right" };
    const travelling: LocomotionInput = { ...inPlace, kind: "travelling" };
    expect(flagged(receding, inPlace)).toBe(false);
    expect(flagged(still, inPlace)).toBe(true);
    expect(flagged(receding, travelling)).toBe(true);
    expect(flagged(still, travelling)).toBe(false);
  });

  it("rejects an impossible stride", () => {
    expect(() => analyze(sentryWalk(), { locomotion: { kind: "in_place", stridePx: 1.5, facing: "right" } })).toThrow(/stridePx/);
    expect(() => analyze(sentryWalk(), { locomotion: { kind: "in_place", stridePx: -1, facing: "right" } })).toThrow(/stridePx/);
  });

  it("names the right fault when it lasts two frames", () => {
    const twice = (change: SentryPose) => sentryWalk((frame) => frame === 3 || frame === 4 ? change : {});
    const warnings = (frames: ImageBuffer[]) => analyze(frames).findings.filter((finding) => finding.severity === "warning").map(({ ruleId, affectedFrames }) => ({ ruleId, affectedFrames }));
    expect(warnings(twice({ omit: ["rifle"] }))).toEqual([{ ruleId: "missing_part", affectedFrames: [4, 5] }]);
    // A vivid fill is a wrong color, not light that passes and takes volume with it.
    const vivid = twice({ recolor: { torso: (color) => color[0] === INK[0] ? color : rgb("#FF9C3C") } });
    expect(warnings(vivid)).toEqual([{ ruleId: "part_color_change", affectedFrames: [4, 5] }]);
  });

  it("keeps a shadow on the ground apart from the body, and notices when it disappears", () => {
    const over = (missing: number[], [rim, core] = ["#26323F", "#26323F"]) => sentryWalk().map((frame, index) => {
      const wide = new Canvas(frame.width + 12, frame.height + 3);
      if (!missing.includes(index)) wide.ellipse(6 + frame.width / 2, frame.height - 1, 13, 2, rgb(rim)).ellipse(6 + frame.width / 2, frame.height - 1, 9, 1, rgb(core));
      return wide.over(frame, 6, 0);
    });
    const warnings = (missing: number[], colors?: [string, string]) => analyze(over(missing, colors)).findings.filter((finding) => finding.severity === "warning");
    expect(warnings([])).toEqual([]);
    expect(warnings([], ["#A9B7A0", "#7F8F7A"])).toEqual([]);
    expect(warnings([3]).map(({ ruleId, affectedFrames }) => ({ ruleId, affectedFrames }))).toEqual([{ ruleId: "missing_part", affectedFrames: [4] }]);
  });

  it("sees a body that jumps to the side while something small turns beside it", () => {
    const frames = (shift: number) => sentryWalk().map((frame, index, all) => {
      const turn = 2 * Math.PI * index / all.length, wide = new Canvas(frame.width + 24, frame.height);
      return wide.over(frame, index === 3 ? 4 + shift : 4, 0).rect(frame.width + 14 + Math.round(3 * Math.cos(turn)), 12 + Math.round(3 * Math.sin(turn)), 3, 3, rgb("#6FA287"));
    });
    const jitter = (shift: number) => analyze(frames(shift)).findings.filter((finding) => finding.ruleId === "body_jitter" && finding.severity === "warning").map((finding) => finding.affectedFrames);
    expect(jitter(0)).toEqual([]);
    expect(jitter(4)).toEqual([[4]]);
  });

  it("blames the odd frame of a pair of opposite steps, not the good one", () => {
    const motion = walker({ count: 6, arm: 3, leg: 3 });
    const frames = render(motion).map((frame, index) => index === 3 ? frame.resizedFigure(1.15, 1.15) : frame);
    const blamed = analyze(frames).findings.filter((finding) => finding.severity === "warning").map((finding) => finding.affectedFrames);
    expect(blamed.length).toBeGreaterThan(0);
    for (const steps of blamed) expect(steps).toContain(4);
  });

  it("notices a head that changes size for one frame", () => {
    const motion = walker({ count: 6, arm: 3, leg: 3 });
    for (const size of [1.25, 0.75]) {
      const found = analyze(render(motion, (frame) => frame === 3 ? { scale: { head: size } } : {})).findings.filter((finding) => finding.severity === "warning");
      expect(found.map(({ ruleId, affectedFrames }) => ({ ruleId, affectedFrames })), String(size)).toContainEqual({ ruleId: "proportion_change", affectedFrames: [4] });
    }
  });

  it.each([["yellow", "#F2C230", "#C98A1B"], ["orange", "#F08A2B", "#C75A1E"], ["lime", "#A8E23A", "#6FB02A"], ["gray", "#A8B0B8", "#6C7480"]])("judges a %s figure without a dark outline like any other", (_name, light, dark) => {
    for (const lined of [false, true]) {
      const motion = walker({ count: 8, arm: 2, leg: 3, lined });
      const paint = (frame: Canvas) => frame.mapSolid((color) => color[0] + color[1] + color[2] > 330 ? rgb(light) : rgb(dark));
      const flagged = (change: (frame: Canvas) => Canvas) => analyze(render(motion).map((frame, index) => paint(index === 2 ? change(frame) : frame)))
        .findings.filter((finding) => finding.severity === "warning").map(({ ruleId, affectedFrames }) => `${ruleId} ${affectedFrames}`);
      expect(flagged((frame) => frame)).toEqual([]);
      expect(flagged((frame) => frame.shifted(4, 0))).toContain("body_jitter 3");
      expect(flagged((frame) => new Canvas(frame.width, frame.height))).toContain("proportion_change 3");
      expect(flagged((frame) => frame.resizedFigure(1.3, 1.3))).toContain("proportion_change 3");
    }
  });

  it("says that shape and color of a flame were not judged, instead of listing them as passed", () => {
    const { summary, findings } = analyze(render(flame(8, 3)));
    expect(findings.filter((finding) => finding.severity === "warning")).toEqual([]);
    for (const rule of ["body_jitter", "proportion_change", "missing_part", "part_color_change", "isolated_pixel_flicker"]) {
      expect(summary.passedRules).not.toContain(rule);
      if (!summary.flaggedRules.includes(rule)) expect(summary.notEvaluatedRules).toContainEqual({ rule, reason: expect.stringMatching(/fire, smoke or energy/) });
    }
  });

  it("does not accuse an effect that ends with an empty frame", () => {
    const burst = [3, 8, 12, 9, 0].map((radius) => { const canvas = new Canvas(32, 32); return radius ? canvas.ellipse(15.5, 15.5, radius, radius, rgb("#F58A2B")) : canvas; });
    expect(analyze(burst, { loop: false }).summary.warningCount).toBe(0);
  });

  it("notices a layer that has no art on a single frame", () => {
    const { findings } = analyze(sentryWalk(), { layers: [layer("body", [1, 2, 3, 4, 5, 6, 7, 8]), layer("rifle", [1, 2, 3, 5, 6, 7, 8])] });
    expect(findings).toContainEqual(expect.objectContaining({ ruleId: "missing_part", severity: "warning", affectedFrames: [4] }));
  });

  it("treats a layer swapped for another one on that frame as a note", () => {
    const { findings } = analyze(sentryWalk(), { layers: [layer("eyes", [1, 2, 3, 5, 6, 7, 8]), layer("eyes closed", [4])] });
    expect(findings.filter((finding) => finding.ruleId === "missing_part").map((finding) => finding.severity)).toEqual(["info"]);
  });

  it("handles sequences of one, two and only empty frames", () => {
    const empty = { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4) };
    for (const frames of [[sentry(0)], [sentry(0), sentry(1)], [empty, empty, empty]]) {
      const { summary } = analyze(frames);
      expect(summary.notEvaluatedRules.map(({ rule }) => rule)).toContain("body_jitter");
      expect(summary.warningCount).toBe(0);
    }
  });
});

describe("evidence of temporal findings", () => {
  it("shows the frame with the finding between its neighbors, across the loop", () => {
    const frames = sentryWalk((frame) => frame === 0 ? { omit: ["rifle"] } : {});
    const { findings } = analyze(frames);
    const { images, notes } = buildTemporalEvidence([1, 2, 3, 4, 5, 6, 7, 8], frames, true, findings);
    expect(images.length).toBeGreaterThan(0);
    expect(notes[0].panels).toEqual(["frame 8", "frame 1", "frame 2"]);
  });

  it.each([[[3], ["frame 3", "frame 4", "frame 5"]], [[3, 4], ["frame 3", "frame 4", "frame 5", "frame 6"]], [[7], ["frame 7", "frame 8", "frame 1"]], [[7, 0], ["frame 7", "frame 8", "frame 1", "frame 2"]]] as Array<[number[], string[]]>)("marks only the frames with loose pixels, here steps %j", (dirty, panels) => {
    const frames = render(idler("still", Array.from({ length: 8 }, () => [0, 0] as const))).map((frame, index) => dirty.includes(index) ? frame.set(4, 6, rgb("#3355CC")).set(4, 7, rgb("#3355CC")) : frame);
    const { findings } = analyze(frames);
    const [finding] = findings.filter((candidate) => candidate.severity === "warning");
    expect(finding).toMatchObject({ ruleId: "isolated_pixel_flicker", affectedFrames: dirty.map((step) => step + 1) });
    const { images, notes } = buildTemporalEvidence([1, 2, 3, 4, 5, 6, 7, 8], frames, true, [finding]);
    expect(notes[0].panels).toEqual(panels);
    // The marked panels are the ones that have the blue dirt.
    const image = decodePngBufferSync(Buffer.from(images[0].data, "base64")), width = (image.width - 6) / panels.length;
    const colorsIn = (panel: number, color: string): boolean => {
      for (let y = 0; y < image.height; y++) for (let x = Math.ceil(3 + panel * width); x < 3 + (panel + 1) * width; x++) if ([...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)].join() === color) return true;
      return false;
    };
    expect(panels.map((_, panel) => colorsIn(panel, "255,0,200"))).toEqual(panels.map((_, panel) => colorsIn(panel, "51,85,204")));
    expect(panels.filter((_, panel) => colorsIn(panel, "255,0,200"))).toHaveLength(dirty.length);
  });

  it("has no image when the animation raises no warning", () => {
    expect(buildTemporalEvidence([1, 2, 3, 4, 5, 6, 7, 8], sentryWalk(), true, analyze(sentryWalk()).findings).images).toEqual([]);
  });
});
