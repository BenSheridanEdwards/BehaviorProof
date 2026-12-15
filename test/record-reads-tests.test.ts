// BehaviorProof reads the tests; it does not run them. A browser test proves
// by what its code does, so a record that claims proof from one says so right
// under its opening line: a red test run still needs fixing (#724, step 1).
// Every report here comes from real policy over facts read from real test
// source; nothing is hand-built.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { readFeature } from "../src/gherkin.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { ResultOutcome } from "../src/results.js";
import type { CaptureArtifact, TestFact } from "../src/types.js";

const READ_NOT_RUN =
  "_Proof is read from the test code. BehaviorProof did not run the tests: check that your own test run passes._";

const SPEC = "e2e/checkout.spec.ts";
const FEATURE = "features/refund.feature";

const pays = (message: string): TestFact =>
  extractTestFacts(
    SPEC,
    `import { test, expect } from "@playwright/test";
test("a guest pays and sees the payment confirmed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Pay" }).click();
  await expect(page.getByRole("status")).toHaveText("${message}");
});
`,
  )[0]!;

const BEFORE = pays("Payment complete");
const AFTER = pays("Payment complete. Thank you for your order.");

const PAID =
  "Given the user starts at checkout, when a guest pays, then the status shows the payment complete and thanks the guest.";

// A Cucumber scenario: its proof needs a result from the run.
const REFUNDS: TestFact = readFeature(
  FEATURE,
  `Feature: Refunds
  Scenario: A guest asks for a refund
    Given a settled payment
    When the guest asks for a refund
    Then a RefundIssued event is emitted
`,
).facts[0]!;

const REFUNDED =
  "Given a settled payment, when the guest asks for a refund, then a RefundIssued event is emitted.";

const PAYS_ENTRY = {
  key: "guest-pays",
  feature: "Checkout",
  given: "the user starts at checkout",
  when: "a guest pays",
  then: ["the status shows the payment complete"],
  testIds: [BEFORE.id],
};

type Change = "changed" | "added-refund" | "none";

// The capture of one pull request: the checkout test changed (or not), and
// the refund scenario added (or not), with the given description.
function capture(body: string, ...changes: Change[]): CaptureArtifact {
  const changed = changes.includes("changed");
  const refund = changes.includes("added-refund");

  return {
    schemaVersion: 1,
    changedE2EFile: changed || refund,
    base: { ref: "main", tests: [BEFORE], catalogue: [PAYS_ENTRY] },
    head: {
      ref: "HEAD",
      tests: [changed ? AFTER : BEFORE, ...(refund ? [REFUNDS] : [])],
      catalogue: [PAYS_ENTRY],
    },
    testChanges: [
      ...(changed
        ? [
            {
              path: SPEC,
              status: "modified" as const,
              testId: AFTER.id,
              title: AFTER.title,
            },
          ]
        : []),
      ...(refund
        ? [
            {
              path: FEATURE,
              status: "added" as const,
              testId: REFUNDS.id,
              title: REFUNDS.title,
            },
          ]
        : []),
    ],
    prBody: `## Behaviour changes\n\n${body}`,
    diffs: [],
  };
}

function record(
  input: CaptureArtifact,
  rows: { testId: string; outcome: ResultOutcome }[] = [],
): string {
  return renderReport(
    createBehaviourReport(
      input,
      reviewDeterministically(input),
      rows.length ? { readable: true, rows } : undefined,
    ),
  );
}

// A one-line record has no bold opening line.
const opening = (markdown: string) =>
  markdown.split("\n").find((line) => line.startsWith("**")) ?? "";

// The line is its own paragraph, right under the opening line.
function assertLineUnderOpening(markdown: string): void {
  assert.ok(
    markdown.includes(`${opening(markdown)}\n\n${READ_NOT_RUN}\n`),
    markdown,
  );
  assert.equal(markdown.split(READ_NOT_RUN).length, 2, "said once");
}

test("a declared change a browser test proves says the proof is read from the test code, right under the opening line", () => {
  const markdown = record(capture(`- ${PAID}`, "changed"));
  assert.equal(
    opening(markdown),
    "**Behaviour changed: E2E tests prove 1 of 1 declared behaviour.** · advisory",
  );
  assertLineUnderOpening(markdown);
});

test("reading alone cannot tell a failing browser test from a passing one, so a failed run gives the same record and the same line", () => {
  const input = capture(`- ${PAID}`, "changed");
  const passing = record(input);

  for (const outcome of ["failed", "passed"] as const)
    assert.equal(record(input, [{ testId: AFTER.id, outcome }]), passing);

  assertLineUnderOpening(passing);
});

test("an undeclared change that reads as Behaviour changed carries the line", () => {
  const markdown = record(capture("None", "changed"));
  assert.match(opening(markdown), /^\*\*Behaviour changed/);
  assertLineUnderOpening(markdown);
});

test("a record that proves 0 of 1 declared behaviours claims no proof and has no line", () => {
  const markdown = record(capture(`- ${REFUNDED}`));
  assert.match(
    opening(markdown),
    /^\*\*Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour/,
  );
  assert.ok(!markdown.includes(READ_NOT_RUN));
});

test("a Cucumber scenario whose passed result the record read, with nothing else claimed, has no line", () => {
  const markdown = record(capture(`- ${REFUNDED}`, "added-refund"), [
    { testId: REFUNDS.id, outcome: "passed" },
  ]);

  assert.match(opening(markdown), /prove 1 of 1/);
  assert.ok(!markdown.includes(READ_NOT_RUN));
});

test("a passed Cucumber scenario beside a browser test's proof still carries the line", () => {
  const markdown = record(
    capture(`- ${PAID}\n- ${REFUNDED}`, "changed", "added-refund"),
    [{ testId: REFUNDS.id, outcome: "passed" }],
  );

  assert.match(opening(markdown), /prove 2 of 2/);
  assertLineUnderOpening(markdown);
});

test("a record that claims no proof has no line", () => {
  for (const markdown of [
    record(capture("None")),
    record(capture(`- ${REFUNDED}`, "added-refund")),
  ]) {
    assert.doesNotMatch(
      opening(markdown),
      /^\*\*Behaviour changed|prove [1-9]/,
    );
    assert.ok(!markdown.includes(READ_NOT_RUN));
  }
});

test("the architecture and the agent guide say what the line means", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");
  assert.ok(architecture.includes(READ_NOT_RUN));
  const guide = readFileSync("src/agent-kit/skills.ts", "utf8");
  assert.match(guide, /Proof is read from the test code/);
});
