<!-- behaviorproof-local -->

# BehaviorProof

One context. BehaviorProof reads tests and a committed catalogue,
compares them across a pull request, and posts a record of what changed in
product behaviour.

## Language

**needs-spec**:
The issue label for intent that cannot be checked. Fix the issue body before starting work.
_Avoid_: ready, approved

### What the product reads

**Behaviour**:
Something the product does that a user, or a service consuming one of its published contracts, can observe from outside it. Stated as Given/When/Then. The Then is observed at an edge: a screen, an emitted event, or an API response. It is never internal state, such as a database row, an internal call, or a log line.
_Avoid_: feature, requirement, scenario, user story

**Edge**:
Where a behaviour's Then is observed: **UI**, **Event**, or **API**. Only published contracts count. One behaviour can be proven from more than one edge, and each proof is labelled with its edge.
Cucumber uses inherited `@events` and `@http` tags for Event and API. Playwright and XCUITest use UI. Python unittest and script facts have no label. A scenario without either tag is labelled `no edge tag`; its results still decide proof while the static rule waits.
_Avoid_: layer, surface, channel

**Test results**:
What the consumer's CI emits when it runs a suite for one commit: one named artifact from one named workflow, with a row per test that says whether it ran, passed, failed, timed out, or is unbuilt, and what each Then step checked. A row may hold step parts, including asserted-field counts. Read as untrusted data beside capture, never part of it, and joined to captured tests by test ID only. A pull request's own results can hold it but never make it green on their own. BehaviorProof never runs a suite to produce them.
_Avoid_: runtime evidence, run report, replay

**Step part**:
One Background or scenario step inside a results row's optional `steps` array. It carries a line, a carried Given/When/Then keyword, an outcome and an optional asserted-field count. It shares the row's test ID and does not change outcome collapse.

**Asserted field**:
A distinct field name reported by the run on one step through an `application/vnd.behaviorproof.asserted+json` attachment. The count comes from the run, never from step definitions or data-table rows.

**Coverage evidence**:
What a pull request's own CI test run records of the lines each test ran, by test ID and repository path: one named artifact beside the test results. Read as untrusted data, never run, and read by no gate. A changed line is run by tests, run only in setup or run by no test (both only when the whole recording is complete; any missing execution, lost page, unrecorded worker or cut clears it), or unavailable, where the reach map stands in. Only executable code on a line counts, so a comment or a line the recorder cannot classify is unavailable. Running a line is not checking it, so it is not proof, and it is not capture. The reader writes its outcomes and artifact hash to `coverage.json`, beside `report.json` and outside its approval digest. ADR 0011.
_Avoid_: coverage (alone), code coverage, runtime evidence, runtime proof

**Recorder**:
The shipped Playwright fixture, imported `from "behaviorproof/playwright"`, that records each Chromium test's page coverage into Playwright's output folder during the consumer's own test run. `behaviorproof coverage` turns the recording into coverage evidence. It records no server code. ADR 0023.

**Dev tool script**:
A script a dev server serves from its own package, not from the repository: Vite's client, the React plugin's refresh runtime, or the plugin's inline preamble. It is outside product scope only when `coverage` proves it against the installed tool. ADR 0024.
_Avoid_: virtual module (alone), Vite internals

**Reach map fallback**:
A link from changed code to an accepted behaviour when line coverage cannot name the tests for every changed line on that path. Setup, unavailable lines and pure deletions keep the path's reach links. The record says "No named test run is recorded for these changes, so the link comes from BehaviorProof's settings" and names the changed lines with no named test.
_Avoid_: inferred coverage, covered by reach

**No results**:
No readable test results exist for the head commit yet. The test is not proven yet: the record says "No test results for this commit yet", and in blocking mode a pull request that needs them waits. Never a failure. Unreadable results count as no results.
_Avoid_: did not run, missing proof, pending (alone)

**Skip state unknown**:
A Playwright test whose suite or file calls `test.skip()` or `test.fixme()` in a way capture cannot decide: under a condition it cannot read, on only some code paths, after a possible early return, or inside a comma expression. The test may not run, so it is not proof; the record says "may not run" and why. A skip capture can decide, with no argument or a `true` it can read, makes the test one that does not run. Skip state is never part of the test ID.
_Avoid_: maybe skipped, conditional skip, flaky skip

**Did not run**:
Test results exist for the commit but show the test did not run, or have no row for it. The test is not proof. An accepted behaviour proved only by such tests is a hard failure, and a new scenario that did not run is not pinned.
_Avoid_: no results, not proven yet, skipped

**Unbuilt scenario**:
A scenario whose results say a step is undefined or pending. It states intent, proves nothing, and adds no gap or hard failure of its own. An accepted, untouched scenario that becomes unbuilt has lost its proof.
_Avoid_: pending scenario, undefined scenario, stub

**Needs results**:
A property of the adapter that captured a test: the test counts as proof only when test results show it passed. Cucumber scenarios need results. Browser tests never do. Never set in config.
_Avoid_: runtime test, results mode, requires run

**CDC scenario**:
A Cucumber scenario tagged `@cdc`, on itself or by inheritance. It is input to the behaviour assessment only, never proof. Capture lists it in `cdcScenarios`, apart from the tests, so it has no test ID and never needs results.
_Avoid_: CDC test, database test

**Production code**:
A changed path that is not an E2E test, not a support file, not a candidate test file, not under `.behaviorproof/`, not under `.github/`, not under a config `ignore` prefix, and not documentation. One function decides, reading the head config. A candidate test file is a TypeScript or JavaScript file whose name ends in `.e2e`, `.spec`, or `.test` before the extension, or that sits in an e2e directory, or selected by the head config’s `scripts` globs (JS/TS sources only), or, when the head config sets `cucumber: true`, a Gherkin file whose name ends in `.feature`, or, with `unittest: true`, `test*.py` or `*_test.py` inside an E2E directory, or, with `xcuitest: true`, a Swift file named `*UITests.swift` or `*UITest.swift` or inside a directory ending in `UITests`: the same rule capture uses to find tests. Documentation is any path under `docs/`, any Markdown file (`.md` or `.mdx`) anywhere, and a root `LICENSE` file. Everything else is production code. `.agents/ARCHITECTURE.md` ("Production code") lists the cases this rule leaves on purpose.
_Avoid_: source, product code

**App code**:
The production code the record counts as app files. The record counts unit tests, build config and scripts apart when no reach map is configured. This changes only the display.

**Reach**:
The committed map from a path prefix to catalogue keys that answers which accepted behaviours a changed production path sits under. It lives in `.behaviorproof/config.json` as `reach`, for example `reach: {"src/sessions/": ["session-list"]}`. One resolver reads the head config. A path that matches several prefixes reaches the union of their keys. A path that matches none is unmapped. The record says no accepted behaviour is mapped to it; with no reach map at all, it says BehaviorProof cannot tell which behaviours it reaches. Binary and evidence assets that match none are not reported there; `report.json` still lists them. A key that is not in the catalogue is an unknown key: listed only in the folded details, never in the status. Reach is computed after every gate decision and read by none of them. A change to the map counts as behavioural content. This is a locked default that a later decision may change.
_Avoid_: blast radius (reserved for the later GitNexus source), mapping, coverage

**Test ID**:
The stable identity of one E2E test: its path plus a hash of its title and suite. It survives edits to the body and changes when the title changes. Python `unittest` and Swift XCUITest use their raw class and method names instead of their display suites and titles, so a docstring or doc comment edit keeps its identity. A script test uses its path and an empty title and suite, so its ID also survives title edits.
_Avoid_: test name, test hash

**Key**:
The stable identifier of one behaviour, shared by the catalogue and the spec. Lower-case words joined by hyphens.
_Avoid_: slug, id

**Support file**:
A helper, page object or asset used by the test suite. Inside an e2e directory, capture recognises a file reached through its bounded static import reading from a test or configured fixtures module, or a TypeScript or JavaScript file in the same directory as a file that imports a configured Playwright module. The directory rule does not extend to child directories or assets. Elsewhere, a TypeScript or JavaScript file must import a configured Playwright module itself. With `unittest: true`, other Python files inside E2E directories are support files. With `xcuitest: true`, Swift files inside directories ending in `UITests` that hold no test methods are support files. Either ref can establish support; documentation and ignored paths never count. A changed file named like a test that yields no test is not one: capture lists it as unread, with the reason.
_Avoid_: fixture file, utility

**Fixtures module**:
A suite's own module that builds `test` with `test.extend` on a configured Playwright module and exports it, which spec files import by a relative path, such as `"../fixtures"`. Capture reads a candidate test file that takes `test` or `it` from one as a test file, without config. It is not the **Fixture**.
_Avoid_: fixture file, custom fixture

**Catalogue**:
The committed list of accepted behaviours, each with its key, accepted wording, and the test IDs that prove it. It is the product's behaviour contract, versioned by pull request.
_Avoid_: behaviour map, baseline, registry

**Spec**:
A committed statement of the behaviours a feature is meant to have, written before proof exists. One file per feature under `.behaviorproof/specs/`, with a narrative and a list of keyed Given/When/Then entries. Its entries share the catalogue's shape and keys. Teams may call theirs a PRD.
_Avoid_: PRD (in code and file names), requirements doc, intent doc

**Stated**:
Named by a spec entry or an unbuilt scenario. The opposite of proven: a behaviour can be one, both, or neither.
_Avoid_: specified, required, requested

**Unproven**:
Stated by the spec with no accepted behaviour carrying its key, or one whose proof is incomplete; also an added or changed unbuilt scenario. Reported, never a failure.
_Avoid_: uncovered, missing test

**Unstated**:
Proven by the suite and named by no spec entry. The suite guarantees something nobody asked for.
_Avoid_: undocumented, extra, orphan

**Spec coverage**:
Proven spec entries over all spec entries. The fourth number, kept apart from behaviour orientation, test readability, and mapping completeness.
_Avoid_: intent coverage, PRD coverage, compatibility score

**Declaration**:
A behaviour change the pull request states in its body, under the behaviour changes heading.
_Avoid_: PR note, announcement

**No description given**:
A capture made with no pull request description at all: no `--pr-body-file` and no `PR_BODY`, as on a local run. Capture marks it `noDescription`. Nothing is checked against a description, so no change is called undeclared, and the record says so in one line. Only a local run can have none: in CI (`CI` or `GITHUB_ACTIONS` set), or with `--pr-body-file` given even empty, it is an empty description. `report --enforcement blocking` reads none as an empty description too. An empty description that was given is still a description, and every workflow BehaviorProof ships gives one.
_Avoid_: missing PR body, empty description (an empty one was given)

**Claim**:
A statement in the pull request description about what the change does. A declaration is a claim about behaviour; other claims are about code.
_Avoid_: assertion (reserved for tests)

### What the product produces

**Capture**:
The static reading of tests into facts: titles, steps, interactions, asserted outcomes, semantic locators. Capture never runs a test, and test results are not capture. A test fact's `steps` lists unique phrases in first-occurrence order. Optional `stepCounts` gives their written counts in parallel, only when a phrase repeats. Counts never enter derived wording or catalogue identity. Optional `stepHelpers` names the innermost helper each step phrase was first read from; it is display-only and never enters identity, hashing or the contract comparison. Optional `unphrasedOutcomes` lists each unphrased outcome, only when a test has one.
_Avoid_: scan, crawl, run

**Proof**:
Deterministic evidence that a test pins a behaviour, taken from captured facts and verified against the catalogue.
_Avoid_: coverage, evidence (alone), validation

**Proof Law**:
The line in a PR body that says what result would show the PR is wrong, such as a named test that would fail.
_Avoid_: acceptance criteria, test plan

**Assessment**:
A model's judgement about wording, intent, or what code does. Always advisory. It can never make a check green or red.
_Avoid_: analysis, review, verdict (reserved for the contract check)

**JEV**:
The internal name for the behaviour assessment: yes, no, or not sure, with a confidence score and short reasons, under each entry. The record says "behaviour assessment", never JEV.
_Avoid_: JEV (in the record), judge, verifier

**Accepted wording**:
The Given/When/Then text in the catalogue. It always wins over any other wording.
_Avoid_: canonical wording, approved text

**Proposed key**:
The key an untagged Cucumber scenario proposes from its title. It is used only when it clashes with no head key, and the record offers a tag to keep it when the title changes.
_Avoid_: slug, generated key

**Proposed wording**:
The text of a Cucumber scenario, offered as a behaviour's wording. It reads better than derived wording, but it is not trusted until it is accepted.
_Avoid_: scenario wording, suggested wording

**Derived wording**:
English built from what a test does, used only when no accepted wording exists. Truthful and slightly mechanical on purpose.
_Avoid_: generated wording, guessed wording, fluent wording

**Pin**:
A test pins a behaviour when it proves it. Deleting or narrowing the test unpins it.
_Avoid_: cover, lock, guard

**Contract**:
The set of asserted outcomes a test proves under its title. One title, one contract.
_Avoid_: promise, guarantee

**Unphrased outcome**:
An asserted outcome capture cannot phrase, because a state matcher's own option, such as `visible` in `toBeVisible({ visible: shown })`, is not a literal `true` or `false`. It is named by its target, `.not` and option, such as `the dialog visible?`. It has no derived wording, but it is still part of the contract.
_Avoid_: unknown outcome, unread assertion

**Verdict**:
The contract check's result for one modified test. Exactly one of retitled, kept, journey-changed, widened, narrowed, changed. The names in `report.json` never change. On the record, retitled shows as **renamed** and kept shows as **tidied**; the other four keep those words.
_Avoid_: status, classification

**Literal finding**:
A static hint that a head E2E test asserts text this PR removed from production
code. It needs a look and sign-off in blocking mode. It never proves a test
failure and never creates a hard failure.

**Quiet label**:
The record's word for a test change that moved no captured proof: **renamed** for the retitled verdict, **tidied** for the kept verdict. It shows no warning, and it still needs sign-off in blocking mode. **Renamed** here is never the `renamed` status of a test change, which means the file moved.
_Avoid_: minor change, cosmetic change, soft verdict

**Intent change**:
A modified test whose Was and Now differ in meaning. Shown as the change, next to whether the PR declared it.
_Avoid_: drift (alone), regression

**Undeclared change**:
An intent change with no matching declaration in the PR body. A declaration matches a changed test when the gate gave it the declaration, or its words match the test and no other changed test says every one of those words and more, including a word of the sentence's When or Then (ADR 0025). The badge and the gate read this one rule. The record shows it as such. With the description unread, or none given, no change is undeclared. It is the thing the product exists to make visible.
_Avoid_: silent drift, sneaky change

**Gap**:
An accepted behaviour, a declaration, or a spec entry without complete proof.
_Avoid_: missing test, hole

**Stale**:
An accepted behaviour whose proof exists but did not pass in the latest test results from `main`, because it did not run, timed out, or failed. Shown only in the snapshot, with the reason as a sentence. It never sets a status.
_Avoid_: flaky, broken, rotten

**Hard failure**:
An accepted or declared behaviour that lacks required proof. It cannot be approved; it must be repaired.
_Avoid_: blocker, error

**Caution details**:
What each hard-failure reason found, in `report.json` `cautionDetails`: evidence BehaviorProof could not read, a change it could not match to the PR description, a declaration with no E2E proof, or a catalogue entry whose proof it could not verify. The caution's headings read it. Display only; it changes no gate.
_Avoid_: reason kind, category

**Record**:
The comment BehaviorProof posts on a pull request. The product.
_Avoid_: comment, summary, digest

**Report**:
The files one run writes: `report.md` (the record), `report.json` (all evidence), `inventory.md`, and the proposed catalogue.
_Avoid_: output, artifact (alone)

**Inventory**:
The whole suite graded test by test against the principles, independent of any pull request.
_Avoid_: audit, census

### How the gate behaves

**Advisory**:
The enforcement mode where findings are visible and the commit status stays green.
_Avoid_: soft mode, warn-only

**Blocking**:
The enforcement mode where behaviour changes need sign-off bound to the exact commit and report before the status is green.
_Avoid_: strict mode, enforce

**Principle**:
One of the numbered rules P1 to P10 in `docs/PRINCIPLES.md` that a test is graded against. P9 and P10 are not graded yet.
_Avoid_: rule, heuristic, lint

**Deduction**:
Points removed from a score for breaching a principle. Every deduction names its principle.
_Avoid_: penalty, violation

**Script test**:
One file selected by a `scripts` config glob. Capture reads reachable local
functions and assertions without running the file. `TestFact.kind: "script"`
selects script wording and record details. Its optional `preferredOutcomes`
list names captured human messages, named boolean checks and page outcomes,
so a short statement can show those first. It never changes the contract.
Lists over 100 entries keep 99 and a count with a digest of the full list.
Its optional `outcomeChecks` holds each check's name and normalised condition,
including assertion methods and expected values. Both strings are bounded to
512 characters, with a digest when cut. After 99 checks a digest covers the
full ordered list. Contract comparison reads these sources, even when the
human name stays the same. `guardOutcomesOnly: true` marks facts read only
from failure guards or from exported roots. They stay captured and visible,
but never satisfy proof. The field is absent for asserted script outcomes.
_Avoid_: runner, scenario

**Adapter**:
The part of capture that reads one test framework's vocabulary. Playwright is the first (`src/extract.ts`). Cucumber, for backend services, is the second (`src/gherkin.ts`): it reads `.feature` files when the config sets `cucumber: true`, and its results adapter ships as `results --cucumber`. Python `unittest`, for native E2E suites, is the third (`src/unittest.ts`), enabled by `unittest: true`. Swift XCUITest is the fourth (`src/xcuitest.ts`), enabled by `xcuitest: true`. Script tests use `src/script-tests.ts` when the config selects their paths. Broader NativeProof support is still planned.
_Avoid_: plugin, driver, integration

**Fixture**:
The Live Sessions app and its Playwright suite under `fixture/`, which this repository dogfoods against.
_Avoid_: demo app, sample, example app

### Script code changed

**Code changed**: The script record label when non-comment code changes but
capture reads the same steps and outcomes. Preservation is not proven. The
entry counts as needing a look and includes a folded file diff from the exact
refs. Only comment and whitespace edits keep the script label tidied.
_Avoid_: preserved, safe refactor

**Script production modules (`productionModules`)**:
The script-only, validated list of production paths reached through relative
imports, to depth four, with one cached source read per module per ref. It
holds at most 1,000 repository paths of at most 4,096 characters. It does not
claim runtime execution or a proven effect. It is display evidence and never
changes the test contract. Support modules stay outside this list.
_Avoid_: coverage, proof, reach map

**Script imported modules (`importedModules`)**:
The script-only list of production paths a script test loads through
`import`, `export … from`, `require()` or `import()` with a literal
specifier, to depth four. Only Node's own `require` counts: the global
one, or a constant that `createRequire` from `module` or `node:module` made
from `import.meta.url` or `__filename`, whatever its name. A `require`,
loader or `import()` call counts only when it runs as the script loads, not
inside a function or class, and a loader counts only when the script leaves
`createRequire` as it was. Only `.`, `..`, `./…` and `../…` are relative, and a specifier that ends
in a slash names a folder. A `require`-style call names the file Node would
load, never a `.ts` file Node would skip. A local function of that name, any
other loader, and type-only imports and exports do not count. A file capture
locates but cannot read, such as an empty one, still counts. A
path the script only names, such as a file it passes to Git, or a relative
path that climbs out of the repository, stays out. Reach uses it for a script test the PR adds or
changes. It has the same bounds as `productionModules`, never changes the
test contract, and is absent in captures from older builds.
_Avoid_: coverage, proof, reach map

**Script preconditions (`preconditions`)**:
Captured setup outcomes: instruction or requirement messages, unmessaged
truthiness checks on bare identifiers, and outcomes from support modules.
They stay in the contract. Other outcomes lead the short statement; only a
script without any others falls back to these. Lists keep the existing
100-item and digest bounds.
_Avoid_: ignored checks, unproven checks

`outcomeChecks.failureMessage` is an optional bounded matching key for a
node assertion whose message describes failure. Its visible name is the
source condition. Success messages and named checks keep their names.

## Words the record uses

| Meaning | Words in the record |
| --- | --- |
| Unread tests | BehaviorProof can't read |
| Behaviour ID | Not shown |
| Catalogue acceptance | accept the new wording |
| Newly proven behaviour | New behaviours proven by E2E |
| Support file (helper, page object or asset) | Test helpers |
| Quality and coverage scores | See Record scores below |

Ben approved these words on 6 Dec 2026.

**Changed file groups**:
Display metadata from Git's changed-file list: CI and repository settings,
docs, and BehaviorProof setup. Each group keeps one example and a file count.
The total changed-file count includes files outside these groups. It lets the
short record check that the groups cover the whole change. These fields do
not decide proof, review requirements or approval.

**None agreement**:
The short record echoes a parsed PR declaration of no behaviour change only
when no app code or E2E file changed and the record has no change-scoped gap.
It does not approve a catalogue or dismiss a missing accepted behaviour.


### Test helpers

The record's plain-English name for changed E2E support files. The captured
`support` kind stays unchanged. Helpers do not count as proof tests.

### Record scores

`report.json` stores test readability, behaviour orientation, mapping
completeness, and spec coverage when a spec is present. `inventory.md`
shows test readability and behaviour orientation. The PR comment shows
claim assessment confidence and spec coverage when they are available.

## Declaration proof count

Display metadata in `report.json`: how many Given/When/Then declarations the
PR contains, and how many have complete matching E2E proof according to the
deterministic gate. It counts declarations, not tests or model assessments.
It changes no approval or failure decision.

## Words in the pull request record

| Internal term | Words in the record |
| --- | --- |
| Pinned new behaviour | New behaviour proven by E2E |
| E2E support file | Test helper |
| Production code file | App file, unit-test file, build file or script, by its kind |
| Reach map change | Links between app code and behaviours changed |
| Reach map fallback | No named test run is recorded for these changes, so the link comes from BehaviorProof's settings |
| No mapped behaviour | BehaviorProof's settings link no accepted behaviour to this file |
