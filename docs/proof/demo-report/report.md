<!-- behaviorproof-report -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:0123456789012345678901234567890123456789 -->
<!-- behaviorproof-digest:6a05ac052287 -->
## 🧭 BehaviorProof

**Behaviour changed: No behaviour changes are declared.** · advisory

_Proof is read from the test code. BehaviorProof did not run the tests: check that your own test run passes._

> [!CAUTION]
> **BehaviorProof couldn't match these changes to the PR description:**
> - **4 changed tests not declared in the PR description, which says no behaviour changes:** "resumes after reconnect", "submits an expired session", "hides the join button for guests", "rejects malformed session link".

### ✅ New behaviours proven by E2E — 1

- **Given** a listener loses connectivity during a live session, **when** connectivity returns, **then** the session resumes and later transcript content becomes visible.
  <sub>`e2e/session.spec.ts:10` — "resumes after reconnect" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test('resumes after reconnect', async ({ page }) => {
    await page.goto('/sessions/live');
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await expect(page.getByText('Transcript')).toBeVisible();
  })
  ````

  </details>

### ⚠️ Behaviour intent changes — 3

- **"submits an expired session"** · widened · **undeclared** · <sub>`e2e/session.spec.ts:3`</sub>
  - **Was:** Given the selected session is expired, when the user attempts to join, then entry is refused.
  - **Now:** Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible to the user.
  - \+ now proves: the "This session has expired" text is visible
  - The test now proves more under the same title.
  <details><summary>Show test diff</summary>

  ````diff
   test('submits an expired session', async ({ page }) => {
     await page.goto('/sessions');
     await page.getByRole('button', { name: 'Join' }).click();
     await expect(page.getByText('Refused')).toBeVisible();
  +  await expect(page.getByText('This session has expired')).toBeVisible();
   })
  ````

  </details>
- **"shows the session list"** · tidied · <sub>`e2e/session.spec.ts:16`</sub>
  - Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible. _(wording unchanged)_
  - Only code the capture does not read changed; preservation is not proven.
  <details><summary>Show test diff</summary>

  ````diff
   test('shows the session list', async ({ page }) => {
     await page.goto('/sessions');
  +  await page.waitForLoadState('networkidle');
     await expect(page.getByRole('list', { name: 'Sessions' })).toBeVisible();
   })
  ````

  </details>
- **"hides the join button for guests"** · narrowed · **undeclared** · <sub>`e2e/session.spec.ts:22`</sub>
  - **Was:** Given the visitor is a guest, when the visitor opens a session, then the join button is hidden and a sign-in prompt is visible.
  - **Now:** Given the user starts at "/sessions/guest", when hides the join button for guests, then the "Join" button is hidden.
  - − no longer proves: the "Sign in to join" text is visible
  - The test proves less under the same title, and the pull request does not say so.
  <details><summary>Show test diff</summary>

  ````diff
   test('hides the join button for guests', async ({ page }) => {
     await page.goto('/sessions/guest');
     await expect(page.getByRole('button', { name: 'Join' })).toBeHidden();
  -  await expect(page.getByText('Sign in to join')).toBeVisible();
   })
  ````

  </details>

_Undeclared: the PR description does not mention the change. If intended, declare it under “Behaviour changes”; if not, the test has drifted._

### ❌ Behaviours no longer pinned — 1

- The suite no longer proves: **given** a session link is malformed, **when** the user opens it, **then** an error page is shown.
  <sub>`e2e/session.spec.ts:9` — "rejects malformed session link" · no replacement test found</sub>
  <details><summary>Show deleted test</summary>

  ````ts
  test('rejects malformed session link', async ({ page }) => {
    await page.goto('/sessions/broken');
    await expect(page.getByText('Error')).toBeVisible();
  })
  ````

  </details>

**Accepted behaviours:** 1 added · 1 wording changed · 1 removed

<details>
<summary>Evidence and next steps</summary>

- **Change counts:** **1 new behaviour proven by E2E · 2 behaviours changed (2 undeclared) · 2 need a look · 1 tidied · 1 behaviour unpinned**
- **Changed tests:** 5
- **Whole suite:** 5 tests — see `inventory.md`
- **2 gaps:**
  - Deleted test “rejects malformed session link” proved a behaviour that nothing in the head suite proves now.
  - Accepted behaviour malformed-link was removed from the committed catalogue; this behaviour-map change requires sign-off.

- [ ] **Action gaps** — cover change-scoped behaviour gaps

To accept new or changed wording, take this run's `behaviorproof-report` directory and commit its `catalogue.json` as `.behaviorproof/catalogue.json`.

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._
