<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:06d5baae43cd988274e38d1a72b8184bcfe1d6fb -->
<!-- behaviorproof-digest:d393468a6bb1 -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**1 behaviour changed (1 undeclared) · 1 needs a look** · blocking: cannot be approved until repaired

> [!CAUTION]
> **This record is incomplete or inconsistent:**
> - **1 changed test not declared in the PR description:** "hides the join button for guests".

### ⚠️ Behaviour intent changes — 1

- **"hides the join button for guests"** · narrowed · **undeclared** · <sub>`fixture/e2e/sessions.spec.ts:23`</sub>
  - **Was:** Given the visitor is a guest, when the visitor opens a session, then the join button is hidden and a sign-in prompt is visible and a guest notice is shown.
  - **Now:** Given the user starts at "/sessions/guest", when hides the join button for guests, then the "Join" button is hidden and the "You are viewing as a guest" text is visible.
  - − no longer proves: the "Sign in to join" text is visible
  - The test now proves less under the same title. **Breaks P8 (one title, one contract).**
  <details><summary>Show test diff</summary>

  ````diff
   test("hides the join button for guests", async ({ page }) => {
     await page.goto("/sessions/guest");
     await expect(page.getByRole("button", { name: "Join" })).toBeHidden();
  -  await expect(page.getByText("Sign in to join")).toBeVisible();
     await expect(page.getByText("You are viewing as a guest")).toBeVisible();
   })
  ````

  </details>

_Undeclared: the PR description does not mention the change. If intended, declare it under “Behaviour changes”; if not, the test has drifted._

<details>
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 1 · 100% behaviour orientation · 100% test readability · 100% of behaviours mapped
- **Whole suite:** 8 tests · 100% readability · 100% behaviour orientation · 0 below 70 — see `inventory.md`

To accept new or changed wording into the durable behaviour map, take this run's `behaviorproof-report` directory and run `npx behaviorproof accept --report behaviorproof-report`.

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._