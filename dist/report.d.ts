import type { CaptureArtifact } from "./types.js";
import { type ReportEnforcement } from "./report-headline.js";
import { type CoverageView } from "./coverage.js";
import type { ClaimAssessment, BehaviourReport, CapturedPathChange } from "./types.js";
export type { ReportEnforcement } from "./report-headline.js";
type RenderOptions = {
    attribution?: {
        capture: CaptureArtifact;
        gate: BehaviourReport;
    };
    assessment?: ClaimAssessment | undefined;
    headSha?: string;
    baseRef?: string;
    digest?: string;
    enforcement?: ReportEnforcement;
    runUrl?: string;
    testResults?: {
        workflow: string;
        artifact: string;
    };
    coverage?: CoverageView;
    codeChanges?: CapturedPathChange[] | undefined;
};
export declare function needALook(report: Pick<BehaviourReport, "changeRecords" | "code"> & Partial<Pick<BehaviourReport, "literalFindings">>): number;
/** Segment 4 in its singular or plural form, or "" at zero. */
export declare function needALookSegment(total: number): string;
export declare function renderReport(report: BehaviourReport, options?: RenderOptions): string;
export declare function runtimeConfigNote(reason: string): string;
