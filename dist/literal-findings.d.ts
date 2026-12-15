import type { CaptureArtifact, LiteralFinding, BehaviourReport } from "./types.js";
export declare function findRemovedLiteralAssertions(capture: CaptureArtifact): LiteralFinding[];
export declare function literalFindingText(finding: LiteralFinding): string;
export declare function literalReportFields(findings: LiteralFinding[]): {
    literalFindings: LiteralFinding[];
} | {
    literalFindings?: never;
};
export declare function additionalLiteralTests(report: Pick<BehaviourReport, "changeRecords" | "code"> & Partial<Pick<BehaviourReport, "literalFindings">>): number;
