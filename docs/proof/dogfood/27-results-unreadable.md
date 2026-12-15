<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-waiting -->
<!-- behaviorproof-sha:5ca1ab1e5ca1ab1e5ca1ab1e5ca1ab1e5ca1ab1e -->
<!-- behaviorproof-digest:1cfb49009312 -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour.** · blocking: waiting for test results

### ⭕ New behaviours not pinned — 1

- **Given** the user has an order, **when** the user refunds it, **then** a refund is issued.
  <sub>`e2e/payment.spec.ts:3` — "refunds a payment" · declared · No test results for this commit yet</sub>
  <details><summary>Show test</summary>

  ````ts
  test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); })
  ````

  </details>

**Accepted behaviours:** 1 added

<details>
<summary>Evidence and next steps</summary>

- **Change counts:** **1 new behaviour not pinned**
- **Changed tests:** 1
- **Test results:** waiting for the `test-results` artifact from the `Tests` workflow.
- **Whole suite:** 2 tests — see `inventory.md`

To accept new or changed wording, download `behaviorproof-report` from [this run's artifacts](https://github.com/acme/sessions/actions/runs/900) and commit its `catalogue.json` as `.behaviorproof/catalogue.json`.

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._