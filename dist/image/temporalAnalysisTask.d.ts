import { type PureTemporalAnalysisInput, type TemporalAnalysisResult } from "./temporalAnalysis.js";
/**
 * Runs the analysis in a thread, so the editor and the client keep being answered meanwhile. The number of
 * pixels does not tell how long it takes: 16 frames of 64x64 with many colors take seconds.
 */
export declare function analyzeAnimationTemporal(input: PureTemporalAnalysisInput, timeLimitMs?: number): Promise<TemporalAnalysisResult>;
//# sourceMappingURL=temporalAnalysisTask.d.ts.map