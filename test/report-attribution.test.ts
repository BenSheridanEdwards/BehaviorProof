import assert from "node:assert/strict";
import { test } from "vitest";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact } from "../src/types.js";

function record(check: string, mapped = true, skip = false) {
  const path = "e2e/import.spec.ts";

  const tests = extractTestFacts(
    path,
    `import {test,expect} from '@playwright/test';
 test${skip ? ".skip" : ""}('Import contacts fails',async({page})=>{
 await page.keyboard.press('f');
 await expect(page.getByRole('listitem')).toHaveCount(1);
 await ${check};
 });`,
  );

  const fact = tests[0]!;

  const entry = {
    key: "import",
    feature: "Reports",
    given: "Reports",
    when: "I press F",
    then: ["Import contacts fails"],
    testIds: [fact.id],
  };

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    changedE2EFile: false,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests, catalogue: mapped ? [entry] : [] },
    testChanges: [
      { path, status: "added", testId: fact.id, title: fact.title },
    ],
    prBody:
      "## Behaviour changes\n\n- Given Reports, when I press F, then Import contacts fails.",
    diffs: [],
  };

  const gate = createBehaviourReport(capture, reviewDeterministically(capture));
  const before = JSON.stringify(gate);
  const text = renderReport(gate, { attribution: { capture, gate } });
  assert.equal(JSON.stringify(gate), before);

  return { capture, text, count: gate.declarationProof?.proven };
}

const link =
  "expect(page.getByRole('link',{name:'Import contacts'})).toBeVisible()";

const status = (word: string) =>
  `expect(page.getByRole('status',{name:'Import contacts'})).toHaveText('${word}')`;

test("a mapped link leaves the declared failure unconfirmed", () => {
  const { text, count } = record(link);
  assert.equal(count, 1);
  assert.match(text, /Policy accepts 1 of 1.*unconfirmed/);
  assert.match(
    text,
    /Catalogue wording:.*Import contacts fails.*Outcome unconfirmed/,
  );
  assert.match(text, /Test checks:.*"Import contacts" link is visible/);
  assert.doesNotMatch(
    text,
    /E2E tests prove 1|new behaviour[s]? proven by E2E/i,
  );
});

test("the mapped failure needs the right status", () => {
  assert.match(record(status("Failed")).text, /Matching assertion found/);
  assert.match(record(status("Successful")).text, /Outcome unconfirmed/);
});

test("a skipped status check earns no credit", () => {
  const { text, count } = record(status("Failed"), true, true);
  assert.equal(count, 0);
  assert.match(text, /No eligible test/);
  assert.doesNotMatch(text, /Matching assertion found/);
});

test("a title alone gives no inferred proof", () => {
  const { text, count } = record(link, false);
  assert.equal(count, 0);
  assert.doesNotMatch(text, /Catalogue wording|Policy accepts/);
});

test("a related heading is not evidence of a confirmed checkout", () => {
  const path = "e2e/checkout.spec.ts";

  const tests = extractTestFacts(
    path,
    `
    test('a guest pays and the confirmation appears', async ({ page }) => {
      await page.getByRole('button',{name:'Pay'}).click();
      await expect(page.getByRole('heading',{name:'Thank you'})).toBeVisible();
    });`,
  );

  const fact = tests[0]!;

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    changedE2EFile: false,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests },
    testChanges: [
      { path, status: "added", testId: fact.id, title: fact.title },
    ],
    prBody:
      "## Behaviour changes\n\n- Given a guest at checkout, when the guest pays, then the confirmation appears.",
    diffs: [],
  };

  const gate = createBehaviourReport(capture, reviewDeterministically(capture));
  const text = renderReport(gate, { attribution: { capture, gate } });
  assert.match(text, /Related test:.*Outcome unconfirmed/);
  assert.match(text, /Test checks:.*Thank you/);
  assert.doesNotMatch(text, /E2E tests prove 1/);
});

test("a shared test does not turn PR declaration order into a wording change", () => {
  const { capture } = record(link);

  const base = record(link.replace("Import contacts", "Export invoices"))
    .capture.head;

  const entry = capture.head.catalogue![0]!;

  const catalogue = [
    entry,
    { ...entry, key: "appearance", then: ["Import contacts appears"] },
  ];

  capture.head.catalogue = catalogue;
  capture.base = { ...base, ref: "main", catalogue };
  const change = capture.testChanges[0]!;
  change.status = "modified";
  change.previousTestId = base.tests[0]!.id;
  change.previousTitle = base.tests[0]!.title;

  for (const order of [catalogue, [...catalogue].reverse()]) {
    capture.prBody =
      "## Behaviour changes\n\n" +
      order
        .map((c) => "- Given Reports, when I press F, then " + c.then[0] + ".")
        .join("\n");

    const gate = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    for (const text of [
      renderReport(gate),
      renderReport(gate, { attribution: { gate, capture } }),
    ]) {
      assert.match(text, /Multiple declarations share this test/);
      assert.match(text, /Export invoices/);
      assert.match(text, /Import contacts/);
      assert.doesNotMatch(text, /\*\*(Was|Now):\*\*|wording unchanged/);
    }
  }
});
