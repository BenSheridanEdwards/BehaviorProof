import assert from "node:assert/strict";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport, entryProof } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { ResultOutcome } from "../src/results.js";
import type {
  AgentAssessment,
  BehaviourReport,
  CaptureArtifact,
  ChangeRecord,
  TestFact,
} from "../src/types.js";
import {
  headingDisagreements,
  headingOf,
  listedAgainst,
} from "./heading-property.js";

// An added test is pinned only when the test itself is code-proven
// proof: it runs, acts on the product, asserts the outcome and, when it needs
// results, they show it passed (.agents/ARCHITECTURE.md, "The section
// headings"). One judgement, `entryProof`, read by the renderer; the
// results and skipped-in-code rules are cases of it, and so are a
// test that asserts nothing and one that never acts on the product. The
// assessment's gaps, mappings and grouping never move it (ADR 0002, ADR 0008).
// Every case goes through the real policy and renderer, and the
// heading-property oracle re-derives the judgement from report.json.

const SPEC = "e2e/payment.spec.ts";
const PAY = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });`;

const REFUND = {
  proves: `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`,
  assertsNothing: `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); });`,
  neverActs: `test('refunds a payment', async ({ page }) => { await expect(page.getByText('Refund issued')).toBeVisible(); });`,
  skipped: `test.skip('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`,
};

function facts(...tests: string[]): TestFact[] {
  return extractTestFacts(
    SPEC,
    `import { test, expect } from '@playwright/test';\n${tests.join("\n")}\n`,
  );
}

// SAFETY: PAY and REFUND.proves each define one test, in that order.
const [PAYS_ID, REFUNDS_ID] = facts(PAY, REFUND.proves).map(
  (fact) => fact.id,
) as [string, string];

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

// A pull request that adds "refunds a payment", declared and catalogued, in
// one of its variants; "pays by card" is accepted and untouched.
function adding(refund: string, needsResults = false): CaptureArtifact {
  const head = facts(PAY, refund).map((fact) =>
    needsResults && fact.title === "refunds a payment"
      ? { ...fact, needsResults: true as const }
      : fact,
  );

  return {
    schemaVersion: 1,
    base: { ref: "main", tests: facts(PAY), catalogue: [PAYS_ENTRY] },
    head: { ref: "HEAD", tests: head, catalogue: [PAYS_ENTRY, REFUNDS_ENTRY] },
    testChanges: [
      {
        path: SPEC,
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

function run(
  capture: CaptureArtifact,
  results?: Parameters<typeof createBehaviourReport>[2],
) {
  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
    results,
  );

  const markdown = renderReport(report, { enforcement: "blocking" });

  const record = report.changeRecords.find(
    (entry) => entry.status === "added",
  )!;

  return { report, markdown, record };
}

const rows = (outcome: ResultOutcome) => ({
  readable: true as const,
  rows: [
    { testId: PAYS_ID, outcome: "passed" as const },
    { testId: REFUNDS_ID, outcome },
  ],
});

test("an added test that runs, acts on the product and asserts is pinned: proof, no gap, under ✅", () => {
  const { report, markdown, record } = run(adding(REFUND.proves));
  assert.equal(entryProof(report, record), "proof");
  assert.deepEqual(listedAgainst(report, record), []);
  assert.equal(headingOf(markdown, record), "pinned");
  assert.deepEqual(headingDisagreements(report, markdown), []);
});

test("an added test that asserts nothing, or never acts on the product, is not pinned, and its gap is listed", () => {
  for (const variant of [REFUND.assertsNothing, REFUND.neverActs]) {
    const { report, markdown, record } = run(adding(variant));
    assert.equal(entryProof(report, record), "not-proof");
    assert.ok(
      listedAgainst(report, record).some((gap) =>
        gap.endsWith("lacks complete E2E evidence."),
      ),
      JSON.stringify(report.gaps),
    );
    assert.equal(headingOf(markdown, record), "not pinned", markdown);
    assert.match(
      markdown,
      /^- \*\*Change counts:\*\* \*\*1 new behaviour not pinned/m,
    );
    assert.deepEqual(headingDisagreements(report, markdown), []);
  }
});

test("a test skipped in code has its does-not-run gap, whatever its results say", () => {
  for (const results of [undefined, rows("passed")]) {
    const { report, markdown, record } = run(
      adding(REFUND.skipped, results !== undefined),
      results,
    );

    assert.equal(entryProof(report, record), "not-proof");
    assert.ok(
      listedAgainst(report, record).includes(
        `Test "refunds a payment" (${SPEC}) does not run — it is marked test.skip — so it proves nothing.`,
      ),
    );
    assert.equal(headingOf(markdown, record), "not pinned");
    assert.deepEqual(headingDisagreements(report, markdown), []);
  }
});

test("results that failed, timed out or did not run leave a gap; no results waits; passed is proof", () => {
  const expected = {
    passed: "proof",
    failed: "not-proof",
    "timed-out": "not-proof",
    "did-not-run": "not-proof",
  } satisfies Record<string, ReturnType<typeof entryProof>>;

  for (const [outcome, answer] of Object.entries(expected)) {
    // SAFETY: Every key in expected is a ResultOutcome literal.
    const { report, markdown, record } = run(
      adding(REFUND.proves, true),
      rows(outcome as ResultOutcome),
    );

    assert.equal(entryProof(report, record), answer, outcome);
    assert.equal(
      headingOf(markdown, record),
      answer === "proof" ? "pinned" : "not pinned",
      outcome,
    );
    assert.deepEqual(headingDisagreements(report, markdown), [], outcome);
  }

  // No results: no gap, by design, and still not pinned: it waits.
  const waiting = run(adding(REFUND.proves, true), {
    readable: false,
    reason: "no run of the test workflow for the head commit",
  });

  assert.equal(entryProof(waiting.report, waiting.record), "not-proven-yet");
  assert.deepEqual(listedAgainst(waiting.report, waiting.record), []);
  assert.equal(headingOf(waiting.markdown, waiting.record), "not pinned");
  assert.deepEqual(headingDisagreements(waiting.report, waiting.markdown), []);
});

// The rule read on a report as policy writes it, for the shapes the
// deterministic reviewer never produces.
function written(
  record: ChangeRecord,
  behaviours: BehaviourReport["behaviours"],
  gaps: BehaviourReport["gaps"] = [],
): BehaviourReport {
  return {
    schemaVersion: 1,
    reviewRequired: true,
    hardFailure: false,
    hardFailureReasons: [],
    summary: {
      behaviours: behaviours.length,
      complete: 0,
      partial: 0,
      missing: 0,
      changedTests: 1,
      behaviourOrientation: 100,
      testReadability: 100,
      mappingCompleteness: 100,
    },
    behaviours,
    gaps,
    testChanges: [
      {
        path: record.path,
        status: "added",
        testId: "t-new",
        title: record.title,
      },
    ],
    changeRecords: [record],
    intentReviews: [],
    unparsed: [],
  };
}

test("an added test whose facts are on no behaviour cannot be judged and is not pinned", () => {
  const [proves] = facts(REFUND.proves);

  const record: ChangeRecord = {
    path: SPEC,
    line: proves!.line,
    status: "added",
    kind: "test",
    title: "refunds a payment",
    now: {
      statement: "Given an order, when refunded, then issued.",
      source: "catalogue",
    },
    declared: true,
  };

  // The assessment mapped it to nothing, and the heading never says pinned.
  assert.equal(entryProof(written(record, []), record), "not-proof");
});

// An agent's assessment, as the opt-in model reviewer returns it, read
// by the real policy. It starts from the deterministic assessment and changes
// one thing, as each row of the reproduction did.
function agentRun(
  capture: CaptureArtifact,
  change: (assessment: AgentAssessment) => AgentAssessment,
) {
  const report = createBehaviourReport(
    capture,
    change(reviewDeterministically(capture)),
  );

  const markdown = renderReport(report, { enforcement: "blocking" });

  const record = report.changeRecords.find(
    (entry) => entry.status === "added",
  )!;

  return { report, markdown, record };
}

const MODEL_GAP = "The model thinks the refund amount is never checked.";

const withGap =
  (behaviourKey?: string) =>
  (assessment: AgentAssessment): AgentAssessment => ({
    ...assessment,
    gaps: [
      ...assessment.gaps,
      {
        severity: "low",
        description: MODEL_GAP,
        ...(behaviourKey ? { behaviourKey } : {}),
        source: "inferred",
      },
    ],
  });

const withMapping =
  (mapping: "partial" | "missing" | "contradictory") =>
  (assessment: AgentAssessment): AgentAssessment => ({
    ...assessment,
    behaviours: assessment.behaviours.map((behaviour) =>
      behaviour.testIds.includes(REFUNDS_ID)
        ? { ...behaviour, mapping }
        : behaviour,
    ),
  });

test("an agent's gap never unpins a test that proves its behaviour, keyed to the catalogue key, its own key or none, and still renders", () => {
  const capture = adding(REFUND.proves);

  const ownKey = reviewDeterministically(capture).behaviours.find((behaviour) =>
    behaviour.testIds.includes(REFUNDS_ID),
  )!.key;

  assert.notEqual(ownKey, REFUNDS_ENTRY.key);

  for (const key of [REFUNDS_ENTRY.key, ownKey, undefined]) {
    const { report, markdown, record } = agentRun(capture, withGap(key));
    const label = String(key);
    assert.equal(entryProof(report, record), "proof", label);
    assert.equal(headingOf(markdown, record), "pinned", label);
    // Advisory: the gap is still in report.json and on the record.
    assert.ok(
      report.gaps.some((gap) => gap.description === MODEL_GAP),
      label,
    );
    assert.ok(markdown.includes(MODEL_GAP), label);

    if (key === REFUNDS_ENTRY.key)
      assert.ok(listedAgainst(report, record).includes(MODEL_GAP));
    assert.deepEqual(headingDisagreements(report, markdown), [], label);
  }
});

test("an agent's partial, missing or contradictory mapping never unpins a test that proves its behaviour; the gap it causes still renders", () => {
  for (const mapping of ["partial", "missing", "contradictory"] as const) {
    const { report, markdown, record } = agentRun(
      adding(REFUND.proves),
      withMapping(mapping),
    );

    assert.equal(entryProof(report, record), "proof", mapping);
    assert.equal(headingOf(markdown, record), "pinned", mapping);
    const gap = `has no complete E2E proof (mapping: ${mapping}).`;
    assert.ok(
      listedAgainst(report, record).some((listed) => listed.endsWith(gap)),
      mapping,
    );
    assert.ok(markdown.includes(gap), mapping);
    // Nor does it fail the check: the declared behaviour is proven by code.
    assert.ok(
      !report.hardFailureReasons.some((reason) =>
        reason.endsWith("has no complete E2E proof."),
      ),
      mapping,
    );
    assert.deepEqual(headingDisagreements(report, markdown), [], mapping);
  }
});

test("an agent cannot pin a test that asserts nothing by grouping it with a test that proves the behaviour", () => {
  // The agent folds the new test, neither catalogued nor declared, into the
  // accepted "pays by card" behaviour, which "pays by card" proves, and files
  // no gap of its own: that behaviour is the only one holding the test.
  const capture = adding(REFUND.assertsNothing);

  const uncatalogued: CaptureArtifact = {
    ...capture,
    head: { ...capture.head, catalogue: [PAYS_ENTRY] },
    prBody: "",
  };

  const { report, markdown, record } = agentRun(uncatalogued, (assessment) => ({
    ...assessment,
    behaviours: assessment.behaviours
      .filter((behaviour) => !behaviour.testIds.includes(REFUNDS_ID))
      .map((behaviour) =>
        behaviour.testIds.includes(PAYS_ID)
          ? {
              ...behaviour,
              testIds: [...behaviour.testIds, REFUNDS_ID],
              mapping: "complete" as const,
            }
          : behaviour,
      ),
    gaps: [],
  }));

  const grouped = report.behaviours.find((behaviour) =>
    behaviour.testEvidence.some((fact) => fact.id === REFUNDS_ID),
  )!;

  assert.equal(grouped.key, PAYS_ENTRY.key);
  assert.equal(grouped.mapping, "complete");
  assert.equal(grouped.testEvidence.length, 2);
  assert.equal(
    report.behaviours.filter((behaviour) =>
      behaviour.testEvidence.some((fact) => fact.id === REFUNDS_ID),
    ).length,
    1,
  );
  assert.equal(entryProof(report, record), "not-proof");
  assert.equal(headingOf(markdown, record), "not pinned", markdown);
  assert.deepEqual(headingDisagreements(report, markdown), []);
});

test("the judgement reads the report and never changes it", () => {
  const { report, record } = run(adding(REFUND.assertsNothing));
  const before = JSON.stringify(report);
  entryProof(report, record);
  renderReport(report, { enforcement: "blocking" });
  assert.equal(JSON.stringify(report), before);
});
