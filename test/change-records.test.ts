import assert from "node:assert/strict";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import type { CaptureArtifact, CatalogueEntry } from "../src/types.js";

const baseSource = `
  import { test, expect } from '@playwright/test';
  test('submits an expired session', async ({ page }) => {
    await page.goto('/sessions');
    await page.getByRole('button', { name: 'Join' }).click();
    await expect(page.getByText('Refused')).toBeVisible();
  });
  test('rejects malformed session link', async ({ page }) => {
    await page.goto('/sessions/broken');
    await expect(page.getByText('Error')).toBeVisible();
  });
`;

const headSource = `
  import { test, expect } from '@playwright/test';
  test('submits an expired session', async ({ page }) => {
    await page.goto('/sessions');
    await page.getByRole('button', { name: 'Join' }).click();
    await expect(page.getByText('Refused')).toBeVisible();
    await expect(page.getByText('This session has expired')).toBeVisible();
  });
  test('resumes after reconnect', async ({ page }) => {
    await page.goto('/sessions/live');
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await expect(page.getByText('Transcript')).toBeVisible();
  });
`;

function buildCapture(): CaptureArtifact {
  const baseTests = extractTestFacts("e2e/session.spec.ts", baseSource);
  const headTests = extractTestFacts("e2e/session.spec.ts", headSource);
  const baseExpired = baseTests[0]!;
  const baseMalformed = baseTests[1]!;
  const headExpired = headTests[0]!;
  const headReconnect = headTests[1]!;

  const expiredEntry: CatalogueEntry = {
    key: "expired-session",
    feature: "Joining a session",
    given: "the selected session is expired",
    when: "the user attempts to join",
    then: ["entry is refused"],
    testIds: [baseExpired.id],
  };

  const malformedEntry: CatalogueEntry = {
    key: "malformed-link",
    feature: "Joining a session",
    given: "a session link is malformed",
    when: "the user opens it",
    then: ["an error page is shown"],
    testIds: [baseMalformed.id],
  };

  return {
    schemaVersion: 1,
    base: {
      ref: "origin/main",
      tests: baseTests,
      catalogue: [expiredEntry, malformedEntry],
    },
    head: { ref: "HEAD", tests: headTests, catalogue: [] },
    testChanges: [
      {
        path: "e2e/session.spec.ts",
        status: "modified",
        testId: headExpired.id,
        previousTestId: baseExpired.id,
        title: headExpired.title,
        previousTitle: baseExpired.title,
      },
      {
        path: "e2e/session.spec.ts",
        status: "added",
        testId: headReconnect.id,
        title: headReconnect.title,
      },
      {
        path: "e2e/session.spec.ts",
        status: "deleted",
        testId: baseMalformed.id,
        title: baseMalformed.title,
      },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };
}

test("change records carry accepted Was wording and derived Now wording", () => {
  const capture = buildCapture();

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const modified = report.changeRecords.find(
    (record) => record.status === "modified",
  );

  assert.ok(modified);
  assert.equal(modified.was?.source, "catalogue");
  assert.equal(
    modified.was?.statement,
    "Given the selected session is expired, when the user attempts to join, then entry is refused.",
  );
  assert.match(
    modified.now!.statement,
    /the "This session has expired" text is visible/,
  );
  assert.equal(modified.declared, false);
  assert.equal(modified.contract?.verdict, "widened");
  assert.deepEqual(modified.contract?.expectations, {
    added: ['the "This session has expired" text is visible'],
    removed: [],
  });
  assert.equal(modified.contract?.breaksContract, false);

  const added = report.changeRecords.find(
    (record) => record.status === "added",
  );

  assert.ok(added);
  assert.equal(added.was, undefined);
  assert.match(added.now!.statement, /the "Transcript" text is visible/);
  assert.match(
    added.now!.statement,
    /^Given the user starts at "\/sessions\/live"/,
  );
  assert.equal(added.readability?.score, 100);

  const deleted = report.changeRecords.find(
    (record) => record.status === "deleted",
  );

  assert.ok(deleted);
  assert.equal(deleted.was?.source, "catalogue");
  assert.match(deleted.was!.statement, /an error page is shown/);
  assert.equal(deleted.now, undefined);
  assert.equal(deleted.replacementFound, false);
  assert.equal(deleted.contract, undefined);
  assert.equal(added.contract, undefined);
  assert.match(added.source!.head!, /^test\('resumes after reconnect'/);
  assert.equal(added.source!.base, undefined);
  assert.match(modified.source!.base!, /^test\('submits an expired session'/);
  assert.match(modified.source!.head!, /This session has expired/);
  assert.match(deleted.source!.base!, /rejects malformed session link/);
  assert.equal(deleted.source!.head, undefined);
});

test("a changed test never borrows another record's Was or intent", () => {
  const capture = buildCapture();

  // All three changes share one file, and each has its own intent, so a
  // record that took another change's intent would show it.
  const intents = {
    "submits an expired session": "intentional-change",
    "resumes after reconnect": "preserved",
    "rejects malformed session link": "undeclared-change",
  } as const;

  // SAFETY: buildCapture uses exactly the three test titles listed in intents.
  const report = createBehaviourReport(capture, {
    ...reviewDeterministically(capture),
    intentReviews: capture.testChanges.map((change) => ({
      path: change.path,
      testId: change.testId ?? null,
      classification: intents[change.title as keyof typeof intents],
      prMatches: false,
      rationale: "Classified for this test.",
    })),
  });

  const added = report.changeRecords.find(
    (record) => record.status === "added",
  );

  assert.doesNotMatch(added!.now!.statement, /entry is refused/);

  const wasStatements = report.changeRecords
    .filter((record) => record.was)
    .map((record) => record.was!.statement);

  assert.equal(new Set(wasStatements).size, wasStatements.length);
  assert.deepEqual(
    report.changeRecords.map((record) => [record.title, record.intent]),
    [
      ["submits an expired session", "intentional-change"],
      ["resumes after reconnect", "preserved"],
      ["rejects malformed session link", "undeclared-change"],
    ],
  );
});

test("unread tests surface as a capture gap in the report", () => {
  const capture = buildCapture();
  capture.head.unparsed = [
    {
      path: "e2e/dynamic.spec.ts",
      line: 4,
      reason: "dynamic test title cannot be read statically",
    },
  ];

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(report.unparsed.length, 1);
  const captureGap = report.gaps.find((gap) => gap.source === "capture");
  assert.ok(captureGap);
  assert.match(captureGap.description, /could not read 1 test entry/);
});

test("newly ignored base files surface as an explicit capture gap, not lost behaviour", () => {
  const capture = buildCapture();
  capture.base.newlyIgnored = [{ path: "unit/extract.test.ts", tests: 12 }];

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const gap = report.gaps.find((item) =>
    /newly ignores 1 E2E file holding 12 test entries/.test(item.description),
  );

  assert.ok(gap);
  assert.equal(gap.source, "capture");
  assert.match(gap.description, /unit\/extract\.test\.ts/);
});
