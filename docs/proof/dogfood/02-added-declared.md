<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-sha:5d82bc9202d577dd8d7c9ac20f57061152e29d04 -->
<!-- behaviorproof-digest:3490094be6e2 -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**1 new behaviour pinned** · advisory

### ✅ New behaviours pinned — 1

- **Given** the user is on the new session form, **when** the user names the session and submits the form, **then** a confirmation that the session was created is visible.
  <sub>`fixture/e2e/new-session.spec.ts:10` — "keeps the create button ready before a name is typed" · declared</sub>
  <details><summary>Show test</summary>

  ````ts
  test("keeps the create button ready before a name is typed", async ({
    page,
  }) => {
    await page.goto("/sessions/new");
    await expect(page.getByRole("button", { name: "Create" })).toBeEnabled();
  })
  ````

  </details>

<details>
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 1 · 100% behaviour orientation · 100% test readability · 100% of behaviours mapped
- **Whole suite:** 9 tests · 100% readability · 100% behaviour orientation · 0 below 70 — see `inventory.md`

To accept new or changed wording into the durable behaviour map, take this run's `behaviorproof-report` directory and run `npx behaviorproof accept --report behaviorproof-report`.

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._