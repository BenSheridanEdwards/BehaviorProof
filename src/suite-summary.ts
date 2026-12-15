import type { CapturedRef, SuiteSummary } from "./types.js";

export function mean(values: number[]): number {
  if (!values.length) return 0;

  return Math.round(
    values.reduce((sum, value) => sum + value, 0) / values.length,
  );
}

export function summariseSuite(head: CapturedRef): SuiteSummary {
  const suiteTests = head.tests;
  // Grades describe tests that run; a skipped test is counted separately.
  const graded = suiteTests.filter((fact) => !fact.skipped);

  const suite = {
    ...(head.scriptsConfigured ? { scriptsConfigured: true as const } : {}),
    tests: suiteTests.length,
    readability: graded.length
      ? mean(graded.map((fact) => fact.readability.score))
      : 100,
    orientation: graded.length
      ? mean(graded.map((fact) => fact.orientation.score))
      : 100,
    flagged: graded.filter(
      (fact) => fact.readability.score < 70 || fact.orientation.score < 70,
    ).length,
    skipped: suiteTests.length - graded.length,
    // A changed test file with no tests is counted by segment 12, and the
    // suite capture never names one, so it is left out here. One that
    // does not parse the suite capture names too, so it stays.
    unread: (head.unparsed ?? []).filter(
      (entry) => !entry.changed || entry.inSuite,
    ).length,
  };

  return suite;
}
