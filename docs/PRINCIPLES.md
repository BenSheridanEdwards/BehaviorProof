# E2E test principles

BehaviorProof grades every end-to-end test against these principles. Each
principle has a stable ID. Every score deduction in a report names the
principle it enforces, so a reader can trace a low score to a rule.

The scores are deterministic. No model sets a score or applies a principle.

## Readability principles

A test a human cannot read produces a record a human cannot trust.

| ID  | Principle                                   | What the capture checks                                                               | Deduction |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------- | --------: |
| P1  | **Name the behaviour.**                     | The title reads as prose about the user, not as code, and has at least three words.   |       −25 |
| P5  | **Find elements the way a user does.**      | Fewer than half of the actions target a named product element (role, label, text).    |       −20 |
| P6  | **Wait for state, not time.**               | The test calls `waitForTimeout` instead of waiting for an observable state.           |       −15 |
| P7  | **Every asserted outcome must be sayable.** | Capture reads no assertion, or no asserted outcome can be described in plain English. |       −30 |
| P7  |                                             | Fewer than half of the asserted outcomes can be described in plain English.           |       −15 |

## Behaviour-orientation principles

A behaviour-oriented test proves what the user experiences, not how the code
does it.

| ID  | Principle                              | What the capture checks                                                            | Deduction |
| --- | -------------------------------------- | ---------------------------------------------------------------------------------- | --------: |
| P2  | **Act as the user acts.**              | The test performs no user or product action (navigation, click, fill, press, ...). |       −30 |
| P3  | **Assert what the user can observe.**  | Capture reads no assertion in the test.                                            |       −35 |
| P4  | **Never assert internals.**            | The test asserts on a spy, a call count, or internal state instead of the product. |       −20 |
| P5  | **Find elements the way a user does.** | The test uses structural selectors and no semantic locator at all.                 |       −15 |

A test without a user action “never does anything as the user”. A test without
a captured outcome “never checks a result”. Either gap means “it does not prove
a behaviour yet”.

## Script principles

For configured script tests, the script run is the product action for P2, so
capture does not deduct for missing browser actions. Proof still needs an
asserted outcome. A script with only failure guards, or read from exported
roots, stays captured with `guardOutcomesOnly: true` and is not proof. Literal
conditions, environment, argument and platform prerequisites, and timeout
checks are not outcomes. A local check that only logs supplies no proof.

P8 compares normalised condition sources, assertion methods and expected
values behind script outcome names. A value or condition change under the
same title is changed and breaks P8, even when its name is unchanged.

## Contract principle

| ID  | Principle                    | What the capture checks                                                                                                                                    |
| --- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P8  | **One title, one contract.** | A test that keeps its title keeps its asserted outcomes. When the asserted outcomes change under the same title, the report shows the change. `report.json` records the P8 breach. |

The record names no rule number. When the pull request declares the change,
the entry's Now is the declared sentence, unless accepted wording fits the
new test, and it says nothing about the title. When the pull request does
not declare it, the entry says the test proves something different (or less)
under the same title, and the pull request does not say so.

P8 is not a score. It is a change check. For every modified test the report
compares the base and head versions and gives one verdict:

| Verdict           | Meaning                                                                                                                                                                                                           |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `retitled`        | The title changed. The body is identical. The proof did not change.                                                                                                                                               |
| `kept`            | The captured steps, in first-occurrence order with repeat counts, and asserted outcomes are identical, and at least one version asserts an outcome capture can read. Only code the capture does not read changed. |
| `journey-changed` | The captured steps changed, including first-occurrence order or repeat counts. The asserted outcomes are the same.                                                                                                |
| `widened`         | Outcomes were added. No outcome was removed. The test now proves more.                                                                                                                                            |
| `narrowed`        | Outcomes were removed. No outcome was added. The test now proves less. **P8 is broken.**                                                                                                                          |
| `changed`         | Outcomes were added and removed. The test now proves something different. **P8 is broken.**                                                                                                                       |

When neither version asserts an outcome capture can read and the body changes
without changing captured steps, the verdict is `changed` with
`outcomesUnreadable`, without a P8 breach.

When a test does not run at either revision and its checks change, the verdict
is `changed` with `notRunning`, without a P8 breach. See
[Tests that do not run](#tests-that-do-not-run). When the head commit's
results say the test did not run and the verdict would be `widened`,
`narrowed` or `changed`, it becomes `changed` with `didNotRun`. A contract
that broke still breaks P8.

When only matcher names are added and no captured outcome changes, the verdict
is also `widened`, unless a matcher count falls or an unreadable state option is
present. Capture counts written matcher calls so a replaced call cannot hide
behind a sibling with the same matcher name. A Playwright test that would
read as `kept` reads as `narrowed` when both revisions run and have complete
checks that count as proof, a matcher count falls, and no matcher count rises. The record
shows the before and after counts for the captured checks.
When both revisions run and have complete checks that count as proof, a test that would otherwise read as `kept` reads as `changed` when one matcher count falls and another rises, and the record shows both counts. This loss breaks P8 under the same title.
A test that adds an outcome and removes none reads as `widened`, even when a matcher count falls. When both revisions run and have complete checks that count as proof and a matcher count falls, `report.json` lists every count that moved, with a matcher missing from one revision counted as 0 calls there. The PR comment shows the first six: the first falling count, then the first rising count, then the rest in order. When more moved, it points to `report.json` for them. The record says the test proves more but has fewer written calls of an assertion. The verdict stays `widened` and P8 holds, because counts alone cannot tell a dropped call from a swapped matcher, such as `toContainText` becoming `toHaveText` (#626).
The exception is a test with an outcome capture cannot phrase whose set of matcher names also changes. For example, it keeps a visibility check whose option capture cannot read, drops a screenshot call, and adds a readable visibility check. It reads as `changed` even though it adds a readable outcome, and it breaks P8 under the same title. Under a new title it reads as `changed` without a P8 breach.
Counts do not prove that assertion arguments stayed the same.

A `kept` verdict is not proof that behaviour is preserved. The capture reads a
fixed Playwright vocabulary. A custom helper or a `page.evaluate` call can
change behaviour without changing a captured step. The report says so.

Capture lists each step phrase once, in first-occurrence order. Repeated
phrases keep their original text. An optional `stepCounts` list carries the
written count for each phrase in the same order, only when a phrase repeats.
It never enters derived wording or catalogue identity. The 100-step cap counts
unique phrases, and the text cap measures each original phrase. Counts are
counts as written: a loop body counts once, and `Promise.all` items count in
written order. The record says, for example, `~ written 2 times, now 1: clicks
the "Add to cart" button`. An interleaving change with the same
first-occurrence order and counts, such as A,B,A → A,A,B, still reads `kept`.
This limit is an owner decision.

A state assertion whose option capture cannot read, such as
`toBeVisible({ visible: shown })`, has no outcome phrase. It is still
an asserted outcome. Capture lists it by its target, `.not` and option, which
carry everything an earlier version built its phrase from. So losing, moving or
negating it changes the verdict as before. Beside such an outcome, a change to the
matcher names with only added outcomes reads as `changed`, not `widened`.
In that earlier version its phrase could equal the added one, so only the
names moved.

Two verdicts get a quiet label on the record. `retitled` shows as
**renamed** and `kept` shows as **tidied**, with no warning. The
verdict names in `report.json` do not change, and **renamed** is not the
`renamed` status of a moved test file. An undeclared renamed or tidied test is
no longer a hard failure, but blocking mode still asks for sign-off. The
other four verdicts are flagged as before.

## Backend scenario principles

These apply to Cucumber scenarios, whose Then is observed at an event or API
edge. P9 and P10 are not graded. Both need what a step definition does, and
capture reads only a scenario's text, never its step definitions.

A scenario is graded now on what its text shows. P1 reads its title, with an
outline placeholder such as `<amount>` counted as one word. P2 deducts when it
has no When step, P3 and P7 when it has no Then step, with the points above.
A Then step is plain English, so P7 never deducts for an outcome that cannot
be said. P4, P5 and P6 are not checked, since a step's text does not show
what its definition reads or how it waits.

| ID  | Principle                         | What the capture will check                                                                                                 |
| --- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| P9  | **Await the event, never sleep.** | The scenario waits a fixed time instead of awaiting the event or response it asserts.                                       |
| P10 | **Assert fields at the edge.**    | A Then asserts a database row, an internal call, or a call count instead of the fields of an emitted event or API response. |

## Tests that do not run

A test marked `test.skip` or `test.fixme`, sitting inside a skipped suite,
calling `test.skip()` in its body, or sitting in a suite or file that calls
`test.skip()`, proves nothing, however well it is written.
BehaviorProof captures it, marks it, and:

- keeps it out of the suite's grade averages;
- refuses to let it complete a behaviour's mapping;
- hard-fails an accepted catalogue entry whose proof is all skipped;
- reports a test that stops running as a contract change that proves less,
  and a P8 breach when the title did not change;
- reports a test that does not run at either revision, and whose checks
  changed, as `changed` with `notRunning`, without a P8 breach: its checks
  proved nothing before and prove nothing now;
- lists no "now proves" or "no longer proves" line for a test that does not
  run at head, by a skip in its code or because its results say it did not
  run. When its results say it did not run, its verdict is `changed` and the
  record says its changed checks prove nothing instead of saying it proves
  more or less.

When a suite or file calls `test.skip()` or `test.fixme()` in a way capture
cannot decide, such as under a condition it cannot read, the test may not
run. It is not proof either, and the record says "may not run" and why. When
such a test may not run at either revision, or is skipped at one and may not
run at the other, and its checks change, the verdict is `changed` with
`notRunning` and `mayNotRun`, without a P8 breach. The record says the test
may not run, so its changed checks prove nothing, and lists no "now proves"
or "no longer proves" line. A written assertion count that falls in such a
test does not narrow its contract.

Test results can also show that a test did not run (ADR 0007). Such a test is
not proof either, and the summary line counts it with the tests that do not
run. Having no test results for a commit yet is different: the test is not
proven yet, and that is never a failure.

## How scores are calculated

Python calls that pass a TestCase or an asserting callback to unread code,
and explicit `AssertionError` raises, leave the outcome unread. P7 deducts
30 points and says the outcome could not be read. P3 does not claim that
these tests lack assertions. Any directly read outcomes stay visible beside
the unread outcome.

An ordinary TestCase attribute, such as `self.url`, does not imply an assertion.
A bound method counts only if it is `assert*` or `fail`, or capture follows it
in the class chain and reads an assertion. A local imported helper leaves P7
unread and adds no P3 when no assertion can be read. Local means a relative
import or a module with a sibling `.py` file at the captured Git ref.
Other imports and builtins alone still read as asserting nothing.

Each score starts at 100. Each matched deduction subtracts its points. The
score cannot go below 0. A test that scores below 70 is flagged inline in the
PR record with its top reason.

The full list of deductions per test is in `report.json` under
`changeRecords[].readability.deductions` and
`changeRecords[].orientation.deductions`. Each deduction carries its
`principle` ID.

The verdict table above is the whole contract vocabulary; new verdicts need a new row here first.
