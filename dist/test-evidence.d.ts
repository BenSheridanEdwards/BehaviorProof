import type { AgentAssessment, SuiteRef, CatalogueEntry, TestChange, TestFact, UnparsedTest } from "./types.js";
export declare function quotedExpectationLiterals(test: Pick<TestFact, "expectations">): string[];
export declare function changedUnreadFiles(entries: UnparsedTest[]): number;
export declare function testIsUnread(suite: Pick<SuiteRef, "tests" | "unparsed">, id: string, previous?: TestFact): boolean;
export declare function testFileShell(tests: TestFact[], change: TestChange): boolean;
export declare function readableCatalogue(suite: SuiteRef, entries: CatalogueEntry[], followId: (id: string) => string, base: SuiteRef): CatalogueEntry[];
export declare function readableBaseTests(base: SuiteRef, head: SuiteRef, followId: (id: string) => string): TestFact[];
export declare function knownEvidence(assessment: AgentAssessment, tests: {
    head: Map<string, TestFact>;
    base: Map<string, TestFact>;
}): AgentAssessment;
