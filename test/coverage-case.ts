import {
  coverageView,
  readCoverageFile,
  type CoverageFile,
} from "../src/coverage.js";
import { extractTestFacts } from "../src/extract.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import type { CaptureArtifact } from "../src/types.js";

export const COVERAGE_HEAD = "a".repeat(40);

export function coverageCase(
  options: {
    complete?: boolean;
    accepted?: boolean;
    changed?: boolean;
    unavailable?: boolean;
  } = {},
) {
  const tests = extractTestFacts(
    "e2e/sessions.spec.ts",
    `import {test, expect} from '@playwright/test';
  test('refuses entry', async ({page}) => {await page.goto('/'); await expect(page.getByText('Refused')).toBeVisible();});
  test('shows the list', async ({page}) => {await page.goto('/'); await expect(page.getByText('Sessions')).toBeVisible();});`,
  );

  const catalogue =
    options.accepted === false
      ? []
      : tests.map((fact, i) => ({
          key: i ? "session-list" : "expired-session",
          feature: "Sessions",
          given: "a session exists",
          when: i ? "the user opens the list" : "the user joins",
          then: [i ? "the list is visible" : "entry is refused"],
          testIds: [fact.id],
        }));

  const head = {
    ref: "HEAD",
    tests,
    catalogue,
    reach: { "app.js": catalogue.map((entry) => entry.key) },
  };

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ...head, ref: "main" },
    head,
    testChanges: options.changed
      ? [
          {
            path: tests[0]!.path,
            testId: tests[0]!.id,
            title: tests[0]!.title,
            status: "modified",
          },
        ]
      : [],
    diffs: [],
    prBody: "",
    codeChanges: [{ path: "app.js", status: "modified" }],
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const file: CoverageFile = {
    schemaVersion: 1,
    commitSha: COVERAGE_HEAD,
    complete: options.complete ?? true,
    executions: [{ project: "chromium", shard: "1/1", reported: true }],
    recorded: [{ path: "app.js", executable: [[1, 5]] }],
    tests: [
      { testId: tests[0]!.id, files: [{ path: "app.js", lines: [[2, 3]] }] },
    ],
    shared: [{ path: "app.js", lines: [[1, 1]] }],
    omitted: [],
  };

  const coverage = readCoverageFile(
    Buffer.from(JSON.stringify(file)),
    COVERAGE_HEAD,
  );

  const view = coverageView({
    capture,
    report,
    coverage,
    changed: new Map([
      [
        "app.js",
        {
          lines: options.unavailable ? [[6, 6]] : [[1, 6]],
          deletionOnly: false,
        },
      ],
    ]),
    workflow: "CI",
    artifact: "coverage",
  });

  return { capture, report, file, view };
}
