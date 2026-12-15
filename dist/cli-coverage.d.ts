import { type CoverageView } from "./coverage.js";
import { type Evidence } from "./recording.js";
import type { BehaviourReport, CaptureArtifact } from "./types.js";
/** The recorder's folder inside Playwright's default output folder. */
export declare const DEFAULT_RECORDING = "test-results/behaviorproof-coverage";
/** Build the evidence for the checked-out commit from one recording folder. */
export declare function recordingEvidence(folder: string, cwd?: string): Promise<Evidence>;
export declare function summary(evidence: Evidence, out: string): string;
export declare function coverageCommand(opts: {
    cwd?: string | undefined;
    from?: string | undefined;
    out?: string | undefined;
}): Promise<number>;
type ReportOptions = {
    coverage?: string | undefined;
    "head-sha"?: string | undefined;
    repository?: string | undefined;
    base?: string | undefined;
    head?: string | undefined;
    cwd?: string | undefined;
};
/** The coverage view for `report`, or undefined without `--coverage`. */
export declare function reportCoverage(opts: ReportOptions, capture: CaptureArtifact, report: BehaviourReport): Promise<CoverageView | undefined>;
export {};
