import assert from "node:assert/strict";
import { test } from "vitest";

import { MAX_TEXT, parseCaptureArtifact } from "../src/artifact.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { readFeature } from "../src/gherkin.js";
import { createBehaviourReport } from "../src/policy.js";
import { proposedCatalogue } from "../src/proposed-catalogue.js";
import { renderReport } from "../src/report.js";
import type {
  CaptureArtifact,
  CatalogueEntry,
  TestFact,
} from "../src/types.js";

function scenario(path: string, tag: string, title = "Pays by card"): TestFact {
  return readFeature(
    path,
    `@http
Feature: Payments
  ${tag}
  Scenario: ${title}
    Given an order exists
    When the customer pays
    Then the payment completes
`,
  ).facts[0]!;
}

function capture(
  head: TestFact[],
  base: TestFact[] = [],
  catalogue: CatalogueEntry[] = [],
): CaptureArtifact {
  return {
    schemaVersion: 1,
    base: { ref: "main", tests: base, catalogue },
    head: { ref: "HEAD", tests: head, catalogue },
    testChanges: head.flatMap((fact) =>
      base.some((old) => old.id === fact.id)
        ? []
        : [
            {
              path: fact.path,
              status: "added" as const,
              testId: fact.id,
              title: fact.title,
            },
          ],
    ),
    prBody: "",
    diffs: [],
  };
}

function judged(input: CaptureArtifact) {
  const report = createBehaviourReport(input, reviewDeterministically(input), {
    readable: true,
    rows: input.head.tests.map((fact) => ({
      testId: fact.id,
      outcome: "passed" as const,
    })),
  });

  return {
    report,
    catalogue: proposedCatalogue(report, input),
    record: renderReport(report),
  };
}

const A = scenario("features/card.feature", "");

const ENTRY: CatalogueEntry = {
  key: "pays-by-card",
  feature: "Payments",
  given: "an order exists",
  when: "the customer pays",
  then: ["the payment completes"],
  testIds: [A.id],
};

test("a tag joins a scenario to an accepted key's entry", () => {
  const b = scenario("features/second-card.feature", "@key:pays-by-card");
  const { report, catalogue, record } = judged(capture([A, b], [A], [ENTRY]));
  assert.equal(report.behaviours.length, 1);
  assert.equal(report.behaviours[0]?.key, "pays-by-card");
  assert.deepEqual(
    report.behaviours[0]?.testEvidence.map((fact) => fact.id),
    [A.id, b.id],
  );
  assert.ok(
    report.hardFailureReasons.every(
      (reason) => !reason.includes("duplicate behaviour key"),
    ),
  );
  assert.deepEqual(catalogue[0]?.testIds, [A.id, b.id]);
  assert.ok(record.includes(b.title));
});

test("an accepted entry keeps its key and the record says the tag disagrees", () => {
  const a = scenario(A.path, "@key:card-payment");
  const { report, record } = judged(capture([a], [a], [ENTRY]));
  assert.equal(report.behaviours[0]?.key, "pays-by-card");
  const note = `Scenario "${a.title}" (${a.path}:${a.line}) is tagged @key:card-payment, but the accepted entry pays-by-card holds it, so it keeps the key pays-by-card. Rename a key through the accept step.`;
  assert.ok(
    report.gaps.some(
      (gap) =>
        gap.description === note &&
        gap.behaviourKey === ENTRY.key &&
        gap.source === "capture" &&
        gap.severity === "low",
    ),
  );
  assert.ok(record.includes(note));
  assert.equal(report.reviewRequired, false);
});

test("a bad or second tag counts as no tag and the record says so", () => {
  const facts = [
    scenario("features/bad.feature", "@key:pays!card"),
    scenario("features/two.feature", "@key:a @key:b"),
  ];

  const { report, record } = judged(capture(facts));
  assert.equal(report.behaviours.length, 2);

  for (const behaviour of report.behaviours)
    assert.match(behaviour.key, /^bp-[0-9a-f]{8}$/);

  for (const fact of facts) {
    const note = `Scenario "${fact.title}" (${fact.path}:${fact.line}) ${fact.keyTagIgnored}.`;
    assert.ok(
      report.gaps.some(
        (gap) => gap.description === note && gap.source === "capture",
      ),
    );
    assert.ok(record.includes(note));
  }
});

const REFUNDS = [
  scenario("features/refund.feature", "@key:refunds", "Refunds a card"),
  scenario(
    "features/refund-again.feature",
    "@key:refunds",
    "Refunds another card",
  ),
];

test("two scenarios that share a tag are one entry with two test IDs", () => {
  const { report, catalogue, record } = judged(capture(REFUNDS));
  assert.equal(report.behaviours.length, 1);
  assert.equal(report.behaviours[0]?.key, "refunds");
  assert.equal(catalogue.length, 1);
  assert.equal(catalogue[0]?.key, "refunds");
  assert.deepEqual(
    catalogue[0]?.testIds,
    REFUNDS.map((fact) => fact.id),
  );

  for (const fact of REFUNDS) assert.ok(record.includes(fact.title));
});

test("accepting a shared tag entry round trips without a hard failure or sign-off", () => {
  const accepted = judged(capture(REFUNDS)).catalogue;
  const { report, catalogue } = judged(capture(REFUNDS, REFUNDS, accepted));
  assert.equal(report.hardFailure, false);
  assert.equal(report.behaviours.length, 1);
  assert.equal(report.behaviours[0]?.key, "refunds");
  assert.equal(report.reviewRequired, false);
  assert.deepEqual(catalogue, accepted);
});

test("Pays by card proposes pays-by-card and the record offers its tag", () => {
  const input = capture([A]);
  const { report, record } = judged(input);
  assert.equal(report.behaviours[0]?.key, "pays-by-card");
  const offer = `Scenario "${A.title}" (${A.path}:${A.line}) proposes the key pays-by-card. Tag it @key:pays-by-card to keep that key if its title changes.`;
  assert.ok(
    report.gaps.some(
      (gap) =>
        gap.description === offer &&
        gap.behaviourKey === "pays-by-card" &&
        gap.source === "capture" &&
        gap.severity === "low",
    ),
  );
  assert.ok(record.includes(offer));
  const withoutProposal = { ...A };
  delete withoutProposal.proposedKey;
  assert.equal(
    report.reviewRequired,
    judged(capture([withoutProposal])).report.reviewRequired,
  );
  const unchanged = judged(capture([A], [A]));
  assert.ok(!unchanged.report.gaps.some((gap) => gap.description === offer));
  assert.ok(!unchanged.record.includes(offer));
  assert.equal(
    unchanged.report.reviewRequired,
    judged(capture([withoutProposal], [withoutProposal])).report.reviewRequired,
  );
  input.testChanges[0]!.status = "modified";
  assert.ok(judged(input).record.includes(offer));
});

test("a clash or an empty title proposal keeps the statement key", () => {
  const duplicate = readFeature(
    "features/duplicates.feature",
    `Feature: Payments
  Scenario: Pays by card
    When the customer pays
    Then payment completes
  Rule: Refunds
    Scenario: Pays by card
      When the customer pays again
      Then payment is refused
`,
  ).facts;

  const catalogue = capture([A], [], [{ ...ENTRY, testIds: [] }]);
  const spec = capture([A]);
  spec.head.specs = [
    { ...ENTRY, path: ".behaviorproof/specs/payments.md", line: 1 },
  ];

  const tagged = capture([
    A,
    scenario("features/tagged.feature", "@key:pays-by-card"),
  ]);

  for (const input of [
    capture(duplicate),
    catalogue,
    spec,
    tagged,
    capture([scenario(A.path, "", "!!!")]),
  ]) {
    const { report } = judged(input);

    const evidenced = report.behaviours.filter(
      (behaviour) => behaviour.testEvidence.length > 0,
    );

    assert.equal(evidenced.length, input.head.tests.length);
    assert.ok(
      evidenced.every((behaviour) => behaviour.testEvidence.length === 1),
    );

    for (const behaviour of report.behaviours) {
      if (!behaviour.testEvidence.length) continue;

      if (behaviour.testEvidence.some((fact) => fact.keyTag))
        assert.equal(behaviour.key, "pays-by-card");
      else assert.match(behaviour.key, /^bp-[0-9a-f]{8}$/);
    }

    assert.ok(
      !report.gaps.some((gap) => gap.description.includes("proposes the key")),
    );
  }
});

test("a claimed base key is not a title proposal offer", () => {
  const input = capture([A], [A]);
  input.base.catalogue = [ENTRY];
  input.testChanges = [
    { path: A.path, status: "modified", testId: A.id, title: A.title },
  ];
  const { report, record } = judged(input);
  assert.equal(report.behaviours[0]?.key, ENTRY.key);
  assert.ok(
    !report.gaps.some((gap) => gap.description.includes("proposes the key")),
  );
  assert.ok(!record.includes("proposes the key"));
});

test("accepted wording wins over proposed wording, which wins over derived and agent wording", () => {
  const b = scenario("features/new.feature", "@key:new-payment");
  const accepted = { ...ENTRY, given: "an accepted order" };
  const input = capture([A, b], [], [accepted]);
  const { report, catalogue, record } = judged(input);
  assert.equal(report.behaviours[0]!.given, accepted.given);
  assert.equal(report.behaviours[1]!.when, "the customer pays");
  assert.equal(
    catalogue.find((entry) => entry.key === "new-payment")!.when,
    "the customer pays",
  );
  assert.ok(record.includes("the customer pays"));
  const assessment = reviewDeterministically(input);
  assessment.behaviours[1]!.when = "an agent describes payment";
  assert.equal(
    createBehaviourReport(input, assessment).behaviours[1]!.when,
    "the customer pays",
  );
  const group = judged(capture(REFUNDS));
  assert.equal(group.report.behaviours[0]!.when, "the customer pays");
});

test("a PR declaration proven by a scenario keeps its own words", () => {
  const input = capture(
    [A],
    [A],
    [{ ...ENTRY, given: "a customer with an order" }],
  );

  input.prBody =
    "## Behaviour changes\n\n- Given a customer with an order, when the customer pays, then the payment completes.";
  const { report } = judged(input);
  assert.equal(report.hardFailure, false);
  input.head.catalogue = [];
  input.base.catalogue = [];
  const unaccepted = judged(input).report;
  assert.equal(unaccepted.behaviours[0]!.given, "a customer with an order");
  assert.ok(
    !unaccepted.hardFailureReasons.some((reason) =>
      reason.startsWith("Declared behaviour"),
    ),
  );
  assert.equal(report.behaviours[0]!.declaredInPr, true);
  assert.equal(
    report.behaviours[0]!.statement,
    "Given a customer with an order, when the customer pays, then the payment completes.",
  );
});

test("a spec entry with different wording is noted with no winner", () => {
  const input = capture(REFUNDS, REFUNDS);

  const spec = {
    ...ENTRY,
    key: "refunds",
    given: "a spec order",
    path: "spec/payments.md",
    line: 3,
  };

  input.head.specs = [spec];
  const { report, record } = judged(input);
  const fact = REFUNDS[0]!;
  const note = `Spec entry refunds (${spec.path}:${spec.line}) and scenario "${fact.title}" (${fact.path}:${fact.line}) word this behaviour differently. Neither wins until one is accepted.`;
  assert.ok(
    report.gaps.some(
      (gap) =>
        gap.description === note &&
        gap.severity === "low" &&
        gap.source === "capture",
    ),
  );
  assert.ok(record.includes(note));
  assert.equal(report.behaviours[0]!.given, "an order exists");
  assert.equal(
    report.reviewRequired,
    judged(capture(REFUNDS, REFUNDS)).report.reviewRequired,
  );
  const without = capture([]);
  without.head.specs = [spec];
  assert.deepEqual(
    report.spec?.proposals,
    judged(without).report.spec?.proposals,
  );
});

test("capture artifacts keep bounded, strict proposed wording", () => {
  const input = capture([A]);
  assert.deepEqual(
    parseCaptureArtifact(input).head.tests[0]!.wording,
    A.wording,
  );

  for (const wording of [
    { ...A.wording, extra: "unknown" },
    { ...A.wording, given: "" },
    { ...A.wording, feature: "x".repeat(MAX_TEXT + 1) },
    { ...A.wording, when: "" },
    { ...A.wording, then: [] },
    { ...A.wording, then: [""] },
    { ...A.wording, then: Array.from({ length: 101 }, () => "an outcome") },
  ])
    assert.throws(
      () =>
        parseCaptureArtifact({
          ...input,
          head: { ...input.head, tests: [{ ...A, wording }] },
        }),
      /capture artifact/i,
    );
});
