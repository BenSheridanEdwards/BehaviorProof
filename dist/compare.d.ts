import { type ProvenBehaviour } from "./spec.js";
import type { CapturedRef, MeasuredSpec, SuiteRef, UnconfiguredImport } from "./types.js";
export type SuiteComparison = {
    ref: string;
    spec: MeasuredSpec;
    proven: ProvenBehaviour[];
    unconfiguredImports?: UnconfiguredImport[];
};
/**
 * The accepted behaviours at one ref, each with the tests that carry it and
 * whether its proof verifies. The committed catalogue is the accepted
 * wording, so this needs no model and no base ref.
 */
export declare function provenBehaviours(captured: CapturedRef): ProvenBehaviour[];
/**
 * Stated intent joined to proven behaviour at one ref. A repository that
 * states nothing still gets an answer: every count is zero and the document
 * says where a spec would go.
 */
export declare function compareSuite(captured: SuiteRef): SuiteComparison;
/**
 * The comparison as a document a person reads in a terminal or commits beside
 * the suite. It lists the proven, the stated but not proven, and the proven
 * but not stated, with spec coverage as its own number.
 */
export declare function renderComparison(comparison: SuiteComparison): string;
