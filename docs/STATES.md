<!-- Moved out of README.md so the front page stays short. -->

# Every report state, live

States 1 to 14 come from real pull requests in BehaviorProof's development history, against the fixture suite. Issue and pull request numbers such as #60 refer to BehaviorProof's private development history, not to this repository's issues, so they are plain text. States 15 to 29 are synthetic, because no live pull request can produce them yet (below). Every screenshot is rendered with `pnpm run record:render`, and the status line in each header is the `BehaviorProof` commit status. Each state is one of three kinds, and its header says which:

- **Live:** the exact comment the report workflow posted, saved beside the screenshot, with the commit status GitHub recorded for that head commit.
- **Synthetic:** made from a synthetic capture and synthetic test results, not from a pull request. The header reads "Synthetic". See "Test results, from synthetic inputs" below.
- **Recaptured:** the record the current action code produces for that pull request. It is made by running `behaviorproof capture` and then `behaviorproof report` on the pull request's exact base and head commits and its description, the same path the trusted workflow runs. The header reads "recaptured from #N at <sha> · not a posted comment". Its status is the one the action's status step computes for that record. For every recaptured state its state and verdict match what GitHub recorded on the original run. Since #110, the description also names the summary line's need-a-look count when there is one: states 4, 7, 9, and 10 end with it, and state 14's description, which would otherwise say nothing changed, is only the count.

When review is required with no changed test or E2E support file, the status now
says `Advisory: code changed; no E2E proof changed`, or
`Code changed; no E2E proof changed. Sign-off needed in the PR report` in blocking
mode. A need-a-look count still follows those words. Only the description changes;
the verdict, waiting state and approval rules stay the same. The table below
keeps the descriptions recorded for its historical examples.

A pull request never shows its own change to the report. The privileged report workflow checks out the **default branch's** action code and runs it against the pull request's refs, because it must never execute pull-request code ([ADR 0001](../.agents/adr/0001-read-token-capture-write-token-report.md)). So a change to the record appears live one pull request later, on the first one opened after it merges. The dogfood pull requests behind states 1 to 11 are closed, so after the core grid landed (#97 to #100) the gallery was recaptured from their refs (#101) rather than re-posted on them. When #110 took the status out of the heading and counted support files apart in the caution, states 2 to 10 and 14 were recaptured again the same way. When #148 moved a new test skipped in code under **New behaviours not pinned**, state 7, the only state with one, was recaptured again. States 1 to 11 predate the caution headings (#604) and still show the single heading "This record is incomplete or inconsistent".

| #   | State                                                             | Pull request                                                          | Kind                       | Commit status                                                                      |
| --- | ----------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------- |
| 1   | No production code or E2E changes                                 | #57   | recaptured                 | success · Advisory: no behaviour changes found                                     |
| 2   | New test, declared and catalogued                                 | #58   | recaptured                 | success · Advisory: behaviour changes found                                        |
| 3   | Undeclared, unreadable, unread                                    | #59   | recaptured                 | success · Advisory: behaviour findings need attention                              |
| 4   | All six contract verdicts                                         | #60   | recaptured                 | success · Advisory: behaviour findings need attention · 4 need a look              |
| 5   | Deleted test and changed support file                             | #61   | recaptured                 | success · Advisory: behaviour findings need attention                              |
| 6   | Declared without proof, accepted proof gone                       | #62   | recaptured                 | success · Advisory: behaviour findings need attention                              |
| 7   | An accepted behaviour stops running                               | #63   | recaptured                 | success · Advisory: behaviour findings need attention · 1 needs a look             |
| 8   | Twelve new tests, source capped                                   | #64   | recaptured                 | success · Advisory: behaviour findings need attention                              |
| 9   | Blocking: review required, approval checkbox                      | #66   | recaptured                 | failure · Behaviour changes need sign-off in the PR report · 1 needs a look        |
| 10  | Blocking: blocked, no checkbox                                    | #67   | recaptured                 | failure · Behaviour coverage is incomplete and cannot be approved · 1 needs a look |
| 11  | Blocking: nothing to review                                       | #68   | recaptured                 | success · No behaviour changes require review                                      |
| 12  | A bot's approval is refused                                       | #66   | live, 0.3.0                | unchanged                                                                          |
| 13  | Production code changed, no E2E proof changed                     | #108 | live                       | success · Advisory: no behaviour changes found                                     |
| 14  | Code changed under these behaviours, the reach map changed        | #109 | recaptured                 | success · Advisory: 8 need a look                                                  |
| 15  | Test results: none yet, no scenario touched                       | —                                                                     | synthetic                  | success · No behaviour changes require review                                      |
| 16  | Test results: none yet, a new scenario waits                      | —                                                                     | synthetic                  | pending · Waiting for test results for this commit                                 |
| 17  | Test results: passed, no scenario touched                         | —                                                                     | synthetic                  | success · No behaviour changes require review                                      |
| 18  | Test results: passed on a new scenario                            | —                                                                     | synthetic                  | failure · Behaviour changes need sign-off in the PR report                         |
| 19  | Test results: failed on an untouched accepted entry               | —                                                                     | synthetic                  | failure · Behaviour coverage is incomplete and cannot be approved                  |
| 20  | Test results: failed on a new scenario                            | —                                                                     | synthetic                  | failure · Behaviour changes need sign-off in the PR report                         |
| 21  | Test results: did not run on an untouched accepted entry          | —                                                                     | synthetic                  | failure · Behaviour coverage is incomplete and cannot be approved                  |
| 22  | Test results: did not run on a new scenario                       | —                                                                     | synthetic                  | failure · Behaviour changes need sign-off in the PR report                         |
| 23  | Test results: timed out on an untouched accepted entry            | —                                                                     | synthetic                  | failure · Behaviour coverage is incomplete and cannot be approved                  |
| 24  | Test results: timed out on a new scenario                         | —                                                                     | synthetic                  | failure · Behaviour changes need sign-off in the PR report                         |
| 25  | Test results: several rows for one test, the worst wins           | —                                                                     | synthetic                  | failure · Behaviour changes need sign-off in the PR report                         |
| 26  | Test results: rows that match no captured test                    | —                                                                     | synthetic                  | failure · Behaviour changes need sign-off in the PR report                         |
| 27  | Test results: unreadable, so none                                 | —                                                                     | synthetic                  | pending · Waiting for test results for this commit                                 |
| 28  | Test results: the pull request changes its own test workflow      | —                                                                     | synthetic                  | failure · No E2E proof changed. Sign-off needed in the PR report                         |
| 29  | Test results: none yet, a new scenario waits, advisory mode       | —                                                                     | synthetic                  | success · Advisory: behaviour changes found                                        |
| 30  | Complete coverage                                                 | —                                                                     | synthetic (fixture-shaped) | success · Advisory: 8 need a look                                                  |
| 31  | Incomplete coverage                                               | —                                                                     | synthetic (fixture-shaped) | success · Advisory: 8 need a look                                                  |
| 32  | Refused coverage                                                  | —                                                                     | synthetic (fixture-shaped) | success · Advisory: 8 need a look                                                  |
| 33  | Coverage expands a code-only record                               | —                                                                     | synthetic (fixture-shaped) | success · Advisory: no behaviour changes found                                     |

States 9 to 11 were first captured live with the repository temporarily switched to `enforcement: blocking` (#65), then returned to advisory (#69). They are recaptured with `--enforcement blocking`. How each recapture was made, with its exact refs, is in [`proof/dogfood/RECAPTURE.md`](proof/dogfood/RECAPTURE.md).

Not yet shown live: **renamed** and **tidied** changes in blocking mode, still asking for **Approve catalogue changes**. No real pull request in this repository holds only quiet changes, and capturing one live needs a follow-up dogfood pull request while the repository is switched to blocking. Until then, the end-to-end dogfood test (`test/dogfood.test.ts`, "one realistic PR exercises every row of the core grid") proves that record in code, checkbox included.

## 1. No production code or E2E changes

A documentation-only pull request. Since #97 it gets the one-line record and nothing else: no heading, no summary line, no details, no checkbox. The status is green.

![State 1: the one-line record, no production code or E2E changes](proof/dogfood/01-no-e2e-change.png)

## 2. A new test, declared and catalogued

The happy path. One new test pins one new behaviour, the pull request declares it in the author's own words — "given nobody has typed a name yet" — and the same pull request commits the catalogue entry. The declaration is matched to the test through the entry's approved ID, so the entry reads `declared` in the accepted wording, with the test itself one click below. The summary line reads `1 new behaviour pinned · advisory`.

![State 2: one new behaviour pinned and declared](proof/dogfood/02-added-declared.png)

## 3. Undeclared, unreadable, and unread

A careless test pull request. `chk_mute_v2` has a code-like title, a CSS id, an arbitrary wait, and an assertion on an attribute string. Its derived sentence ends in "capture cannot describe an asserted outcome" because nothing in the code names an outcome, and the block below shows exactly why it scores 30. A loop generates more tests from a title the capture cannot evaluate, so that entry is reported as unread rather than dropped.

![State 3: an unreadable test and an unread loop](proof/dogfood/03-undeclared-unreadable.png)

## 4. All six contract verdicts on one pull request

Six tests change in six different ways; only the widening is declared.

| Test                                   | Verdict           | What the record shows                                                              |
| -------------------------------------- | ----------------- | ---------------------------------------------------------------------------------- |
| refuses to join an expired session     | `widened`         | one outcome added; declared, so no drift warning                                   |
| shows the session list                 | `kept`            | **tidied**: only `waitForLoadState` changed, which the capture does not read       |
| hides the join button for guests       | `narrowed`        | the sign-in prompt is no longer asserted. **Breaks P8.**                           |
| resumes the transcript after reconnect | `changed`         | one outcome swapped for another. **Breaks P8.**                                    |
| shows an error page for a … link       | `retitled`        | **renamed**: same body, new name; the catalogue test ID was updated in the same PR |
| creates a new session from the form    | `journey changed` | a step added, the asserted outcomes unmoved                                        |

Since #99 the record labels two of these verdicts quietly: `retitled` reads **renamed** and `kept` reads **tidied**, and `report.json` keeps the verdict names. Neither moves any captured proof, so neither carries the **undeclared** badge, joins the undeclared count, or appears in the caution block, and neither is a hard failure. The summary line counts them on their own: `4 behaviours changed (3 undeclared) · 4 need a look · 1 renamed · 1 tidied · 1 support file changed`. The other four verdicts are flagged exactly as before, and the status is the same. Its description ends with the summary line's count, `· 4 need a look` (#110). The caution counts the changed support file on its own line, `1 support file not declared in the PR description`, and no longer among the changed tests.

![State 4: widened, tidied, narrowed, changed, renamed, and journey changed](proof/dogfood/04-contract-verdicts.png)

This historical example recaptures #60 from its exact refs using the #110 reporting code, so it shows the counts-first format. The saved screenshot came in with commit `4dfe9d8`. It was the README's first picture until the README opened with [a run of the current build](readme-example/) instead.

## 5. A deleted test and a changed support file

A behaviour is unpinned on purpose: the test and its catalogue entry go together, so the record shows it under **Behaviours no longer pinned** with the deleted code beneath it and a sign-off gap for the catalogue removal. The helper change is declared under `## E2E support changes` and appears as a declared support entry.

![State 5: a lost behaviour and a declared support file](proof/dogfood/05-deleted-and-support.png)

## 6. Declared without proof, accepted proof deleted

The two hard failures the gate can never approve: a declaration no test proves, and a deleted test whose catalogue entry stays accepted. Both are named in the caution block.

![State 6: declared without proof, accepted proof deleted](proof/dogfood/06-hard-failure.png)

## 7. An accepted behaviour stops running

Marking a test `test.skip` changes no captured step or assertion, so before #45 the contract check called it `kept` while an accepted behaviour quietly stopped being proved. Here the record reads `narrowed` with a P8 breach, hard-fails `listener-reconnect` as proved only by a test that does not run, badges both entries **does not run**, and the diff shows the single changed word. The summary line ends its segments with `2 tests that do not run`. The new `test.fixme` test proves nothing, so since #148 it sits under **New behaviours not pinned**, not **New behaviours pinned**, and the summary line opens `1 new behaviour not pinned`. The status is unchanged.

![State 7: a skipped test reported as proving nothing](proof/dogfood/07-skipped.png)

## 8. Twelve new tests, source capped

Twelve tests arrive at once. The record shows ten test blocks and says so: `**Test source:** shown for 10 of 12 entries to keep this comment readable; every block is in report.json`. The undeclared entries collapse into a single caution line rather than twelve. Since #299 the record says this under each section instead, for example `Test source is held back for 2 of these entries to keep this comment short. Every block is in report.json.`, and picks the held-back entries fairly across files. The screenshot predates that.

![State 8: the source cap holding a large pull request readable](proof/dogfood/08-large-pr-source-cap.png)

## 9. Blocking mode: review required

Under `enforcement: blocking`, a declared and catalogued widening still waits for a person: the deterministic reviewer never classifies a changed test as `preserved`. Its summary line ends `blocking: waiting for approval`, which since #110 is the one place the record states its status: the heading is plain `BehaviorProof`. It carries the **Approve catalogue changes** checkbox, and the status fails, reading `Behaviour changes need sign-off in the PR report · 1 needs a look`, until a write-access human ticks it.

![State 9: blocking mode, review required, approval checkbox](proof/dogfood/09-blocking-review-required.png)

## 10. Blocking mode: blocked

The same narrowing as state 4, undeclared, under blocking mode. Its summary line ends `blocking: cannot be approved until repaired`, the one place the record states its status. It carries the hard-failure marker, it offers no checkbox, and the status reads `Behaviour coverage is incomplete and cannot be approved · 1 needs a look`.

![State 10: blocking mode, blocked, no checkbox](proof/dogfood/10-blocking-blocked.png)

## 11. Blocking mode: nothing to review

A documentation-only pull request while the repository is gated. It gets the same one-line record as state 1. No sign-off is asked for and the status is green.

![State 11: blocking mode, the one-line record](proof/dogfood/11-blocking-no-changes.png)

## 12. A bot's approval is refused

The session that produced the 0.3.0 gallery writes to GitHub as a GitHub App. It ticked the approval checkbox on state 9 by editing the comment through the API. The approve workflow fired and was **skipped** by its `sender.type == 'User'` condition: no approval annotation was written and the commit status did not move. The gate fails closed for non-human editors; a person with write access is the only route to the green `Approved by @user` status.

This state is an event, not a record, so it is not recaptured: the screenshot is the live comment from 0.3.0 and still shows that record's wording, including the checkbox's earlier name, **Approve behaviour-map changes**. In the saved text, `12-bot-edit-ignored.md`, only the run link was changed, to name the repository's current owner; that run may not open. Run IDs and the exact status timestamps are in [`12-bot-edit-ignored.evidence.md`](proof/dogfood/12-bot-edit-ignored.evidence.md).

![State 12: a checkbox ticked by a bot, run skipped, status unchanged](proof/dogfood/12-bot-edit-ignored.png)

## 13. Production code changed, no E2E proof changed

The second one-line record, live. #108 changed BehaviorProof's own code and no E2E test or support file. None of that code reaches a behaviour the fixture suite proves, so nothing else would render: the record is one line, and the status is green. Captured before #376: the line now also names the changed files, as in states 15 and 17.

![State 13: the one-line record, production code changed and no E2E proof changed](proof/dogfood/13-production-code-only.png)

## 14. Code changed under these behaviours, from the dogfood reach map

#109 gave this repository its reach map and split the fixture app into one module per page, with every page's HTML unchanged and no test touched. Its own record was posted live (the comment). After #110 it is shown recaptured from the pull request's final head, `fb25c51`. Apart from the heading, it is identical to the live comment. It is the core grid's No/Yes row eight times over: every accepted behaviour has product code that moved under it while its test did not, each with the files and the test that pins it. The mute control is deliberately unmapped, so it is the section's last line: `1 file reaches no known behaviour: fixture/app/mute.mjs`. The pull request also changes the map itself, so the record names every added prefix under **Reach map changed**.

The summary line reads `8 under changed code · 8 need a look · 1 file reaches no known behaviour · advisory`. Reach never changes a status: no test changed, so the status stays green, as it is for a pull request without the map. Before #110 its description, `Advisory: no behaviour changes found`, read as if nothing needed a look. It now gives the summary line's count instead: `Advisory: 8 need a look`.

![State 14: eight behaviours under changed code, the unmapped mute control last, and the reach map change](proof/dogfood/14-code-changed-under-behaviours.png)

## Test results, from synthetic inputs

States 15 to 29 show the test results contract (ADR 0007, Spec #113). No live pull request in this repository can produce them: the `results` command emits them for Cucumber, but this repository has no scenarios. Each one is **synthetic**. A synthetic capture holds two tests that need results: "pays by card", an accepted entry, and "refunds a payment". A synthetic results artifact goes with it. Both run through the real `report` command, given the input the action's lookup step hands over, and then through the report action's shipped gate, upsert and status scripts. All but state 29 run in blocking mode. Each state links its record exactly as posted, its `report.json` and its status, and [`test/results-goldens.test.ts`](../test/results-goldens.test.ts) checks all three byte for byte. How they were made is in [`proof/dogfood/RECAPTURE.md`](proof/dogfood/RECAPTURE.md).

The states come in pairs for each outcome. In the first, the pull request touches no scenario: it changes `src/checkout.ts`, and the results are for the untouched accepted entry. In the second, it adds "refunds a payment", declares it, and commits its catalogue entry, while the accepted entry passes. A failed or timed-out result on a new scenario leaves it not pinned, a gap, and never a hard failure (CoS ruling on #113). Because the pull request commits that entry, accepting the report would keep it (the keep rule, CoS ruling on #129). The heading says what the entry says (#146): a new scenario with no results yet, or whose results failed, did not run or timed out, sits under **New behaviours not pinned** and the summary line counts it as `1 new behaviour not pinned`. Only passed results put it under **New behaviours proven by E2E**.

### 15. No test results yet, no scenario touched

The test workflow is still running. The pull request adds or changes no scenario, so it never waits for results: the accepted entry is only not proven yet, which is never a failure, and the record is the one-line record. `report.json` says `"mapping": "not-proven-yet"` and `{ "readable": false, "reason": "no completed run of the test workflow for the head commit" }`. Record: [`15-results-none-untouched.md`](proof/dogfood/15-results-none-untouched.md) · [`report.json`](proof/dogfood/15-results-none-untouched.report.json) · status `success · No behaviour changes require review`.

![State 15: synthetic, no test results yet on a pull request that touches no scenario](proof/dogfood/15-results-none-untouched.png)

### 16. No test results yet, a new scenario waits

The same running test workflow, on the pull request that adds a scenario. Blocking mode waits: the opening reads `Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour. · blocking: waiting for test results`, and the entry, under **New behaviours not pinned**, says `No test results for this commit yet`. The folded details name what it waits for: ``- **Test results:** waiting for the `test-results` artifact from the `Tests` workflow.`` The record carries the hidden `<!-- behaviorproof-waiting -->` marker and no approve box, and the status is `pending`. When a person with write access edits the comment, the approve workflow refuses it and writes no status. Record: [`16-results-waiting.md`](proof/dogfood/16-results-waiting.md) · [`report.json`](proof/dogfood/16-results-waiting.report.json) · status `pending · Waiting for test results for this commit`.

![State 16: synthetic, a new scenario waits for its test results, pending](proof/dogfood/16-results-waiting.png)

**Results arriving.** When the tests finish and pass for the same commit, the next report run re-renders the same comment as state 18, and the digest changes (`c955c090ca98` to `3fd234f55dbe`). An approval bound to the waiting record's digest no longer matches, so it reopens, and the status moves from `pending` to `Behaviour changes need sign-off in the PR report`, never to green. Capture-first (state 16, then 18) and tests-first (18 twice) end with the same record, `report.json` and status.

### 17. Passed, no scenario touched

Passing results on the untouched accepted entry are proof beside the static rule, and they change nothing else: the one-line record and a green status. Record: [`17-results-passed-untouched.md`](proof/dogfood/17-results-passed-untouched.md) · [`report.json`](proof/dogfood/17-results-passed-untouched.report.json) · status `success · No behaviour changes require review`.

![State 17: synthetic, passing results on a pull request that touches no scenario](proof/dogfood/17-results-passed-untouched.png)

### 18. Passed on a new scenario

The new entry carries the source sentence once: `Test results are from this pull request's own CI run.` A passing result moves the pull request to waiting for approval, never to green. The summary line ends `blocking: waiting for approval`, the approve box renders, and only a person's approval of this exact commit and digest turns it green. Record: [`18-results-passed-added.md`](proof/dogfood/18-results-passed-added.md) · [`report.json`](proof/dogfood/18-results-passed-added.report.json) · status `failure · Behaviour changes need sign-off in the PR report`.

![State 18: synthetic, passing results on a new scenario, waiting for approval](proof/dogfood/18-results-passed-added.png)

### 19. Failed on an untouched accepted entry

The accepted entry has no passing proof, so the existing rule hard-fails it: `Accepted catalogue behaviour pays-by-card no longer has complete E2E proof.` The failure itself is a sentence in the folded gap list, never in the caution: `Test "pays by card" (e2e/payment.spec.ts) failed: "expected "Payment complete" to be visible".` Record: [`19-results-failed-untouched.md`](proof/dogfood/19-results-failed-untouched.md) · [`report.json`](proof/dogfood/19-results-failed-untouched.report.json) · status `failure · Behaviour coverage is incomplete and cannot be approved`.

![State 19: synthetic, a failed result on an accepted entry nobody touched, a hard failure](proof/dogfood/19-results-failed-untouched.png)

### 20. Failed on a new scenario

The new scenario is not pinned: its behaviour is `partial` with `"resultsTookProof": true`, and the failure sentence is its gap. There is no hard failure, because the pull request's own CI is already red, so the record still waits for approval. Record: [`20-results-failed-added.md`](proof/dogfood/20-results-failed-added.md) · [`report.json`](proof/dogfood/20-results-failed-added.report.json) · status `failure · Behaviour changes need sign-off in the PR report`.

![State 20: synthetic, a failed result on a new scenario, not pinned](proof/dogfood/20-results-failed-added.png)

### 21. Did not run on an untouched accepted entry

Results that show the accepted entry's test did not run make it not proof, and the existing hard-failure rule applies. Did not run has no sentence of its own. Record: [`21-results-did-not-run-untouched.md`](proof/dogfood/21-results-did-not-run-untouched.md) · [`report.json`](proof/dogfood/21-results-did-not-run-untouched.report.json) · status `failure · Behaviour coverage is incomplete and cannot be approved`.

![State 21: synthetic, an accepted entry whose test did not run, a hard failure](proof/dogfood/21-results-did-not-run-untouched.png)

### 22. Did not run on a new scenario

The new scenario is not pinned, and segment 10 counts it: `1 new behaviour not pinned · 1 test that does not run`. Readable results with no row for the test read exactly the same. Record: [`22-results-did-not-run-added.md`](proof/dogfood/22-results-did-not-run-added.md) · [`report.json`](proof/dogfood/22-results-did-not-run-added.report.json) · status `failure · Behaviour changes need sign-off in the PR report`.

![State 22: synthetic, a new scenario that did not run, counted in segment 10](proof/dogfood/22-results-did-not-run-added.png)

### 23. Timed out on an untouched accepted entry

Once results exist, a timeout on any accepted entry hard-fails, whichever pull request it is. The timeout is a sentence in the gap list: `Test "pays by card" (e2e/payment.spec.ts) timed out after 5.0s: "waiting for PaymentCompleted".` Record: [`23-results-timed-out-untouched.md`](proof/dogfood/23-results-timed-out-untouched.md) · [`report.json`](proof/dogfood/23-results-timed-out-untouched.report.json) · status `failure · Behaviour coverage is incomplete and cannot be approved`.

![State 23: synthetic, a timeout on an accepted entry nobody touched, a hard failure](proof/dogfood/23-results-timed-out-untouched.png)

### 24. Timed out on a new scenario

The new scenario is not pinned, with the timeout as its gap, `Test "refunds a payment" (e2e/payment.spec.ts) timed out after 30.0s: "waiting for RefundIssued".`, and no hard failure. Record: [`24-results-timed-out-added.md`](proof/dogfood/24-results-timed-out-added.md) · [`report.json`](proof/dogfood/24-results-timed-out-added.report.json) · status `failure · Behaviour changes need sign-off in the PR report`.

![State 24: synthetic, a timeout on a new scenario, not pinned](proof/dogfood/24-results-timed-out-added.png)

### 25. Several rows for one test, the worst wins

Shards and projects give several rows per test. They collapse in the fixed order timed out, failed, passed, did not run. The accepted test's passed and did-not-run rows read as passed. The new test's passed, failed and two timed-out rows read as timed out, and the sentence takes the first timed-out row's message and duration: `… timed out after 12.0s: "waiting for RefundIssued on webkit".` One passed row does not pin it: the new test sits under **New behaviours not pinned**. Record: [`25-results-collapse.md`](proof/dogfood/25-results-collapse.md) · [`report.json`](proof/dogfood/25-results-collapse.report.json) · status `failure · Behaviour changes need sign-off in the PR report`.

![State 25: synthetic, several rows for one test collapsed worst-wins](proof/dogfood/25-results-collapse.png)

### 26. Rows that match no captured test

State 18's results plus two rows whose test IDs match no captured test. `report.json` lists them under `results.unmatched` and changes nothing else. The record is state 18's apart from the digest, and so is the status. Record: [`26-results-unmatched.md`](proof/dogfood/26-results-unmatched.md) · [`report.json`](proof/dogfood/26-results-unmatched.report.json) · status `failure · Behaviour changes need sign-off in the PR report`.

![State 26: synthetic, unmatched rows listed in report.json and changing nothing else](proof/dogfood/26-results-unmatched.png)

### 27. Unreadable results are no results

Results for another commit, every row passed, on the pull request that adds a scenario. They are unreadable, so they are no results and never proof: the record is state 16's apart from the digest, and it waits with `{ "readable": false, "reason": "the results are for another commit" }`. Every other unreadable case, all 24 reasons, gives the same record and a `pending` status. They are listed in [`27-results-unreadable.cases.md`](proof/dogfood/27-results-unreadable.cases.md). Record: [`27-results-unreadable.md`](proof/dogfood/27-results-unreadable.md) · [`report.json`](proof/dogfood/27-results-unreadable.report.json) · status `pending · Waiting for test results for this commit`.

![State 27: synthetic, results for another commit read as no results, waiting](proof/dogfood/27-results-unreadable.png)

### 28. The pull request changes its own test workflow

The pull request edits only `.github/workflows/tests.yml`, the workflow whose run produced its passing results. Without that edit it would get state 17's one-line record. With it, review is required, the record says `> This pull request changes the workflow that produced its own test results.`, and blocking mode waits for an approval of this exact record. `report.json` records `"workflowChanged": true`. Record: [`28-results-workflow-changed.md`](proof/dogfood/28-results-workflow-changed.md) · [`report.json`](proof/dogfood/28-results-workflow-changed.report.json) · status `failure · Behaviour changes need sign-off in the PR report`.

![State 28: synthetic, a pull request that changes its own test workflow needs review](proof/dogfood/28-results-workflow-changed.png)

### 29. No test results yet, a new scenario waits, advisory mode

State 16 in advisory mode (#146). Advisory mode never shows the waiting row, so the status is not `pending`: it follows the advisory description, `Advisory: behaviour changes found`, and stays `success`. The record still says it is waiting. It carries the hidden `<!-- behaviorproof-waiting -->` marker, the entry says `No test results for this commit yet` under **New behaviours not pinned**, and the folded details name the artifact and workflow it waits for. The summary line ends with advisory mode's own tail, `advisory`, and there is no approve box. Apart from that tail, the record is state 16's, and so are `report.json` and the digest. The approve workflow refuses it, as it does in blocking mode. Record: [`29-results-waiting-advisory.md`](proof/dogfood/29-results-waiting-advisory.md) · [`report.json`](proof/dogfood/29-results-waiting-advisory.report.json) · status `success · Advisory: behaviour changes found`.

![State 29: synthetic, a new scenario waits for its test results in advisory mode, success](proof/dogfood/29-results-waiting-advisory.png)

## Coverage, from synthetic fixture inputs

`pnpm exec tsx test/coverage-states.ts --write` builds these four states from tracked fixture files through capture, report and the shipped gate, upsert and status scripts.

### 30. Complete coverage

Synthetic (fixture-shaped). Tests run the changed refusal line, no test runs the mute edit, the import runs only in setup, and the layout comment keeps reach links.

[Record](proof/dogfood/30-coverage-complete.md) · [Report JSON](proof/dogfood/30-coverage-complete.report.json) · [Status](proof/dogfood/30-coverage-complete.status)

![Complete coverage](proof/dogfood/30-coverage-complete.png)

### 31. Incomplete coverage

Synthetic (fixture-shaped). The same edit has an incomplete recording. Test execution still names tests, setup is an observation, and no line is called unrun or setup-only.

[Record](proof/dogfood/31-coverage-incomplete.md) · [Report JSON](proof/dogfood/31-coverage-incomplete.report.json) · [Status](proof/dogfood/31-coverage-incomplete.status)

![Incomplete coverage](proof/dogfood/31-coverage-incomplete.png)

### 32. Refused coverage

Synthetic (fixture-shaped). The evidence names another commit. The record keeps its reach-map text and adds the refusal in details.

[Record](proof/dogfood/32-coverage-refused.md) · [Report JSON](proof/dogfood/32-coverage-refused.report.json) · [Status](proof/dogfood/32-coverage-refused.status)

![Refused coverage](proof/dogfood/32-coverage-refused.png)

### 33. Coverage expands a code-only record

Synthetic (fixture-shaped). A mute-only edit goes from the one-line record to the full record because complete evidence says no test runs that changed line.

[Record](proof/dogfood/33-coverage-code-only.md) · [Report JSON](proof/dogfood/33-coverage-code-only.report.json) · [Status](proof/dogfood/33-coverage-code-only.status)

![Coverage expands a code-only record](proof/dogfood/33-coverage-code-only.png)

## Findings the dogfood produced

Reading the suite for real found defects that unit tests had not. Each one is fixed on `main` with a regression test:

- Adding an `ignore` path reported the repository's own unit tests, which quote Playwright source inside strings, as 32 lost behaviours (#11).
- A declaration that matched a committed catalogue entry word for word was still reported as unproven, because only title words were compared (#11).
- A `+` diff marker rendered as a nested bullet on GitHub, and a retitled test counted as one lost and one new behaviour (#19).
- Helpers, page objects, `test.step`, and loop-generated tests were invisible or unread, and a deleted test paired with an unrelated new one on a single shared word (#24).
- A retitle hard-failed until the catalogue ID was edited by hand, and a declaration only matched title words (#26).
- A declaration matched by meaning was still reported as "omitted from the assessment" by the final policy check, and a reviewer could prove a declaration with any complete test; evidence must now match the declaration's wording in code (#29).
- A declaration that fuzzily matched two similar tests was resolved to the first catalogue entry in file order, pinning a new test under an older entry's wording; a committed entry carrying the declaration's wording now wins outright (#32).
- Every Playwright modifier made a test declaration invisible: `test.skip` and `test.fixme` tests were dropped, `test.describe.skip` lost its suite name while its tests scored full marks, and a `test.skip()` call in a body left a test scoring 100 (#45).

Back to the [README](../README.md).

The folded gap list and Action gaps box cover this pull request’s gaps. Gaps in untouched tests are counted on Whole suite and remain in `report.json`, with the same sign-off rules.
