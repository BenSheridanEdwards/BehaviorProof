import assert from "node:assert/strict";
import { test } from "vitest";
import { extractTestFacts } from "../src/extract.js";
import { overlap } from "../src/outcome-polarity.js";

const visible =
  "await expect(page.getByRole('link',{name:'Import contacts'})).toBeVisible();";

const count = "await expect(page.getByRole('listitem')).toHaveCount(1);";

function score(then: string, assertion: string) {
  const [fact] = extractTestFacts(
    "e2e/filter.spec.ts",
    `
    import {test,expect} from '@playwright/test';
    test.describe('Reports', () => test('F shows the failed export', async ({page})=>{
      await page.getByRole('link',{name:'Import contacts'}).waitFor();
      await page.keyboard.press('f');
      ${assertion}
    }));`,
  );

  assert.ok(fact);

  return overlap(
    { given: "Reports", when: "F shows the failed export", then: [then] },
    fact,
  );
}

for (const claim of [
  "Import contacts appears",
  "Import contacts is visible",
  "Import contacts is shown",
  "Import contacts is displayed",
  "the user sees Import contacts",
  "Import contacts becomes visible",
]) {
  test(`requires assertion evidence for ${claim}`, () => {
    for (const assertion of [
      count,
      visible.replace("Import contacts", "Export invoices"),
      visible.replace("Import contacts", "Import invoices"),
      visible.replace("toBeVisible", "toBeHidden"),
      visible.replace("toBeVisible()", "toHaveCount(1)"),
    ])
      assert.equal(score(claim, assertion), 0, assertion);
    assert.ok(score(claim, count + visible) >= 0.55);
  });
}

test("shared context alone cannot prove a new result", () => {
  for (const claim of [
    "Import contacts loads",
    "Import contacts succeeds",
    "Import contacts is ready",
    "Import contacts disappears",
    "Import contacts is not shown",
  ])
    assert.equal(score(claim, count), 0, claim);
});
