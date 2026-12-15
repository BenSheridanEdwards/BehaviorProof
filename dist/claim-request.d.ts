import type { ClaimAssessment } from "./types.js";
import type { AssessmentRuntime } from "./runtime-config.js";
export declare const claimDiffFlags: string[];
export declare function lines(mode: string, info: () => string, blob: () => string): number | undefined;
export declare function writeClaimAssessment(out: string, prBody: string, runtime: AssessmentRuntime, read: {
    refs: (string | undefined)[];
    overCaps: {
        list: string;
    }[] | undefined;
    diffByteCap: number;
    diff: () => string;
    headLines: (file: string) => number | undefined;
}): Promise<ClaimAssessment | undefined>;
