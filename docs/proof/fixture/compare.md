# Spec comparison — `HEAD`

**8 stated behaviours** · 6 proven · 75% spec coverage · 11 proven behaviours not stated

Stated intent measured against the behaviour the suite proves. This comparison is advisory everywhere: it never changes a commit status.

## Stated but not proven — 2

The spec asks for these and no verified test pins them.

- **Given a session is live, when the user joins it, then the live session view opens.**
  - `join-live-session` · `.behaviorproof/specs/live-sessions.md:16` · no accepted behaviour carries this key
- **Given the user is in a live session, when the user mutes the session, then the control offers to unmute.**
  - `mute-toggle` · `.behaviorproof/specs/live-sessions.md:21` · no accepted behaviour carries this key

## Proven but not stated — 11

The suite pins these and no spec entry asks for them.

- **Given a PR changes only CI, docs or BehaviorProof setup, when its captured facts contain no blocking loss of proof, then the record groups those files in a short display and says the record failed for any pending catalogue wording, naming its tests and what clears it, without changing policy.**
  - `bp-3791dad7` · no spec entry states it
  - `product-e2e/compact-record-e2e.ts:1` — "CI docs or setup changes group files in a short display and name pending catalogue wording"
- **Given a pull request adds an end-to-end test, when a reviewer reads the record, then the test appears under “New behaviours proven by E2E” as a Given/When/Then sentence, followed by its file and title.**
  - `bp-38bc6b4b` · no spec entry states it
  - `product-e2e/new-behaviour-record-e2e.ts:1` — "An added E2E test shows as a new behaviour in given, when and then words, with its file and title"
- **Given a pull request changes production code under an accepted behaviour and leaves its test alone, when a reviewer reads the record, then that behaviour is listed under “Code changed under these behaviours”.**
  - `bp-435fe437` · no spec entry states it
  - `product-e2e/code-moved-record-e2e.ts:1` — "An accepted behaviour is listed under changed code when its code moves and its test does not"
- **Given a pull request changes what an existing end-to-end test checks, when a reviewer reads the record, then the entry shows what the test checked before and what it checks now, in the pull request's own words when it declares the change, and says plainly when it does not, even when the pull request declares another test's change, while one declared sentence that covers several changed tests…**
  - `bp-68bc0234` · no spec entry states it
  - `product-e2e/changed-behaviour-record-e2e.ts:1` — "A changed E2E test shows what it checked before and checks now, and whether the PR declared it"
- **Given a pull request has captured E2E evidence and a behaviour declaration, when the reviewer generates the full BehaviorProof record, then the opening states what the evidence shows about behaviour change and declared proof and missing or pending proof stays visible and blocking mode explains what it waits for.**
  - `bp-bf976ff4` · no spec entry states it
  - `product-e2e/headline-record-e2e.ts:1` — "Full records answer behaviour change first and count declared behaviours with E2E proof"
- **Given a pull request deletes an end-to-end test, when a reviewer reads the record, then the behaviour appears under “Behaviours no longer pinned”.**
  - `bp-c815320b` · no spec entry states it
  - `product-e2e/lost-behaviour-record-e2e.ts:1` — "A deleted E2E test shows as a behaviour the suite no longer pins"
- **Given a React and TypeScript app records its Playwright run in Chromium against Vite's dev server with the shipped recorder, and a pull request changes one component line its test runs and one no test runs, when a reviewer reads the record, then the accepted behaviour says which test runs the first line, naming the file and line and the record says no test runs the second line.**
  - `linked-code-record` · no spec entry states it
  - `product-e2e/linked-code-record-e2e.ts:1` — "A changed React line names the test that ran it, and a changed line no test runs is named too"
- **Given Playwright titles contain prose punctuation and accented letters, when capture grades the titles, then prose titles remain readable and code-like titles lose readability points.**
  - `prose-title-grading` · no spec entry states it
  - `product-e2e/prose-titles-e2e.ts:1` — "Prose punctuation and accented test titles remain readable when capture grades them"
- **Given Playwright assertions use scoped semantic locators, implementation state, or spies, when capture grades the assertions, then scoped semantic locators count as product targets and implementation assertions lose orientation points.**
  - `scoped-locator-grading` · no spec entry states it
  - `product-e2e/scoped-locators-e2e.ts:1` — "Scoped semantic locators count as product targets when capture grades assertions"
- **Given a guest opens the session view, when the page loads, then the session heading is visible.**
  - `session-heading-guest` · no spec entry states it
  - `fixture/e2e/live.spec.ts:12` — "shows the session heading for the guest view"
- **Given the user opens the live session view, when the page loads, then the session heading is visible.**
  - `session-heading-live` · no spec entry states it
  - `fixture/e2e/live.spec.ts:12` — "shows the session heading for the live view"

## Proven — 6

Stated by the spec and pinned by a test that runs.

- **Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible and the live session is listed.**
  - `session-list` · Finding a session
  - `fixture/e2e/sessions.spec.ts:5` — "shows the session list"
- **Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible.**
  - `expired-session-refusal` · Joining a session
  - `fixture/e2e/sessions.spec.ts:11` — "refuses to join an expired session"
- **Given the visitor is a guest, when the visitor opens a session, then the join button is hidden and a sign-in prompt is visible and a guest notice is shown.**
  - `guest-join-hidden` · Joining a session
  - `fixture/e2e/sessions.spec.ts:23` — "hides the join button for guests"
- **Given a session link is malformed, when the user opens it, then an error page is shown.**
  - `malformed-link` · Joining a session
  - `fixture/e2e/sessions.spec.ts:30` — "shows an error page for a malformed session link"
- **Given a listener loses connectivity during a live session, when the listener reconnects, then the session shows as connected and the transcript becomes visible.**
  - `listener-reconnect` · Session resilience
  - `fixture/e2e/live.spec.ts:5` — "resumes the transcript after reconnect"
- **Given the user is on the new session form, when the user names the session and submits the form, then a confirmation that the session was created is visible.**
  - `session-creation` · Creating a session
  - `fixture/e2e/new-session.spec.ts:3` — "creates a new session from the form"

---
_Spec coverage is proven entries over stated entries. It is a fourth number, never blended into test readability, behaviour orientation, or mapping completeness._
