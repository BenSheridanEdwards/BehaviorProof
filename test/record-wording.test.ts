import assert from "node:assert/strict";
import { test } from "vitest";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact, ClaimAssessment } from "../src/types.js";

test("record headings use plain words and scores stay in JSON", () => {
  const fact = extractTestFacts(
    "e2e/orders.spec.ts",
    `test('payment', async ({page}) => {await page.goto('/orders'); await page.getByRole('button', {name:'Pay'}).click(); await expect(page.getByText('Paid')).toBeVisible();});`,
  )[0]!;

  const catalogue = [
    {
      key: "paid-order",
      feature: "Checkout",
      given: "an order is open",
      when: "the user pays",
      then: ["the order is paid"],
      testIds: [fact.id],
    },
  ];

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [fact], catalogue },
    testChanges: [
      { path: fact.path, title: fact.title, testId: fact.id, status: "added" },
    ],
    diffs: [],
    prBody:
      "## Behaviour changes\n\n- Given an order is open, when the user pays, then the order is paid.",
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  report.changeRecords.push({
    kind: "support",
    path: "e2e/helpers.ts",
    title: "helpers",
    status: "modified",
    declared: true,
    now: { statement: "Shared test setup changed.", source: "head-test" },
  });

  const assessment: ClaimAssessment = {
    label: "Assessment, not proof",
    state: "done",
    provider: "openai",
    model: "example",
    findings: [
      {
        question: "claim",
        answer: "yes",
        confidence: 65,
        quote: "The order is paid",
        reasons: "The result is visible",
        citations: [{ path: "app.ts", line: 1 }],
      },
    ],
    dropped: 0,
  };

  const before = JSON.stringify({ report, assessment });
  const markdown = renderReport(report, { assessment });
  assert.match(markdown, /New behaviours proven by E2E/);
  assert.match(markdown, /Test helpers changed/);
  assert.match(
    markdown,
    /Action improvements\*\* — make changed tests easier to read/,
  );
  assert.match(markdown, /yes · 65% · “The order is paid”/);
  assert.deepEqual(markdown.match(/\b\d+%/g), ["65%"]);
  assert.doesNotMatch(markdown, /below 70/);
  assert.doesNotMatch(
    markdown.replace(/<details[\s\S]*?<\/details>/g, ""),
    /orientation|readability|support file/i,
  );
  assert.equal(JSON.stringify({ report, assessment }), before);
  assert.equal(report.summary.behaviourOrientation, 100);
  assert.equal(assessment.findings[0]!.confidence, 65);
});

test("a test that only observes an outcome gets advice to exercise an action", () => {
  const fact = extractTestFacts(
    "e2e/orders.spec.ts",
    `test('shows the paid order', async ({page}) => {await expect(page.getByText('Paid')).toBeVisible();});`,
  )[0]!;

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [fact] },
    testChanges: [
      { path: fact.path, title: fact.title, testId: fact.id, status: "added" },
    ],
    diffs: [],
    prBody: "## Behaviour changes\n\nNone",
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.deepEqual(
    fact.orientation.deductions.map(({ principle }) => principle),
    ["P2"],
  );
  assert.deepEqual(fact.readability.deductions, []);
  assert.match(
    renderReport(report),
    /Action improvements\*\* — make changed tests exercise a user or product action/,
  );
});

test("an unread assertion gets advice to use a framework assertion", () => {
  const fact = extractTestFacts(
    "e2e/orders.spec.ts",
    `import assert from 'node:assert/strict';
    test('shows the paid order', async ({page}) => {await page.getByRole('button', {name: 'Pay'}).click(); async function checkTitle(page) { assert.equal(await page.title(), 'Paid'); } await checkTitle(page);});`,
  )[0]!;

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [fact] },
    testChanges: [
      { path: fact.path, title: fact.title, testId: fact.id, status: "added" },
    ],
    diffs: [],
    prBody: "## Behaviour changes\n\nNone",
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.deepEqual(
    fact.orientation.deductions.map(({ principle }) => principle),
    ["P3"],
  );
  assert.match(fact.orientation.deductions[0]!.reason, /capture does not read/);
  assert.match(
    renderReport(report),
    /Action improvements\*\* — use the test framework's own assertions so BehaviorProof can read the checks/,
  );
});
