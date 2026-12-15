import type { BehaviourReport, CapturedPathChange } from "./types.js";
import type { CoverageView } from "./coverage.js";
type CompactRecordOptions = {
    blocking: boolean;
    coverage?: CoverageView | undefined;
    hasCaution: boolean;
    codeChanges?: CapturedPathChange[] | undefined;
};
export declare function compactRecord(report: BehaviourReport, options: CompactRecordOptions): string | undefined;
export declare function oneLineRecord(report: BehaviourReport, options: CompactRecordOptions): string | undefined;
type AcceptanceOptions = {
    blocking: boolean;
    /** How to commit the catalogue: inline on the short record, a pointer on the full one. */
    how: "inline" | "details";
};
export declare function acceptanceFailure(report: BehaviourReport, options: AcceptanceOptions): string;
export {};
