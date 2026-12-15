import type { BehaviourDeclaration, BehaviourReport, CaptureArtifact, CautionDetail, TestChange, TestFact } from "./types.js";
export type Failure = readonly [reason: string, detail?: CautionDetail];
export declare const incompleteFailure: (reason: string) => Failure;
/**
 * What unread evidence could still declare a changed test, read once per
 * report. Whether a test is declared depends on its own words, the PR's
 * declarations and the catalogue, never on another test in its file.
 */
export type UndeclaredEvidence = {
    /** An unread Behaviour changes line may declare this test. */
    proseDeclares: (test: TestFact) => boolean;
    /** Some Behaviour changes line BehaviorProof could not read. */
    unreadProse: boolean;
    /** The PR declares a behaviour BehaviorProof read as Given/When/Then. */
    declares: boolean;
    /** The head catalogue, which links tests to declarations, is unread. */
    catalogueUnread: boolean;
    /** Files with an unread test at either ref, for changes named by path. */
    unreadPaths: ReadonlySet<string>;
    tests: readonly ReadonlyMap<string, TestFact>[];
};
export declare function undeclaredEvidence(capture: CaptureArtifact, read: {
    declarations: number;
    unreadLines: readonly string[];
    tests: readonly ReadonlyMap<string, TestFact>[];
}): UndeclaredEvidence;
/**
 * An undeclared test or test helper change. It is grouped into one count line
 * when the reason names it on one line. It rests on unread evidence only when
 * that evidence could declare it: an unread Behaviour changes line whose words
 * match it, an unread head catalogue that could link it to a declaration, or,
 * for a change named by path alone, an unread test in its file that a
 * declaration could match. A test helper is declared by path, which is read.
 */
export declare function undeclaredDetail(change: TestChange, evidence: UndeclaredEvidence): CautionDetail;
/**
 * A changed test file capture reads no tests from is still a change to the
 * suite. Previously it was a support file, so it is declared the same way:
 * under "E2E support changes", by path. A changed test file that does not
 * parse never was one, and Playwright cannot load it, so it needs no
 * declaration. What an undeclared one tests is unknown, so it says the record
 * is incomplete. With the PR description unread, or none given, none is
 * called undeclared.
 */
export declare function unreadFileFailures(capture: CaptureArtifact): Failure[];
/**
 * Whether a declaration's missing proof rests on unread evidence, that is,
 * whether evidence capture could not read could still prove it: the head
 * catalogue, which could link any test to it; a test its accepted entry
 * names that may be unread; or, for an outcome a test's words can prove, any
 * head test capture could not read. A negative outcome is proven only by a
 * catalogue link, so an unread test the catalogue does not name cannot
 * prove it.
 */
export declare function declarationQualifier(capture: CaptureArtifact, followId: (id: string) => string): (declaration: BehaviourDeclaration) => CautionDetail["qualification"];
/**
 * A declared behaviour without complete proof. `bare` is true when the
 * reason says only that it has no E2E proof, with nothing after it; `quoteAt`
 * is where the PR's own words about proof start.
 */
export declare function declarationDetail(mapping: "partial" | "missing" | "contradictory", options: {
    bare: boolean;
    quoteAt: number | undefined;
    matchAt?: number | undefined;
    qualification: CautionDetail["qualification"];
}): CautionDetail;
/**
 * The reason for a declared behaviour without complete proof. `proof` says
 * what proof it has, `refusal` why a test whose words match does not count.
 * The PR's own words about proof follow when it has none.
 */
export declare function declarationFailure(declaration: BehaviourDeclaration, mapping: "partial" | "missing" | "contradictory", words: {
    proof: string;
    refusal: string;
    id: string;
    qualification: CautionDetail["qualification"];
}): Failure;
/**
 * An accepted entry whose tests are all in the head: proved only by tests
 * that do not run, or, when `unproven`, no longer completely proved.
 */
export declare function acceptedProofFailures(key: string, evidence: readonly TestFact[], unproven: boolean): Failure[];
export declare function withQualification(detail: CautionDetail, qualification: CautionDetail["qualification"]): CautionDetail;
/**
 * The report's reasons, each once, in order, and what each found. A report
 * whose reasons are all quiet ones (`isQuiet`) has no caution, so it carries
 * no details and its report.json stays as before.
 */
export declare function failureFields(failures: readonly Failure[], isQuiet: (reason: string) => boolean): Pick<BehaviourReport, "hardFailureReasons" | "cautionDetails">;
