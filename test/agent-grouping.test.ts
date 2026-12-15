import assert from "node:assert/strict";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type {
  AgentAssessment,
  BehaviourReport,
  CaptureArtifact,
  TestFact,
} from "../src/types.js";
import { headingDisagreements, headingOf } from "./heading-property.js";

// The agent's grouping never fails the check (ADR 0002, ADR 0008;
// .agents/ARCHITECTURE.md, "The grouping the gate reads"). Each case gives
// the real policy an agent assessment that differs from the deterministic one
// in its grouping or mapping only, and expects exactly the hard failures the
// deterministic assessment of the same capture gets, the same reviewRequired,
// and the agent's own view still in the report. The one reason set aside is
// "has no accepted catalogue entry": it names the behaviour the regenerated
// catalogue would add, and that catalogue is still built from the agent's
// behaviours, so it is not one of the grouping cases below.

const SPEC = "e2e/payment.spec.ts";
const PAY = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });`;
const REFUND = `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;
const VIEW = `test('lists the orders', async ({ page }) => { await page.goto('/orders'); await page.getByRole('link', { name: 'Orders' }).click(); await expect(page.getByText('Your orders')).toBeVisible(); });`;
const OLD = `test('prints a receipt', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Print' }).click(); await expect(page.getByText('Receipt printed')).toBeVisible(); });`;

// Acts but asserts nothing, so it is not proof of anything.
const IDLE = `test('opens the help page', async ({ page }) => { await page.goto('/help'); await page.getByRole('link', { name: 'Help' }).click(); });`;

// A second test the refund declaration matches.
const PART = `test('refunds part of a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;

function facts(...tests: string[]): TestFact[] {
  return extractTestFacts(
    SPEC,
    `import { test, expect } from '@playwright/test';\n${tests.join("\n")}\n`,
  );
}

// SAFETY: The six literal test definitions each yield one ID, in source order.
const [PAYS_ID, REFUNDS_ID, VIEWS_ID, OLD_ID, IDLE_ID, PART_ID] = facts(
  PAY,
  REFUND,
  VIEW,
  OLD,
  IDLE,
  PART,
).map((fact) => fact.id) as [string, string, string, string, string, string];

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

const DECLARED =
  "## Behaviour changes\n\n- Given the user has an order, when the user refunds it, then a refund is issued.";

// Adds "refunds a payment": catalogued and declared, or neither.
function adding(
  options: { catalogued: boolean; declared: boolean },
  extra: string[] = [],
): CaptureArtifact {
  return {
    schemaVersion: 1,
    base: { ref: "main", tests: facts(PAY), catalogue: [PAYS_ENTRY] },
    head: {
      ref: "HEAD",
      tests: facts(PAY, REFUND, ...extra),
      catalogue: options.catalogued
        ? [PAYS_ENTRY, REFUNDS_ENTRY]
        : [PAYS_ENTRY],
    },
    testChanges: [
      {
        path: SPEC,
        status: "added",
        testId: REFUNDS_ID,
        title: "refunds a payment",
      },
    ],
    prBody: options.declared ? DECLARED : "",
    diffs: [],
  };
}

// Deletes the uncatalogued "prints a receipt".
const DELETING: CaptureArtifact = {
  schemaVersion: 1,
  base: { ref: "main", tests: facts(PAY, OLD), catalogue: [PAYS_ENTRY] },
  head: { ref: "HEAD", tests: facts(PAY), catalogue: [PAYS_ENTRY] },
  testChanges: [
    {
      path: SPEC,
      status: "deleted",
      testId: OLD_ID,
      title: "prints a receipt",
    },
  ],
  prBody: "",
  diffs: [],
};

const grouped = (report: BehaviourReport) =>
  report.hardFailureReasons.filter(
    (reason) => !reason.includes("has no accepted catalogue entry"),
  );

const holding = (assessment: AgentAssessment, id: string) =>
  assessment.behaviours.find((behaviour) => behaviour.testIds.includes(id))!;

function judged(
  capture: CaptureArtifact,
  change: (assessment: AgentAssessment) => AgentAssessment,
) {
  const baseline = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const report = createBehaviourReport(
    capture,
    change(reviewDeterministically(capture)),
  );

  const markdown = renderReport(report, { enforcement: "blocking" });
  // No hard failure from agent output: exactly the deterministic ones.
  assert.deepEqual(grouped(report), grouped(baseline));
  assert.equal(report.hardFailure, baseline.hardFailure);
  // reviewRequired is what it was.
  assert.equal(report.reviewRequired, baseline.reviewRequired);
  assert.deepEqual(headingDisagreements(report, markdown), []);

  return { report, baseline, markdown };
}

const statementOf = (report: BehaviourReport, id: string) =>
  report.behaviours
    .filter((behaviour) =>
      behaviour.testEvidence.some((fact) => fact.id === id),
    )
    .map((behaviour) => `${behaviour.statement} [${behaviour.mapping}]`);

test("B: an agent that calls a proven declared behaviour partial does not fail the check; its partial mapping and gap still render", () => {
  const { report, markdown } = judged(
    adding({ catalogued: true, declared: true }),
    (assessment) => ({
      ...assessment,
      behaviours: assessment.behaviours.map((behaviour) =>
        behaviour === holding(assessment, REFUNDS_ID)
          ? { ...behaviour, mapping: "partial" as const }
          : behaviour,
      ),
    }),
  );

  assert.equal(report.hardFailure, false);

  const agents = report.behaviours.find((behaviour) =>
    behaviour.testEvidence.some((fact) => fact.id === REFUNDS_ID),
  )!;

  assert.equal(agents.mapping, "partial");
  assert.ok(
    markdown.includes(
      `${agents.id} has no complete E2E proof (mapping: partial).`,
    ),
  );
});

test("C: an agent that leaves a catalogued, declared test off its behaviour does not fail the check; its empty behaviour still renders", () => {
  const { report, markdown } = judged(
    adding({ catalogued: true, declared: true }),
    (assessment) => ({
      ...assessment,
      behaviours: assessment.behaviours.map((behaviour) =>
        behaviour === holding(assessment, REFUNDS_ID)
          ? { ...behaviour, testIds: [] }
          : behaviour,
      ),
    }),
  );

  assert.equal(report.hardFailure, false);

  const empty = report.behaviours.find(
    (behaviour) =>
      behaviour.testEvidence.length === 0 && behaviour.mapping === "missing",
  )!;

  assert.ok(
    markdown.includes(
      `${empty.id} has no complete E2E proof (mapping: missing).`,
    ),
  );

  const record = report.changeRecords.find(
    (entry) => entry.status === "added",
  )!;

  assert.equal(headingOf(markdown, record), "pinned");
});

test("C2: a real head test the agent leaves off every behaviour falls back to its deterministic behaviour: no 'not mapped' failure, and the heading judges it from its own facts", () => {
  // Two added tests the agent leaves off: "refunds a payment" is proof, and
  // "opens the help page" asserts nothing, so only its own facts give each
  // heading.
  const capture = adding({ catalogued: false, declared: false }, [IDLE]);
  capture.testChanges.push({
    path: SPEC,
    status: "added",
    testId: IDLE_ID,
    title: "opens the help page",
  });

  const { report, baseline, markdown } = judged(capture, (assessment) => ({
    ...assessment,
    behaviours: assessment.behaviours.filter(
      (behaviour) =>
        !behaviour.testIds.includes(REFUNDS_ID) &&
        !behaviour.testIds.includes(IDLE_ID),
    ),
  }));

  assert.ok(
    !report.hardFailureReasons.some((reason) =>
      reason.includes("was not mapped to any behaviour"),
    ),
  );
  // The fallback is the behaviour the deterministic reviewer gives it, after
  // the agent's own.
  assert.deepEqual(
    statementOf(report, REFUNDS_ID),
    statementOf(baseline, REFUNDS_ID),
  );
  assert.deepEqual(
    report.behaviours
      .slice(-2)
      .map((behaviour) => behaviour.testEvidence[0]!.id),
    [REFUNDS_ID, IDLE_ID],
  );

  const recordOf = (title: string) =>
    report.changeRecords.find((entry) => entry.title === title)!;

  assert.equal(headingOf(markdown, recordOf("refunds a payment")), "pinned");
  assert.equal(
    headingOf(markdown, recordOf("opens the help page")),
    "not pinned",
  );

  // An extra fuzzy candidate keeps its own inferred wording after fallback.
  const declared = adding({ catalogued: false, declared: true }, [PART]);

  const twice = judged(declared, (assessment) => ({
    ...assessment,
    behaviours: assessment.behaviours.map((behaviour) =>
      behaviour === holding(assessment, PART_ID)
        ? { ...behaviour, key: "agent-refunds", testIds: [REFUNDS_ID] }
        : behaviour,
    ),
  }));

  assert.deepEqual(statementOf(twice.report, PART_ID), [
    'Given the user starts at "/orders/1", when refunds part of a payment, then the "Refund issued" text is visible. [complete]',
  ]);
});

test("an agent that groups a declaration with evidence that does not match its wording does not fail the check; its grouping still renders", () => {
  // "lists the orders" proves something else; the agent attaches it to the
  // declared refund wording and gives "refunds a payment" no behaviour.
  const { report } = judged(
    adding({ catalogued: false, declared: true }, [VIEW]),
    (assessment) => ({
      ...assessment,
      behaviours: assessment.behaviours
        .filter((behaviour) => !behaviour.testIds.includes(VIEWS_ID))
        .map((behaviour) =>
          behaviour === holding(assessment, REFUNDS_ID)
            ? { ...behaviour, testIds: [VIEWS_ID] }
            : behaviour,
        ),
    }),
  );

  assert.deepEqual(statementOf(report, VIEWS_ID), [
    "Given the user has an order, when the user refunds it, then a refund is issued. [complete]",
  ]);
});

test("an agent that leaves a declaration out of its assessment does not fail the check; its own wording still renders", () => {
  const { report, markdown } = judged(
    adding({ catalogued: false, declared: true }),
    (assessment) => ({
      ...assessment,
      behaviours: assessment.behaviours.map((behaviour) =>
        behaviour === holding(assessment, REFUNDS_ID)
          ? {
              ...behaviour,
              key: "agent-refunds",
              given: "an order exists",
              when: "it is refunded",
              then: ["money goes back"],
            }
          : behaviour,
      ),
    }),
  );

  // Code still proves the declaration, so nothing fails but the catalogue
  // entry the regenerated catalogue would add.
  assert.deepEqual(grouped(report), []);
  // The record shows the added test under the agent's wording.
  assert.ok(
    markdown.includes(
      '- **Given** an order exists, **when** it is refunded, **then** money goes back.\n  <sub>`e2e/payment.spec.ts:3` — "refunds a payment"',
    ),
  );
  assert.ok(
    statementOf(report, REFUNDS_ID).some((statement) =>
      statement.startsWith(
        "Given an order exists, when it is refunded, then money goes back.",
      ),
    ),
  );
});

test("an agent that leaves a deleted base test out of its review does not fail the check", () => {
  // The agent leaves it off every behaviour and gives it no intent review.
  const { report } = judged(DELETING, (assessment) => ({
    ...assessment,
    behaviours: assessment.behaviours.filter(
      (behaviour) => !behaviour.baseTestIds.includes(OLD_ID),
    ),
    intentReviews: assessment.intentReviews.filter(
      (review) => review.testId !== OLD_ID,
    ),
  }));

  assert.ok(
    !report.hardFailureReasons.some((reason) =>
      reason.includes("was omitted from the behaviour review"),
    ),
  );
});
