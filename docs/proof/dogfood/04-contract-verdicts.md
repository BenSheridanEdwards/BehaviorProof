<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:ffc298d0025e1631d317f2b4ec34e1404707ae79 -->
<!-- behaviorproof-digest:9a152f0215d3 -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**4 behaviours changed (3 undeclared) · 4 need a look · 1 renamed · 1 tidied · 1 support file changed** · advisory

> [!CAUTION]
> **This record is incomplete or inconsistent:**
> - **3 changed tests not declared in the PR description:** "resumes the transcript after reconnect", "creates a new session from the form", "hides the join button for guests".
> - **1 support file not declared in the PR description:** `fixture/e2e/helpers/sessions-page.ts`.

### ⚠️ Behaviour intent changes — 6

- **"resumes the transcript after reconnect"** · changed · **undeclared** · <sub>`fixture/e2e/live.spec.ts:5`</sub>
  - **Was:** Given a listener loses connectivity during a live session, when the listener reconnects, then the session shows as connected and the transcript becomes visible.
  - **Now:** Given the user starts at "/sessions/live", when resumes the transcript after reconnect, then the "Mute" button is visible and the "Transcript" heading is visible.
  - − no longer proves: the "Connected" text is visible
  - \+ now proves: the "Mute" button is visible
  - The test now proves something different under the same title. **Breaks P8 (one title, one contract).**
  <details><summary>Show test diff</summary>

  ````diff
   test("resumes the transcript after reconnect", async ({ page }) => {
     await reconnect(page);
  -  await expect(page.getByText("Connected")).toBeVisible();
  +  await expect(page.getByRole("button", { name: "Mute" })).toBeVisible();
     await expect(page.getByRole("heading", { name: "Transcript" })).toBeVisible();
   })
  ````

  </details>
- **"creates a new session from the form"** · journey changed · **undeclared** · <sub>`fixture/e2e/new-session.spec.ts:3`</sub>
  - **Was:** Given the user is on the new session form, when the user names the session and submits the form, then a confirmation that the session was created is visible.
  - **Now:** Given the user starts at "/sessions/new", when creates a new session from the form, then the "Session created" text is visible.
  - \+ now does: clicks the "Session name" field
  - The steps changed; the asserted outcomes did not.
  <details><summary>Show test diff</summary>

  ````diff
   test("creates a new session from the form", async ({ page }) => {
     await page.goto("/sessions/new");
  +  await page.getByLabel("Session name").click();
     await page.getByLabel("Session name").fill("Sprint retro");
     await page.getByRole("button", { name: "Create" }).click();
     await expect(page.getByText("Session created")).toBeVisible();
   })
  ````

  </details>
- **"shows the session list"** · tidied · <sub>`fixture/e2e/sessions.spec.ts:5`</sub>
  - Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible and the live session is listed. _(wording unchanged)_
  - Only code the capture does not read changed; preservation is not proven.
  <details><summary>Show test diff</summary>

  ````diff
   test("shows the session list", async ({ page }) => {
     await page.goto("/sessions");
  +  await page.waitForLoadState("networkidle");
     await expect(page.getByRole("list", { name: "Sessions" })).toBeVisible();
     await expect(page.getByText("Product review")).toBeVisible();
   })
  ````

  </details>
- **"refuses to join an expired session"** · widened · declared · <sub>`fixture/e2e/sessions.spec.ts:12`</sub>
  - **Was:** Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible.
  - **Now:** Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible and the user stays on the sessions page.
  - \+ now proves: the page URL becomes "/sessions"
  - \+ now does: clicks the "Sessions" link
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
- **"hides the join button for guests"** · narrowed · **undeclared** · <sub>`fixture/e2e/sessions.spec.ts:25`</sub>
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
- **"shows an error page for a broken session link"** · renamed · <sub>`fixture/e2e/sessions.spec.ts:31`</sub>
  - Given a session link is malformed, when the user opens it, then an error page is shown. _(wording unchanged)_
  - Same proof under a new name; was "shows an error page for a malformed session link".
  <details><summary>Show test diff</summary>

  ````diff
  -test("shows an error page for a malformed session link", async ({ page }) => {
  +test("shows an error page for a broken session link", async ({ page }) => {
     await page.goto("/sessions/broken");
     await expect(page.getByRole("heading", { name: "Error" })).toBeVisible();
   })
  ````

  </details>

_Undeclared: the PR description does not mention the change. If intended, declare it under “Behaviour changes”; if not, the test has drifted._

**E2E support files changed — 1**

- `fixture/e2e/helpers/sessions-page.ts` (modified) · **undeclared**

<details>
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 7 · 100% behaviour orientation · 100% test readability · 100% of behaviours mapped
- **Whole suite:** 8 tests · 100% readability · 100% behaviour orientation · 0 below 70 — see `inventory.md`

To accept new or changed wording into the durable behaviour map, take this run's `behaviorproof-report` directory and run `npx behaviorproof accept --report behaviorproof-report`.

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._