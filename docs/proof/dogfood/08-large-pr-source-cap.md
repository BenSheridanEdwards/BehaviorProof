<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:8adf9d77c4d58ad7a7450ddd4ccff5087907047a -->
<!-- behaviorproof-digest:2e2ad2283abd -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**12 new behaviours pinned** · advisory

> [!CAUTION]
> **This record is incomplete or inconsistent:**
> - **12 changed tests not declared in the PR description:** "offers a link to the sessions page in the header", "offers a link to the live session in the header", "offers a link to the new session form in the header", "lists the design critique session", "marks the expired session as expired in the list", "reports the connection as lost before reconnecting", "hides the transcript before reconnecting", "offers a mute control during a live session", …and 4 more.

### ✅ New behaviours pinned — 12

- **Given** the user is anywhere in the product, **when** the header is shown, **then** a link to the sessions page is offered.
  <sub>`fixture/e2e/chrome.spec.ts:3` — "offers a link to the sessions page in the header" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("offers a link to the sessions page in the header", async ({ page }) => {
    await page.goto("/sessions");
    await expect(page.getByRole("link", { name: "Sessions" })).toBeVisible();
  })
  ````

  </details>
- **Given** the user is anywhere in the product, **when** the header is shown, **then** a link to the live session is offered.
  <sub>`fixture/e2e/chrome.spec.ts:8` — "offers a link to the live session in the header" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("offers a link to the live session in the header", async ({ page }) => {
    await page.goto("/sessions");
    await expect(page.getByRole("link", { name: "Live" })).toBeVisible();
  })
  ````

  </details>
- **Given** the user is anywhere in the product, **when** the header is shown, **then** a link to the new session form is offered.
  <sub>`fixture/e2e/chrome.spec.ts:13` — "offers a link to the new session form in the header" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("offers a link to the new session form in the header", async ({
    page,
  }) => {
    await page.goto("/sessions");
    await expect(page.getByRole("link", { name: "New" })).toBeVisible();
  })
  ````

  </details>
- **Given** sessions exist, **when** the user opens the sessions page, **then** each session is named in the list.
  <sub>`fixture/e2e/chrome.spec.ts:20` — "lists the design critique session" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("lists the design critique session", async ({ page }) => {
    await page.goto("/sessions");
    await expect(page.getByText("Design critique")).toBeVisible();
  })
  ````

  </details>
- **Given** a session has expired, **when** the user opens the sessions page, **then** the session is marked as expired.
  <sub>`fixture/e2e/chrome.spec.ts:25` — "marks the expired session as expired in the list" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("marks the expired session as expired in the list", async ({ page }) => {
    await page.goto("/sessions");
    await expect(page.getByText("· expired")).toBeVisible();
  })
  ````

  </details>
- **Given** connectivity has dropped, **when** the listener opens the live session, **then** the connection is reported as lost.
  <sub>`fixture/e2e/chrome.spec.ts:30` — "reports the connection as lost before reconnecting" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("reports the connection as lost before reconnecting", async ({ page }) => {
    await page.goto("/sessions/live");
    await expect(page.getByText("Connection lost")).toBeVisible();
  })
  ````

  </details>
- **Given** connectivity has dropped, **when** the listener opens the live session, **then** the transcript stays hidden.
  <sub>`fixture/e2e/chrome.spec.ts:35` — "hides the transcript before reconnecting" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("hides the transcript before reconnecting", async ({ page }) => {
    await page.goto("/sessions/live");
    await expect(page.getByRole("heading", { name: "Transcript" })).toBeHidden();
  })
  ````

  </details>
- **Given** a live session is open, **when** the listener looks for the controls, **then** a mute control is offered.
  <sub>`fixture/e2e/chrome.spec.ts:40` — "offers a mute control during a live session" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("offers a mute control during a live session", async ({ page }) => {
    await page.goto("/sessions/live");
    await expect(page.getByRole("button", { name: "Mute" })).toBeVisible();
  })
  ````

  </details>
- **Given** a live session is open, **when** the page loads, **then** the session is named.
  <sub>`fixture/e2e/chrome.spec.ts:45` — "names the session on the live page" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("names the session on the live page", async ({ page }) => {
    await page.goto("/sessions/live");
    await expect(
      page.getByRole("heading", { name: "Product review" }),
    ).toBeVisible();
  })
  ````

  </details>
- **Given** the user opens the new session form, **when** the form loads, **then** a session name field is offered.
  <sub>`fixture/e2e/chrome.spec.ts:52` — "asks for a session name on the new session form" · **undeclared**</sub>
  <details><summary>Show test</summary>

  ````ts
  test("asks for a session name on the new session form", async ({ page }) => {
    await page.goto("/sessions/new");
    await expect(page.getByLabel("Session name")).toBeVisible();
  })
  ````

  </details>
- **Given** the user opens the new session form, **when** nothing has been submitted, **then** no created confirmation is shown.
  <sub>`fixture/e2e/chrome.spec.ts:57` — "hides the created confirmation until the form is submitted" · **undeclared**</sub>
- **Given** a session link is broken, **when** the user opens it, **then** a way back to the sessions page is offered.
  <sub>`fixture/e2e/chrome.spec.ts:64` — "offers a way back to the sessions page from an error" · **undeclared**</sub>

<details>
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 12 · 100% behaviour orientation · 100% test readability · 100% of behaviours mapped
- **Whole suite:** 20 tests · 100% readability · 100% behaviour orientation · 0 below 70 — see `inventory.md`
- **Test source:** shown for 10 of 12 entries to keep this comment readable; every block is in `report.json`

To accept new or changed wording into the durable behaviour map, take this run's `behaviorproof-report` directory and run `npx behaviorproof accept --report behaviorproof-report`.

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._