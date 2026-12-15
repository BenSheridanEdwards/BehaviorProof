<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-sha:02097c8b135e774e088563f4633cbe48f8e52924 -->
<!-- behaviorproof-digest:86a37151823c -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**Behaviour change is not established.** · advisory

### 🛠️ Code changed under these behaviours — 8

- **Given** the user is signed in, **when** the user opens the sessions page, **then** the list of sessions is visible and the live session is listed.
  1 test runs the lines you changed: `fixture/app/sessions.mjs:10`
  No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: `fixture/app/layout.mjs`, `fixture/server.mjs:6`
  <sub>`fixture/e2e/sessions.spec.ts:5` — "shows the session list" · `session-list`</sub>
- **Given** the selected session is expired, **when** the user attempts to join, **then** entry is refused and the reason is visible.
  1 test runs the lines you changed: `fixture/app/sessions.mjs:10`
  No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: `fixture/app/layout.mjs`, `fixture/server.mjs:6`
  <sub>`fixture/e2e/sessions.spec.ts:11` — "refuses to join an expired session" · `expired-session-refusal`</sub>
- **Given** the visitor is a guest, **when** the visitor opens a session, **then** the join button is hidden and a sign-in prompt is visible and a guest notice is shown.
  No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: `fixture/app/layout.mjs`, `fixture/server.mjs:6`
  <sub>`fixture/e2e/sessions.spec.ts:23` — "hides the join button for guests" · `guest-join-hidden`</sub>
- **Given** a session link is malformed, **when** the user opens it, **then** an error page is shown.
  No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: `fixture/app/layout.mjs`, `fixture/server.mjs:6`
  <sub>`fixture/e2e/sessions.spec.ts:30` — "shows an error page for a malformed session link" · `malformed-link`</sub>
- **Given** a listener loses connectivity during a live session, **when** the listener reconnects, **then** the session shows as connected and the transcript becomes visible.
  No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: `fixture/app/layout.mjs`, `fixture/server.mjs:6`
  <sub>`fixture/e2e/live.spec.ts:5` — "resumes the transcript after reconnect" · `listener-reconnect`</sub>
- **Given** the user is on the new session form, **when** the user names the session and submits the form, **then** a confirmation that the session was created is visible.
  No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: `fixture/app/layout.mjs`, `fixture/server.mjs:6`
  <sub>`fixture/e2e/new-session.spec.ts:3` — "creates a new session from the form" · `session-creation`</sub>
- **Given** the user opens the live session view, **when** the page loads, **then** the session heading is visible.
  No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: `fixture/app/layout.mjs`, `fixture/server.mjs:6`
  <sub>`fixture/e2e/live.spec.ts:12` — "shows the session heading for the live view" · `session-heading-live`</sub>
- **Given** a guest opens the session view, **when** the page loads, **then** the session heading is visible.
  No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: `fixture/app/layout.mjs`, `fixture/server.mjs:6`
  <sub>`fixture/e2e/live.spec.ts:12` — "shows the session heading for the guest view" · `session-heading-guest`</sub>
- Observed in setup; per-test execution is unavailable: `fixture/server.mjs:6`
- No line coverage for: `fixture/app/browser/mute.js`, `fixture/app/layout.mjs`
- Comments or whitespace only: `fixture/app/layout.mjs`
- The recording of the test run is incomplete because a test's browser page could not be recorded to the end of the test. BehaviorProof can't say which tests run the changed lines in these files. Run the Playwright tests again to record them all.
  - `fixture/app/browser/mute.js`

Coverage is advisory and from this pull request's own CI run. Running a line is not checking it.

### 📋 Behaviours stated but not proven — 2

- **Given** a session is live, **when** the user joins it, **then** the live session view opens.
  <sub>`.behaviorproof/specs/live-sessions.md:16` — `join-live-session` · no accepted behaviour carries this key</sub>
- **Given** the user is in a live session, **when** the user mutes the session, **then** the control offers to unmute.
  <sub>`.behaviorproof/specs/live-sessions.md:21` — `mute-toggle` · no accepted behaviour carries this key</sub>

**Behaviours proven but not stated — 2**

- **Given** a guest opens the session view, **when** the page loads, **then** the session heading is visible.
  <sub>`fixture/e2e/live.spec.ts:12` — "shows the session heading for the guest view" · `session-heading-guest` · no spec entry states it</sub>
- **Given** the user opens the live session view, **when** the page loads, **then** the session heading is visible.
  <sub>`fixture/e2e/live.spec.ts:12` — "shows the session heading for the live view" · `session-heading-live` · no spec entry states it</sub>

_Stated intent comes from `.behaviorproof/specs/`. This comparison is advisory: it never changes the check._

<details>
<summary>Evidence and next steps</summary>

- **Change counts:** **8 under changed code · 8 need a look · 1 changed file with no known behaviour · only comments or whitespace changed in 1 app file**
- **Coverage evidence:** the `fixture-coverage` file from the `CI` workflow, SHA-256 `9e67a9c96d7a`. The recording is incomplete, so no line is called unrun or run only in setup.
- **Whole suite:** 8 tests — see `inventory.md`
- **Spec:** 6 of 8 stated behaviours proven · 75% spec coverage · 2 proven behaviours not stated

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._
