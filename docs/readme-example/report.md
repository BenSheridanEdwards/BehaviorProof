<!-- behaviorproof-report -->
<!-- behaviorproof-digest:ca52eb3cae22 -->
## 🧭 BehaviorProof

**Behaviour changed: E2E tests prove 1 of 1 declared behaviour.** · advisory

_Proof is read from the test code. BehaviorProof did not run the tests: check that your own test run passes._

### 🔁 Behaviour intent changes — 1

- **"a guest pays and sees the payment confirmed"** · changed · declared · <sub>`e2e/checkout.spec.ts:3`</sub>
  - **Was:** Given the user starts at "/", when a guest pays and sees the payment confirmed, then the status shows "Payment complete".
  - **Now:** Given the user starts at "/", when a guest pays, then the status shows "Payment complete. Thank you for your order."
  - − no longer proves: the status shows "Payment complete"
  - \+ now proves: the status shows "Payment complete. Thank you for your order."
  - This test runs the lines you changed: `src/Checkout.tsx:20-22`
  <details><summary>Show test diff</summary>

  ````diff
   test("a guest pays and sees the payment confirmed", async ({ page }) => {
     await page.goto("/");
     await page.getByRole("button", { name: "Pay" }).click();
  -  await expect(page.getByRole("status")).toHaveText("Payment complete");
  +  await expect(page.getByRole("status")).toHaveText(
  +    "Payment complete. Thank you for your order.",
  +  );
   })
  ````

  </details>

<details>
<summary>Evidence and next steps</summary>

- **Change counts:** **1 behaviour changed · 1 needs a look · 1 app file changed**
- **Changed tests:** 1
- **Coverage evidence:** the local recording `behaviorproof-coverage`, SHA-256 `f97b5811a9d0`. The recording is complete.
- **Whole suite:** 1 test — see `inventory.md`

To accept new or changed wording, take this run's `behaviorproof-report` directory and commit its `catalogue.json` as `.behaviorproof/catalogue.json`.

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._
