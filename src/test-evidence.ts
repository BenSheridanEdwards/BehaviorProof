import type {
  AgentAssessment,
  SuiteRef,
  CatalogueEntry,
  TestChange,
  TestFact,
  UnparsedTest,
} from "./types.js";
import { z } from "zod";
import { MAX_TEXT } from "./artifact.js";

const quotedString = z
  .string()
  .min(6)
  .max(MAX_TEXT)
  .refine((value) => value.trim().length > 0);

export function quotedExpectationLiterals(
  test: Pick<TestFact, "expectations">,
): string[] {
  return [
    ...new Set(
      test.expectations.flatMap((expectation) =>
        [...expectation.matchAll(/"(?:\\.|[^"\\])*"/g)].flatMap(([text]) => {
          try {
            const value = quotedString.safeParse(JSON.parse(text));

            return value.success ? [value.data] : [];
          } catch {
            return [];
          }
        }),
      ),
    ),
  ];
}

// One file can hold several changed unread entries: unittest and XCUITest
// classes, or tests the PR adds to a spec file it can read (#641).
export function changedUnreadFiles(entries: UnparsedTest[]): number {
  return new Set(
    entries.flatMap((entry) => (entry.changed ? [entry.path] : [])),
  ).size;
}

// A read failure prevents removal claims only within its captured scope.
export function testIsUnread(
  suite: Pick<SuiteRef, "tests" | "unparsed">,
  id: string,
  previous?: TestFact,
): boolean {
  const path = id.split("::")[0]!;

  return (
    /\.(?:py|swift)$/i.test(path) &&
    !suite.tests.some((fact) => fact.id === id) &&
    Boolean(
      suite.unparsed?.some((entry) => {
        if (entry.path !== path) return false;
        const scope = entry.scope;

        if (scope?.kind === "file") return true;

        if (scope?.kind === "class")
          return (
            scope.testIds?.includes(id) ?? scope.name === previous?.testClass
          );

        return scope?.kind === "tests" && scope.testIds.includes(id);
      }),
    )
  );
}

export function testFileShell(tests: TestFact[], change: TestChange): boolean {
  return (
    /\.(?:py|swift)$/i.test(change.path) &&
    change.testId === `file:${change.path}` &&
    tests.some((fact) => fact.path === change.path)
  );
}

export function readableCatalogue(
  suite: SuiteRef,
  entries: CatalogueEntry[],
  followId: (id: string) => string,
  base: SuiteRef,
): CatalogueEntry[] {
  const previous = new Map(base.tests.map((fact) => [fact.id, fact]));

  return entries.flatMap((entry) => {
    const testIds = entry.testIds.filter(
      (id) => !testIsUnread(suite, followId(id), previous.get(id)),
    );

    if (testIds.length === entry.testIds.length) return [entry];

    return testIds.length ? [{ ...entry, testIds }] : [];
  });
}

export function readableBaseTests(
  base: SuiteRef,
  head: SuiteRef,
  followId: (id: string) => string,
): TestFact[] {
  return base.tests.filter(
    (fact) => !testIsUnread(head, followId(fact.id), fact),
  );
}

export function knownEvidence(
  assessment: AgentAssessment,
  tests: { head: Map<string, TestFact>; base: Map<string, TestFact> },
): AgentAssessment {
  return {
    ...assessment,
    behaviours: assessment.behaviours.map((behaviour) => ({
      ...behaviour,
      testIds: behaviour.testIds.filter((id) => tests.head.has(id)),
      baseTestIds: behaviour.baseTestIds.filter((id) => tests.base.has(id)),
    })),
  };
}
