import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { commitStatusDescription } from "../src/github-report.js";
import { createBehaviourReport, resultSentence } from "../src/policy.js";
import { proposedCatalogue } from "../src/proposed-catalogue.js";
import { renderReport } from "../src/report.js";
import type { ResultRow } from "../src/results.js";
import type {
  BehaviourReport,
  CaptureArtifact,
  TestFact,
} from "../src/types.js";

// Results that exist. One test per row of the outcome table, each on
// an accepted entry the pull request does not touch and on a scenario it adds
// or changes, in both modes, through the policy, rendering and summary-line
// seams; then the sentences, untouched scenarios, collapse, segment 10, the
// source sentence, the proposed catalogue and the real `report` command.
// Every capture and results file is synthetic, so the test needs no
// adapter that sets needsResults.
// The strings are copied from .agents/ARCHITECTURE.md ("Test results on the
// record", "The summary line", "The commit status").

const SOURCE = "Test results are from this pull request's own CI run.";
const SOURCE_BADGE = ` · ${SOURCE}`;
const NO_RESULTS_BADGE = " · No test results for this commit yet";
const REPAIR_TAIL = "blocking: cannot be approved until repaired";
const APPROVAL_TAIL = "blocking: waiting for approval";
const APPROVE = "- [ ] **Approve catalogue changes**";
const SIGN_OFF = "Behaviour changes need sign-off in the PR report";
const HEAD_SHA = "e".repeat(40);

const PAY = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });`;
const PAY_WITH_RECEIPT = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); await expect(page.getByText('Receipt sent')).toBeVisible(); });`;
const PAY_ASSERTING_NOTHING = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); });`;
const REFUND = `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;
const VOID = `test('voids an order', async ({ page }) => { await page.goto('/orders/2'); await page.getByRole('button', { name: 'Void' }).click(); await expect(page.getByText('Order voided')).toBeVisible(); });`;
const SPEC_PATH = "e2e/payment.spec.ts";

function facts(...tests: string[]): TestFact[] {
  return extractTestFacts(
    SPEC_PATH,
    `import { test, expect } from '@playwright/test';\n${tests.join("\n")}\n`,
  );
}

function needing(list: TestFact[], ...titles: string[]): TestFact[] {
  return list.map((fact) =>
    titles.includes(fact.title) ? { ...fact, needsResults: true } : fact,
  );
}

// SAFETY: PAY, REFUND and VOID yield three facts in that order.
const [PAYS_ID, REFUNDS_ID, VOIDS_ID] = facts(PAY, REFUND, VOID).map(
  (fact) => fact.id,
) as [string, string, string];

const PAYS_ENTRY = {
  key: "pays-by-card",
  feature: "Paying",
  given: "the user is at checkout",
  when: "the user pays by card",
  then: ["the payment completes"],
  testIds: [PAYS_ID],
};

const REFUNDS_ENTRY = {
  key: "refunds-a-payment",
  feature: "Refunds",
  given: "the user has an order",
  when: "the user refunds it",
  then: ["a refund is issued"],
  testIds: [REFUNDS_ID],
};

const VOIDS_ENTRY = {
  key: "voids-an-order",
  feature: "Orders",
  given: "the user has an order",
  when: "the user voids it",
  then: ["the order is voided"],
  testIds: [VOIDS_ID],
};

const ACCEPTED_FAILURE =
  "Accepted catalogue behaviour pays-by-card no longer has complete E2E proof.";

// Adds "refunds a payment", declared and catalogued; "pays by card" is
// accepted and untouched. Both need results.
function addingCapture(
  options: { catalogued?: boolean; needs?: string[] } = {},
): CaptureArtifact {
  const needs = options.needs ?? ["pays by card", "refunds a payment"];

  return {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: needing(facts(PAY), ...needs),
      catalogue: [PAYS_ENTRY],
    },
    head: {
      ref: "HEAD",
      tests: needing(facts(PAY, REFUND), ...needs),
      catalogue:
        options.catalogued === false
          ? [PAYS_ENTRY]
          : [PAYS_ENTRY, REFUNDS_ENTRY],
    },
    testChanges: [
      {
        path: SPEC_PATH,
        status: "added",
        testId: REFUNDS_ID,
        title: "refunds a payment",
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given the user has an order, when the user refunds it, then a refund is issued.",
    diffs: [],
  };
}

// Changes the accepted "pays by card" (now `head`), declared.
function changingCapture(head = PAY_WITH_RECEIPT): CaptureArtifact {
  return {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: needing(facts(PAY), "pays by card"),
      catalogue: [PAYS_ENTRY],
    },
    head: {
      ref: "HEAD",
      tests: needing(facts(head), "pays by card"),
      catalogue: [
        { ...PAYS_ENTRY, then: ["the payment completes", "a receipt is sent"] },
      ],
    },
    testChanges: [
      {
        path: SPEC_PATH,
        status: "modified",
        testId: PAYS_ID,
        title: "pays by card",
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given the user is at checkout, when the user pays by card, then the payment completes and a receipt is sent.",
    diffs: [],
  };
}

// Touches no test: "pays by card" is accepted and needs results.
function untouchedCapture(): CaptureArtifact {
  const tests = needing(facts(PAY), "pays by card");

  return {
    schemaVersion: 1,
    base: { ref: "main", tests, catalogue: [PAYS_ENTRY] },
    head: { ref: "HEAD", tests, catalogue: [PAYS_ENTRY] },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };
}

function readable(rows: ResultRow[]) {
  return { readable: true as const, rows };
}

function reportFor(
  capture: CaptureArtifact,
  results?: Parameters<typeof createBehaviourReport>[2],
) {
  return createBehaviourReport(
    capture,
    reviewDeterministically(capture),
    results,
  );
}

function summaryOf(markdown: string): string {
  const lines = markdown.split("\n");

  return lines[lines.indexOf("## 🧭 BehaviorProof") + 2]!;
}

function countsOf(markdown: string): string {
  const line = markdown
    .split("\n")
    .find((line) => line.startsWith("- **Change counts:**"));

  assert.ok(line, "the full record retains its detailed counts");

  return line;
}

function occurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

const caution = (markdown: string) =>
  markdown
    .split("\n")
    .filter((line) => line.startsWith(">"))
    .join("\n");

// The gap list as the record renders it: Markdown-escaped.
const gapLine = (sentence: string) =>
  `  - ${sentence.replace(/[\\*_[\]<>|]/g, "\\$&")}`;

// --- The outcome table ----------------------------------------------------

type Row = {
  name: string;
  rows: (testId: string) => ResultRow[];
  proof: boolean;
  didNotRun: boolean;
  sentence?: (title: string) => string;
};

const OUTCOMES: Row[] = [
  {
    name: "passed",
    rows: (testId) => [{ testId, outcome: "passed" }],
    proof: true,
    didNotRun: false,
  },
  {
    name: "failed",
    rows: (testId) => [
      { testId, outcome: "failed", message: "expected the toast to appear" },
    ],
    proof: false,
    didNotRun: false,
    sentence: (title) =>
      `Test "${title}" (${SPEC_PATH}) failed: "expected the toast to appear".`,
  },
  {
    name: "did not run, shown in the results",
    rows: (testId) => [{ testId, outcome: "did-not-run" }],
    proof: false,
    didNotRun: true,
  },
  {
    name: "did not run, with no row",
    rows: () => [],
    proof: false,
    didNotRun: true,
  },
  {
    name: "timed out",
    rows: (testId) => [
      {
        testId,
        outcome: "timed-out",
        message: "waiting for the toast",
        durationMs: 5000,
      },
    ],
    proof: false,
    didNotRun: false,
    sentence: (title) =>
      `Test "${title}" (${SPEC_PATH}) timed out after 5.0s: "waiting for the toast".`,
  },
];

const RESULT_SENTENCE =
  /^Test ".*" \(.*\) (?:failed|timed out)(?: after \d+\.\ds)?(?:: ".*")?\.$/;

function resultGaps(report: BehaviourReport): string[] {
  // SAFETY: The results literal is a string; this only widens its type.
  return report.gaps
    .filter((gap) => gap.source === ("results" as string))
    .map((gap) => gap.description);
}

function assertSentences(
  report: BehaviourReport,
  markdown: string,
  expected: string[],
) {
  assert.deepEqual(resultGaps(report), expected);

  for (const sentence of expected) {
    // SAFETY: The results literal is a string; this only widens its type.
    assert.ok(
      report.gaps.some(
        (gap) =>
          gap.description === sentence &&
          gap.severity === "high" &&
          gap.source === ("results" as string),
      ),
    );
    assert.ok(!report.hardFailureReasons.includes(sentence));
    assert.ok(markdown.includes(`${gapLine(sentence)}\n`), sentence);
    assert.ok(!caution(markdown).includes("timed out"), "never the caution");
    assert.ok(!caution(markdown).includes("failed:"), "never the caution");
  }

  assert.ok(
    report.hardFailureReasons.every((reason) => !RESULT_SENTENCE.test(reason)),
  );
}

for (const outcome of OUTCOMES) {
  test(`outcome table, ${outcome.name}: on an accepted entry the pull request does not touch`, () => {
    // "refunds a payment" passed, so only "pays by card" decides.
    const capture = addingCapture();

    const report = reportFor(
      capture,
      readable([
        ...outcome.rows(PAYS_ID),
        { testId: REFUNDS_ID, outcome: "passed" },
      ]),
    );

    const blocking = renderReport(report, { enforcement: "blocking" });
    const advisory = renderReport(report, { enforcement: "advisory" });
    assert.equal(report.reviewRequired, true);
    assert.equal(report.waiting, undefined);

    if (outcome.proof) {
      assert.equal(report.hardFailure, false);
      assert.ok(summaryOf(blocking).endsWith(` · ${APPROVAL_TAIL}`));
      assert.ok(blocking.includes(APPROVE));
    } else {
      assert.equal(report.hardFailure, true);
      assert.deepEqual(report.hardFailureReasons, [ACCEPTED_FAILURE]);
      assert.ok(summaryOf(blocking).endsWith(` · ${REPAIR_TAIL}`));
      assert.ok(!blocking.includes(APPROVE));
      assert.ok(caution(blocking).includes(ACCEPTED_FAILURE));
    }

    assert.ok(summaryOf(advisory).endsWith(" · advisory"));
    const expected = outcome.sentence ? [outcome.sentence("pays by card")] : [];
    assertSentences(report, blocking, expected);
    assertSentences(report, advisory, expected);
    // The untouched entry is not an entry of the record; the added one,
    // whose results passed, carries the source sentence once.
    assert.equal(occurrences(blocking, SOURCE), 1);
    assert.ok(blocking.includes(`declared${SOURCE_BADGE}</sub>`));
    assert.ok(!countsOf(blocking).includes("does not run"));
  });

  test(`outcome table, ${outcome.name}: on a scenario the pull request adds`, () => {
    const capture = addingCapture();

    const report = reportFor(
      capture,
      readable([
        { testId: PAYS_ID, outcome: "passed" },
        ...outcome.rows(REFUNDS_ID),
      ]),
    );

    const blocking = renderReport(report, { enforcement: "blocking" });
    const advisory = renderReport(report, { enforcement: "advisory" });

    const refunds = report.behaviours.find(
      (behaviour) => behaviour.key === "refunds-a-payment",
    )!;

    // Never a hard failure: proof means waiting for approval, and results
    // that take proof away leave the scenario not pinned (a gap).
    assert.equal(report.hardFailure, false);
    assert.equal(report.reviewRequired, true);
    assert.equal(report.waiting, undefined);
    assert.ok(summaryOf(blocking).endsWith(` · ${APPROVAL_TAIL}`));
    assert.ok(summaryOf(advisory).endsWith(" · advisory"));
    assert.ok(blocking.includes(APPROVE));
    assert.equal(
      commitStatusDescription(report, {
        enforcement: "blocking",
        approved: false,
        green: false,
      }),
      SIGN_OFF,
    );

    if (outcome.proof) {
      assert.equal(refunds.mapping, "complete");
      assert.equal(refunds.resultsTookProof, undefined);
      assert.deepEqual(report.gaps, []);
    } else {
      assert.equal(refunds.mapping, "partial");
      assert.equal(refunds.resultsTookProof, true);
      assert.ok(
        report.gaps.some(
          (gap) =>
            gap.description ===
            `${refunds.id} has no complete E2E proof (mapping: partial).`,
        ),
      );
    }

    const expected = outcome.sentence
      ? [outcome.sentence("refunds a payment")]
      : [];

    assertSentences(report, blocking, expected);
    assertSentences(report, advisory, expected);
    assert.equal(occurrences(blocking, SOURCE), 1);
    assert.ok(blocking.includes(`declared${SOURCE_BADGE}</sub>`));
    assert.ok(!blocking.includes(NO_RESULTS_BADGE));
    assert.equal(
      countsOf(blocking).includes("1 test that does not run"),
      outcome.didNotRun,
    );
  });

  test(`outcome table, ${outcome.name}: on an accepted scenario the pull request changes`, () => {
    const capture = changingCapture();
    const report = reportFor(capture, readable(outcome.rows(PAYS_ID)));
    const blocking = renderReport(report, { enforcement: "blocking" });

    const pays = report.behaviours.find(
      (behaviour) => behaviour.key === "pays-by-card",
    )!;

    assert.equal(report.hardFailure, false);
    assert.equal(report.reviewRequired, true);
    assert.ok(summaryOf(blocking).endsWith(` · ${APPROVAL_TAIL}`));
    assert.ok(
      summaryOf(renderReport(report, { enforcement: "advisory" })).endsWith(
        " · advisory",
      ),
    );
    assert.ok(blocking.includes(APPROVE));
    assert.equal(pays.mapping, outcome.proof ? "complete" : "partial");
    assert.equal(pays.resultsTookProof, outcome.proof ? undefined : true);
    assertSentences(
      report,
      blocking,
      outcome.sentence ? [outcome.sentence("pays by card")] : [],
    );

    // On an intent change, the source sentence ends the title line's badges.
    const title = blocking
      .split("\n")
      .find((line) => line.startsWith('- **"pays by card"**'))!;

    assert.ok(title.includes(`${SOURCE_BADGE} · <sub>`), title);
    assert.equal(occurrences(blocking, SOURCE), 1);
    assert.equal(
      countsOf(blocking).includes("1 test that does not run"),
      outcome.didNotRun,
    );
    // Only results took proof away, so accepting this report keeps the accepted
    // entry.
    assert.ok(
      proposedCatalogue(report, capture).some(
        (entry) => entry.key === "pays-by-card",
      ),
    );
  });
}

// --- The strings ----------------------------------------------------------

test("the results strings and rules are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  for (const text of [
    `\`${SOURCE}\``,
    `\`${SOURCE_BADGE}\``,
    '`"resultsTookProof": true`',
    '`"source": "results"`',
    '`"severity": "high"`',
    '`Test "<title>" (<path>) timed out after <duration>: "<message>".`',
    '`Test "<title>" (<path>) timed out after <duration>.`',
    '`Test "<title>" (<path>) timed out: "<message>".`',
    '`Test "<title>" (<path>) timed out.`',
    '`Test "<title>" (<path>) failed: "<message>".`',
    '`Test "<title>" (<path>) failed.`',
    "`1 test that does not run`",
    "`2 tests that do not run`",
  ])
    assert.ok(architecture.includes(text), text);
});

test("the timeout and failure sentences match the architecture byte for byte, with and without a message or duration", () => {
  const fact = { title: "refunds a payment", path: SPEC_PATH };

  const cases: [Omit<ResultRow, "testId">, string][] = [
    [
      { outcome: "timed-out", durationMs: 5000, message: "waiting" },
      `Test "refunds a payment" (${SPEC_PATH}) timed out after 5.0s: "waiting".`,
    ],
    [
      { outcome: "timed-out", durationMs: 1234 },
      `Test "refunds a payment" (${SPEC_PATH}) timed out after 1.2s.`,
    ],
    [
      { outcome: "timed-out", message: "waiting" },
      `Test "refunds a payment" (${SPEC_PATH}) timed out: "waiting".`,
    ],
    [
      { outcome: "timed-out" },
      `Test "refunds a payment" (${SPEC_PATH}) timed out.`,
    ],
    [
      { outcome: "failed", durationMs: 5000, message: "boom" },
      `Test "refunds a payment" (${SPEC_PATH}) failed: "boom".`,
    ],
    [
      { outcome: "failed", durationMs: 5000 },
      `Test "refunds a payment" (${SPEC_PATH}) failed.`,
    ],
  ];

  for (const [result, sentence] of cases) {
    assert.equal(resultSentence(fact, result), sentence);

    // And through policy and the record.
    const report = reportFor(
      addingCapture(),
      readable([
        { testId: PAYS_ID, outcome: "passed" },
        { testId: REFUNDS_ID, ...result },
      ]),
    );

    assertSentences(report, renderReport(report, { enforcement: "blocking" }), [
      sentence,
    ]);
  }

  // The epic's example, exactly.
  assert.equal(
    resultSentence(
      { title: "Pays by card", path: "features/payment.feature" },
      {
        outcome: "timed-out",
        durationMs: 5000,
        message: "waiting for PaymentCompleted",
      },
    ),
    'Test "Pays by card" (features/payment.feature) timed out after 5.0s: "waiting for PaymentCompleted".',
  );

  // Passed and did not run have no sentence.
  for (const outcome of ["passed", "did-not-run"] as const)
    assert.equal(resultSentence(fact, { outcome }), undefined);
});

test("a message is the pull request's own words: the gap list escapes and cuts it, report.json keeps it whole", () => {
  const message = `<!-- behaviorproof-hard-failure --> **bold** ${"x".repeat(600)}`;

  const report = reportFor(
    addingCapture(),
    readable([
      { testId: PAYS_ID, outcome: "passed" },
      { testId: REFUNDS_ID, outcome: "failed", message },
    ]),
  );

  const sentence = `Test "refunds a payment" (${SPEC_PATH}) failed: "${message}".`;
  assert.deepEqual(resultGaps(report), [sentence]);
  const markdown = renderReport(report, { enforcement: "blocking" });

  const line = markdown
    .split("\n")
    .find((text) => text.startsWith('  - Test "refunds a payment"'))!;

  assert.ok(
    line.includes("\\<!-- behaviorproof-hard-failure --\\> \\*\\*bold\\*\\*"),
  );
  assert.ok(line.endsWith("…"));
  assert.ok(line.length < 500);
  assert.ok(!markdown.includes("<!-- behaviorproof-hard-failure -->"));
});

// --- Collapse, untouched scenarios, segment 10 ----------------------------

test("collapse is visible: one timed-out row among passing rows renders as a timeout, with the first timed-out row's words", () => {
  const report = reportFor(
    addingCapture(),
    readable([
      { testId: PAYS_ID, outcome: "passed" },
      { testId: REFUNDS_ID, outcome: "passed" },
      {
        testId: REFUNDS_ID,
        outcome: "timed-out",
        message: "first",
        durationMs: 2000,
      },
      { testId: REFUNDS_ID, outcome: "passed" },
      {
        testId: REFUNDS_ID,
        outcome: "timed-out",
        message: "second",
        durationMs: 9000,
      },
    ]),
  );

  assert.equal(report.changeRecords[0]!.results, "timed-out");
  assertSentences(report, renderReport(report, { enforcement: "blocking" }), [
    `Test "refunds a payment" (${SPEC_PATH}) timed out after 2.0s: "first".`,
  ]);
  assert.equal(
    report.behaviours.find((b) => b.key === "refunds-a-payment")!.mapping,
    "partial",
  );
});

test("a pull request that touches no scenario never waits, and with results present a timeout or did-not-run on an untouched accepted entry hard-fails it", () => {
  const capture = untouchedCapture();

  for (const results of [
    {
      readable: false as const,
      reason: "no run of the test workflow for the head commit",
    },
    undefined,
  ]) {
    const report = reportFor(capture, results);
    assert.equal(report.waiting, undefined);
    assert.equal(report.hardFailure, false);
  }

  const timedOut = reportFor(
    capture,
    readable([{ testId: PAYS_ID, outcome: "timed-out", durationMs: 30000 }]),
  );

  const markdown = renderReport(timedOut, { enforcement: "blocking" });
  assert.deepEqual(timedOut.hardFailureReasons, [ACCEPTED_FAILURE]);
  assert.equal(timedOut.waiting, undefined);
  assert.ok(summaryOf(markdown).endsWith(` · ${REPAIR_TAIL}`));
  assertSentences(timedOut, markdown, [
    `Test "pays by card" (${SPEC_PATH}) timed out after 30.0s.`,
  ]);
  // No entry of the record uses results, so no source sentence.
  assert.equal(occurrences(markdown, SOURCE), 0);

  for (const rows of [
    [{ testId: PAYS_ID, outcome: "did-not-run" as const }],
    [],
  ]) {
    const report = reportFor(capture, readable(rows));
    assert.deepEqual(report.hardFailureReasons, [ACCEPTED_FAILURE]);
    assert.deepEqual(resultGaps(report), []);
  }

  const passed = reportFor(
    capture,
    readable([{ testId: PAYS_ID, outcome: "passed" }]),
  );

  assert.equal(passed.hardFailure, false);
  assert.equal(passed.reviewRequired, false);
  assert.equal(passed.waiting, undefined);
});

test("segment 10 counts new scenarios whose results show they did not run, in today's singular and plural forms, and a static skip with did-not-run results once", () => {
  const two: CaptureArtifact = {
    ...addingCapture(),
    head: {
      ref: "HEAD",
      tests: needing(
        facts(PAY, REFUND, VOID),
        "pays by card",
        "refunds a payment",
        "voids an order",
      ),
      catalogue: [PAYS_ENTRY, REFUNDS_ENTRY, VOIDS_ENTRY],
    },
    testChanges: [
      {
        path: SPEC_PATH,
        status: "added",
        testId: REFUNDS_ID,
        title: "refunds a payment",
      },
      {
        path: SPEC_PATH,
        status: "added",
        testId: VOIDS_ID,
        title: "voids an order",
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given the user has an order, when the user refunds it, then a refund is issued.\n- Given the user has an order, when the user voids it, then the order is voided.",
  };

  const bothNot = reportFor(
    two,
    readable([
      { testId: PAYS_ID, outcome: "passed" },
      { testId: REFUNDS_ID, outcome: "did-not-run" },
    ]),
  );

  assert.ok(
    countsOf(renderReport(bothNot, { enforcement: "blocking" })).includes(
      "2 tests that do not run",
    ),
  );

  const one = reportFor(
    two,
    readable([
      { testId: PAYS_ID, outcome: "passed" },
      { testId: REFUNDS_ID, outcome: "passed" },
    ]),
  );

  const oneSummary = countsOf(renderReport(one, { enforcement: "blocking" }));
  assert.ok(oneSummary.includes("1 test that does not run"), oneSummary);
  assert.ok(!oneSummary.includes("2 tests"));

  // Skipped statically and did not run by its results: one test, counted once.
  const skippedRefund = REFUND.replace("test('refunds", "test.skip('refunds");

  const skippedFacts = needing(
    facts(PAY, skippedRefund),
    "pays by card",
    "refunds a payment",
  );

  const skippedId = skippedFacts[1]!.id;

  const skipped: CaptureArtifact = {
    ...addingCapture({ catalogued: false }),
    head: { ref: "HEAD", tests: skippedFacts, catalogue: [PAYS_ENTRY] },
    testChanges: [
      {
        path: SPEC_PATH,
        status: "added",
        testId: skippedId,
        title: "refunds a payment",
      },
    ],
  };

  const report = reportFor(
    skipped,
    readable([
      { testId: PAYS_ID, outcome: "passed" },
      { testId: skippedId, outcome: "did-not-run" },
    ]),
  );

  assert.ok(skippedFacts[1]!.skipped);
  const summary = countsOf(renderReport(report, { enforcement: "blocking" }));
  assert.ok(summary.includes("1 test that does not run"), summary);
});

// --- Browser tests and the proposed catalogue -------------------------------

test("rows for tests that don't need results change nothing in the record or the status, and never bring the source sentence", () => {
  const capture = addingCapture({ needs: [] });
  const without = reportFor(capture);

  for (const outcome of [
    "failed",
    "timed-out",
    "did-not-run",
    "passed",
  ] as const) {
    // Only the results block records the rows; nothing else moves.
    const { results: block, ...report } = reportFor(
      capture,
      readable([
        { testId: PAYS_ID, outcome, message: "m", durationMs: 1000 },
        { testId: REFUNDS_ID, outcome, message: "m", durationMs: 1000 },
      ]),
    );

    assert.equal(block?.readable, true);
    assert.deepEqual(report, without);

    for (const enforcement of ["advisory", "blocking"] as const) {
      const markdown = renderReport(report, { enforcement });
      assert.equal(markdown, renderReport(without, { enforcement }));
      assert.equal(occurrences(markdown, SOURCE), 0);
    }
  }
});

test("the proposed catalogue keeps an accepted entry only results took proof from, and a static-check failure behaves as before", () => {
  // Results took proof from a changed accepted scenario: kept, still partial,
  // still a gap, never proof.
  for (const outcome of ["failed", "timed-out", "did-not-run"] as const) {
    const capture = changingCapture();
    const report = reportFor(capture, readable([{ testId: PAYS_ID, outcome }]));

    const kept = proposedCatalogue(report, capture).find(
      (entry) => entry.key === "pays-by-card",
    );

    assert.deepEqual(kept?.testIds, [PAYS_ID]);
    const pays = report.behaviours.find((b) => b.key === "pays-by-card")!;
    assert.equal(pays.mapping, "partial");
    assert.ok(report.gaps.some((gap) => gap.behaviourKey === "pays-by-card"));
  }

  // The changed test now asserts nothing: the static rule fails first, so
  // results change nothing and the entry is left out and hard-fails as today.
  const broken = changingCapture(PAY_ASSERTING_NOTHING);
  const today = reportFor(broken);

  for (const outcome of ["passed", "failed"] as const) {
    const report = reportFor(broken, readable([{ testId: PAYS_ID, outcome }]));
    assert.deepEqual(report.hardFailureReasons, today.hardFailureReasons);
    assert.equal(report.hardFailure, true);
    assert.ok(
      !proposedCatalogue(report, broken).some(
        (entry) => entry.key === "pays-by-card",
      ),
    );
    assert.equal(
      report.behaviours.find((b) => b.key === "pays-by-card")!.resultsTookProof,
      undefined,
    );
  }

  assert.ok(
    !proposedCatalogue(today, broken).some(
      (entry) => entry.key === "pays-by-card",
    ),
  );
  // A new scenario that is not yet accepted is never kept by this rule.
  const adding = addingCapture({ catalogued: false });

  const failedNew = reportFor(
    adding,
    readable([
      { testId: PAYS_ID, outcome: "passed" },
      { testId: REFUNDS_ID, outcome: "failed" },
    ]),
  );

  assert.deepEqual(
    proposedCatalogue(failedNew, adding).map((entry) => entry.key),
    ["pays-by-card"],
  );
});

// --- The real report command -------------------------------------------------

function runReport(
  capture: CaptureArtifact,
  rows: ResultRow[],
  enforcement: "advisory" | "blocking",
) {
  const dir = mkdtempSync(path.join(tmpdir(), "behaviorproof-outcomes-"));

  try {
    writeFileSync(path.join(dir, "capture.json"), JSON.stringify(capture));
    writeFileSync(
      path.join(dir, "results.json"),
      JSON.stringify({ schemaVersion: 1, commitSha: HEAD_SHA, rows }),
    );
    writeFileSync(
      path.join(dir, "input.json"),
      JSON.stringify({
        workflow: "Tests",
        artifact: "test-results",
        file: "results.json",
      }),
    );

    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "src/cli.ts",
        "report",
        "--capture",
        path.join(dir, "capture.json"),
        "--out",
        path.join(dir, "out"),
        "--agent",
        "none",
        "--enforcement",
        enforcement,
        "--head-sha",
        HEAD_SHA,
        "--results",
        path.join(dir, "input.json"),
      ],
      { cwd: path.resolve("."), encoding: "utf8" },
    );

    const read = (name: string) =>
      readFileSync(path.join(dir, "out", name), "utf8");

    // SAFETY: The CLI writes BehaviourReport JSON and keyed catalogue entries.
    return {
      status: run.status,
      stderr: run.stderr,
      report: JSON.parse(read("report.json")) as BehaviourReport,
      markdown: read("report.md"),
      catalogue: JSON.parse(read("catalogue.json")) as { key: string }[],
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the real report command: a failed new scenario waits for approval with its gap, a timed-out untouched accepted entry cannot be approved, and a red changed scenario stays in catalogue.json", () => {
  const failedNew = runReport(
    addingCapture(),
    [
      { testId: PAYS_ID, outcome: "passed" },
      { testId: REFUNDS_ID, outcome: "failed", message: "no toast" },
    ],
    "blocking",
  );

  assert.equal(failedNew.status, 1, failedNew.stderr);
  assert.equal(failedNew.report.hardFailure, false);
  assert.ok(summaryOf(failedNew.markdown).endsWith(` · ${APPROVAL_TAIL}`));
  assert.ok(
    failedNew.markdown.includes(
      gapLine(`Test "refunds a payment" (${SPEC_PATH}) failed: "no toast".`),
    ),
  );
  assert.equal(occurrences(failedNew.markdown, SOURCE), 1);
  assert.ok(failedNew.markdown.includes(APPROVE));

  const timedOut = runReport(
    addingCapture(),
    [
      { testId: PAYS_ID, outcome: "timed-out", durationMs: 12_345 },
      { testId: REFUNDS_ID, outcome: "passed" },
    ],
    "blocking",
  );

  assert.equal(timedOut.status, 1, timedOut.stderr);
  assert.deepEqual(timedOut.report.hardFailureReasons, [ACCEPTED_FAILURE]);
  assert.ok(summaryOf(timedOut.markdown).endsWith(` · ${REPAIR_TAIL}`));
  assert.ok(
    timedOut.markdown.includes(
      gapLine(`Test "pays by card" (${SPEC_PATH}) timed out after 12.3s.`),
    ),
  );

  const advisory = runReport(
    changingCapture(),
    [{ testId: PAYS_ID, outcome: "failed" }],
    "advisory",
  );

  assert.equal(advisory.status, 0, advisory.stderr);
  assert.ok(summaryOf(advisory.markdown).endsWith(" · advisory"));
  assert.ok(advisory.catalogue.some((entry) => entry.key === "pays-by-card"));
  assert.equal(
    advisory.report.behaviours.find((b) => b.key === "pays-by-card")!
      .resultsTookProof,
    true,
  );
});

test("only results that took proof from a behaviour assessed complete set the flag: an assessed partial behaviour stays out of the proposed catalogue, as it does without results", () => {
  const capture = changingCapture();
  const assessment = reviewDeterministically(capture);

  const partial = {
    ...assessment,
    behaviours: assessment.behaviours.map((behaviour) =>
      behaviour.testIds.includes(PAYS_ID)
        ? { ...behaviour, mapping: "partial" as const }
        : behaviour,
    ),
  };

  assert.ok(partial.behaviours.some((b) => b.mapping === "partial"));
  const without = createBehaviourReport(capture, partial);

  const failed = createBehaviourReport(
    capture,
    partial,
    readable([{ testId: PAYS_ID, outcome: "failed" }]),
  );

  for (const report of [without, failed]) {
    const pays = report.behaviours.find((b) => b.key === "pays-by-card")!;
    assert.equal(pays.mapping, "partial");
    assert.equal(pays.resultsTookProof, undefined);
    assert.ok(
      !proposedCatalogue(report, capture).some(
        (entry) => entry.key === "pays-by-card",
      ),
    );
  }
});
