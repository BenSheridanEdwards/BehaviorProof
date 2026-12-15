import { type UnreadEvidence } from "./unread-evidence.js";
import type { AssessedBehaviour, BehaviourDeclaration, BehaviourReport, CaptureArtifact, ChangeRecord, CatalogueEntry, CoverageGap, IntentReview, ReportBehaviour, TestChange, TestFact } from "./types.js";
export declare const declarationStatement: (declaration: BehaviourDeclaration) => string;
/**
 * The one rule for whether the PR declares a test change. The gate's
 * undeclared check and the record's badge both read it, so they cannot
 * disagree. `matches` is the deterministic intent review's word match. A
 * change with a head test is declared only when the gate gave the test a
 * declaration, or a declaration reaches it. A deleted test or a test helper
 * keeps the word match. `assessed` is the gate's deterministic assessment.
 */
export declare function declarationRule(capture: CaptureArtifact, assessed: AssessedBehaviour[]): {
    declared: (change: TestChange, matches: boolean) => boolean;
    record(record: ChangeRecord, change: TestChange, intent: Pick<IntentReview, "prMatches"> | undefined): {
        now?: {
            statement: string;
            source: "assessment";
        };
        declared: boolean;
    };
};
export declare function declarationWithoutProof(declaration: BehaviourDeclaration): string;
export declare function carryingDeclaration(declaration: BehaviourDeclaration, list: ReportBehaviour[], keys: Map<ReportBehaviour, string>, options: {
    catalogue: CatalogueEntry[];
    followId: (id: string) => string;
}): ReportBehaviour | undefined;
export declare function declarationEvidenceFields(capture: CaptureArtifact, { declared, proven, unread, }: {
    declared: number;
    proven: number;
    unread: number;
}): Pick<BehaviourReport, "declarationProof" | "captureIncomplete" | "changedEvidenceUnread" | "headTestsUnread" | "testScopeChanged" | "testScopeNarrowed" | "catalogueEvidence">;
declare const UNPROVEN: {
    readonly partial: "has only partial E2E proof";
    readonly missing: "has no E2E proof";
    readonly contradictory: "has contradictory E2E proof";
};
/**
 * How a declared behaviour without complete proof reads. With no proof found,
 * a changed test capture could not read may hold it, and head tests capture
 * left out may too, so then the record makes no claim at all. With part of
 * the proof found, it names the tests that check that part and the tests
 * capture did not read, which may check the rest, and gives no verdict
 * (#605).
 */
export declare function unprovenWording({ mapping, testEvidence, }: {
    mapping: keyof typeof UNPROVEN | "complete" | "not-proven-yet";
    testEvidence: readonly Pick<TestFact, "title">[];
}, unread: UnreadEvidence): string | undefined;
/**
 * A behaviour with no proof found may be proven by tests capture did not
 * read. Its gap then claims no more than the reasons do (#605): with head
 * tests left out, no missing-proof gap at all; with a changed test unread, a
 * declared behaviour has no proof BehaviorProof could read.
 */
export declare function readableGaps(behaviours: ReportBehaviour[], unread: UnreadEvidence, gaps: CoverageGap[]): CoverageGap[];
export declare function declarationGaps(unreadDeclarations: string[]): CoverageGap[];
export {};
