import { type PureTemporalAnalysisInput, type TemporalAnalysisResult } from "./temporalAnalysis.js";
/**
 * Runs the analysis without holding the process: large inputs go to a thread, so the editor and the client
 * keep being answered meanwhile.
 */
export declare function analyzeAnimationTemporal(input: PureTemporalAnalysisInput, timeLimitMs?: number): Promise<TemporalAnalysisResult>;
//# sourceMappingURL=temporalAnalysisTask.d.ts.map