import type {
  CaptureArtifact,
  LiteralFinding,
  RemovedLiteral,
  BehaviourReport,
} from "./types.js";
import { quotedExpectationLiterals } from "./test-evidence.js";

// Expectations quote literals across adapters. A match is a static hint,
// never proof of a failure. Keep the first match per head test.
export function findRemovedLiteralAssertions(
  capture: CaptureArtifact,
): LiteralFinding[] {
  if (!capture.removedLiterals?.length) return [];
  const findings: LiteralFinding[] = [];

  for (const test of capture.head.tests) {
    const quoted = quotedExpectationLiterals(test);

    for (const literal of quoted) {
      const removed = capture.removedLiterals.find(
        ({ value, retainedFragments }) =>
          value.includes(literal) && !retainedFragments?.includes(literal),
      );

      if (!removed) continue;
      findings.push({
        testId: test.id,
        path: test.path,
        line:
          test.literalLines && Object.hasOwn(test.literalLines, literal)
            ? test.literalLines[literal]!
            : test.line,
        testLine: test.line,
        title: test.title,
        literal,
        removedFrom: removedLocation(removed, literal),
      });
      break;
    }
  }

  return findings;
}

function removedLocation(
  removed: RemovedLiteral,
  literal: string,
): LiteralFinding["removedFrom"] {
  if (!removed.removedLines) return { path: removed.path, line: removed.line };

  return Object.hasOwn(removed.removedLines, literal)
    ? { path: removed.path, line: removed.removedLines[literal]! }
    : { path: removed.path, line: removed.line, stringStart: true };
}

export function literalFindingText(finding: LiteralFinding): string {
  const location = `${finding.removedFrom.path}:${finding.removedFrom.line}`;

  const from = finding.removedFrom.stringStart
    ? `the string starting at ${location}`
    : location;

  return `Test "${finding.title}" (${finding.path}:${finding.line}) checks for ${JSON.stringify(finding.literal)}, text this PR removed from ${from}.`;
}

export function literalReportFields(findings: LiteralFinding[]) {
  return findings.length ? { literalFindings: findings } : {};
}

// A finding on an already listed changed test or behaviour counts once.
export function additionalLiteralTests(
  report: Pick<BehaviourReport, "changeRecords" | "code"> &
    Partial<Pick<BehaviourReport, "literalFindings">>,
): number {
  const listed = new Set([
    ...report.changeRecords
      .filter(
        (record) =>
          record.contract &&
          !["kept", "retitled"].includes(record.contract.verdict),
      )
      .map((record) => `${record.path}:${record.line}`),
    ...(report.code?.behaviours.flatMap((behaviour) =>
      behaviour.tests.map((test) => `${test.path}:${test.line}`),
    ) ?? []),
  ]);

  return new Set(
    (report.literalFindings ?? [])
      .filter((finding) => !listed.has(`${finding.path}:${finding.testLine}`))
      .map((finding) => finding.testId),
  ).size;
}
