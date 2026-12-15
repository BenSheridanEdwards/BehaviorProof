import assert from "node:assert/strict";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { proposedCatalogue } from "../src/proposed-catalogue.js";
import { renderReport } from "../src/report.js";
import type {
  AgentAssessment,
  BehaviourReport,
  CaptureArtifact,
  ChangeRecord,
  TestFact,
} from "../src/types.js";
import { headingDisagreements, headingOf } from "./heading-property.js";

// The agent's intent review is a classification, never a gate, and a
// claim the capture does not support is dropped and noted, never failed
// (ADR 0002; .agents/ARCHITECTURE.md, "Intent and the claims the capture does
// not support"). Each case gives the real policy an agent assessment that
// differs from the deterministic one, and expects exactly the hard failures
// the deterministic assessment of the same capture gets, the same
// reviewRequired, the same summary, and the agent's own view still in the
// report. "has no accepted catalogue entry" reads the deterministic build too;
// only the ID it names may differ, when the regenerated catalogue
// takes the agent's wording.

const SPEC = "e2e/payment.spec.ts";
const PAY = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });`;
const REFUND = `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;
const OLD = `test('prints a receipt', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Print' }).click(); await expect(page.getByText('Receipt printed')).toBeVisible(); });`;

function facts(...tests: string[]): TestFact[] {
  return extractTestFacts(
    SPEC,
    `import { test, expect } from '@playwright/test';\n${tests.join("\n")}\n`,
  );
}

// SAFETY: PAY, REFUND and OLD each declare one extractable test, in that order.
const [PAYS_ID, REFUNDS_ID, OLD_ID] = facts(PAY, REFUND, OLD).map(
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

const DECLARED =
  "## Behaviour changes\n\n- Given the user has an order, when the user refunds it, then a refund is issued.";

// Adds "refunds a payment": catalogued and declared, or neither.
function adding(options: {
  catalogued: boolean;
  declared: boolean;
}): CaptureArtifact {
  return {
    schemaVersion: 1,
    base: { ref: "main", tests: facts(PAY), catalogue: [PAYS_ENTRY] },
    head: {
      ref: "HEAD",
      tests: facts(PAY, REFUND),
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

const ADDS = / to add (BP-[0-9A-F]{8})\.$/;

const gated = (report: BehaviourReport) =>
  report.hardFailureReasons.map((reason) =>
    reason.replace(ADDS, " to add <id>."),
  );

const catalogueAdds = (report: BehaviourReport) =>
  report.hardFailureReasons.flatMap((reason) => reason.match(ADDS)?.[1] ?? []);

// SAFETY: every CoverageGap source is a string literal; this only widens it.
const notes = (report: BehaviourReport) =>
  report.gaps
    .filter((gap) => (gap.source as string) === "assessment")
    .map((gap) => gap.description);

const holding = (assessment: AgentAssessment, id: string) =>
  assessment.behaviours.find((behaviour) => behaviour.testIds.includes(id))!;

// The record's own facts, when no shown behaviour holds its test.
const factsOf = (record: ChangeRecord) => record.facts;

const added = (report: BehaviourReport) =>
  report.changeRecords.find((record) => record.status === "added")!;

function judged(
  capture: CaptureArtifact,
  change: (assessment: AgentAssessment) => AgentAssessment,
) {
  const baseline = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const agent = change(reviewDeterministically(capture));
  const report = createBehaviourReport(capture, agent);
  const markdown = renderReport(report, { enforcement: "blocking" });
  // No hard failure from agent output: exactly the deterministic ones.
  assert.deepEqual(gated(report), gated(baseline));
  assert.deepEqual(report.summary, baseline.summary);
  // reviewRequired is the deterministic assessment's.
  assert.equal(report.reviewRequired, baseline.reviewRequired);
  assert.deepEqual(headingDisagreements(report, markdown), []);
  // The deterministic assessment drops nothing and notes nothing.
  assert.deepEqual(notes(baseline), []);

  return { report, baseline, markdown, agent };
}

const reviewing =
  (
    change: (
      review: AgentAssessment["intentReviews"][number],
    ) => AgentAssessment["intentReviews"][number],
  ) =>
  (assessment: AgentAssessment): AgentAssessment => ({
    ...assessment,
    // A model's review has no source: the model's schema drops it.
    intentReviews: assessment.intentReviews.map(
      ({ path, testId, classification, prMatches, rationale }) =>
        change({ path, testId, classification, prMatches, rationale }),
    ),
  });

test("E: an agent intent review that says a declared, code-matched change does not match the PR does not fail the check; its review still renders", () => {
  const { report, agent } = judged(
    adding({ catalogued: true, declared: true }),
    reviewing((review) => ({
      ...review,
      prMatches: false,
      classification: "undeclared-change",
      rationale: "The agent reads no matching intent.",
    })),
  );

  assert.equal(report.hardFailure, false);
  assert.deepEqual(report.intentReviews, agent.intentReviews);
  assert.equal(added(report).intent, "undeclared-change");
});

test("an agent that classifies a matched change as undeclared does not fail the check", () => {
  const { report } = judged(
    adding({ catalogued: true, declared: true }),
    reviewing((review) => ({
      ...review,
      classification: "undeclared-change",
    })),
  );

  assert.equal(report.hardFailure, false);
  assert.equal(added(report).intent, "undeclared-change");
});

test("an agent that says an undeclared change matches the PR cannot pass it: code still finds no matching intent", () => {
  // Whatever the agent calls the change, its "matches" is not read.
  for (const classification of [
    "intentional-change",
    "preserved",
    "ambiguous",
  ] as const) {
    const { report } = judged(
      adding({ catalogued: true, declared: false }),
      reviewing((review) => ({
        ...review,
        prMatches: true,
        classification,
      })),
    );

    assert.deepEqual(report.hardFailureReasons, [
      'Changed E2E test "refunds a payment" (e2e/payment.spec.ts) has no explicit matching intent in the PR description.',
    ]);
    assert.equal(added(report).intent, classification);
  }
});

test("an agent that leaves a changed test out of its intent reviews does not fail the check: code judges its intent, and the omission is noted", () => {
  const { report, baseline } = judged(
    adding({ catalogued: true, declared: true }),
    (assessment) => ({ ...assessment, intentReviews: [] }),
  );

  assert.equal(report.hardFailure, false);
  assert.deepEqual(notes(report), [
    'The assessment has no intent review for changed E2E test "refunds a payment" (e2e/payment.spec.ts); policy judged its intent from code.',
  ]);
  // The record falls back to the deterministic review.
  assert.equal(added(report).intent, added(baseline).intent);
  assert.equal(added(report).declared, true);

  // The agent reviews the declared refund but leaves out the undeclared
  // receipt: code still judges the receipt, and only it is noted.
  const declared = adding({ catalogued: true, declared: true });

  const two: CaptureArtifact = {
    ...declared,
    head: { ...declared.head, tests: facts(PAY, REFUND, OLD) },
    testChanges: [
      ...declared.testChanges,
      {
        path: SPEC,
        status: "added",
        testId: OLD_ID,
        title: "prints a receipt",
      },
    ],
  };

  const { report: partly } = judged(two, (assessment) => ({
    ...assessment,
    intentReviews: assessment.intentReviews.filter(
      (review) => review.testId !== OLD_ID,
    ),
  }));

  assert.deepEqual(gated(partly), [
    'Changed E2E test "prints a receipt" (e2e/payment.spec.ts) has no explicit matching intent in the PR description.',
    'Test "prints a receipt" (e2e/payment.spec.ts) has no accepted catalogue entry; accept the regenerated catalogue to add <id>.',
  ]);
  assert.deepEqual(notes(partly), [
    'The assessment has no intent review for changed E2E test "prints a receipt" (e2e/payment.spec.ts); policy judged its intent from code.',
  ]);
});

test("an agent behaviour naming head test IDs the capture does not have loses them and is noted, not failed", () => {
  const { report } = judged(
    adding({ catalogued: true, declared: true }),
    (assessment) => ({
      ...assessment,
      behaviours: assessment.behaviours.map((behaviour) =>
        behaviour === holding(assessment, REFUNDS_ID)
          ? {
              ...behaviour,
              key: "agent-refund",
              testIds: [
                REFUNDS_ID,
                "e2e/invented.spec.ts::0",
                "e2e/invented.spec.ts::1",
              ],
            }
          : behaviour,
      ),
    }),
  );

  assert.equal(report.hardFailure, false);
  assert.deepEqual(notes(report), [
    "Assessment agent-refund references unknown head test ID(s): e2e/invented.spec.ts::0, e2e/invented.spec.ts::1; policy dropped them.",
  ]);

  const shown = report.behaviours.find((behaviour) =>
    behaviour.testEvidence.some((fact) => fact.id === REFUNDS_ID),
  )!;

  assert.equal(shown.key, "refunds-a-payment");

  // Uncatalogued, a behaviour's identity comes from its test IDs: once the
  // invented one is dropped, it is the behaviour code gives the refund.
  const { report: uncatalogued, baseline } = judged(
    adding({ catalogued: false, declared: false }),
    (assessment) => ({
      ...assessment,
      behaviours: assessment.behaviours.map((behaviour) =>
        behaviour === holding(assessment, REFUNDS_ID)
          ? {
              ...behaviour,
              testIds: [REFUNDS_ID, "e2e/invented.spec.ts::0"],
            }
          : behaviour,
      ),
    }),
  );

  assert.equal(uncatalogued.hardFailure, baseline.hardFailure);
  assert.deepEqual(
    uncatalogued.behaviours.map((behaviour) => behaviour.id),
    baseline.behaviours.map((behaviour) => behaviour.id),
  );
});

test("an agent behaviour naming base test IDs the capture does not have loses them and is noted, not failed", () => {
  const { report } = judged(
    adding({ catalogued: true, declared: true }),
    (assessment) => ({
      ...assessment,
      behaviours: assessment.behaviours.map((behaviour) =>
        behaviour === holding(assessment, PAYS_ID)
          ? {
              ...behaviour,
              key: "agent-pay",
              baseTestIds: [
                ...behaviour.baseTestIds,
                "e2e/gone.spec.ts::0",
                "e2e/gone.spec.ts::1",
              ],
            }
          : behaviour,
      ),
    }),
  );

  assert.equal(report.hardFailure, false);
  assert.deepEqual(notes(report), [
    "Assessment agent-pay references unknown base test ID(s): e2e/gone.spec.ts::0, e2e/gone.spec.ts::1; policy dropped them.",
  ]);

  // A removed behaviour's identity comes from its base test IDs: once the
  // invented one is dropped, it is the behaviour code gives the receipt.
  const { report: deleting, baseline } = judged(DELETING, (assessment) => ({
    ...assessment,
    behaviours: assessment.behaviours.map((behaviour) =>
      behaviour.baseTestIds.includes(OLD_ID)
        ? { ...behaviour, baseTestIds: [OLD_ID, "e2e/gone.spec.ts::0"] }
        : behaviour,
    ),
  }));

  assert.equal(deleting.hardFailure, baseline.hardFailure);
  assert.deepEqual(
    deleting.behaviours.map((behaviour) => behaviour.id),
    baseline.behaviours.map((behaviour) => behaviour.id),
  );
});

test("an agent that gives two behaviours the same key keeps the first and is noted, not failed", () => {
  const capture = adding({ catalogued: false, declared: false });

  const { report } = judged(capture, (assessment) => ({
    ...assessment,
    behaviours: [
      ...assessment.behaviours,
      { ...holding(assessment, REFUNDS_ID), rationale: "Said twice." },
    ],
  }));

  const keys = report.behaviours.map((behaviour) => behaviour.key);
  assert.deepEqual(keys, [...new Set(keys)]);

  const twice = report.behaviours.filter((behaviour) =>
    behaviour.testEvidence.some((fact) => fact.id === REFUNDS_ID),
  );

  assert.equal(twice.length, 1);
  assert.notEqual(twice[0]!.rationale, "Said twice.");
  assert.deepEqual(notes(report), [
    `Assessment contains duplicate behaviour key(s): ${twice[0]!.key}; policy kept the first of each.`,
  ]);
});

test("an agent that leaves a real head test off every behaviour is noted; the test falls back", () => {
  // The added refund, and the uncatalogued receipt the PR leaves unchanged.
  const capture = adding({ catalogued: false, declared: false });

  const { report, baseline } = judged(
    {
      ...capture,
      base: { ...capture.base, tests: facts(PAY, OLD) },
      head: { ...capture.head, tests: facts(PAY, REFUND, OLD) },
    },
    (assessment) => ({
      ...assessment,
      behaviours: assessment.behaviours.filter(
        (behaviour) =>
          !behaviour.testIds.includes(REFUNDS_ID) &&
          !behaviour.testIds.includes(OLD_ID),
      ),
    }),
  );

  assert.deepEqual(notes(report), [
    `The assessment left head E2E test ${REFUNDS_ID} off every behaviour; it is shown as code groups it.`,
    `The assessment left head E2E test ${OLD_ID} off every behaviour; it is shown as code groups it.`,
    `The assessment left accepted base E2E test ${OLD_ID} out of its review; policy reviewed it from code.`,
  ]);

  // Each falls back to the behaviour code gives it.
  const holdingTest = (from: BehaviourReport, id: string) =>
    from.behaviours
      .filter((behaviour) =>
        behaviour.testEvidence.some((fact) => fact.id === id),
      )
      .map((behaviour) => behaviour.id);

  for (const id of [REFUNDS_ID, OLD_ID]) {
    assert.equal(holdingTest(report, id).length, 1);
    assert.deepEqual(holdingTest(report, id), holdingTest(baseline, id));
  }

  // Code groups both refund tests under the declaration. The agent shows the
  // second one on its own and leaves "refunds a payment" off: it still falls
  // back to the declared behaviour.
  const SECOND = `test('refunds an order', async ({ page }) => { await page.goto('/orders/2'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;
  const SECOND_ID = facts(SECOND)[0]!.id;
  const declared = adding({ catalogued: false, declared: true });

  const grouped: CaptureArtifact = {
    ...declared,
    head: { ...declared.head, tests: facts(PAY, REFUND, SECOND) },
    testChanges: [
      ...declared.testChanges,
      {
        path: SPEC,
        status: "added",
        testId: SECOND_ID,
        title: "refunds an order",
      },
    ],
  };

  const { report: regrouped, baseline: codeGroups } = judged(
    grouped,
    (assessment) => ({
      ...assessment,
      behaviours: [
        ...assessment.behaviours.filter(
          (behaviour) => !behaviour.testIds.includes(REFUNDS_ID),
        ),
        {
          ...holding(assessment, SECOND_ID),
          key: "agent-second-refund",
          when: "the user refunds a second order",
          testIds: [SECOND_ID],
        },
      ],
    }),
  );

  assert.equal(holdingTest(codeGroups, REFUNDS_ID).length, 1);
  assert.notDeepEqual(
    holdingTest(codeGroups, SECOND_ID),
    holdingTest(codeGroups, REFUNDS_ID),
  );
  assert.deepEqual(
    holdingTest(regrouped, REFUNDS_ID),
    holdingTest(codeGroups, REFUNDS_ID),
  );
});

test("an agent that leaves a deleted base test out of its review is noted", () => {
  const { report } = judged(DELETING, (assessment) => ({
    ...assessment,
    behaviours: assessment.behaviours.filter(
      (behaviour) => !behaviour.baseTestIds.includes(OLD_ID),
    ),
  }));

  assert.deepEqual(notes(report), [
    `The assessment left accepted base E2E test ${OLD_ID} out of its review; policy reviewed it from code.`,
  ]);
});

test("an agent that leaves a declaration out of its assessment is noted", () => {
  const { report } = judged(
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

  assert.deepEqual(notes(report), [
    "The assessment left out PR-declared behaviour “Given the user has an order, when the user refunds it, then a refund is issued.”; policy checked it from code.",
  ]);
});

test("a test whose fallback is skipped because an agent behaviour holds its key is still judged by the heading from its own facts", () => {
  // One accepted entry proven by both tests. Code gives the entry to the added
  // refund test (first in the file); the agent gives it to the payment test
  // and leaves the refund test off, so the refund's fallback key is taken.
  const entry = {
    key: "checkout",
    feature: "Paying",
    given: "the user is at checkout",
    when: "the user pays or refunds",
    then: ["it completes"],
    testIds: [PAYS_ID, REFUNDS_ID],
  };

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: facts(PAY),
      catalogue: [{ ...entry, testIds: [PAYS_ID] }],
    },
    head: { ref: "HEAD", tests: facts(REFUND, PAY), catalogue: [entry] },
    testChanges: [
      {
        path: SPEC,
        status: "added",
        testId: REFUNDS_ID,
        title: "refunds a payment",
      },
    ],
    prBody: "",
    diffs: [],
  };

  const { report, markdown } = judged(capture, (assessment) => ({
    ...assessment,
    behaviours: assessment.behaviours.filter(
      (behaviour) => !behaviour.testIds.includes(REFUNDS_ID),
    ),
  }));

  // No shown behaviour holds the refund test...
  assert.ok(
    !report.behaviours.some((behaviour) =>
      behaviour.testEvidence.some((fact) => fact.id === REFUNDS_ID),
    ),
  );
  // ...so its record carries its own facts, and the heading judges them.
  assert.equal(factsOf(added(report))?.id, REFUNDS_ID);
  assert.equal(headingOf(markdown, added(report)), "pinned");
});

test("with the deterministic assessment no record carries facts: every test it holds is shown", () => {
  for (const capture of [
    adding({ catalogued: true, declared: true }),
    adding({ catalogued: false, declared: false }),
    DELETING,
  ]) {
    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.ok(report.changeRecords.every((record) => !("facts" in record)));
  }
});

test("a declared-behaviour failure names the code-based ID, then the agent's in brackets when it differs", () => {
  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('shows the session list', async ({ page }) => { await page.goto('/sessions'); await expect(page.getByRole('list', { name: 'Sessions' })).toBeVisible(); });",
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests: headTests, catalogue: [] },
    testChanges: [],
    prBody:
      "## Behaviour changes\n\n- Given the user is signed in, when the user archives a session, then the session disappears from the list.",
    diffs: [],
  };

  const deterministic = reviewDeterministically(capture);
  const baseline = createBehaviourReport(capture, deterministic);

  const report = createBehaviourReport(capture, {
    ...deterministic,
    behaviours: deterministic.behaviours.map((behaviour) =>
      behaviour.declaredInPr
        ? {
            ...behaviour,
            testIds: [headTests[0]!.id],
            mapping: "complete" as const,
          }
        : behaviour,
    ),
  });

  const code = baseline.behaviours.find((behaviour) => behaviour.declaredInPr)!;

  const agents = report.behaviours.find(
    (behaviour) => behaviour.declaredInPr && behaviour.testEvidence.length,
  )!;

  assert.notEqual(agents.id, code.id);
  assert.equal(code.mapping, "missing");
  assert.ok(
    baseline.hardFailureReasons.includes(
      `Declared behaviour “${code.statement}” has no E2E proof. BehaviorProof counts a negative outcome as proven only when its accepted catalogue entry links the test — ${code.id}.`,
    ),
  );
  assert.ok(
    report.hardFailureReasons.includes(
      `Declared behaviour “${code.statement}” has no E2E proof. BehaviorProof counts a negative outcome as proven only when its accepted catalogue entry links the test — ${code.id} (agent: ${agents.id}).`,
    ),
  );
});

// Accepts the catalogue the first report regenerates, as the CLI writes it,
// then reports again with the same agent change. Each ID a catalogue failure
// named is now an accepted behaviour on the record, and the deterministic
// assessment finds nothing missing either.
function accepting(
  capture: CaptureArtifact,
  change: (assessment: AgentAssessment) => AgentAssessment,
) {
  const first = createBehaviourReport(
    capture,
    change(reviewDeterministically(capture)),
  );

  const gate = createBehaviourReport(capture, reviewDeterministically(capture));
  const catalogue = proposedCatalogue(first, capture, gate.behaviours);

  const accepted: CaptureArtifact = {
    ...capture,
    head: { ...capture.head, catalogue },
  };

  const next = createBehaviourReport(
    accepted,
    change(reviewDeterministically(accepted)),
  );

  const keys = new Set(catalogue.map((entry) => entry.key));
  assert.equal(keys.size, catalogue.length, "catalogue keys are unique");
  assert.deepEqual(
    catalogueAdds(
      createBehaviourReport(accepted, reviewDeterministically(accepted)),
    ),
    [],
  );

  for (const id of catalogueAdds(first))
    assert.ok(
      next.behaviours.some(
        (behaviour) => behaviour.id === id && keys.has(behaviour.key),
      ),
      `${id} was added`,
    );

  return next;
}

const ORDER = `test('refunds an order', async ({ page }) => { await page.goto('/orders/2'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Order refunded')).toBeVisible(); });`;
const ORDER_ID = facts(ORDER)[0]!.id;

test("an agent that reads a second behaviour into a catalogued test does not fail the check or move the summary", () => {
  const { report } = judged(
    adding({ catalogued: true, declared: true }),
    (assessment) => ({
      ...assessment,
      behaviours: [
        ...assessment.behaviours,
        {
          ...holding(assessment, REFUNDS_ID),
          key: "agent-refund-listed",
          then: ["the order shows the refund"],
        },
      ],
    }),
  );

  assert.equal(report.hardFailure, false);
  assert.ok(
    report.behaviours.some(
      (behaviour) => behaviour.then[0] === "the order shows the refund",
    ),
  );
});

test("an agent that calls a code-proven new test partial cannot pass the catalogue check, and accepting the regenerated catalogue clears it", () => {
  const capture = adding({ catalogued: false, declared: false });

  const partial = (assessment: AgentAssessment): AgentAssessment => ({
    ...assessment,
    behaviours: assessment.behaviours.map((behaviour) =>
      behaviour.testIds.includes(REFUNDS_ID)
        ? { ...behaviour, mapping: "partial" as const }
        : behaviour,
    ),
  });

  const { report } = judged(capture, partial);
  assert.equal(catalogueAdds(report).length, 1);
  assert.deepEqual(catalogueAdds(accepting(capture, partial)), []);
});

test("an agent that groups two new tests as one behaviour gets a failure per test, and accepting the regenerated catalogue clears both", () => {
  const added = adding({ catalogued: false, declared: false });

  const capture: CaptureArtifact = {
    ...added,
    head: { ...added.head, tests: facts(PAY, REFUND, ORDER) },
    testChanges: [
      ...added.testChanges,
      {
        path: SPEC,
        status: "added",
        testId: ORDER_ID,
        title: "refunds an order",
      },
    ],
  };

  const grouped = (assessment: AgentAssessment): AgentAssessment => ({
    ...assessment,
    behaviours: [
      ...assessment.behaviours.filter(
        (behaviour) =>
          !behaviour.testIds.includes(REFUNDS_ID) &&
          !behaviour.testIds.includes(ORDER_ID),
      ),
      {
        ...holding(assessment, REFUNDS_ID),
        key: "agent-refunds",
        given: "the user has orders",
        when: "the user refunds them",
        then: ["each order is refunded"],
        testIds: [REFUNDS_ID, ORDER_ID],
      },
    ],
  });

  const { report } = judged(capture, grouped);
  assert.equal(catalogueAdds(report).length, 2);
  assert.ok(
    report.behaviours.some(
      (behaviour) => behaviour.when === "the user refunds them",
    ),
  );
  assert.deepEqual(catalogueAdds(accepting(capture, grouped)), []);
});

test("an agent that rewords a new test keeps its wording in the regenerated catalogue, and the failure names the ID it adds", () => {
  const capture = adding({ catalogued: false, declared: false });

  const reworded = (assessment: AgentAssessment): AgentAssessment => ({
    ...assessment,
    behaviours: assessment.behaviours.map((behaviour) =>
      behaviour.testIds.includes(REFUNDS_ID)
        ? {
            ...behaviour,
            key: "agent-refund",
            when: "the user refunds the order",
          }
        : behaviour,
    ),
  });

  const { report } = judged(capture, reworded);

  const shown = report.behaviours.find(
    (behaviour) => behaviour.when === "the user refunds the order",
  )!;

  assert.deepEqual(catalogueAdds(report), [shown.id]);
  const next = accepting(capture, reworded);
  assert.deepEqual(catalogueAdds(next), []);
  assert.ok(
    next.behaviours.some(
      (behaviour) =>
        behaviour.id === shown.id &&
        behaviour.when === "the user refunds the order",
    ),
  );
});

test("two declarations of one test keep their own entries in the regenerated catalogue", () => {
  const capture: CaptureArtifact = {
    ...adding({ catalogued: false, declared: true }),
    prBody: `${DECLARED}\n- Given the user has an order, when the user refunds the payment, then the refund is issued.`,
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const added = proposedCatalogue(report, capture).filter((entry) =>
    entry.testIds.includes(REFUNDS_ID),
  );

  assert.deepEqual(
    added.map((entry) => entry.when),
    ["the user refunds it", "the user refunds the payment"],
  );
  assert.equal(new Set(added.map((entry) => entry.key)).size, 2);
});

test("an agent that gives a new test a removed base entry's identity cannot move the failure or the regenerated catalogue", () => {
  const RECEIPT_ENTRY = {
    key: "prints-a-receipt",
    feature: "Receipts",
    given: "the user has an order",
    when: "the user prints a receipt",
    then: ["the receipt prints"],
    testIds: [OLD_ID],
  };

  const RENAMED = OLD.replace("prints a receipt", "prints the receipt");
  const RENAMED_ID = facts(RENAMED)[0]!.id;

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: facts(PAY, OLD),
      catalogue: [PAYS_ENTRY, RECEIPT_ENTRY],
    },
    head: {
      ref: "HEAD",
      tests: facts(PAY, RENAMED, REFUND),
      catalogue: [PAYS_ENTRY],
    },
    testChanges: [
      {
        path: SPEC,
        status: "modified",
        testId: RENAMED_ID,
        previousTestId: OLD_ID,
        title: "prints the receipt",
        previousTitle: "prints a receipt",
      },
      {
        path: SPEC,
        status: "added",
        testId: REFUNDS_ID,
        title: "refunds a payment",
      },
    ],
    prBody: "",
    diffs: [],
  };

  const claimsReceipt = (assessment: AgentAssessment): AgentAssessment => ({
    ...assessment,
    behaviours: [
      { ...holding(assessment, REFUNDS_ID), baseTestIds: [OLD_ID] },
      ...assessment.behaviours.filter(
        (behaviour) => !behaviour.testIds.includes(REFUNDS_ID),
      ),
    ],
  });

  const { report, baseline } = judged(capture, claimsReceipt);
  assert.deepEqual(report.hardFailureReasons, baseline.hardFailureReasons);
  assert.deepEqual(catalogueAdds(accepting(capture, claimsReceipt)), []);
});

test("a declared behaviour keeps the declared wording in the regenerated catalogue when the agent rewords it", () => {
  const capture = adding({ catalogued: false, declared: true });

  const reworded = (assessment: AgentAssessment): AgentAssessment => ({
    ...assessment,
    behaviours: assessment.behaviours.map((behaviour) =>
      behaviour.testIds.includes(REFUNDS_ID)
        ? {
            ...behaviour,
            key: "agent-refund",
            when: "the user refunds the order",
            declaredInPr: false,
          }
        : behaviour,
    ),
  });

  judged(capture, reworded);

  const report = createBehaviourReport(
    capture,
    reworded(reviewDeterministically(capture)),
  );

  const gate = createBehaviourReport(capture, reviewDeterministically(capture));

  const entry = proposedCatalogue(report, capture, gate.behaviours).find(
    (candidate) => candidate.testIds.includes(REFUNDS_ID),
  );

  assert.equal(entry?.when, "the user refunds it");
  assert.deepEqual(catalogueAdds(accepting(capture, reworded)), []);
});

// Neither tests nor catalogue change: only an agent could ask for sign-off.
const UNCHANGED: CaptureArtifact = {
  schemaVersion: 1,
  base: {
    ref: "main",
    tests: facts(PAY, REFUND),
    catalogue: [PAYS_ENTRY, REFUNDS_ENTRY],
  },
  head: {
    ref: "HEAD",
    tests: facts(PAY, REFUND),
    catalogue: [PAYS_ENTRY, REFUNDS_ENTRY],
  },
  testChanges: [],
  prBody: "",
  diffs: [],
};

test("agent gaps alone never ask for sign-off; untouched partial gaps stay in JSON and are counted on Whole suite", () => {
  const AGENT_GAP = "No test covers a declined card.";

  const cases: [
    string,
    (assessment: AgentAssessment) => AgentAssessment,
    string,
  ][] = [
    [
      "a gap of its own",
      (assessment) => ({
        ...assessment,
        gaps: [
          ...assessment.gaps,
          { severity: "high", description: AGENT_GAP, source: "inferred" },
        ],
      }),
      AGENT_GAP,
    ],
    [
      "a proven behaviour called partial",
      (assessment) => ({
        ...assessment,
        behaviours: assessment.behaviours.map((behaviour) =>
          behaviour.testIds.includes(REFUNDS_ID)
            ? { ...behaviour, mapping: "partial" as const }
            : behaviour,
        ),
      }),
      "has no complete E2E proof (mapping: partial).",
    ],
    [
      "a test ID the capture does not have",
      (assessment) => ({
        ...assessment,
        behaviours: assessment.behaviours.map((behaviour) =>
          behaviour.testIds.includes(REFUNDS_ID)
            ? { ...behaviour, testIds: [...behaviour.testIds, "made-up"] }
            : behaviour,
        ),
      }),
      "references unknown head test ID(s): made-up; policy dropped them.",
    ],
  ];

  for (const [name, change, warning] of cases) {
    const { report, baseline, markdown } = judged(UNCHANGED, change);
    assert.equal(baseline.reviewRequired, false, name);
    assert.equal(report.reviewRequired, false, name);
    assert.equal(report.hardFailure, false, name);
    assert.match(markdown, /blocking: nothing needs approval/, name);

    if (name === "a proven behaviour called partial") {
      assert.ok(report.gaps.some((gap) => gap.description.includes(warning)));
      assert.match(markdown, /1 gap in tests this PR does not change/);
    } else
      assert.ok(markdown.includes(warning), `${name}: the warning renders`);
  }
});

test("an agent that calls a behaviour changed, or a test's intent ambiguous, never asks for sign-off", () => {
  const changed = judged(UNCHANGED, (assessment) => ({
    ...assessment,
    behaviours: assessment.behaviours.map((behaviour) => ({
      ...behaviour,
      change: "modified" as const,
    })),
  }));

  assert.equal(changed.report.reviewRequired, false);
  assert.ok(
    changed.report.behaviours.some(
      (behaviour) => behaviour.change === "modified",
    ),
  );

  const ambiguous = judged(UNCHANGED, (assessment) => ({
    ...assessment,
    intentReviews: [
      {
        path: SPEC,
        testId: REFUNDS_ID,
        classification: "ambiguous",
        prMatches: false,
        rationale: "The agent cannot tell what the refund test intends.",
      },
    ],
  }));

  assert.equal(ambiguous.report.reviewRequired, false);
  assert.equal(ambiguous.report.intentReviews[0]?.classification, "ambiguous");
});

test("when an agent hides a gap code finds, the PR still waits and the record says why", () => {
  const WEAK = `test('opens settings', async ({ page }) => { await page.goto('/settings'); });`;
  const tests = facts(PAY, WEAK);

  const capture: CaptureArtifact = {
    ...UNCHANGED,
    base: { ...UNCHANGED.base, tests, catalogue: [PAYS_ENTRY] },
    head: { ...UNCHANGED.head, tests, catalogue: [PAYS_ENTRY] },
  };

  const ids = tests.map((fact) => fact.id);

  const { report, baseline, markdown } = judged(capture, (assessment) => ({
    ...assessment,
    gaps: [],
    behaviours: [
      {
        ...holding(assessment, PAYS_ID),
        testIds: ids,
        baseTestIds: ids,
        mapping: "complete",
      },
    ],
  }));

  assert.equal(baseline.reviewRequired, true);
  assert.match(markdown, /blocking: waiting for approval/);

  for (const gap of baseline.gaps)
    assert.ok(
      report.gaps.some((shown) => shown.description === gap.description),
      `the record lists: ${gap.description}`,
    );
});
