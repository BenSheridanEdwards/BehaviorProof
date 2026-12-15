import assert from "node:assert/strict";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact, TestFact } from "../src/types.js";

test("fails closed by mapping an unproved PR declaration as missing", () => {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: {
      ref: "HEAD",
      tests: extractTestFacts(
        "tests/join.spec.ts",
        "test('joins an available session', async ({ page }) => { await page.click('button'); await expect(page).toBeTruthy(); });",
      ),
    },
    testChanges: [{ path: "tests/join.spec.ts", status: "added" }],
    prBody:
      "## Behaviour changes\n\n- Given the session is expired, when the user attempts to join, then entry is refused and the reason is visible.",
    diffs: [],
  };

  const assessment = reviewDeterministically(capture);

  assert.equal(assessment.behaviours[0]?.declaredInPr, true);
  assert.equal(assessment.behaviours[0]?.mapping, "missing");
  assert.equal(assessment.gaps[0]?.source, "declared");
});

test("flags every changed E2E file for ambiguous intent when no model is available", () => {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [{ path: "tests/join.spec.ts", status: "modified" }],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const assessment = reviewDeterministically(capture);

  assert.deepEqual(assessment.intentReviews, [
    {
      path: "tests/join.spec.ts",
      testId: null,
      classification: "ambiguous",
      prMatches: false,
      rationale:
        "A deterministic scan cannot prove whether this changed test preserves or changes user behaviour.",
      source: "deterministic",
    },
  ]);
});

test("matches explicit PR intent for changed E2E support files without parsed tests", () => {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [
      {
        path: "tests/session-fixture.ts",
        status: "added",
        testId: "file:tests/session-fixture.ts",
        title: "Shared Playwright support code in tests/session-fixture.ts",
      },
    ],
    prBody:
      "## Behaviour changes\n\nNone\n\n## E2E support changes\n\n- `tests/session-fixture.ts` adds shared Playwright support for session proof.",
    diffs: [],
  };

  const assessment = reviewDeterministically(capture);

  assert.equal(assessment.intentReviews[0]?.prMatches, true);
  assert.equal(assessment.intentReviews[0]?.classification, "ambiguous");
});

test("treats explicitly declared capture specs as proof support, not product behaviour", () => {
  const headTests = extractTestFacts(
    "tests/capture-session-review.spec.ts",
    "test('capture session review lifecycle', async ({ page }) => { await page.screenshot({ path: 'proof.png' }); });",
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: headTests },
    testChanges: [
      {
        path: headTests[0]!.path,
        status: "added",
        testId: headTests[0]!.id,
        title: headTests[0]!.title,
      },
    ],
    prBody:
      "## Behaviour changes\n\nNone\n\n## E2E support changes\n\n- `tests/capture-session-review.spec.ts` records the proof walkthrough.",
    diffs: [],
  };

  const assessment = reviewDeterministically(capture);

  assert.equal(assessment.intentReviews[0]?.prMatches, true);
  assert.equal(assessment.behaviours[0]?.declaredInPr, false);
});

test("PR declarations augment the accepted suite and record textual intent without self-approving it", () => {
  const baseTests = [
    ...extractTestFacts(
      "tests/join.spec.ts",
      "test('joins an available session', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Joined')).toBeVisible(); });",
    ),
    ...extractTestFacts(
      "tests/settings.spec.ts",
      "test('opens settings', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Settings')).toBeVisible(); });",
    ),
  ];

  const headTests = structuredClone(baseTests);
  const changed = headTests[0]!;

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests },
    head: { ref: "HEAD", tests: headTests },
    testChanges: [
      {
        path: changed.path,
        status: "modified",
        testId: changed.id,
        previousTestId: changed.id,
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given a session is available, when the user joins, then the joined session is visible.",
    diffs: [],
  };

  const assessment = reviewDeterministically(capture);

  assert.equal(assessment.behaviours.length, 2);
  assert.deepEqual(
    new Set(assessment.behaviours.flatMap((behaviour) => behaviour.testIds)),
    new Set(headTests.map((fact) => fact.id)),
  );
  assert.deepEqual(
    new Set(
      assessment.behaviours.flatMap((behaviour) => behaviour.baseTestIds),
    ),
    new Set(baseTests.map((fact) => fact.id)),
  );
  assert.equal(
    assessment.behaviours.filter((behaviour) => behaviour.declaredInPr).length,
    1,
  );
  assert.deepEqual(assessment.intentReviews, [
    {
      path: changed.path,
      testId: changed.id,
      classification: "ambiguous",
      prMatches: true,
      rationale:
        "Contract kept: Captured steps and asserted outcomes are unchanged; only code the capture does not describe changed, so preservation is not proven. The PR declares textually matching behaviour, but a deterministic scan cannot prove whether the changed test implements that intent.",
      source: "deterministic",
    },
  ]);
});

test("names a proven contract change in the intent rationale without changing the verdict", () => {
  const baseTests = extractTestFacts(
    "tests/join.spec.ts",
    "test('joins an available session', async ({ page }) => { await page.getByRole('button', { name: 'Join' }).click(); await expect(page.getByText('Joined')).toBeVisible(); await expect(page.getByText('Recording')).toBeVisible(); });",
  );

  const headTests = extractTestFacts(
    "tests/join.spec.ts",
    "test('joins an available session', async ({ page }) => { await page.getByRole('button', { name: 'Join' }).click(); await expect(page.getByText('Joined')).toBeVisible(); });",
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests },
    head: { ref: "HEAD", tests: headTests },
    testChanges: [
      {
        path: "tests/join.spec.ts",
        status: "modified",
        testId: headTests[0]!.id,
        previousTestId: baseTests[0]!.id,
        title: headTests[0]!.title,
        previousTitle: baseTests[0]!.title,
      },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const [review] = reviewDeterministically(capture).intentReviews;

  assert.equal(review?.classification, "ambiguous");
  assert.equal(review?.prMatches, false);
  assert.match(review!.rationale, /^Contract narrowed: /);
  assert.match(review!.rationale, /1 asserted outcome no longer asserted/);
});

test("fails closed when an accepted base test and its behaviour disappear", () => {
  const baseTests = extractTestFacts(
    "tests/join.spec.ts",
    "test('refuses an expired session', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Expired')).toBeVisible(); });",
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests },
    head: { ref: "HEAD", tests: [] },
    testChanges: [{ path: "tests/join.spec.ts", status: "deleted" }],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(report.behaviours[0]?.change, "removed");
  assert.equal(report.behaviours[0]?.mapping, "missing");
  assert.equal(report.hardFailure, true);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /no explicit matching intent/i,
  );
});

test("a committed catalogue entry maps a PR declaration to its approved test without title-word overlap", () => {
  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('shows the session list', async ({ page }) => { await page.goto('/sessions'); await expect(page.getByRole('list', { name: 'Sessions' })).toBeVisible(); });",
  );

  const entry = {
    key: "session-list",
    feature: "Finding a session",
    given: "the user is signed in",
    when: "the user opens the sessions page",
    then: ["the list of sessions is visible"],
    testIds: [headTests[0]!.id],
  };

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests: headTests, catalogue: [entry] },
    testChanges: [
      {
        path: "e2e/sessions.spec.ts",
        status: "added",
        testId: headTests[0]!.id,
        title: headTests[0]!.title,
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible.",
    diffs: [],
  };

  const assessment = reviewDeterministically(capture);
  const report = createBehaviourReport(capture, assessment);

  const declared = assessment.behaviours.find((item) => item.declaredInPr);
  assert.deepEqual(declared?.testIds, [headTests[0]!.id]);
  assert.equal(declared?.mapping, "complete");
  assert.match(declared!.rationale, /committed catalogue maps/);
  assert.equal(assessment.intentReviews[0]?.prMatches, true);
  assert.equal(report.hardFailure, false, report.hardFailureReasons.join("\n"));
  assert.equal(report.behaviours.length, 1);
  assert.equal(report.behaviours[0]?.key, "session-list");
  assert.equal(report.changeRecords[0]?.declared, true);
});

test("a retitled test is one evolving behaviour, not a lost one plus a new one", () => {
  const body =
    "async ({ page }) => { await page.goto('/sessions/broken'); await expect(page.getByRole('heading', { name: 'Error' })).toBeVisible(); }";

  const baseTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    `test('shows an error page for a malformed session link', ${body});`,
  );

  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    `test('shows an error page for a broken session link', ${body});`,
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests },
    head: { ref: "HEAD", tests: headTests },
    testChanges: [
      {
        path: "e2e/sessions.spec.ts",
        status: "modified",
        testId: headTests[0]!.id,
        previousTestId: baseTests[0]!.id,
        title: headTests[0]!.title,
        previousTitle: baseTests[0]!.title,
      },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const assessment = reviewDeterministically(capture);

  assert.equal(assessment.behaviours.length, 1);
  assert.deepEqual(assessment.behaviours[0]?.baseTestIds, [baseTests[0]!.id]);
  assert.equal(assessment.behaviours[0]?.change, "modified");
  assert.equal(
    assessment.behaviours.some((item) => item.change === "removed"),
    false,
  );
  assert.match(assessment.intentReviews[0]!.rationale, /^Contract retitled/);
});

test("a natural-language declaration matches a test through its steps and outcomes", () => {
  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('shows the sign-in prompt for guests', async ({ page }) => { await page.goto('/sessions/guest'); await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible(); });",
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: headTests, catalogue: [] },
    testChanges: [
      {
        path: "e2e/sessions.spec.ts",
        status: "added",
        testId: headTests[0]!.id,
        title: headTests[0]!.title,
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given a visitor is not signed in, when they open a session, then the sign-in button is visible and a guest notice is shown.",
    diffs: [],
  };

  const assessment = reviewDeterministically(capture);

  assert.deepEqual(
    assessment.behaviours.find((item) => item.declaredInPr)?.testIds,
    [headTests[0]!.id],
  );
  assert.equal(assessment.intentReviews[0]?.prMatches, true);
});

test("a changed test whose captured ID is gone is still matched to the PR by its title", () => {
  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('joins a live session', async ({ page }) => { await page.goto('/sessions/live'); await page.getByRole('button', { name: 'Join' }).click(); await expect(page.getByText('Live')).toBeVisible(); });",
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: {
      ref: "HEAD",
      tests: headTests,
      catalogue: [
        {
          key: "joining",
          feature: "Joining a session",
          given: "a session is live",
          when: "the user joins it",
          then: ["the session is shown as live"],
          testIds: [headTests[0]!.id],
        },
      ],
    },
    testChanges: [
      {
        path: "e2e/sessions.spec.ts",
        status: "modified",
        testId: "e2e/sessions.spec.ts::an id capture no longer has",
        title: headTests[0]!.title,
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given a session is live, when the user joins it, then the session is shown as live.",
    diffs: [],
  };

  const assessment = reviewDeterministically(capture);

  assert.equal(assessment.intentReviews[0]?.prMatches, true);
});

test("does not say a removed test stays proved when capture cannot describe its outcome", () => {
  const baseTests = extractTestFacts(
    "tests/join.spec.ts",
    // It acts and asserts, so it proved at base (#678), but capture cannot
    // phrase a page title check as an outcome.
    "test('joins a live session', async ({ page }) => { await page.getByRole('button', { name: 'Join' }).click(); expect(await page.title()).toBe('Live'); });",
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests },
    head: { ref: "HEAD", tests: [] },
    testChanges: [{ path: "tests/join.spec.ts", status: "deleted" }],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const [removed] = reviewDeterministically(capture).behaviours;

  assert.equal(removed?.change, "removed");
  assert.deepEqual(removed?.then, [
    "capture cannot describe an asserted outcome",
  ]);
});

test("a test's gap says whether its user action, its outcome, or both are missing", () => {
  const tests = extractTestFacts(
    "tests/board.test.ts",
    `import assert from 'node:assert/strict';
test('the banner shows after refresh', async ({ page }) => {
  await page.getByRole('button', { name: 'Refresh' }).click();
  assert.equal(await page.evaluate(() => document.title), 'Ready');
});
test('the total is ten', async ({ page }) => {
  assert.equal(await page.evaluate(() => 10), 10);
});
test('the clock reads local time', async ({ page }) => {
  await expect(page.getByText('09:00')).toBeVisible();
});
test('the store rejects a stale write', async ({ page }) => {
  await page.evaluate(() => 1);
});
test('the save button stores the draft', async ({ page }) => {
  await page.getByRole('button', { name: 'Save' }).click();
});`,
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  assert.deepEqual(
    reviewDeterministically(capture).gaps.map((gap) => gap.description),
    [
      "BehaviorProof can't read the node:assert checks in test “the banner shows after refresh” yet, so it can't say which outcome the test proves.",
      "Test “the total is ten” never does anything as the user (it asserts with node:assert, which capture does not read), so it does not prove a behaviour yet.",
      "Test “the clock reads local time” never does anything as the user, so it does not prove a behaviour yet.",
      "Test “the store rejects a stale write” never does anything as the user and never checks a result, so it does not prove a behaviour yet.",
      "Test “the save button stores the draft” never checks a result, so it does not prove a behaviour yet.",
    ],
  );
});

test("each declared sentence is shown on its own test when one test matches two declarations", () => {
  const tests = extractTestFacts(
    "e2e/checkout.spec.ts",
    `
    test('a card payment with a key goes through a short cloudpay session', async ({ page }) => {
      await page.goto('/checkout?service=cloudpay&key=1');
      await page.getByRole('button', { name: 'Pay' }).click();
      await expect(page.getByText('cloudpay charged this')).toBeVisible();
    });
    test('a custom gateway card payment goes through the gateway the user added', async ({ page }) => {
      await page.goto('/checkout?service=cloudpay&key=1&gateway=custom');
      await page.getByRole('button', { name: 'Pay' }).click();
      await expect(page.getByText('custom gateway charged this')).toBeVisible();
    });
  `,
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests },
    testChanges: tests.map((fact) => ({
      path: fact.path,
      status: "added",
      testId: fact.id,
      title: fact.title,
    })),
    diffs: [],
    prBody: `## Behaviour changes
- Given CloudPay is on with a key, when the user pays, then it goes through a short CloudPay session and prints the CloudPay receipt.
- Given a custom gateway the user added, when the user pays, then it goes through the gateway the user added instead of the CloudPay one.`,
  };

  const record = renderReport(
    createBehaviourReport(capture, reviewDeterministically(capture)),
  );

  const statements = record
    .split("\n")
    .filter((line) => line.startsWith("- **Given**"));

  assert.equal(statements.length, 2);
  assert.equal(new Set(statements).size, 2);
  assert.ok(
    statements.some((line) => line.includes("custom gateway the user added")),
  );
});

function matchedRecord(titles: string[], sentences: string[]) {
  const tests = extractTestFacts(
    "e2e/matching.spec.ts",
    titles
      .map(
        (title) =>
          `test('${title}', async ({ page }) => { await page.click('button'); await expect(page.getByText('${title} issued')).toBeVisible(); });`,
      )
      .join("\n"),
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests },
    diffs: [],
    prBody:
      "## Behaviour changes\n" + sentences.map((s) => "- " + s).join("\n"),
    testChanges: tests.map((t) => ({
      path: t.path,
      status: "added",
      testId: t.id,
      title: t.title,
    })),
  };

  const assessment = reviewDeterministically(capture);
  const report = createBehaviourReport(capture, assessment);
  const record = renderReport(report);

  return {
    assessment,
    report,
    record,
    statements: record.split("\n").filter((s) => s.startsWith("- **Given**")),
  };
}

const redDoor =
  "Given a red door, when the user opens the door, then the red room appears.";

test("a separated sharer follows the owner in the rendered record", () => {
  const result = matchedRecord(
    [
      "a red door opens and the red room appears",
      "the green lamp switches on and the hall is lit",
    ],
    [
      "Given a door, when the user opens the door, then a big room appears at once.",
      "Given the green lamp, when the user switches it on, then the hall is lit.",
      redDoor,
    ],
  );

  assert.ok(result.statements[0]?.includes("a red door"));
  assert.equal(
    result.assessment.behaviours.filter(
      (b) => b.declaredInPr && b.mapping === "complete",
    ).length,
    3,
  );
  assert.equal(result.report.hardFailureReasons.length, 1);
  assert.match(
    result.report.hardFailureReasons[0]!,
    /catalogue is missing or empty/,
  );
});

test("refund sentences stay on their own tests", () => {
  const titles = [
    "refunding part of a paid order issues a partial refund",
    "refunding a paid order issues a refund",
  ];

  const result = matchedRecord(titles, [
    "Given a paid order, when the user refunds part of it, then a partial refund is issued.",
    "Given a paid order, when the user refunds it, then a refund is issued.",
  ]);

  for (const [index, title] of titles.entries()) {
    const entry = result.record
      .split("- **Given**")
      .find((part) => part.includes(title))!;

    assert.ok(
      entry.includes(
        index === 0
          ? "**when** the user refunds part of it"
          : "**when** the user refunds it",
      ),
    );
  }
});

test("augmenting assigns a second candidate instead of sharing the only candidate", () => {
  const result = matchedRecord(
    ["red blue green amber violet", "red blue green"],
    [
      "Given red blue green, when amber, then violet.",
      "Given amber violet, when red, then blue.",
    ],
  );

  const declared = result.assessment.behaviours.filter((b) => b.declaredInPr);
  assert.equal(declared.length, 2);
  assert.equal(new Set(declared.flatMap((b) => b.testIds)).size, 2);
  assert.equal(result.statements.length, 2);
});

test("two declarations sharing one test both remain complete", () => {
  const result = matchedRecord(
    ["red door opens and red room appears"],
    [
      redDoor,
      "Given a door, when the user opens the door, then a room appears.",
    ],
  );

  assert.deepEqual(
    result.assessment.behaviours.map((b) => b.mapping),
    ["complete", "complete"],
  );
  assert.equal(result.report.hardFailureReasons.length, 1);
  assert.match(
    result.report.hardFailureReasons[0]!,
    /catalogue is missing or empty/,
  );
  assert.equal(result.statements.length, 1);
});

test("equal overlap follows title words before capture order", () => {
  for (const reverse of [false, true]) {
    const tests = extractTestFacts(
      "e2e/ties.spec.ts",
      `test('blue door', async ({ page }) => { await page.click('button'); await expect(page.getByText('red door')).toBeVisible(); });
       test('red door', async ({ page }) => { await page.click('button'); await expect(page.getByText('blue door')).toBeVisible(); });`,
    );

    const declarations = [
      "Given red, when door, then red door.",
      "Given blue, when door, then blue door.",
    ];

    if (reverse) declarations.reverse();

    const capture: CaptureArtifact = {
      schemaVersion: 1,
      base: { ref: "main", tests: [] },
      head: { ref: "HEAD", tests },
      diffs: [],
      testChanges: tests.map((t) => ({
        path: t.path,
        status: "added",
        testId: t.id,
      })),
      prBody:
        "## Behaviour changes\n" + declarations.map((s) => "- " + s).join("\n"),
    };

    const assessment = reviewDeterministically(capture);

    for (const colour of ["red", "blue"]) {
      assert.deepEqual(
        assessment.behaviours.find((b) => b.given === colour)?.testIds,
        [tests.find((t) => t.title === `${colour} door`)!.id],
      );
    }

    assert.equal(
      renderReport(createBehaviourReport(capture, assessment)).split(
        "- **Given**",
      ).length,
      3,
    );
  }
});

test("equal title overlap follows path then line instead of capture order", () => {
  const first = extractTestFacts(
    "e2e/a.spec.ts",
    "test('red door', async ({ page }) => { await page.click('button'); await expect(page.getByText('red door')).toBeVisible(); });",
  )[0]!;

  const later = { ...first, id: first.id + "later", line: first.line + 10 };
  const other = { ...first, id: first.id + "other", path: "e2e/z.spec.ts" };

  for (const tests of [
    [other, first],
    [later, first],
  ]) {
    const capture: CaptureArtifact = {
      schemaVersion: 1,
      base: { ref: "main", tests: [] },
      head: { ref: "HEAD", tests },
      diffs: [],
      testChanges: tests.map((t) => ({
        path: t.path,
        status: "added",
        testId: t.id,
      })),
      prBody: "## Behaviour changes\n- Given red, when door, then red door.",
    };

    const assessment = reviewDeterministically(capture);
    assert.deepEqual(
      assessment.behaviours.find((b) => b.declaredInPr)?.testIds,
      [first.id],
    );
    assert.match(
      renderReport(createBehaviourReport(capture, assessment)),
      /New behaviours proven by E2E/,
    );
  }
});

test("an exact catalogue declaration may pin the same sentence on both tests", () => {
  const tests = extractTestFacts(
    "e2e/catalogue.spec.ts",
    `
    test('first door', async ({ page }) => { await page.click('button'); await expect(page.getByText('open')).toBeVisible(); });
    test('second door', async ({ page }) => { await page.click('button'); await expect(page.getByText('open')).toBeVisible(); });`,
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: {
      ref: "HEAD",
      tests,
      catalogue: [
        {
          key: "door",
          feature: "Door",
          given: "a door",
          when: "the user opens it",
          then: ["the room appears"],
          testIds: tests.map((t) => t.id),
        },
      ],
    },
    diffs: [],
    testChanges: tests.map((t) => ({
      path: t.path,
      status: "added",
      testId: t.id,
    })),
    prBody:
      "## Behaviour changes\n- Given a door, when the user opens it, then the room appears.",
  };

  const assessment = reviewDeterministically(capture);
  assert.deepEqual(
    assessment.behaviours.find((b) => b.declaredInPr)?.testIds,
    tests.map((t) => t.id),
  );
  const record = renderReport(createBehaviourReport(capture, assessment));

  const statements = record
    .split("\n")
    .filter((s) => s.startsWith("- **Given**"));

  assert.equal(statements.length, 2);
  assert.equal(new Set(statements).size, 1);
});

test("an extra fuzzy candidate keeps its own wording and textual declaration label", () => {
  const result = matchedRecord(
    [
      "red door opens and red room appears",
      "red door opens and blue room appears",
    ],
    [redDoor],
  );

  const extra = result.assessment.behaviours.find((b) => !b.declaredInPr)!;

  assert.equal(extra.declaredInPr, false);
  assert.deepEqual(extra.then, [
    'the "red door opens and blue room appears issued" text is visible',
  ]);
  assert.equal(
    result.assessment.intentReviews.every((r) => r.prMatches),
    true,
  );
  assert.match(result.record, /blue room appears/);
});

test("a node:assert outcome on a computed value names BehaviorProof's reader limit", () => {
  const tests = extractTestFacts(
    "tests/board.test.ts",
    `import assert from 'node:assert/strict';
  test('refresh shows the computed summary', async ({ page }) => {
    await page.getByRole('button', { name: 'Refresh' }).click();
    const result = await page.evaluate(() => ({ ready: true }));
    assert.deepEqual(result, { ready: true });
  });`,
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  const description =
    reviewDeterministically(capture).gaps[0]?.description ?? "";

  assert.equal(
    description,
    "BehaviorProof can't read the node:assert checks in test “refresh shows the computed summary” yet, so it can't say which outcome the test proves.",
  );
});

function declaredTests(files: [path: string, source: string][]) {
  return files.flatMap(([path, source]) => extractTestFacts(path, source));
}

// PR declarations against the given tests, rendered as the record.
function declaredRecordFor(
  declarations: string[],
  tests: TestFact[],
  catalogue: CaptureArtifact["head"]["catalogue"] = [],
) {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests, catalogue },
    testChanges: tests.map((t) => ({
      path: t.path,
      status: "added",
      testId: t.id,
      title: t.title,
    })),
    prBody: `## Behaviour changes\n\n${declarations.map((line) => `- ${line}`).join("\n")}`,
    diffs: [],
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  return { tests, text: renderReport(report), proof: report.declarationProof };
}

// One PR declaration against the given test files, rendered as the record.
function declaredRecord(
  declaration: string,
  files: [path: string, source: string][],
  catalogue: CaptureArtifact["head"]["catalogue"] = [],
) {
  return declaredRecordFor([declaration], declaredTests(files), catalogue);
}

const basket = (assertion: string) =>
  `import { test, expect } from '@playwright/test';
test('a guest opens the empty basket', async ({ page }) => {
  await page.goto('/basket');
  await page.getByRole('link', { name: 'Basket' }).click();
  await ${assertion};
});`;

const emptyBasket = (declared: string) =>
  `Given a guest has an empty basket, when the guest opens the basket, ${declared}.`;

const NEGATIVE_REASON =
  "BehaviorProof counts a negative outcome as proven only when its accepted catalogue entry links the test.";

// Either line a negative outcome gets: today's, or the one naming its test.
const NEGATIVE = /counts a negative outcome as proven only/;

// The line when the basket test matches a negative outcome's words. It names
// the test and the catalogue action, and never says what the test asserts.
const namedLine = (declaration: string) =>
  `Declared behaviour “${declaration}” has no E2E proof.\n> Test "a guest opens the empty basket" (\`e2e/basket.spec.ts:2\`) matches its words. BehaviorProof counts a negative outcome as proven only by an accepted catalogue entry. If this test checks it, accept a catalogue entry with this behaviour's wording that links this test.`;

test("a negative declaration is never proven by word overlap, only by its catalogue entry", () => {
  // The last item: whether the line names the matching test. #648's control
  // refusal still keeps a different control from being named.
  const cases = [
    // A test of the opposite outcome (#610): named, never called proof.
    [
      "Checkout is not visible",
      "expect(page.getByText('Checkout')).toBeVisible()",
      true,
    ],
    // A test of the same outcome: still only a word guess.
    [
      "Checkout is not visible",
      "expect(page.getByText('Checkout')).toBeHidden()",
      true,
    ],
    [
      "Checkout is not empty",
      "expect(page.getByText('Checkout')).not.toBeEmpty()",
      true,
    ],
    [
      "Checkout is visible but not enabled",
      "expect(page.getByText('Checkout')).toBeVisible();\n  await expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled()",
      true,
    ],
    [
      "the Consent checkbox is unchecked",
      "expect(page.getByRole('checkbox', { name: 'Consent' })).not.toBeChecked({ indeterminate: true })",
      true,
    ],
    [
      "the Save button is disabled",
      "expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled()",
      false,
    ],
  ] as const;

  for (const [declared, assertion, named] of cases) {
    const declaration = emptyBasket(`then ${declared}`);

    const { text, proof } = declaredRecord(declaration, [
      ["e2e/basket.spec.ts", basket(assertion)],
    ]);

    assert.deepEqual(proof, { declared: 1, proven: 0 }, declared);
    assert.match(text, /E2E tests prove 0 of 1 declared behaviour/, declared);
    assert.ok(
      text.includes(
        named
          ? namedLine(declaration)
          : `Declared behaviour “${declaration}” has no E2E proof. ${NEGATIVE_REASON}`,
      ),
      declared,
    );
    // The test still pins its own outcome, as a change the PR did not declare.
    assert.match(text, /"a guest opens the empty basket" · \*\*undeclared\*\*/);
  }

  // The PR's own note on its proof is not part of the outcome: "no E2E" there
  // does not make a positive outcome negative.
  const noted = declaredRecord(
    emptyBasket(
      "then the order history opens. Proof: a screenshot; there is no E2E for it",
    ),
    [
      [
        "e2e/basket.spec.ts",
        basket("expect(page.getByText('Checkout')).toBeHidden()"),
      ],
    ],
  );

  assert.deepEqual(noted.proof, { declared: 1, proven: 0 });
  assert.match(noted.text, /has no E2E proof/);
  assert.doesNotMatch(noted.text, NEGATIVE);

  // The accepted catalogue entry links the test by ID, so it proves the
  // declaration whatever its words (#638 tracks a contradiction check).
  for (const assertion of [
    "expect(page.getByText('Checkout')).toBeHidden()",
    "expect(page.getByText('Checkout')).toBeVisible()",
  ]) {
    const source = basket(assertion);
    const id = extractTestFacts("e2e/basket.spec.ts", source)[0]!.id;

    const { text, proof } = declaredRecord(
      emptyBasket("then Checkout is not visible"),
      [["e2e/basket.spec.ts", source]],
      [
        {
          key: "empty-basket",
          feature: "Basket",
          given: "a guest has an empty basket",
          when: "the guest opens the basket",
          then: ["Checkout is not visible"],
          testIds: [id],
        },
      ],
    );

    assert.deepEqual(proof, { declared: 1, proven: 1 }, assertion);
    assert.match(text, /E2E tests prove 1 of 1 behaviours the PR says changed/);
    assert.doesNotMatch(text, NEGATIVE);
  }
});

test("control: a declaration with no negative word matches by word overlap when its test agrees", () => {
  for (const [declared, assertion] of [
    [
      "the empty basket is visible",
      "expect(page.getByText('Empty basket')).toBeVisible()",
    ],
    // #655: the same outcome against a test whose only assertion is
    // negative is refused; one that asserts the order is shown proves it.
    [
      "the guest can review the order",
      "expect(page.getByText('Order summary')).toBeVisible()",
    ],
  ] as const) {
    const declaration = emptyBasket(`then ${declared}`);

    const { tests, text, proof } = declaredRecord(declaration, [
      ["e2e/basket.spec.ts", basket(assertion)],
    ]);

    assert.deepEqual(proof, { declared: 1, proven: 1 }, declared);
    assert.match(text, /E2E tests prove 1 of 1 behaviours the PR says changed/);
    assert.ok(
      text.includes(
        `- **Given** a guest has an empty basket, **when** the guest opens the basket, **then** ${declared}.\n  <sub>\`e2e/basket.spec.ts:${tests[0]!.line}\` — "a guest opens the empty basket" · declared</sub>`,
      ),
      declared,
    );
    assert.ok(!text.includes(NEGATIVE_REASON));
  }
});

test("a skipped match never hides another matching test that verifies the declaration", () => {
  const declaration = emptyBasket("then Checkout is visible");
  const passing = basket("expect(page.getByText('Checkout')).toBeVisible()");
  const skipped = passing.replace("test(", "test.skip(");

  const both = declaredRecord(declaration, [
    ["e2e/a.spec.ts", skipped],
    ["e2e/z.spec.ts", passing],
  ]);

  assert.equal(both.tests[0]?.skipped !== undefined, true);
  assert.deepEqual(both.proof, { declared: 1, proven: 1 });
  assert.match(
    both.text,
    /E2E tests prove 1 of 1 behaviours the PR says changed/,
  );
  assert.doesNotMatch(both.text, /has only partial E2E proof/);

  const alone = declaredRecord(declaration, [["e2e/a.spec.ts", skipped]]);

  assert.deepEqual(alone.proof, { declared: 1, proven: 0 });
  assert.match(alone.text, /E2E tests prove 0 of 1 declared behaviour/);
  assert.ok(
    alone.text.includes(
      `Declared behaviour “${declaration}” has only partial E2E proof.`,
    ),
  );
});

test("each declaration with a verifying match gets one before any takes a skipped test", () => {
  const checkout = "expect(page.getByText('Checkout')).toBeVisible()";
  const pay = "expect(page.getByRole('button', { name: 'Pay' })).toBeVisible()";

  // The Checkout declaration scores higher, so it is assigned first, and
  // a.spec.ts outranks b.spec.ts by path. The Pay declaration matches
  // a.spec.ts and the skipped c.spec.ts, and too few of its words are in
  // b.spec.ts to match it.
  const tests = declaredTests([
    ["e2e/a.spec.ts", basket(`${checkout};\n  await ${pay}`)],
    ["e2e/b.spec.ts", basket(checkout)],
    ["e2e/c.spec.ts", basket(pay).replace("test(", "test.skip(")],
  ]);

  const { text, proof } = declaredRecordFor(
    [
      emptyBasket("then Checkout is visible"),
      emptyBasket(
        "then the Pay button is visible with the order total and delivery fee",
      ),
    ],
    tests,
  );

  assert.deepEqual(proof, { declared: 2, proven: 2 });
  assert.match(text, /E2E tests prove 2 of 2 behaviours the PR says changed/);
  assert.doesNotMatch(text, /has only partial E2E proof/);
});

test("a negative contraction is never proven by word overlap", () => {
  for (const declared of [
    "Checkout won't appear",
    "Checkout won’t appear",
    "Checkout wont appear",
    "Checkout don't appear",
    "Checkout don’t appear",
    "Checkout can't appear",
    "Checkout can’t appear",
    "Checkout isn't shown",
    "Checkout isn’t shown",
    "the basket DOESN'T save",
  ]) {
    const declaration = emptyBasket(`then ${declared}`);

    const { text, proof } = declaredRecord(declaration, [
      [
        "e2e/basket.spec.ts",
        basket("expect(page.getByText('Checkout')).toBeVisible()"),
      ],
    ]);

    assert.deepEqual(proof, { declared: 1, proven: 0 }, declared);
    assert.ok(text.includes(namedLine(declaration)), declared);
  }

  // Control: an apostrophe that is not a negative contraction leaves the
  // outcome positive, so word overlap proves it as on main.
  for (const declared of [
    "the guest's Checkout is visible",
    "the guest’s Checkout is visible",
  ]) {
    const { text, proof } = declaredRecord(emptyBasket(`then ${declared}`), [
      [
        "e2e/basket.spec.ts",
        basket("expect(page.getByText('Checkout')).toBeVisible()"),
      ],
    ]);

    assert.deepEqual(proof, { declared: 1, proven: 1 }, declared);
    assert.doesNotMatch(text, NEGATIVE, declared);
  }
});

test("a PR's Proof note never stops the accepted catalogue entry proving its declaration", () => {
  const source = basket("expect(page.getByText('Checkout')).toBeHidden()");
  const id = extractTestFacts("e2e/basket.spec.ts", source)[0]!.id;

  const catalogue = [
    {
      key: "empty-basket",
      feature: "Basket",
      given: "a guest has an empty basket",
      when: "the guest opens the basket",
      then: ["Checkout is not visible"],
      testIds: [id],
    },
  ];

  const { text, proof } = declaredRecord(
    emptyBasket("then Checkout is not visible. Proof: the basket test"),
    [["e2e/basket.spec.ts", source]],
    catalogue,
  );

  assert.deepEqual(proof, { declared: 1, proven: 1 });
  assert.match(text, /E2E tests prove 1 of 1 behaviours the PR says changed/);
  assert.doesNotMatch(text, NEGATIVE);

  // Control: the same declaration with no Proof note matches the entry as
  // before, and one whose wording differs from the entry is still unproven.
  const plain = declaredRecord(
    emptyBasket("then Checkout is not visible"),
    [["e2e/basket.spec.ts", source]],
    catalogue,
  );

  assert.deepEqual(plain.proof, { declared: 1, proven: 1 });

  const other = declaredRecord(
    emptyBasket("then Checkout is not shown. Proof: the basket test"),
    [["e2e/basket.spec.ts", source]],
    catalogue,
  );

  assert.deepEqual(other.proof, { declared: 1, proven: 0 });
  assert.match(other.text, NEGATIVE);
});

test("a Proof note's words never make a positive outcome negative, whatever their case", () => {
  // "AND" splits the declared Then, so the note's own case must not matter.
  const { text, proof } = declaredRecord(
    emptyBasket(
      "then Checkout is visible. Proof: screenshots AND no E2E for the pane",
    ),
    [
      [
        "e2e/basket.spec.ts",
        basket("expect(page.getByText('Checkout')).toBeVisible()"),
      ],
    ],
  );

  assert.deepEqual(proof, { declared: 1, proven: 1 });
  assert.match(text, /E2E tests prove 1 of 1 behaviours the PR says changed/);
  assert.doesNotMatch(text, NEGATIVE);

  // Control: a negative word in the outcome itself still counts, however the
  // note is written.
  const negative = emptyBasket(
    "then Checkout is not visible. Proof: screenshots AND a test",
  );

  const refused = declaredRecord(negative, [
    [
      "e2e/basket.spec.ts",
      basket("expect(page.getByText('Checkout')).toBeHidden()"),
    ],
  ]);

  assert.deepEqual(refused.proof, { declared: 1, proven: 0 });
  assert.match(refused.text, /E2E tests prove 0 of 1 declared behaviour/);
  assert.match(refused.text, NEGATIVE);
});

const CATALOGUE_ONLY =
  "so BehaviorProof counts it as proven only when its accepted catalogue entry links the test.";

// One reason per refusal: the opposite state, or the controls that differ.
const OPPOSITE_REASON = `A test matches its words, but its assertions check the opposite state, ${CATALOGUE_ONLY}`;

const controlReason = (declared: string, asserted?: string) =>
  asserted
    ? `A test matches its words, but it asserts the “${asserted}” button, not the “${declared}” button, ${CATALOGUE_ONLY}`
    : `A test matches its words, but it does not assert the “${declared}” button, ${CATALOGUE_ONLY}`;

const REFUSED = "A test matches its words, but";

test("a positive declaration is never proven by a test that asserts the opposite outcome", () => {
  for (const [declared, assertion] of [
    ["Checkout is visible", "expect(page.getByText('Checkout')).toBeHidden()"],
    [
      "Checkout is visible",
      "expect(page.getByText('Checkout')).not.toBeVisible()",
    ],
    [
      "Checkout is visible",
      "expect(page.getByText('Checkout')).toHaveCount(0)",
    ],
    [
      "the Pay button is enabled",
      "expect(page.getByRole('button', { name: 'Pay' })).toBeDisabled()",
    ],
    [
      "the Terms checkbox is checked",
      "expect(page.getByRole('checkbox', { name: 'Terms' })).not.toBeChecked()",
    ],
    // #655's own row: the outcome shares no word with any assertion, and the
    // only assertion is negative.
    [
      "the guest can review the order",
      "expect(page.getByText('Checkout')).toBeHidden()",
    ],
  ] as const) {
    const declaration = emptyBasket(`then ${declared}`);

    const { text, proof } = declaredRecord(declaration, [
      ["e2e/basket.spec.ts", basket(assertion)],
    ]);

    assert.deepEqual(
      proof,
      { declared: 1, proven: 0 },
      `${declared} / ${assertion}`,
    );
    assert.match(text, /E2E tests prove 0 of 1 declared behaviour/);
    assert.ok(
      text.includes(
        `Declared behaviour “${declaration}” has no E2E proof. ${OPPOSITE_REASON}`,
      ),
      `${declared} / ${assertion}`,
    );
  }

  // Controls: the same outcome asserted proves it, and a negative assertion
  // about something else does not stop it.
  for (const assertion of [
    "expect(page.getByText('Checkout')).toBeVisible()",
    "expect(page.getByText('Checkout')).toBeVisible();\n  await expect(page.getByText('Error')).toBeHidden()",
  ]) {
    const { text, proof } = declaredRecord(
      emptyBasket("then Checkout is visible"),
      [["e2e/basket.spec.ts", basket(assertion)]],
    );

    assert.deepEqual(proof, { declared: 1, proven: 1 }, assertion);
    assert.ok(!text.includes(REFUSED), assertion);
  }
});

test("the PR's Proof note never adds words to a word-overlap match", () => {
  const warehouse = `import { test, expect } from '@playwright/test';
test('warehouse shipment tracking receipt inventory e2e proof', async ({ page }) => {
  await page.goto('/warehouse');
  await page.getByRole('button', { name: 'Track' }).click();
  await expect(page.getByText('Shipment')).toBeVisible();
});`;

  const checkout = `import { test, expect } from '@playwright/test';
test('a guest pays at checkout and it succeeds', async ({ page }) => {
  await page.goto('/checkout');
  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page.getByText('Payment complete')).toBeVisible();
});`;

  const plain = "Given checkout, when the guest pays, then it succeeds.";

  const noted =
    "Given checkout, when the guest pays, then it succeeds. Proof: warehouse shipment tracking receipt inventory AND no E2E";

  // The note's words alone matched the unrelated warehouse test.
  for (const declaration of [plain, noted]) {
    const { proof } = declaredRecord(declaration, [
      ["e2e/warehouse.spec.ts", warehouse],
    ]);

    assert.deepEqual(proof, { declared: 1, proven: 0 }, declaration);
  }

  // Control: the note does not stop a genuine match.
  for (const declaration of [plain, noted]) {
    const { text, proof } = declaredRecord(declaration, [
      ["e2e/checkout.spec.ts", checkout],
    ]);

    assert.deepEqual(proof, { declared: 1, proven: 1 }, declaration);
    assert.match(text, /E2E tests prove 1 of 1 behaviours the PR says changed/);
  }
});

test("a declared control name must be named by the test, not only its role word", () => {
  const declaration = emptyBasket("then the Save button is visible");

  const { text, proof } = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(proof, { declared: 1, proven: 0 });
  assert.ok(
    text.includes(
      `Declared behaviour “${declaration}” has no E2E proof. ${controlReason("Save", "Cancel")}`,
    ),
  );

  // Controls: the same control proves it, and a declaration that names no
  // control is matched by its other words.
  for (const [declared, assertion] of [
    [
      "the Save button is visible",
      "expect(page.getByRole('button', { name: 'Save' })).toBeVisible()",
    ],
    [
      "a button is visible",
      "expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()",
    ],
  ] as const) {
    const { proof } = declaredRecord(emptyBasket(`then ${declared}`), [
      ["e2e/basket.spec.ts", basket(assertion)],
    ]);

    assert.deepEqual(proof, { declared: 1, proven: 1 }, declared);
  }
});

test("a negated state matcher contradicts the state a positive declaration claims", () => {
  for (const [declared, assertion] of [
    ["the basket is empty", "expect(page.getByText('Basket')).not.toBeEmpty()"],
    [
      "the Name field is editable",
      "expect(page.getByLabel('Name')).not.toBeEditable()",
    ],
    [
      "the Pay button is enabled",
      "expect(page.getByRole('button', { name: 'Pay' })).not.toBeEnabled()",
    ],
  ] as const) {
    const declaration = emptyBasket(`then ${declared}`);

    const { text, proof } = declaredRecord(declaration, [
      ["e2e/basket.spec.ts", basket(assertion)],
    ]);

    assert.deepEqual(proof, { declared: 1, proven: 0 }, declared);
    assert.ok(
      text.includes(
        `Declared behaviour “${declaration}” has no E2E proof. ${OPPOSITE_REASON}`,
      ),
      declared,
    );
  }

  // Controls: the same state proves it, and so does an empty count for an
  // empty basket.
  for (const assertion of [
    "expect(page.getByText('Basket')).toBeEmpty()",
    "expect(page.getByText('Basket')).toHaveCount(0)",
  ]) {
    const { proof } = declaredRecord(emptyBasket("then the basket is empty"), [
      ["e2e/basket.spec.ts", basket(assertion)],
    ]);

    assert.deepEqual(proof, { declared: 1, proven: 1 }, assertion);
  }
});

const saveThen = (assertion: string) =>
  `import { test, expect } from '@playwright/test';
test('a guest opens the empty basket', async ({ page }) => {
  await page.goto('/basket');
  await page.getByRole('button', { name: 'Save' }).click();
  await ${assertion};
});`;

test("a declared control is proven only by an assertion about that control, not by an action on it", () => {
  const declaration = emptyBasket("then the Save button is visible");

  const { text, proof } = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      saveThen(
        "expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(proof, { declared: 1, proven: 0 });
  assert.ok(
    text.includes(
      `Declared behaviour “${declaration}” has no E2E proof. ${controlReason("Save", "Cancel")}`,
    ),
  );

  // Control: the same test asserting Save itself proves it.
  const asserted = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      saveThen(
        "expect(page.getByRole('button', { name: 'Save' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(asserted.proof, { declared: 1, proven: 1 });
});

test("a declared control with a name of several words must match the whole name", () => {
  for (const declared of [
    "the Delete account button is visible",
    "the delete account button is visible",
  ]) {
    const declaration = emptyBasket(`then ${declared}`);

    const refused = declaredRecord(declaration, [
      [
        "e2e/basket.spec.ts",
        basket(
          "expect(page.getByRole('button', { name: 'Edit account' })).toBeVisible()",
        ),
      ],
    ]);

    assert.deepEqual(refused.proof, { declared: 1, proven: 0 }, declared);

    // Control: the same whole name proves it.
    const matched = declaredRecord(declaration, [
      [
        "e2e/basket.spec.ts",
        basket(
          "expect(page.getByRole('button', { name: 'Delete account' })).toBeVisible()",
        ),
      ],
    ]);

    assert.deepEqual(matched.proof, { declared: 1, proven: 1 }, declared);
  }
});

test("an expected value is never the control an assertion is about", () => {
  const declaration = emptyBasket("then the Save button is visible");

  const { text, proof } = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket("expect(page.getByRole('status')).toHaveText('Save')"),
    ],
  ]);

  assert.deepEqual(proof, { declared: 1, proven: 0 });
  assert.ok(
    text.includes(
      `Declared behaviour “${declaration}” has no E2E proof. ${controlReason("Save")}`,
    ),
  );

  // Control: the Save button itself as the subject proves it.
  const subject = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Save' })).toHaveText('Save')",
      ),
    ],
  ]);

  assert.deepEqual(subject.proof, { declared: 1, proven: 1 });
});

test("an unquoted control name keeps its stop words", () => {
  const declaration = emptyBasket("then the Sign in button is visible");

  const refused = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Log in' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(refused.proof, { declared: 1, proven: 0 });

  // Control: the whole name, stop word included, proves it.
  const matched = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(matched.proof, { declared: 1, proven: 1 });
});

test("a count of at least one is the opposite of empty", () => {
  const declaration = emptyBasket("then the basket is empty");

  const { text, proof } = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket("expect(page.getByText('Basket')).not.toHaveCount(0)"),
    ],
  ]);

  assert.deepEqual(proof, { declared: 1, proven: 0 });
  assert.ok(
    text.includes(
      `Declared behaviour “${declaration}” has no E2E proof. ${OPPOSITE_REASON}`,
    ),
  );

  // Control: the same count of zero agrees.
  const agreed = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket("expect(page.getByText('Basket')).toHaveCount(0)"),
    ],
  ]);

  assert.deepEqual(agreed.proof, { declared: 1, proven: 1 });
});

test("a control name must match in order", () => {
  const declaration = emptyBasket("then the Delete account button is visible");

  const refused = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Account delete' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(refused.proof, { declared: 1, proven: 0 });

  // Control: the name in the same order proves it.
  const matched = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Delete account' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(matched.proof, { declared: 1, proven: 1 });
});

test("a zero count agrees only with a declared empty state, not with empty in a control name", () => {
  const declaration = emptyBasket("then the Empty basket button is visible");

  const { text, proof } = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Empty basket' })).toHaveCount(0)",
      ),
    ],
  ]);

  assert.deepEqual(proof, { declared: 1, proven: 0 });
  assert.ok(
    text.includes(
      `Declared behaviour “${declaration}” has no E2E proof. ${OPPOSITE_REASON}`,
    ),
  );

  // Control: the button asserted visible proves it.
  const visible = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Empty basket' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(visible.proof, { declared: 1, proven: 1 });
});

const confirmation = (assertions: string) =>
  `import { test, expect } from '@playwright/test';
test('a guest pays at checkout and the confirmation appears', async ({ page }) => {
  await page.goto('/checkout');
  await page.getByRole('button', { name: 'Pay' }).click();
  await ${assertions};
});`;

test("an unrelated negative assertion beside a positive one never refuses a match", () => {
  const declaration =
    "Given a guest at checkout, when the guest pays, then the confirmation appears.";

  // An ordinary spinner wait: nothing shares a word with the outcome, and
  // only one of the assertions is of the opposite state. Main proves it.
  const { text, proof } = declaredRecord(declaration, [
    [
      "e2e/checkout.spec.ts",
      confirmation(
        "expect(page.getByRole('heading', { name: 'Thank you' })).toBeVisible();\n  await expect(page.getByText('Loading')).toBeHidden()",
      ),
    ],
  ]);

  assert.deepEqual(proof, { declared: 1, proven: 1 });
  assert.match(text, /E2E tests prove 1 of 1 behaviours the PR says changed/);

  // Control (#655's own row): when every assertion is of the opposite state,
  // the match is still refused.
  const refused = declaredRecord(declaration, [
    [
      "e2e/checkout.spec.ts",
      confirmation("expect(page.getByText('Loading')).toBeHidden()"),
    ],
  ]);

  assert.deepEqual(refused.proof, { declared: 1, proven: 0 });
  assert.ok(
    refused.text.includes(
      `Declared behaviour “${declaration}” has no E2E proof. ${OPPOSITE_REASON}`,
    ),
  );
});

test("a declared control name must be the asserted control's whole name", () => {
  const declaration = emptyBasket("then the Save button is visible");

  const refused = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Save draft' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(refused.proof, { declared: 1, proven: 0 });
  assert.ok(
    refused.text.includes(
      `Declared behaviour “${declaration}” has no E2E proof. ${controlReason("Save", "Save draft")}`,
    ),
  );

  // Control: a button named exactly Save proves it.
  const matched = declaredRecord(declaration, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Save' })).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(matched.proof, { declared: 1, proven: 1 });
});

test("a related assertion of the opposite state beside one that agrees never refuses a match", () => {
  const declaration =
    "Given a guest at checkout, when the guest pays, then the confirmation appears.";

  // The confirmation is hidden while the payment runs, then visible: both
  // assertions are about it, and one agrees. Main proves it.
  const { proof } = declaredRecord(declaration, [
    [
      "e2e/checkout.spec.ts",
      confirmation(
        "expect(page.getByText('Confirmation')).toBeHidden();\n  await expect(page.getByText('Confirmation')).toBeVisible()",
      ),
    ],
  ]);

  assert.deepEqual(proof, { declared: 1, proven: 1 });

  // Control: when every assertion about it checks the opposite state, the
  // match is refused.
  const refused = declaredRecord(declaration, [
    [
      "e2e/checkout.spec.ts",
      confirmation("expect(page.getByText('Confirmation')).toBeHidden()"),
    ],
  ]);

  assert.deepEqual(refused.proof, { declared: 1, proven: 0 });
  assert.ok(
    refused.text.includes(
      `Declared behaviour “${declaration}” has no E2E proof. ${OPPOSITE_REASON}`,
    ),
  );
});

test("an unquoted asserted control name is compared whole, as a quoted one is", () => {
  const declaration = emptyBasket("then the Save button is visible");

  // A Cucumber step names its control without quotes.
  const [fact] = extractTestFacts(
    "e2e/basket.spec.ts",
    basket("expect(page.getByText('Basket')).toBeVisible()"),
  );

  const stepped = (expectation: string): TestFact => ({
    ...fact!,
    expectations: [expectation],
  });

  const refused = declaredRecordFor(
    [declaration],
    [stepped("the Save draft button is visible")],
  );

  assert.deepEqual(refused.proof, { declared: 1, proven: 0 });
  assert.ok(
    refused.text.includes(
      `Declared behaviour “${declaration}” has no E2E proof. ${controlReason("Save", "Save draft")}`,
    ),
  );

  // Control: an unquoted step naming the same control proves it.
  const matched = declaredRecordFor(
    [declaration],
    [stepped("the Save button is visible")],
  );

  assert.deepEqual(matched.proof, { declared: 1, proven: 1 });

  // Control: an unquoted name with a stop word in it is still the whole name.
  const signIn = declaredRecordFor(
    [emptyBasket("then the Sign in button is visible")],
    [stepped("the Sign in button is visible")],
  );

  assert.deepEqual(signIn.proof, { declared: 1, proven: 1 });
});

test("the refusal reason says what was found, one reason per case", () => {
  const opposite = emptyBasket("then Checkout is visible");

  const state = declaredRecord(opposite, [
    [
      "e2e/basket.spec.ts",
      basket("expect(page.getByText('Checkout')).toBeHidden()"),
    ],
  ]);

  assert.ok(
    state.text.includes(
      `Declared behaviour “${opposite}” has no E2E proof. ${OPPOSITE_REASON}`,
    ),
  );
  assert.doesNotMatch(state.text, /asserts the “/);

  const named = emptyBasket("then the Save button is visible");

  const control = declaredRecord(named, [
    [
      "e2e/basket.spec.ts",
      basket(
        "expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()",
      ),
    ],
  ]);

  assert.ok(
    control.text.includes(
      `Declared behaviour “${named}” has no E2E proof. ${controlReason("Save", "Cancel")}`,
    ),
  );
  assert.ok(!control.text.includes(OPPOSITE_REASON));
});
