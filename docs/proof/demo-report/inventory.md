# E2E behaviour inventory — `HEAD`

**5 E2E tests across 1 file** · 82% test readability · 97% behaviour orientation · 5/5 with accepted wording · 1 test below 70

Principle breaches: P1 ×1 · P5 ×2 · P6 ×1 · P7 ×1 — see `docs/PRINCIPLES.md`.

## Needs attention — 1

Tests scoring below 70 on readability or behaviour orientation. Each test's source is shown under its file below.

- **chk\_list\_v2** · `e2e/session.spec.ts:26` · readability 10 · orientation 85 · accepted as `legacy-session-count` · ⚠ P1, P5, P6, P7
  Given sessions exist, when the user opens the sessions page, then at least one session is listed.
  - P1: title contains code-like tokens instead of readable prose (−25)
  - P5: actions target selectors rather than named product elements (−20)
  - P7: no asserted outcome could be described in plain English (−30)
  - P6: waits on arbitrary timing instead of an observable state (−15)
  - P5: uses structural selectors without a semantic locator (−15)

## `e2e/session.spec.ts` — 5 tests

- **submits an expired session** · line 3 · readability 100 · orientation 100 · accepted as `expired-session` · ✓ all principles
  Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible to the user.

  <details><summary>Show test</summary>

  ````ts
  test('submits an expired session', async ({ page }) => {
    await page.goto('/sessions');
    await page.getByRole('button', { name: 'Join' }).click();
    await expect(page.getByText('Refused')).toBeVisible();
    await expect(page.getByText('This session has expired')).toBeVisible();
  })
  ````

  </details>
- **resumes after reconnect** · line 10 · readability 100 · orientation 100 · accepted as `listener-reconnect` · ✓ all principles
  Given a listener loses connectivity during a live session, when connectivity returns, then the session resumes and later transcript content becomes visible.

  <details><summary>Show test</summary>

  ````ts
  test('resumes after reconnect', async ({ page }) => {
    await page.goto('/sessions/live');
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await expect(page.getByText('Transcript')).toBeVisible();
  })
  ````

  </details>
- **shows the session list** · line 16 · readability 100 · orientation 100 · accepted as `session-list` · ✓ all principles
  Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible.

  <details><summary>Show test</summary>

  ````ts
  test('shows the session list', async ({ page }) => {
    await page.goto('/sessions');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('list', { name: 'Sessions' })).toBeVisible();
  })
  ````

  </details>
- **hides the join button for guests** · line 22 · readability 100 · orientation 100 · accepted as `guest-join-hidden` · ✓ all principles
  Given the visitor is a guest, when the visitor opens a session, then the join button is hidden and a sign-in prompt is visible.

  <details><summary>Show test</summary>

  ````ts
  test('hides the join button for guests', async ({ page }) => {
    await page.goto('/sessions/guest');
    await expect(page.getByRole('button', { name: 'Join' })).toBeHidden();
  })
  ````

  </details>
- **chk\_list\_v2** · line 26 · readability 10 · orientation 85 · accepted as `legacy-session-count` · ⚠ P1, P5, P6, P7
  Given sessions exist, when the user opens the sessions page, then at least one session is listed.
  - P1: title contains code-like tokens instead of readable prose (−25)
  - P5: actions target selectors rather than named product elements (−20)
  - P7: no asserted outcome could be described in plain English (−30)
  - P6: waits on arbitrary timing instead of an observable state (−15)
  - P5: uses structural selectors without a semantic locator (−15)

  <details><summary>Show test</summary>

  ````ts
  test('chk_list_v2', async ({ page }) => {
    await page.locator('#sessions > li').first().click();
    await page.waitForTimeout(500);
    await expect(await page.locator('#sessions > li').count()).toBeGreaterThan(0);
  })
  ````

  </details>

---
_Grades are deterministic. Each deduction names the principle it enforces; see `docs/PRINCIPLES.md`._
