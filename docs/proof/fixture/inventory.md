# E2E behaviour inventory — `HEAD`

**17 E2E tests across 12 files** · 100% test readability · 100% behaviour orientation · 17/17 with accepted wording · 0 tests below 70

No principle is breached anywhere in the suite.

## `fixture/e2e/live.spec.ts` — 3 tests

- **resumes the transcript after reconnect** · line 5 · readability 100 · orientation 100 · accepted as `listener-reconnect` · ✓ all principles
  Given a listener loses connectivity during a live session, when the listener reconnects, then the session shows as connected and the transcript becomes visible.

  <details><summary>Show test</summary>

  ````ts
  test("resumes the transcript after reconnect", async ({ page }) => {
    await reconnect(page);
    await expect(page.getByText("Connected")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Transcript" })).toBeVisible();
  })
  ````

  </details>
- **shows the session heading for the live view** · line 12 · readability 100 · orientation 100 · accepted as `session-heading-live` · ✓ all principles
  Given the user opens the live session view, when the page loads, then the session heading is visible.

  <details><summary>Show test</summary>

  ````ts
  test(`shows the session heading for the ${audience} view`, async ({
    page,
  }) => {
    await page.goto(`/sessions/${audience}`);
    await expect(
      page.getByRole("heading", { name: "Product review" }),
    ).toBeVisible();
  })
  ````

  </details>
- **shows the session heading for the guest view** · line 12 · readability 100 · orientation 100 · accepted as `session-heading-guest` · ✓ all principles
  Given a guest opens the session view, when the page loads, then the session heading is visible.

  <details><summary>Show test</summary>

  ````ts
  test(`shows the session heading for the ${audience} view`, async ({
    page,
  }) => {
    await page.goto(`/sessions/${audience}`);
    await expect(
      page.getByRole("heading", { name: "Product review" }),
    ).toBeVisible();
  })
  ````

  </details>

## `fixture/e2e/new-session.spec.ts` — 1 test

- **creates a new session from the form** · line 3 · readability 100 · orientation 100 · accepted as `session-creation` · ✓ all principles
  Given the user is on the new session form, when the user names the session and submits the form, then a confirmation that the session was created is visible.

  <details><summary>Show test</summary>

  ````ts
  test("creates a new session from the form", async ({ page }) => {
    await page.goto("/sessions/new");
    await page.getByLabel("Session name").fill("Sprint retro");
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByText("Session created")).toBeVisible();
  })
  ````

  </details>

## `fixture/e2e/sessions.spec.ts` — 4 tests

- **shows the session list** · line 5 · readability 100 · orientation 100 · accepted as `session-list` · ✓ all principles
  Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible and the live session is listed.

  <details><summary>Show test</summary>

  ````ts
  test("shows the session list", async ({ page }) => {
    await page.goto("/sessions");
    await expect(page.getByRole("list", { name: "Sessions" })).toBeVisible();
    await expect(page.getByText("Product review")).toBeVisible();
  })
  ````

  </details>
- **refuses to join an expired session** · line 11 · readability 100 · orientation 100 · accepted as `expired-session-refusal` · ✓ all principles
  Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible.

  <details><summary>Show test</summary>

  ````ts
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
  })
  ````

  </details>
- **hides the join button for guests** · line 23 · readability 100 · orientation 100 · accepted as `guest-join-hidden` · ✓ all principles
  Given the visitor is a guest, when the visitor opens a session, then the join button is hidden and a sign-in prompt is visible and a guest notice is shown.

  <details><summary>Show test</summary>

  ````ts
  test("hides the join button for guests", async ({ page }) => {
    await page.goto("/sessions/guest");
    await expect(page.getByRole("button", { name: "Join" })).toBeHidden();
    await expect(page.getByText("Sign in to join")).toBeVisible();
    await expect(page.getByText("You are viewing as a guest")).toBeVisible();
  })
  ````

  </details>
- **shows an error page for a malformed session link** · line 30 · readability 100 · orientation 100 · accepted as `malformed-link` · ✓ all principles
  Given a session link is malformed, when the user opens it, then an error page is shown.

  <details><summary>Show test</summary>

  ````ts
  test("shows an error page for a malformed session link", async ({ page }) => {
    await page.goto("/sessions/broken");
    await expect(page.getByRole("heading", { name: "Error" })).toBeVisible();
  })
  ````

  </details>

## `product-e2e/changed-behaviour-record-e2e.ts` — 1 test

- **A changed E2E test shows what it checked before and checks now, and whether the PR declared it** · line 1 · readability 100 · orientation 100 · accepted as `bp-68bc0234` · ✓ all principles
  Given a pull request changes what an existing end-to-end test checks, when a reviewer reads the record, then the entry shows what the test checked before and what it checks now, in the pull request's own words when it declares the change, and says plainly when it does not, even when the pull request declares another test's change, while one declared sentence that covers several changed tests…

## `product-e2e/code-moved-record-e2e.ts` — 1 test

- **An accepted behaviour is listed under changed code when its code moves and its test does not** · line 1 · readability 100 · orientation 100 · accepted as `bp-435fe437` · ✓ all principles
  Given a pull request changes production code under an accepted behaviour and leaves its test alone, when a reviewer reads the record, then that behaviour is listed under “Code changed under these behaviours”.

## `product-e2e/compact-record-e2e.ts` — 1 test

- **CI docs or setup changes group files in a short display and name pending catalogue wording** · line 1 · readability 100 · orientation 100 · accepted as `bp-3791dad7` · ✓ all principles
  Given a PR changes only CI, docs or BehaviorProof setup, when its captured facts contain no blocking loss of proof, then the record groups those files in a short display and says the record failed for any pending catalogue wording, naming its tests and what clears it, without changing policy.

## `product-e2e/headline-record-e2e.ts` — 1 test

- **Full records answer behaviour change first and count declared behaviours with E2E proof** · line 1 · readability 100 · orientation 100 · accepted as `bp-bf976ff4` · ✓ all principles
  Given a pull request has captured E2E evidence and a behaviour declaration, when the reviewer generates the full BehaviorProof record, then the opening states what the evidence shows about behaviour change and declared proof and missing or pending proof stays visible and blocking mode explains what it waits for.

## `product-e2e/linked-code-record-e2e.ts` — 1 test

- **A changed React line names the test that ran it, and a changed line no test runs is named too** · line 1 · readability 100 · orientation 100 · accepted as `linked-code-record` · ✓ all principles
  Given a React and TypeScript app records its Playwright run in Chromium against Vite's dev server with the shipped recorder, and a pull request changes one component line its test runs and one no test runs, when a reviewer reads the record, then the accepted behaviour says which test runs the first line, naming the file and line and the record says no test runs the second line.

## `product-e2e/lost-behaviour-record-e2e.ts` — 1 test

- **A deleted E2E test shows as a behaviour the suite no longer pins** · line 1 · readability 100 · orientation 100 · accepted as `bp-c815320b` · ✓ all principles
  Given a pull request deletes an end-to-end test, when a reviewer reads the record, then the behaviour appears under “Behaviours no longer pinned”.

## `product-e2e/new-behaviour-record-e2e.ts` — 1 test

- **An added E2E test shows as a new behaviour in given, when and then words, with its file and title** · line 1 · readability 100 · orientation 100 · accepted as `bp-38bc6b4b` · ✓ all principles
  Given a pull request adds an end-to-end test, when a reviewer reads the record, then the test appears under “New behaviours proven by E2E” as a Given/When/Then sentence, followed by its file and title.

## `product-e2e/prose-titles-e2e.ts` — 1 test

- **Prose punctuation and accented test titles remain readable when capture grades them** · line 1 · readability 100 · orientation 100 · accepted as `prose-title-grading` · ✓ all principles
  Given Playwright titles contain prose punctuation and accented letters, when capture grades the titles, then prose titles remain readable and code-like titles lose readability points.

## `product-e2e/scoped-locators-e2e.ts` — 1 test

- **Scoped semantic locators count as product targets when capture grades assertions** · line 1 · readability 100 · orientation 100 · accepted as `scoped-locator-grading` · ✓ all principles
  Given Playwright assertions use scoped semantic locators, implementation state, or spies, when capture grades the assertions, then scoped semantic locators count as product targets and implementation assertions lose orientation points.

---
_Grades are deterministic. Each deduction names the principle it enforces; see `docs/PRINCIPLES.md`._
