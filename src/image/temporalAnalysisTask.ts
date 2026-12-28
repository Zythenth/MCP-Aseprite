import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { analyzeAnimationTemporalPure, type PureTemporalAnalysisInput, type TemporalAnalysisResult } from "./temporalAnalysis.js";

/** Below this, starting a thread costs more than the analysis. */
const SMALL_INPUT_PIXELS = 512 * 1024;
/** Clients give up on a call after a minute, so the explanation has to come before that. */
const TIME_LIMIT_MS = 45_000;
const workerFile = new URL("./temporalWorker.js", import.meta.url);

/**
 * Runs the analysis without holding the process: large inputs go to a thread, so the editor and the client
 * keep being answered meanwhile.
 */
export async function analyzeAnimationTemporal(input: PureTemporalAnalysisInput, timeLimitMs = TIME_LIMIT_MS): Promise<TemporalAnalysisResult> {
  const pixels = input.width * input.height * input.frameBuffers.length;
  // The sources have no compiled thread file beside them.
  if (pixels <= SMALL_INPUT_PIXELS || !fs.existsSync(fileURLToPath(workerFile))) return analyzeAnimationTemporalPure(input);
  const worker = new Worker(workerFile, { workerData: input });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<TemporalAnalysisResult>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`The analysis took more than ${timeLimitMs / 1000} s. Analyze fewer frames, or a smaller canvas.`)), timeLimitMs);
      worker.once("message", resolve).once("error", reject);
      worker.once("exit", (code) => reject(new Error(`The analysis stopped before it finished (exit code ${code}).`)));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
