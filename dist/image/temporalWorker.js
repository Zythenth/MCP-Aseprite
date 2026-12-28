import { parentPort, workerData } from "node:worker_threads";
import { analyzeAnimationTemporalPure } from "./temporalAnalysis.js";
parentPort?.postMessage(analyzeAnimationTemporalPure(workerData));
//# sourceMappingURL=temporalWorker.js.map