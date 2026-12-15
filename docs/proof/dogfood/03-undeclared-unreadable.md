<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:0465d8cd4d96e29e7f14e9f9b0b23d063b60a97b -->
<!-- behaviorproof-digest:24a470a30077 -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**1 new behaviour pinned** · advisory

> [!CAUTION]
> **This record is incomplete or inconsistent:**
> - **1 changed test not declared in the PR description:** "chk\_mute\_v2".
> - Test "chk\_mute\_v2" (fixture/e2e/live.spec.ts) has no accepted catalogue entry; accept the regenerated catalogue to add BP-1DC5AD0D.

> 1 test entry could not be read statically, so this record may under-count behaviours; locations are in the details.

### ✅ New behaviours pinned — 1

- **Given** the user starts at "/sessions/live", **when** chk\_mute\_v2, **then** capture cannot describe an asserted outcome.
  <sub>`fixture/e2e/live.spec.ts:22` — "chk\_mute\_v2" · **undeclared**</sub>
  <sub>readability 30/100 — title contains code-like tokens instead of readable prose</sub>
  <details><summary>Show test</summary>

  ````ts
  test("chk_mute_v2", async ({ page }) => {
    await page.goto("/sessions/live");
    await page.locator("#mute").click();
    await page.waitForTimeout(200);
    expect(await page.locator("#mute").getAttribute("aria-pressed")).toEqual(
      "true",
    );
  })
  ````

  </details>

<details>
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 1 · 85% behaviour orientation · 30% test readability · 100% of behaviours mapped
- **Whole suite:** 9 tests · 92% readability · 98% behaviour orientation · 1 below 70 · 1 unread — see `inventory.md`
- **1 gap:**
  - Capture could not read 1 test entry statically; this record may under-count behaviours.
- **Unread test entries:**
  - `fixture/e2e/live.spec.ts:32` — dynamic test title cannot be read statically

- [ ] **Action improvements** — improve changed-test behaviour orientation
- [ ] **Action gaps** — cover change-scoped behaviour gaps

To accept new or changed wording into the durable behaviour map, take this run's `behaviorproof-report` directory and run `npx behaviorproof accept --report behaviorproof-report`.

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._