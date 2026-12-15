import { joinResults, type JoinedOutcome } from "./results.js";
import type { BehaviourReport, CaptureArtifact, TestFact, SuiteRef, ChangeRecord, ProvedNothing } from "./types.js";
export declare function actsAndAsserts(fact: TestFact): boolean;
export declare function entryFact(report: Pick<BehaviourReport, "behaviours" | "testChanges" | "changeRecords">, record: ChangeRecord): TestFact | undefined;
export declare function staticProof(fact: TestFact): boolean;
/**
 * Why a test cannot prove at base, as the evidence shows it, without
 * guessing the cause (#678). Undefined when it passes the static rule.
 */
export declare function missingProof(fact: TestFact): ProvedNothing | undefined;
export type ProofAnswer = "proof" | "not-proof" | "not-proven-yet";
/** Each captured test ID that needs results, with its joined outcome. */
export type ResultOutcomes = ReadonlyMap<string, JoinedOutcome>;
export declare function proofVerifies(evidence: TestFact[], outcomes?: ResultOutcomes): ProofAnswer;
/** Test results as policy reads them, when there are any. */
export type TestResults = Parameters<typeof joinResults>[1] | undefined;
export declare function resultOutcomes(tests: readonly TestFact[], results: TestResults): ResultOutcomes;
export declare function factEdges(fact: TestFact): ("UI" | "Event" | "API")[];
export declare function lostEdges(id: string | undefined, baseRef: SuiteRef, headTests: TestFact[], headProof: TestFact[]): ChangeRecord["edges"];
export declare function proofSignature(fact: TestFact): string;
type HeadIndex = {
    byId: Map<string, TestFact>;
    bySignature: Map<string, TestFact[]>;
    accepted: Set<string>;
};
export declare function headIndex(capture: CaptureArtifact): HeadIndex;
export {};
