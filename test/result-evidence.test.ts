import assert from "node:assert/strict";
import { test } from "vitest";
import { extractTestFacts } from "../src/extract.js";
import { assertionSupports, overlap } from "../src/outcome-polarity.js";

const link =
  "await expect(page.getByRole('link', {name:'Import contacts'})).toBeVisible();";

const message = (text: string) =>
  `await expect(page.getByText('${text}')).toBeVisible();`;

const status = (text: string) =>
  `await expect(page.getByRole('status',{name:'Import contacts'})).toHaveText('${text}');`;

function supports(claim: string, checks: string) {
  const [fact] = extractTestFacts(
    "e2e/results.spec.ts",
    `
    import {test,expect} from '@playwright/test';
    test.describe('Reports',()=>test('F shows the failed export',async({page})=>{
      await page.keyboard.press('f');
      await expect(page.getByRole('listitem')).toHaveCount(1);
      ${checks}
    }));`,
  );

  assert.ok(fact);

  return (
    overlap(
      { given: "Reports", when: "F shows the failed export", then: [claim] },
      fact,
    ) >= 0.55
  );
}

for (const [claim, good, bad] of [
  ["Import contacts succeeds", "Successful", "Failed"],
  ["Import contacts fails", "Failed", "Successful"],
  ["Import contacts was successful", "Succeeded", "Failed"],
  ["Import contacts failed", "Failure", "Completed"],
] as const) {
  test(`${claim} needs a matching result on the same subject`, () => {
    for (const unsupported of [
      link,
      link + message("Export invoices " + good),
      link + message("Import invoices " + good),
      status(bad),
      message("Import contacts. Export invoices " + good),
      status("Export invoices " + good),
      message("Import contacts or export invoices " + good),
      status("Pending").replace("Import contacts", "Import contacts " + good),
      status("not " + good),
      status(good).replace(".toHaveText", ".not.toHaveText"),
      message("Import contacts " + good).replace("toBeVisible", "toBeHidden"),
      message("Import contacts " + good).replace("getByText", "getByLabel"),
      status(good) + status(bad),
      status("Failed or successful"),
    ])
      assert.equal(supports(claim, unsupported), false, unsupported);
    assert.ok(supports(claim, status(good)));
    assert.ok(supports(claim, message("Import contacts " + good)));
  });
}

test("a link's name is not a success message", () => {
  assert.equal(
    supports(
      "Import contacts succeeds",
      link.replace("Import contacts", "Import contacts succeeded"),
    ),
    false,
  );
  assert.ok(supports("Import contacts appears", link));
});

test("an unrelated summary is not an order review", () => {
  assert.equal(
    supports("the guest can review the order", message("Payment summary")),
    false,
  );
});

test("a visible link does not establish another operation or state", () => {
  for (const suffix of ["loads", "is enabled", "was saved", "is ready"])
    assert.equal(supports("Import contacts " + suffix, link), false, suffix);
});

test("payment confirmation requires a positive message about this payment", () => {
  const matches = (text: string) => {
    const [fact] = extractTestFacts(
      "e2e/checkout.spec.ts",
      `import {test,expect} from '@playwright/test';
 test('payment is confirmed',async({page})=>{await page.keyboard.press('Enter');${text}})`,
    );

    assert.ok(fact);

    return assertionSupports(
      {
        given: "checkout",
        when: "a guest pays",
        then: ["the payment is confirmed"],
      },
      fact,
    );
  };

  assert.ok(matches(message("Payment taken")));

  for (const other of [
    "Payment pending",
    "Order received",
    "No payment taken",
    "Payment taken yesterday",
    "Payment failed",
  ])
    assert.equal(matches(message(other)), false);
  assert.equal(
    matches(message("Payment taken") + message("Payment failed")),
    false,
  );
});
