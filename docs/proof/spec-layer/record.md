<!-- behaviorproof-report -->
<!-- behaviorproof-digest:c34aed61641e -->

## 🧭 BehaviorProof

**24 files reach no known behaviour** · advisory

### 🛠️ Code changed under these behaviours

- 24 files reach no known behaviour: `dist/artifact.js`, `dist/capture.js`, `dist/cli.js`, `dist/english.d.ts`, `dist/english.js`, `dist/index.d.ts`, `dist/index.js`, `dist/policy.js`, `dist/pr-body.d.ts`, `dist/pr-body.js`, …and 14 more in `report.json`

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
<summary>Scores, suite, gaps, and agent actions</summary>

- **Changed tests:** 0 · 100% of behaviours mapped
- **Whole suite:** 8 tests · 100% readability · 100% behaviour orientation · 0 below 70 — see `inventory.md`
- **Spec:** 6 of 8 stated behaviours proven · 75% spec coverage · 2 proven behaviours not stated

</details>

---

_Only changed E2E tests are shown. Full evidence: `report.json` and `inventory.md`._
