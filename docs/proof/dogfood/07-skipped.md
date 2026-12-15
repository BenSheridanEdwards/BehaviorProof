<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:e132c439bdc50e29c5a64e4b991ff3fbd88b8809 -->
<!-- behaviorproof-digest:1a5106b2088f -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**1 new behaviour not pinned · 1 behaviour changed (1 undeclared) · 1 needs a look · 2 tests that do not run** · advisory

> [!CAUTION]
> **This record is incomplete or inconsistent:**
> - **2 changed tests not declared in the PR description:** "resumes the transcript after reconnect", "mutes the live session when the listener presses Mute".
> - Accepted catalogue behaviour listener-reconnect is proved only by a test that does not run: "resumes the transcript after reconnect" (marked test.skip).

### ⭕ New behaviours not pinned — 1

- **Given** the user starts at "/sessions/live", **when** mutes the live session when the listener presses Mute, **then** the "Unmute" button is visible.
  <sub>`fixture/e2e/live.spec.ts:22` — "mutes the live session when the listener presses Mute" · **does not run** (marked test.fixme) · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test.fixme("mutes the live session when the listener presses Mute", async ({
    page,
  }) => {
    await page.goto("/sessions/live");
    await page.getByRole("button", { name: "Mute" }).click();
    await expect(page.getByRole("button", { name: "Unmute" })).toBeVisible();
  })
  ````

  </details>

### ⚠️ Behaviour intent changes — 1

- **"resumes the transcript after reconnect"** · narrowed · **undeclared** · **does not run** (marked test.skip) · <sub>`fixture/e2e/live.spec.ts:5`</sub>
  - **Was:** Given a listener loses connectivity during a live session, when the listener reconnects, then the session shows as connected and the transcript becomes visible.
  - **Now:** Given the user starts at "/sessions/live", when resumes the transcript after reconnect, then the "Connected" text is visible and the "Transcript" heading is visible.
  - The test now proves less under the same title. **Breaks P8 (one title, one contract).**
  <details><summary>Show test diff</summary>

  ````diff
  -test("resumes the transcript after reconnect", async ({ page }) => {
  +test.skip("resumes the transcript after reconnect", async ({ page }) => {
     await reconnect(page);
     await expect(page.getByText("Connected")).toBeVisible();
     await expect(page.getByRole("heading", { name: "Transcript" })).toBeVisible();
   })
  ````

  </details>

_Undeclared: the PR description does not mention the change. If intended, declare it under “Behaviour changes”; if not, the test has drifted._

<details>
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 2 · 100% behaviour orientation · 100% test readability · 78% of behaviours mapped
- **Whole suite:** 9 tests · 100% readability · 100% behaviour orientation · 0 below 70 · 2 not running — see `inventory.md`
- **4 gaps:**
  - Test "resumes the transcript after reconnect" (fixture/e2e/live.spec.ts) does not run — it is marked test.skip — so it proves nothing.
  - Test "mutes the live session when the listener presses Mute" (fixture/e2e/live.spec.ts) does not run — it is marked test.fixme — so it proves nothing.
  - BP-0D995FE7 has no complete E2E proof (mapping: partial).
  - BP-4DC7F16D has no complete E2E proof (mapping: partial).

- [ ] **Action gaps** — cover change-scoped behaviour gaps

To accept new or changed wording into the durable behaviour map, take this run's `behaviorproof-report` directory and run `npx behaviorproof accept --report behaviorproof-report`.

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._