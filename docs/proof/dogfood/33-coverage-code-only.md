<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-sha:8bbce83f3a91c58df704364487ca33f3928765a0 -->
<!-- behaviorproof-digest:4c34186d6c8f -->
> BehaviorProof report · Page 1 of 1

## 🧭 BehaviorProof

**Behaviour change is not established.** · advisory

### 🛠️ Code changed under these behaviours

- No test runs these changed lines: `fixture/app/browser/mute.js:5`
- BehaviorProof's settings link no accepted behaviour to this file: `fixture/app/browser/mute.js`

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

- **Change counts:** **1 changed file with no known behaviour**
- **Coverage evidence:** the `fixture-coverage` file from the `CI` workflow, SHA-256 `af432055f9b6`. The recording is complete.
- **Whole suite:** 8 tests — see `inventory.md`
- **Spec:** 6 of 8 stated behaviours proven · 75% spec coverage · 2 proven behaviours not stated

</details>

---
_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._
