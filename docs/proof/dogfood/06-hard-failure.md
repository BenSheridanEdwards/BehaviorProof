<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:2cdf98ea57e544bc44decab0499030b84aa47d05 -->
<!-- behaviorproof-digest:4119b2b62743 -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**1 behaviour unpinned** · advisory

> [!CAUTION]
> **This record is incomplete or inconsistent:**
> - **1 changed test not declared in the PR description:** "hides the join button for guests".
> - Accepted catalogue behaviour guest-join-hidden references E2E test ID(s) that no longer exist: fixture/e2e/sessions.spec.ts::215dfaf93e61.
> - Declared behaviour BP-E3316EC7 has no complete E2E proof.

### ❌ Behaviours no longer pinned — 1

- The suite no longer proves: **given** the visitor is a guest, **when** the visitor opens a session, **then** the join button is hidden and a sign-in prompt is visible and a guest notice is shown.
  <sub>`fixture/e2e/sessions.spec.ts:23` — "hides the join button for guests" · no replacement test found</sub>
  <details><summary>Show deleted test</summary>

  ````ts
  test("hides the join button for guests", async ({ page }) => {
    await page.goto("/sessions/guest");
    await expect(page.getByRole("button", { name: "Join" })).toBeHidden();
    await expect(page.getByText("Sign in to join")).toBeVisible();
    await expect(page.getByText("You are viewing as a guest")).toBeVisible();
  })
  ````

  </details>

<details>
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 1 · 78% of behaviours mapped
- **Whole suite:** 7 tests · 100% readability · 100% behaviour orientation · 0 below 70 — see `inventory.md`
- **4 gaps:**
  - PR-declared behaviour “the user is signed in / the user archives a session” lacks complete E2E evidence.
  - Deleted test “hides the join button for guests” proved a behaviour that nothing in the head suite proves now.
  - BP-E3316EC7 has no complete E2E proof (mapping: missing).
  - BP-D9FD8781 lost its proof: the test that proved it was deleted and nothing replaces it.

- [ ] **Action gaps** — cover change-scoped behaviour gaps

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._