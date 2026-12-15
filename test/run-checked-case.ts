import { readFeature } from "../src/gherkin.js";
import { readResultsFile, type JoinedResult } from "../src/results.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact } from "../src/types.js";

export function runCheckedCase(
  tags = "@events",
  outcome: JoinedResult["outcome"] = "passed",
  steps?: JoinedResult["steps"],
  status: "added" | "modified" = "added",
) {
  const source = `${tags}\nFeature: Payments\n\n\n\n\n\n\n\n\n  @key:payment\n  Scenario: pays by card\n    Given a customer at checkout\n    When the customer pays\n    Then a payment event is emitted\n`;
  const fact = readFeature("features/payment.feature", source).facts[0]!;

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: status === "added" ? [] : [{ ...fact, sourceHash: "old" }],
    },
    head: { ref: "HEAD", tests: [fact] },
    testChanges: [
      { path: fact.path, status, testId: fact.id, title: fact.title },
    ],
    prBody: "",
    diffs: [],
  };

  const commitSha = "a".repeat(40);

  const results = readResultsFile(
    Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        commitSha,
        rows: [
          {
            testId: fact.id,
            outcome,
            path: "wrong.feature",
            line: 999,
            ...(steps ? { steps } : {}),
          },
        ],
      }),
    ),
    commitSha,
  );

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
    results,
  );

  return { report, text: renderReport(report) };
}
