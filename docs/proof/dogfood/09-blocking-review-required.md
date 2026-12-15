<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-sha:679d3df17b680bf5175e3601d59a25e8ed0c0c46 -->
<!-- behaviorproof-digest:df4140bbd708 -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**1 behaviour changed · 1 needs a look** · blocking: waiting for approval

### ⚠️ Behaviour intent changes — 1

- **"refuses to join an expired session"** · widened · declared · <sub>`fixture/e2e/sessions.spec.ts:11`</sub>
  - **Was:** Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible.
  - **Now:** Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible and the user stays on the sessions page.
  - \+ now proves: the page URL becomes "/sessions"
  - The test now proves more under the same title.
  <details><summary>Show test diff</summary>

  ````diff
   test("refuses to join an expired session", async ({ page }) => {
     const sessions = new SessionsPage(page);
     await test.step("open the sessions list", async () => {
       await sessions.open();
     });
     await test.step("try to join the expired session", async () => {
       await sessions.join("Design critique");
     });
     await expect(page.getByText("Refused")).toBeVisible();
     await expect(page.getByText("This session has expired")).toBeVisible();
  +  await expect(page).toHaveURL("/sessions");
   })
  ````

  </details>

<details>
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 1 · 100% behaviour orientation · 100% test readability · 100% of behaviours mapped
- **Whole suite:** 8 tests · 100% readability · 100% behaviour orientation · 0 below 70 — see `inventory.md`

To accept new or changed wording into the durable behaviour map, take this run's `behaviorproof-report` directory and run `npx behaviorproof accept --report behaviorproof-report`.

</details>

- [ ] **Approve catalogue changes**

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._