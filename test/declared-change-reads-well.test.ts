// A declared change that its test proves is the best pull request there is,
// and its record reads that way: no doubled full stop after a quoted text, no
// sentence that only repeats the lines above it, and no warning sign over a
// section in which every change was declared.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "vitest";

import { statement } from "../src/english.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type {
  BehaviourReport,
  CaptureArtifact,
  ChangeRecord,
  ContractDelta,
  TestFact,
} from "../src/types.js";

// The changed test as capture reads it: it acts and checks, so it proves by
// the static rule, as the README example's test does.
const PAYS: TestFact = extractTestFacts(
  "e2e/checkout.spec.ts",
  `import { test, expect } from "@playwright/test";
test("a guest pays", async ({ page }) => {
  await page.getByRole("button", { name: "Pay" }).click();
  await expect(page.getByRole("status")).toHaveText("Payment complete. Thank you.");
});`,
)[0]!;

// The same test when it needs results, as a Cucumber scenario does.
const NEEDS_RESULTS: TestFact = { ...PAYS, needsResults: true };

function contract(
  expectations: ContractDelta["expectations"],
  overrides: Partial<ContractDelta> = {},
): ContractDelta {
  return {
    verdict: "changed",
    titleChanged: false,
    previousTitle: "a guest pays",
    title: "a guest pays",
    steps: { added: [], removed: [] },
    expectations,
    assertions: { added: [], removed: [] },
    breaksContract: true,
    summary: "",
    ...overrides,
  };
}

const BOTH = {
  removed: ['the status shows "Payment complete"'],
  added: ['the status shows "Payment complete. Thank you."'],
};

function changed(
  title: string,
  declared: boolean,
  delta: ContractDelta = contract(BOTH),
): ChangeRecord {
  return {
    path: "e2e/checkout.spec.ts",
    line: 3,
    status: "modified",
    kind: "test",
    title,
    was: {
      statement: `Given ${title}, then the status shows "Payment complete".`,
      source: "catalogue",
    },
    now: {
      statement: `Given ${title}, then the status shows "Payment complete. Thank you."`,
      source: "assessment",
    },
    declared,
    ...(declared ? {} : { intent: "undeclared-change" as const }),
    contract: delta,
    facts: PAYS,
  };
}

function record(
  records: ChangeRecord[],
  overrides: Partial<BehaviourReport> = {},
): string {
  return renderReport({
    schemaVersion: 1,
    reviewRequired: true,
    hardFailure: false,
    hardFailureReasons: [],
    summary: {
      behaviours: 0,
      complete: 0,
      partial: 0,
      missing: 0,
      changedTests: records.length,
      behaviourOrientation: 100,
      testReadability: 100,
      mappingCompleteness: 100,
    },
    behaviours: [],
    gaps: [],
    testChanges: records.map((change, index) => ({
      path: change.path,
      status: change.status,
      testId: `t-${index}`,
      title: change.title,
    })),
    changeRecords: records,
    intentReviews: [],
    unparsed: [],
    ...overrides,
  });
}

const headingOf = (markdown: string) =>
  /^### (.+) Behaviour intent changes — \d+$/m.exec(markdown)?.[1];

// --- No doubled full stop ---

test("a sentence that ends in a quoted text ending in a stop gets no second full stop", () => {
  assert.equal(
    statement("the user starts", "a guest pays", [
      'the status shows "Payment complete. Thank you for your order."',
    ]),
    'Given the user starts, when a guest pays, then the status shows "Payment complete. Thank you for your order."',
  );

  for (const end of ["!", "?", "."])
    for (const [open, close] of [
      ['"', '"'],
      ["“", "”"],
      ["'", "'"],
      ["‘", "’"],
    ])
      assert.ok(
        statement("a", "b", [`it shows ${open}Done${end}${close}`]).endsWith(
          `Done${end}${close}`,
        ),
        `${open}Done${end}${close}`,
      );

  // The last outcome decides: an earlier one never stops the full stop.
  assert.equal(
    statement("a", "b", ['it shows "Saved."', 'the list shows "Two"']),
    'Given a, when b, then it shows "Saved." and the list shows "Two".',
  );
});

test("every other sentence still ends in one full stop", () => {
  assert.equal(
    statement("a", "b", ['the status shows "Payment complete"']),
    'Given a, when b, then the status shows "Payment complete".',
  );
  assert.equal(
    statement("a", "b", ["the heading is visible"]),
    "Given a, when b, then the heading is visible.",
  );
  // A stop outside a closing quote is not the quote's own.
  assert.equal(
    statement("a", "b", ['it shows "v1".x"']),
    'Given a, when b, then it shows "v1".x".',
  );
});

test("a behaviour's id does not move when its sentence loses the doubled stop", () => {
  const tests = extractTestFacts(
    "e2e/checkout.spec.ts",
    `import { test, expect } from "@playwright/test";
test("a guest pays", async ({ page }) => {
  await page.getByRole("button", { name: "Pay" }).click();
  await expect(page.getByRole("status")).toHaveText("Done.");
});`,
  );

  const catalogue = [
    {
      key: "pays",
      feature: "Checkout",
      given: "a guest at checkout",
      when: "the guest pays",
      then: ['the status shows "Done."'],
      testIds: [tests[0]!.id],
    },
  ];

  const artifact: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests, catalogue },
    head: { ref: "HEAD", tests, catalogue },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  const [behaviour] = createBehaviourReport(artifact, {
    behaviours: [],
    intentReviews: [],
    gaps: [],
  }).behaviours;

  const sentence =
    'Given a guest at checkout, when the guest pays, then the status shows "Done."';

  assert.equal(behaviour?.statement, sentence);
  // The id 0.9.0 gave it, from the sentence with its old second stop.
  assert.equal(
    behaviour?.id,
    `BP-${createHash("sha256").update(`pays\0${sentence}.`).digest("hex").slice(0, 8).toUpperCase()}`,
  );
});

// --- No line that says nothing ---

test("a declared change shown line by line has no sentence that repeats the lines", () => {
  const markdown = record([changed("a guest pays", true)]);

  assert.match(markdown, /− no longer proves: the status shows/);
  assert.match(markdown, /\+ now proves: the status shows/);
  assert.doesNotMatch(markdown, /proves something different/);
});

test("the proves-something-different sentence stays where it is the only line or adds words", () => {
  // Only the added outcome can be put into words.
  const oneSide = record([
    changed("a guest pays", true, contract({ removed: [], added: BOTH.added })),
  ]);

  assert.match(oneSide, /^ {2}- The test now proves something different\.$/m);

  // Neither side can be put into words.
  const neither = record([
    changed("a guest pays", true, contract({ removed: [], added: [] })),
  ]);

  assert.match(neither, /^ {2}- The test now proves something different\.$/m);

  // An undeclared change: the sentence says the pull request does not say so.
  const undeclared = record([changed("a guest pays", false)]);

  assert.match(
    undeclared,
    /^ {2}- The test proves something different under the same title, and the pull request does not say so\.$/m,
  );

  // A new title: the sentence names the old one.
  const retitled = record([
    changed(
      "a guest pays",
      true,
      contract(BOTH, { titleChanged: true, previousTitle: "a guest buys" }),
    ),
  ]);

  assert.match(
    retitled,
    /^ {2}- The test now proves something different under a new title \(was "a guest buys"\)\.$/m,
  );
});

// --- The warning sign only when there is something to warn about ---

test("a section in which every change was declared has no warning sign", () => {
  const markdown = record([
    changed("a guest pays", true),
    changed("a guest pays twice", true),
  ]);

  assert.equal(headingOf(markdown), "🔁");
  assert.match(markdown, /^### 🔁 Behaviour intent changes — 2$/m);
});

test("one undeclared change keeps the warning sign over the whole section", () => {
  const markdown = record([
    changed("a guest pays", true),
    changed("a guest pays twice", false),
  ]);

  assert.equal(headingOf(markdown), "⚠️");
  assert.match(markdown, /^### ⚠️ Behaviour intent changes — 2$/m);
});

test("with no description, or one that could not be read, the warning sign stays", () => {
  const states: NonNullable<BehaviourReport["declarationProof"]>[] = [
    { declared: 0, proven: 0, noDescription: true },
    { descriptionUnread: true },
  ];

  for (const declarationProof of states) {
    const markdown = record([changed("a guest pays", false)], {
      declarationProof,
    });

    assert.equal(headingOf(markdown), "⚠️", JSON.stringify(declarationProof));
  }
});

// --- The good-news sign needs proof as well as a declaration ---

test("a declared change whose test still does not run keeps the warning sign", () => {
  const markdown = record([
    {
      ...changed("a guest pays", true),
      skipped: "test.skip",
      facts: { ...PAYS, skipped: "test.skip" },
      contract: contract(BOTH, { notRunning: true }),
    },
  ]);

  assert.match(markdown, /still does not run/);
  assert.equal(headingOf(markdown), "⚠️");
});

test("a declared change whose test may not run keeps the warning sign", () => {
  const markdown = record([
    {
      ...changed("a guest pays", true),
      skipUnknown: "a skip condition capture cannot read",
      facts: { ...PAYS, skipUnknown: "a skip condition capture cannot read" },
      contract: contract(BOTH, { notRunning: true, mayNotRun: true }),
    },
  ]);

  assert.match(markdown, /may not run/);
  assert.equal(headingOf(markdown), "⚠️");
});

test("a declared change whose results say it did not run keeps the warning sign", () => {
  const markdown = record([
    {
      ...changed("a guest pays", true),
      results: "did-not-run",
      facts: NEEDS_RESULTS,
      contract: contract(BOTH, { didNotRun: true }),
    },
  ]);

  assert.match(markdown, /did not run/);
  assert.equal(headingOf(markdown), "⚠️");
});

// A change is marked declared only after the description was read, so no
// capture reaches this; the heading's own rule still says it.
test("a declared change beside a description that was not read keeps the warning sign", () => {
  const markdown = record([changed("a guest pays", true)], {
    declarationProof: { descriptionUnread: true },
  });

  assert.equal(headingOf(markdown), "⚠️");
});

test("one declared change that does not run keeps the warning sign over proven ones", () => {
  const markdown = record([
    changed("a guest pays", true),
    {
      ...changed("a guest pays twice", true),
      skipped: "test.fixme",
      facts: { ...PAYS, skipped: "test.fixme" },
    },
  ]);

  assert.equal(headingOf(markdown), "⚠️");
});

test("a declared change whose outcome cannot be compared keeps the warning sign", () => {
  const markdown = record([
    changed(
      "a guest pays",
      true,
      contract({ removed: [], added: [] }, { outcomesUnreadable: true }),
    ),
  ]);

  assert.match(
    markdown,
    /Neither version asserts an outcome capture can read, so the outcome cannot be compared\./,
  );
  assert.equal(headingOf(markdown), "⚠️");
});

// --- The good-news sign needs the test to prove the change ---

for (const results of ["failed", "timed-out", "no-results"] as const)
  test(`a declared change whose results say ${results} keeps the warning sign`, () => {
    const markdown = record([
      { ...changed("a guest pays", true), results, facts: NEEDS_RESULTS },
    ]);

    assert.equal(headingOf(markdown), "⚠️");
  });

test("a declared change with no comparison keeps the warning sign", () => {
  // The base version could not be read, so there is nothing to compare.
  const entry: ChangeRecord = changed("a guest pays", true);
  delete entry.contract;
  delete entry.was;

  const markdown = record([entry]);

  assert.match(markdown, /the base version of this test could not be read/);

  assert.equal(headingOf(markdown), "⚠️");
});

test("a declared change whose results passed carries the good-news sign", () => {
  const markdown = record([
    {
      ...changed("a guest pays", true),
      results: "passed",
      facts: NEEDS_RESULTS,
    },
  ]);

  assert.equal(headingOf(markdown), "🔁");
});
