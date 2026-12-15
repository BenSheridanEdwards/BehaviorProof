import assert from "node:assert/strict";
import { test } from "vitest";
import { extractTestFacts } from "../src/extract.js";
import { overlap } from "../src/outcome-polarity.js";

const link = "page.getByRole('link', {name:'Import contacts'})";
const wait = `await ${link}.waitFor();`;
const press = "await page.keyboard.press('f');";
const count = "await expect(page.getByRole('listitem')).toHaveCount(1);";
const visible = `await expect(${link}).toBeVisible();`;

function read(body: string) {
  const [fact] = extractTestFacts(
    "e2e/reports.spec.ts",
    `
    import {test,expect} from '@playwright/test';
    test('Import contacts is visible after filtering reports', async ({page})=>{
      await page.goto('/reports');
      ${body}
    });`,
  );

  assert.ok(fact);

  return fact;
}

const claim = {
  given: "Reports",
  when: "filtering reports",
  then: ["Import contacts is visible"],
};

test("a setup wait and a row count cannot prove the named result", () => {
  const fact = read(wait + press + count);
  assert.deepEqual(fact.assertions, ["toHaveCount"]);
  assert.deepEqual(fact.expectations, ["the listitem has 1 item"]);
  assert.equal(overlap(claim, fact), 0);
  assert.deepEqual(read(wait + press).assertions, []);
});

test("a matching title cannot turn an unrelated outcome into visibility", () => {
  assert.equal(overlap(claim, read(press + count)), 0);
  assert.equal(
    overlap(
      claim,
      read(press + visible.replace("Import contacts", "Export invoices")),
    ),
    0,
  );
});

test("retain genuine post-action outcomes even if setup waited on the same link", () => {
  for (const check of [wait, visible]) {
    const fact = read(wait + press + count + check);
    assert.deepEqual(fact.assertions, ["toHaveCount", "toBeVisible"]);
    assert.deepEqual(fact.expectations, [
      "the listitem has 1 item",
      'the "Import contacts" link is visible',
    ]);
    assert.ok(overlap(claim, fact) > 0.55);
  }
});
