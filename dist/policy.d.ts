import { type ProofAnswer } from "./fact-proof.js";
import { type JoinedResult, type ResultRow } from "./results.js";
import type { AgentAssessment, BehaviourReport, CaptureArtifact, ChangeRecord, TestFact } from "./types.js";
export { proofVerifies, type ProofAnswer, type ResultOutcomes, } from "./fact-proof.js";
/**
 * Why a test that needs results is not proof, when its results say it timed
 * out or failed (.agents/ARCHITECTURE.md, "Timeout and failure sentences").
 * The duration shows only on a timeout; the message is the pull request's own
 * words, so it is quoted. Passed and did not run have no sentence.
 */
export declare function resultSentence(fact: Pick<TestFact, "title" | "path">, result: Pick<JoinedResult, "outcome" | "message" | "durationMs">): string | undefined;
/**
 * Whether an added test is code-proven proof on its own (see
 * .agents/ARCHITECTURE.md, "The section headings"): `proofVerifies` over that
 * test's own facts and its own result outcome, and nothing else. No mapping,
 * gap or grouping the assessment chose is read, so the assessment can never
 * move the heading (ADR 0002, ADR 0008). The entry's test is
 * `testChanges[i].testId` for `changeRecords[i]`; its facts are its evidence
 * as policy copied it from the capture, and its outcome is the one policy
 * wrote on the record. When no shown behaviour holds the test, its facts are
 * the record's own `facts`. A test whose facts are nowhere cannot be
 * judged and is not proof; policy hard-fails it.
 */
export declare function entryProof(report: Pick<BehaviourReport, "behaviours" | "testChanges" | "changeRecords">, record: ChangeRecord): ProofAnswer;
/**
 * Results as policy reads them: readable rows, or none (with a reason). Read
 * from an artifact they carry its run; read from a file, only the commit.
 */
export type PolicyResults = {
    readable: true;
    rows: readonly ResultRow[];
    runId?: number;
    runUrl?: string;
    attempt?: number;
    workflowPath?: string;
    artifactSha256?: string;
    commitSha?: string;
} | {
    readable: false;
    reason?: string;
};
export declare function createBehaviourReport(capture: CaptureArtifact, assessment: AgentAssessment, results?: PolicyResults, changedPaths?: readonly string[]): BehaviourReport;
