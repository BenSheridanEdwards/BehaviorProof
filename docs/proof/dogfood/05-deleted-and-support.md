<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:d93d11fde30805877fad8e0d6f811f172a6eea94 -->
<!-- behaviorproof-digest:5d8720a71cdb -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**1 behaviour unpinned · 1 support file changed** · advisory

> [!CAUTION]
> **This record is incomplete or inconsistent:**
> - **1 changed test not declared in the PR description:** "shows an error page for a malformed session link".

### ❌ Behaviours no longer pinned — 1

- The suite no longer proves: **given** a session link is malformed, **when** the user opens it, **then** an error page is shown.
  <sub>`fixture/e2e/sessions.spec.ts:30` — "shows an error page for a malformed session link" · no replacement test found</sub>
  <details><summary>Show deleted test</summary>

  ````ts
  test("shows an error page for a malformed session link", async ({ page }) => {
    await page.goto("/sessions/broken");
    await expect(page.getByRole("heading", { name: "Error" })).toBeVisible();
  })
  ````

  </details>

**E2E support files changed — 1**

- `fixture/e2e/helpers/live-session.ts` (modified) · declared

<details>
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 2 · 88% of behaviours mapped
- **Whole suite:** 7 tests · 100% readability · 100% behaviour orientation · 0 below 70 — see `inventory.md`
- **2 gaps:**
  - Deleted test “shows an error page for a malformed session link” proved a behaviour that nothing in the head suite proves now.
  - Accepted behaviour malformed-link was removed from the committed catalogue; this behaviour-map change requires sign-off.

- [ ] **Action gaps** — cover change-scoped behaviour gaps

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._