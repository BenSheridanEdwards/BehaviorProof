# BehaviorProof

On every pull request, BehaviorProof tells the reviewer what the product now does differently, in plain English. Fixed rules work each statement out from the end-to-end tests and the pull request description. No model is involved unless you turn on the optional model review.

**Would you merge this?** A checkout test still clicks Pay, but the author removed the line that checked for "Payment complete". The test can pass even if the customer sees no confirmation. In the [local record](#try-it-in-a-minute), look under **Behaviour intent changes** for `narrowed` and the line marked `− no longer proves`. Ask whether the team meant to drop that promise.

## An example

A small React and TypeScript shop has one Playwright test: a guest pays and sees "Payment complete". A pull request changes that message to "Payment complete. Thank you for your order." and updates the test to check the new words. Its description says the behaviour changed. These are the first lines of the record BehaviorProof writes for it:

<!-- readme-example:start -->
```markdown
**Behaviour changed: E2E tests prove 1 of 1 declared behaviour.** · advisory

_Proof is read from the test code. BehaviorProof did not run the tests: check that your own test run passes._

### 🔁 Behaviour intent changes — 1

- **"a guest pays and sees the payment confirmed"** · changed · declared · <sub>`e2e/checkout.spec.ts:3`</sub>
  - **Was:** Given the user starts at "/", when a guest pays and sees the payment confirmed, then the status shows "Payment complete".
  - **Now:** Given the user starts at "/", when a guest pays, then the status shows "Payment complete. Thank you for your order."
  - − no longer proves: the status shows "Payment complete"
  - \+ now proves: the status shows "Payment complete. Thank you for your order."
  - This test runs the lines you changed: `src/Checkout.tsx:20-22`
```
<!-- readme-example:end -->

- **Was** is this behaviour as it was accepted on the base branch (main here) before the pull request. Where nothing has been accepted yet, it is read from the test's code there. **Now** is the behaviour as the pull request's description states it, matched to this test. When the description does not state it, Now is read from the test's code. The `− no longer proves` and `+ now proves` lines are read from the test's code, so they show what the test really checks.
- BehaviorProof reads the tests and does not run them, as the line under the first one says, so a test that fails in your own run still needs fixing.
- `declared` means the pull request description says this behaviour changed. When it does not, the entry says **undeclared** instead, and the record adds a caution under its first line.
- The last line names the lines of app code that changed and says this test runs them. That comes from the test run, recorded by one line in the app's Playwright config, shown under [Try it in a minute](#try-it-in-a-minute).

The whole record, drawn the way a pull request comment shows it:

![The BehaviorProof record for the example pull request: the opening line says the behaviour changed and that end-to-end tests prove 1 of 1 declared behaviour, and the changed test shows the behaviour before and now, that the change was declared, the lines of app code it runs, and the test diff](docs/readme-example/record.png)

This is a real run of this version on a copy of the sample app in [`sample/react-checkout`](sample/react-checkout) with only its checkout test. [`docs/readme-example/`](docs/readme-example) has the change, the pull request description and the script that makes the record again. A test checks that the lines above are what the current build prints.

## Try it in a minute

Use Node 22.13 or later and Git. In a project with a committed Playwright test change, install the public [v0.9.0 source archive](https://github.com/BenSheridanEdwards/BehaviorProof/tree/v0.9.0) by its exact commit. It includes the built CLI. This works without a package named `behaviorproof` on npm. npm still downloads dependencies and updates your project manifest and lockfile.

Compare your branch with `main` (substitute your base branch). Use fresh output paths. Keep the capture and report private because they can include test code.

```bash
npm install --save-dev --ignore-scripts https://codeload.github.com/BenSheridanEdwards/BehaviorProof/tar.gz/8deb058efb13b802f93b38ad8874c7d5c0146862
npx behaviorproof capture --base main --out capture.json
npx behaviorproof report --agent none --capture capture.json
```

`behaviorproof-report/report.md` is the record a pull request would get. Nothing ran: capture reads your tests from Git and never runs them, so it sees commits, not uncommitted edits. When a commit adds a check to a test, the record opens, under its heading, like this:

```markdown
**Behaviour changed.** · advisory

_Proof is read from the test code. BehaviorProof did not run the tests: check that your own test run passes._

No pull request description was given, so nothing was checked against one. To check the changes against a description, run capture with `--pr-body-file <file>`.
```

The first line says the tests show a behaviour change. On your machine there is no pull request description, so the record checks nothing against one. In CI, where `CI` or `GITHUB_ACTIONS` is set, a run with no description is checked as an empty description instead. `report --enforcement blocking` always reads no description as an empty one, so blocking mode never gets the softer local record. `advisory` is the default and means the record never fails a pull request. The caution below it says this first run has no behaviour catalogue yet. Under **Behaviour intent changes**, the test shows what it checked before, **Was**, and what it checks now, **Now**. It is marked `widened`, because it now checks more.

To add BehaviorProof to your own repository, go to [Install in a repository](#install-in-a-repository).

**Name the tests that run the code you changed.** In a Playwright project with BehaviorProof installed, two steps link changed app code to its tests:

1. Add one line to `defineConfig` in `playwright.config.ts`: `tsconfig: "./node_modules/behaviorproof/playwright.tsconfig.json",`. Test files stay as they are.
2. Run your tests: `npx playwright test`.

Then this turns the run into a record on your own machine:

```bash
npx behaviorproof capture --base main --out capture.json && npx behaviorproof report --capture capture.json --coverage test-results/behaviorproof-coverage
```

Under an accepted behaviour whose code you changed, `behaviorproof-report/report.md` now says, for example, ``1 test runs the lines you changed: `src/Checkout.tsx:9` ``. A changed line that no test runs gets ``No test runs these changed lines: `src/Checkout.tsx:12` ``. [Link app code to its tests](#link-app-code-to-its-tests) has the details and the CI steps.

## What the record contains

BehaviorProof attaches one record to every pull request, in plain readable English: **what user-observable behaviours does this PR newly pin, change, or unpin — as proven by its end-to-end tests?**

A full record opens with what the E2E evidence shows about behaviour change and how many PR-declared behaviours have E2E proof. If the evidence cannot establish a change, the opening says so. The line ends with the advisory or blocking status, including what blocking mode is waiting for. The fixed-order change counts sit under **Change counts** in the folded details.

The record's main sections are:

1. **New behaviours proven by E2E** — added tests that prove a behaviour appear in Given/When/Then language a product owner can read aloud.
2. **Behaviour intent changes** — each modified test shows the change itself, **Was → Now**, alongside whether the PR declared it. Silent drift is visible as drift, not just classified.
3. **Code changed under these behaviours** — accepted behaviours whose production code changed while their tests stayed the same.
4. **Behaviours no longer pinned** — each deleted test appears as the guarantee the suite has lost.

Sections appear when there is something to show: **New behaviours not pinned** follows the proven entries and includes skipped additions. Added or changed Cucumber scenarios whose results show undefined or pending steps appear under **Behaviours stated but not proven**. The record also shows **Test helpers changed**, **Links between app code and behaviours changed** and the spec comparison when they apply, and **Unread test entries** sits in the folded details.

A test that never runs proves nothing. `test.skip`, `test.fixme`, a test left out by `test.only` or `describe.only` elsewhere in the suite, a skipped enclosing suite, and a `test.skip()` call inside a body are all recognised: the entry is badged **does not run**, the test is kept out of the suite grades, it cannot complete a behaviour's mapping, and an accepted behaviour whose only proof is skipped is a hard failure. A test that stops running is reported as proving less, not as unchanged.

Every entry shows the `test` block it came from, folded under the English: the new test, the deleted test, or a line diff of the changed test. The sentence comes first and the code is one click away, so a reader can check where the sentence came from without leaving the comment. On a PR that changes more than ten tests, the record keeps only the blocks that explain something: a low grade, a broken contract, or a test that does not run. It says how many it held back. `report.json` always has every block.

Every modified test also gets a **contract check**: what the test did and proved before, against what it does and proves now. A test that kept its title but lost an assertion is `narrowed`, a breach of "one title, one contract". A test whose only change is in code the capture does not read is **tidied**, never silent drift.

Coverage gaps and agent actions sit folded below the record. Test readability and behaviour orientation scores are available in `report.json` and `inventory.md`. Mapping completeness is in `report.json`. `inventory.md` grades the whole suite, test by test, against the principles in [`docs/PRINCIPLES.md`](docs/PRINCIPLES.md). Merged PRs leave a trail of record comments. The history command lists accepted changes from local git.

The default is advisory: the record shows every finding and the commit status stays green. Once the record has earned your trust on a real suite, set `enforcement: blocking`. Behaviour changes then need sign-off on the exact commit, or a repair.

## What BehaviorProof detects today

- **Swift XCUITest:** opt-in capture reads UI test methods, app launch settings, control actions, assertions and same-file helpers as text. Set `"xcuitest": true` in the [config](#what-adoption-costs).
- **Python unittest:** opt-in capture reads native E2E suites as text. Driver actions, assertions and same-file helpers enter the same record as Playwright tests. Set `"unittest": true` in the [config](#what-adoption-costs).
- **Script-style E2E tests:** opt-in capture reads scripts without `test()` blocks, one test per file, selected by `scripts` path globs. Page actions, named checks and `node:assert` outcomes enter the same record. Set `scripts` in the [config](#what-adoption-costs).

- **Behaviour changes:** the [record](#what-the-record-contains) shows what changed tests pin, change or unpin, with **Was → Now** for intent changes.

- **Test source:** the [record](#what-the-record-contains) folds the test or its diff under the English and limits inline blocks to ten on large PRs.

- **Proof that does not run:** the [record](#what-the-record-contains) badges `test.skip` and `test.fixme` tests and tests left out by `test.only` or `describe.only` elsewhere in the suite **does not run**, and an accepted behaviour whose only proof does not run is a hard failure.

- **Contract changes:** the [contract check](#the-contract-check) compares captured steps and outcomes, with six verdicts and quiet labels for renamed or tidied tests.

- **Accepted wording:** the [catalogue's English](#where-the-english-comes-from) wins over derived wording.

- **Separate scores:** [behaviour orientation, test readability and mapping completeness](#where-the-english-comes-from) stay separate, with [explained deductions](#behaviour-orientation-and-readability-deductions) for the first two.

- **Stated versus proven:** the [spec comparison in the record](#what-the-product-is-meant-to-do) names unproven and unstated behaviours and proposes wording changes without changing the status.

- **Whole-suite grades:** the [suite inventory](#suite-inventory) grades every captured test, beyond the tests a PR changed.

- **Comparison on any ref:** [spec comparison](#spec-comparison) answers stated versus proven from the terminal and stays advisory.

- **Dogfooding:** the [fixture simulation environment](#the-fixture-simulation-environment) has its own suite, catalogue and spec, with freshness checks for its inventory and comparison.

- **Static capture:** the [pipeline](#pipeline) reads exact Git refs without running PR code in the privileged report workflow.

- **Playwright capture:** [capture](#current-scope) reads helpers, page objects and literal loops, and names test entries it cannot read.

- **Capture configuration:** [fixtures modules and ignore prefixes](#what-adoption-costs) let capture read a suite's imports and report tests newly left out.

- **Changed production code:** the [reach map](#what-adoption-costs) places changed paths under accepted behaviours and names paths that reach none, without changing the status.

- **PR declarations:** [Given/When/Then declarations](#install-in-a-repository) state intended behaviour changes, and a PR-description edit triggers capture again.

- **Deterministic gate:** [advisory mode](#gate-policy) reports findings, while blocking mode requires sign-off or repair.

- **Catalogue checks:** [gate policy](#gate-policy) checks accepted proof and requires catalogue entries for completely proven behaviours.

- **Bound approval:** [approval](#gate-policy) binds to the exact commit and report digest, and the [approve workflow](#upgrading) refuses the PR author's own approval.

- **Opt-in semantic wording:** the [semantic reviewer](#behaviour-orientation-and-readability-deductions) refines wording and intent, while code decides scores and the gate.

- **Opt-in PR-claim assessment:** the [CLI](#cli) can report cited findings about the PR description and diff. The record labels them “Assessment, not proof”; they never change the status.

- **Local credentials:** the [CLI](#cli) reads an API key from the environment or the ignored local file and rejects keys in committed config.

- **Accepting wording:** [accept](#cli) writes the proposed catalogue for review and commit.

- **Agent kit:** [init --agents](#cli) writes the repository guidance kit and its check.

- **Agent actions:** [finding checkboxes](#agent-actions) let a write-access user dispatch a finding to an agent.

- **CLI outcomes:** [exit codes](#cli) distinguish a produced report, required review in blocking mode, and a failed analysis.

## Partly there today

- **Test results:** the [reader](#reading-test-results) ships, but Playwright needs no results and Cucumber uses the shipped `results --cucumber` command.

- **Coverage evidence:** the [Playwright recorder](#link-app-code-to-its-tests) records browser code in Chromium, and the record names the tests that ran changed lines. It records no server code, and this evidence never changes the gate.

- **Cucumber capture:** [Gherkin `.feature` capture](#what-adoption-costs) is opt-in and off by default; a scenario counts as proof only when the shipped results adapter shows it passed.

- **PR-comment trail:** merged PRs retain their record comments. Use `history --key <key>` to read accepted changes from git.

## Future features (not built yet)

- **Per-behaviour assessment:** the fuller per-entry assessment and graph-backed context in [ADR 0008](.agents/adr/0008-behaviour-assessment-is-advisory.md) remain planned. The separate cited PR-claim assessment ships today.

- **Future named approvers:** the approver list and how the workflow checks it remain undecided in [ADR 0010](.agents/adr/0010-named-approvers-and-no-self-approval.md).

- **Future adapters:** a NativeProof adapter would extend native suite support beyond Python `unittest` and Swift XCUITest, with separate Cypress and Mocha adapters also future work.

- **Future proof labels:** labelling each proof by its UI, Event or API edge is planned; the [glossary](.agents/CONTEXT.md) defines **Edge**.

- **Future install:** installing BehaviorProof's skills and tools in one step, as GitNexus does, remains future work beyond the shipped agent kit.

## Where the English comes from

Accepted wording is committed in `.behaviorproof/catalogue.json` and always wins. When no accepted wording exists, BehaviorProof derives a truthful statement from what the test actually does — its opening navigation, its title, and its asserted outcomes:

> Given the user starts at "/sessions/live", when resumes after reconnect, then the "Transcript" text is visible.

For a Playwright test, the record and the inventory show the When as the user's actions, up to three of them:

> Given the user starts at "/sessions/live", when the user clicks the "Reconnect" button, then the "Transcript" text is visible.

They do so only when every action names a role, label or text target and none is conditional or repeated; otherwise they show the title. This is display only. `report.json`, the behaviour's key and ID, and the catalogue `accept` writes keep the title wording.

Derived wording is never invented product language; it reads slightly mechanically on purpose, and accepting it into the catalogue (one command) replaces it with your wording durably.

BehaviorProof calculates three separate scores:

- **Behaviour orientation** measures whether tests act through user/product seams and assert observable outcomes.
- **Test readability** measures whether a human can understand what a test proves from its title, actions, and assertions alone.
- **Mapping completeness** measures accepted behaviours with complete E2E evidence.

A test can be 100% behaviour-oriented while proving only one of several required cases, and perfectly oriented while being unreadable. Combining these scores would hide those distinctions.

## The contract check

A test title is a promise. When the body of a test changes but its title does not, the reader cannot tell from the title alone whether the promise still holds. BehaviorProof compares the base and head versions of every modified test and gives one verdict. The record shows the label; `report.json` keeps the verdict name.

| Verdict           | Record label    | Meaning                                                                                                                                                        | Undeclared in the PR description        |
| ----------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `retitled`        | **renamed**     | The title changed and the body is identical. The proof did not change.                                                                                         | quiet: no badge, no hard failure        |
| `kept`            | **tidied**      | Captured steps and asserted outcomes are identical, and at least one version asserts an outcome capture can read. Only code the capture does not read changed. | quiet: no badge, no hard failure        |
| `journey-changed` | journey changed | The steps changed; the asserted outcomes did not.                                                                                                              | **undeclared** badge and a hard failure |
| `widened`         | widened         | Asserted outcomes were added, including assertions capture cannot phrase, when no matcher call is lost. The test proves more.                                  | **undeclared** badge and a hard failure |
| `narrowed`        | narrowed        | Asserted outcomes were removed under the same title. The test proves less. **Breaks P8.**                                                                      | **undeclared** badge and a hard failure |
| `changed`         | changed         | Asserted outcomes were both added and removed under the same title. The test proves something else. **Breaks P8.**                                             | **undeclared** badge and a hard failure |

An exception to the table. An assertion whose state option capture cannot read, such as `toBeVisible({ visible: shown })`, has no phrase but still counts as an asserted outcome. Beside one, a change that only adds outcomes but also adds or drops a matcher reads `changed`, not `widened`. The record says the test proves something different under the same title, and `report.json` records the P8 breach. For example, adding `toBeChecked()` beside an untouched `toBeVisible({ visible: shown })` does this. In an earlier version that assertion had a phrase, and the added outcome might repeat it, so the check cannot show that nothing was lost.

**Renamed** and **tidied** are quiet labels: the change moved no captured proof, so the PR does not have to declare it. Every test change still needs sign-off in blocking mode, so the record still shows **Approve catalogue changes** for them. **Renamed** always means a new title over the same body. A file that moved reads `moved`.

The record lists the exact outcomes and steps that were added (`+`) or removed (`−`), so the reviewer sees the logic change without opening the diff:

```markdown
- **"hides the join button for guests"** · narrowed · **undeclared** · `fixture/e2e/sessions.spec.ts:22`
  - **Was:** Given the visitor is a guest, when the visitor opens a session, then the join button is hidden and a sign-in prompt is visible.
  - **Now:** Given the user starts at "/sessions/guest", when hides the join button for guests, then the "Join" button is hidden.
  - − no longer proves: the "Sign in to join" text is visible
  - The test proves less under the same title, and the pull request does not say so.
```

The check can prove that a contract changed. It cannot prove that behaviour was preserved: a custom helper or a `page.evaluate` call can change behaviour without changing a captured step. A **tidied** entry says so in its own words. It needs no declaration, and in blocking mode it still waits for sign-off. A test whose body changed with no readable outcome on either side is never **tidied**. If its captured steps are unchanged, it reads `changed` with `contract.outcomesUnreadable` in `report.json`, without a P8 breach. A change to its captured steps still reads `journey-changed`. This is the one place the gate reads the contract check, and it reads the verdict computed in code, never a reviewer's output. The full delta is in `report.json` under `changeRecords[].contract`, and the deterministic intent rationale quotes the verdict.

## What the product is meant to do

The catalogue records what the suite proves. It cannot record what the product
is _supposed_ to do, because a behaviour nobody has tested yet has no proof to
carry. That belongs in a spec: one Markdown file per feature under
`.behaviorproof/specs/`, with a narrative and a list of keyed behaviours.
Teams who keep a PRD can write it here.

```markdown
## Behaviours

- `session-list`: Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible.
- `mute-toggle`: Given the user is in a live session, when the user mutes the session, then the control offers to unmute.
```

A spec entry and a catalogue entry are the same sentence with the same key, so
the comparison is exact rather than a guess. Every entry lands in one of three
states, and the record shows two of them:

| State                     | Meaning                                                               |
| ------------------------- | --------------------------------------------------------------------- |
| **Proven**                | An accepted behaviour carries the key and its proof verifies. Silent. |
| **Stated but not proven** | No accepted behaviour carries the key, or its proof is incomplete.    |
| **Proven but not stated** | The suite pins an accepted behaviour no entry asked for.              |

The collapsed details carry **spec coverage**: proven entries over all
entries. It is a fourth number, never blended into the three scores, because a
suite can be perfectly written and still prove none of what was asked for.

Two rules keep this honest. The comparison **never changes a commit status**:
it is computed after every gate decision and read by none of them. And when a
key's stated and proven wording drift apart, the report writes
`spec-changes.md` beside the proposed catalogue rather than editing the spec,
because the spec carries narrative that belongs to its author.

A repository with no spec files gets exactly the record it got before this
existed. Nothing to opt out of.

![Historical record showing two behaviours stated but not proven and two proven but not stated](docs/proof/spec-layer/record.png)

This historical screenshot came from a local run against the repository's
fixture and spec. The folded details show both the count of proven behaviours
and the spec coverage percentage. See [the spec-layer proof](docs/proof/spec-layer/README.md).

## Suite inventory

The PR record deliberately shows only what changed. To see the whole suite graded, run:

```bash
npx behaviorproof inventory --ref HEAD --out behaviorproof-inventory.md
```

The `report` command writes the same document as `inventory.md` next to `report.md`. It lists every captured E2E test in English, with its readability and behaviour-orientation scores, the accepted catalogue key when one exists, and the principles it breaches. Tests scoring below 70 are listed first under **Needs attention** with every deduction spelled out. Each test's source is shown once, under its file. See [`docs/proof/demo-report/inventory.md`](docs/proof/demo-report/inventory.md) for a generated example.

## Spec comparison

The record shows stated versus proven on a pull request. To ask the same question from a terminal, on any ref, run:

```bash
npx behaviorproof compare --ref HEAD --out compare.md
```

It reads the suite, the accepted catalogue, and every spec under `.behaviorproof/specs/`, then writes the behaviours that are proven, the ones stated but not proven, the ones proven but not stated, and any key whose stated and proven wording have drifted — with spec coverage as its own number. The comparison and the rule for "proven" are the same code the record uses, so the terminal and the pull request never disagree.

The comparison is advisory everywhere. `compare` exits zero whatever it finds; only a failed analysis is an error. A repository with no spec files still gets a document, which says where a spec would go. See [`docs/proof/fixture/compare.md`](docs/proof/fixture/compare.md) for this repository's own comparison.

## The fixture simulation environment

This repository dogfoods itself. `fixture/server.mjs` is a tiny Live Sessions app served as static HTML, and `fixture/e2e` is a real Playwright suite against it. CI runs the suite (`pnpm run fixture:test`); BehaviorProof reads it statically in the `behaviorproof-*.yml` workflows and posts the record on every pull request here. The accepted wording lives in `.behaviorproof/catalogue.json`, what the fixture is meant to do lives in `.behaviorproof/specs/live-sessions.md`, and both the graded suite and the spec comparison are committed at [`docs/proof/fixture/inventory.md`](docs/proof/fixture/inventory.md) and [`docs/proof/fixture/compare.md`](docs/proof/fixture/compare.md), each checked for freshness in CI.

```bash
pnpm run fixture       # serve the app on http://localhost:4173
pnpm run fixture:test  # run the Playwright suite against it
pnpm run inventory     # regenerate docs/proof/fixture/inventory.md
pnpm run compare       # regenerate docs/proof/fixture/compare.md
```

## Every report state

**[docs/STATES.md](docs/STATES.md)** shows every state of the record, each with the commit status it set. States 1 to 14 come from real pull requests in BehaviorProof's development history. Each is either the exact comment the report workflow posted, or the record the current action code gives that pull request, recaptured from its exact refs. They cover:

- both one-line records, and code changed under accepted behaviours;
- a declared new behaviour, undeclared drift, and all six contract verdicts;
- a lost behaviour, a test that stops running, and hard failures;
- both blocking-mode outcomes, and a bot's approval refused;
- a large pull request with its source capped.

States 15 to 29 cover test results, and states 30 to 33 cover coverage evidence. They are synthetic, because no live pull request can produce them yet, and each header says so. The page also lists the defects the dogfood found and the pull request that fixed each.

## Pipeline

```text
pull_request (read token)             workflow_run (write token)
┌──────────────────────┐              ┌────────────────────────────┐
│ Validate static read │   success    │ Fetch exact refs into bare │
│ Never call a model   │─────────────▶│ Git; recapture statically  │
└──────────────────────┘              │ Deterministic review       │
                                      │ (constrained model opt-in) │
                                      │ Policy + compact PR digest │
                                      └─────────────┬──────────────┘
                                                    │
                                        write-access human approval
                                        + optional agent-action buttons
```

Pull-request code is never executed with a write token or model secret. The trusted workflow independently fetches the exact reviewed refs into a bare Git repository and performs the same bounded static capture without checking out code. This avoids trusting a mutable artifact and keeps working when Actions artifact storage is unavailable. Text from the PR, source, diffs, and test titles is explicitly treated as untrusted model input.

## Install in a repository

1. Copy the four workflows from `example/` into the consumer repository's `.github/workflows/` directory. The package has them in `node_modules/behaviorproof/example/`, and `npx behaviorproof setup` copies them for you ([Set up a repository](#set-up-a-repository)). Upgrading an older copy? Read [Upgrading](#upgrading) first.
2. The examples pin the release by its full commit id, `7786906e4c5367cf2b7e901c8f13d1200ac29ca1`. Keep capture and report on the same commit. A newer capture may use fields that an older report cannot read. The CLI archive above uses the later `v0.9.0` commit, which includes the pinned examples.
3. The assessment is fully deterministic by default: no model, no secrets, no data egress. It starts with `enforcement: advisory`, which reports findings without failing the PR. After dogfooding, switch to `enforcement: blocking`; matching behaviour changes then wait for write-access sign-off and undeclared changes fail the status. A **renamed** or **tidied** test waits for sign-off whether or not it is declared.
4. To opt in to constrained semantic review, set `agent: required` and choose OpenAI or Anthropic with `assessment-provider`. Add `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` as an Actions secret for the chosen provider. Leave `model` unset to use that provider's default. The action ignores `assessment` in `.behaviorproof/config.json`: its `agent`, `assessment-provider`, and `model` inputs decide. That mode sends the capture artifact (test titles, extracted facts, the PR body, the changed production and spec file paths, and the first 200,000 characters of the repository diff) to the chosen provider; OpenAI requests use `store: false`. Review that against your data-handling policy first.
5. Only after switching to blocking mode, require the `BehaviorProof` commit status in branch protection when the repository visibility and GitHub plan support required checks. GitHub documents protected branches for private repositories on Pro, Team, and Enterprise plans, not GitHub Free. See [GitHub's protected-branch availability](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).
6. Add this exact PR section. Without a matching catalogue entry, at least 55% of a declaration's words must appear in the test's title, steps and outcomes. A Then with a negative word (such as not, never, hidden, disabled or won't) is proven only by its accepted catalogue entry, never by matching words. Matching words also never prove a Then when the test asserts the opposite state, or names a different control than the Then ("the Save button" against a Cancel button test), and the PR's "Proof:" note never counts:

```markdown
## Behaviour changes

- Given ..., when ..., then ...
```

A short label before `Given`, such as `Behaviour change:`, is ignored. A label with nothing after it, as a template leaves it, is ignored too.

When the PR changes no behaviour, write `None`. A line that opens with `None`, `Nothing`, `Nothing changes` or `No behaviour change` (or `behavior`, with or without a final `s`), in any case, says that nothing changes. A reason may follow a full stop, colon, semicolon, `!`, or a dash: `None. Docs only.` To say where, write `in`, an optional `the` and one or two words, then end the line, with or without a full stop: `Behaviour change: none in SampleApp.` Nothing may follow that scope. A Given/When/Then after the opener, as in `None. Given ..., when ..., then ...`, is read as a declaration. If such a PR still changes, adds or removes a test without declaring it, the record says the PR description says no behaviour changes. That happens only when no other line in the section is left unread. Qualified prose such as `None for CLI users; ...`, `None of ...`, `None in CLI but faster.` or `Nothing in the cart.` is not read as that statement.

Any other line in this section is listed in the record as not read.

The capture workflow also runs on PR-description edits, so making intent explicit regenerates the report.

7. To name the tests that run the code a pull request changes, record your Playwright run: one line in `playwright.config.ts`, then upload the evidence from your `Tests` workflow. The report workflow from step 1 already reads it. See [Link app code to its tests](#link-app-code-to-its-tests).

### Action inputs and outputs

These tables follow [`action.yml`](action.yml) and [`capture/action.yml`](capture/action.yml) on `main`. All entries exist in release `0.9.0`. "No default" means the YAML sets none; `""` is an empty string. Inputs without `required: true` are optional in the YAML; some are needed together as described below.

The report action is `BenSheridanEdwards/BehaviorProof` (root `action.yml`):

| Kind   | Name                | Required? | Default               | Description                                                                                                                                                                                                            |
| ------ | ------------------- | --------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Input  | `capture-file`      | yes       | no default            | Capture artifact downloaded from the unprivileged pull-request workflow.                                                                                                                                               |
| Input  | `agent`             | no        | `none`                | Assessment mode: `none` is fully deterministic; `required` runs the opt-in constrained model review and needs `openai-api-key`.                                                                                        |
| Input  | `enforcement`       | no        | `advisory`            | `advisory` shows findings without failing the PR; switch to `blocking` after dogfooding.                                                                                                                               |
| Input  | `openai-api-key`    | no        | no default            | OpenAI API key, used only when `agent` is `required`.                                                                                                                                                                  |
| Input  | `model`             | no        | `gpt-5.4`             | Responses API model for the opt-in constrained behaviour review.                                                                                                                                                       |
| Input  | `github-token`      | no        | `${{ github.token }}` | Token used to create or update the PR comment and set the commit status.                                                                                                                                               |
| Input | `report-bot-login`             | no | `github-actions[bot]` | Login the token posts as. Only its record comments are edited or deleted. |
| Input  | `status-context`    | no        | `BehaviorProof`      | Commit status required by branch protection.                                                                                                                                                                           |
| Input  | `test-workflow`     | no        | no default            | Test workflow name from the report workflow's `workflow_run` trigger; with `results-artifact`, reads test results for the head commit; with either unset, reads none.                                                  |
| Input  | `results-artifact`  | no        | no default            | Artifact containing the results file; with `test-workflow`, reads test results for the head commit.                                                                                                                    |
| Input  | `coverage-workflow` | no        | no default            | Workflow that records coverage evidence; with `coverage-artifact`, opts in to advisory coverage evidence; record with `behaviorproof/playwright`.                                                                    |
| Input  | `coverage-artifact` | no        | no default            | That workflow's coverage evidence artifact; both coverage evidence inputs must be set; `behaviorproof coverage` writes its file.                                                                                 |
| Input  | `repository-path`   | no        | no default            | Bare repository capture read; with test results from a run, this and both refs are needed to check whether the PR changes that run's workflow; with coverage evidence, they are also needed to read the changed lines. |
| Input  | `base-ref`          | no        | no default            | Exact base ref capture read.                                                                                                                                                                                           |
| Input  | `head-ref`          | no        | no default            | Exact head ref capture read.                                                                                                                                                                                           |
| Output | `review-required`   | —         | —                     | Whether the report needs human sign-off; empty when the run is stale.                                                                                                                                                  |
| Output | `hard-failure`      | —         | —                     | Whether accepted or explicitly declared behaviour lacks required proof; empty when the run is stale.                                                                                                                   |
| Output | `waiting`           | —         | —                     | Whether the report waits for test results for its commit, in either mode; empty when the run is stale.                                                                                                                 |

If your report runs under a custom token, set `report-bot-login` to its login when you upgrade. Change `report-bot-login` in the same commit that changes the token. If the token changes first, the report keeps editing the old record comment posted by `github-actions[bot]`, and the run fails if GitHub refuses that edit. With a token that posts under another login, such as a GitHub App, set `report-bot-login` to that login and `reportBotLogin` in the approve workflow to the same value. The report never edits or deletes a comment by anyone else.

The capture sub-action, `BenSheridanEdwards/BehaviorProof/capture`, is a reusable step. [`example/behaviorproof-capture.yml`](example/behaviorproof-capture.yml) uses it:

| Kind   | Name              | Required? | Default                       | Description                                                               |
| ------ | ----------------- | --------- | ----------------------------- | ------------------------------------------------------------------------- |
| Input  | `base-ref`        | yes       | no default                    | Base Git ref available in the consumer repository.                        |
| Input  | `head-ref`        | no        | `HEAD`                        | Head Git ref available in the consumer repository.                        |
| Input  | `pr-body`         | no        | `""`                          | Pull-request body used for explicit behaviour declarations.               |
| Input  | `repository-path` | no        | `.`                           | Git repository to read; it may be bare because capture needs no checkout. |
| Input  | `output`          | no        | `behaviorproof-capture.json` | Capture artifact path relative to the consumer workspace.                 |
| Output | `capture-file`    | —         | —                             | Absolute path of the generated capture artifact.                          |

### Upgrading

**Upgrading: update `behaviorproof-approve.yml` first,** to the copy in `example/` that ignores a record carrying `<!-- behaviorproof-waiting -->`. Do this before you configure test results. An older copy would still let a hand-ticked box approve a record that waits for results.

The approve workflow now also verifies each record against its report run's artifact and refuses the pull request's own author. Repin the report action in the same change: it sets the commit status `target_url` the approve workflow follows, and until it does, every approval is refused. Grant the approve job `actions: read`.

### Reading test results

The report workflow also runs when a workflow named `Tests` completes, and reads that workflow's test results. Its report step carries five inputs:

- `test-workflow: Tests`, the name of your test workflow;
- `results-artifact: test-results`, the name of the artifact your test workflow uploads;
- `repository-path`, `base-ref` and `head-ref`, the exact refs capture read, so the report can tell when a pull request changes its own test workflow.

Rename `Tests` to your test workflow's name in three places: its trigger, its job condition, and `test-workflow`. To read no results, remove those three and `results-artifact`. `.agents/ARCHITECTURE.md` ("The results file") describes the results file. Only Cucumber scenarios need results, and capture reads them only when `.behaviorproof/config.json` sets `"cucumber": true`, so otherwise results change nothing on the record.

The `coverage-workflow` and `coverage-artifact` inputs are opt-in; set both to read coverage evidence. The example report workflow sets them to `Tests` and `behaviorproof-coverage`; record with the [Playwright recorder](#link-app-code-to-its-tests). Pass the same exact refs as capture. See the [coverage design and contract](docs/design/code-to-test-linking.md). Coverage names tests that run changed lines but never changes the status or an approval. When upgrading, nothing changes unless both inputs are set.

### What adoption costs

Every pull request that adds, changes, or removes an E2E test should declare the intended behaviour in that PR section. When the same PR commits the matching catalogue entry, the entry's approved test IDs are the proof of the declaration; otherwise BehaviorProof falls back to matching the declaration against test titles. Advisory dogfooding shows where that contract is unclear without blocking delivery. Blocking mode turns the same findings into an exact-commit sign-off gate once the team trusts the baseline.

A new test with complete proof must commit its catalogue entry in the same PR; without it, policy reports a hard failure.

A test file that takes `test` or `it` from a local fixtures module by a relative path, such as `import { test } from "../fixtures"`, is read without config when that module imports `@playwright/test` itself. Capture follows that one import and no further, so if the fixtures module imports Playwright through another module, or test files import fixtures through a package name or path alias, commit `.behaviorproof/config.json` with every import specifier used by test files. Utility specs that exist for screenshots or video capture rather than behaviour proof can be excluded with `ignore` path prefixes; they disappear from evidence, change tracking, and gap counts. The head ignore list governs both refs, and the PR that introduces an ignore gets one explicit gap naming the files that left the record, so an ignore can never look like lost behaviour or hide it silently:

```json
{
  "playwrightImports": ["@playwright/test", "./fixtures", "../fixtures"],
  "ignore": ["e2e/capture-"]
}
```

### Link app code to its tests

The package ships a Playwright recorder, so the record can name the tests that run the lines a pull request changes. It records the browser code of each test's `page` in Chromium and maps it through source maps to your repository's files, so TypeScript and JSX that Vite builds map back to `src/*.tsx`. The setup that gives a complete recording, so the record can also say when no test runs a changed line, is the common one: Vite's dev server with `@vitejs/plugin-react`, run by Playwright's `webServer`. A custom Vite `base` does not get a complete recording yet. It ships in the npm package: install it as in [Try it in a minute](#try-it-in-a-minute).

1. **Record.** Add one line to `defineConfig` in `playwright.config.ts`. It maps `@playwright/test` to the recorder, so test files need no edit:

   ```ts
   tsconfig: "./node_modules/behaviorproof/playwright.tsconfig.json",
   ```

   That file replaces your own `tsconfig.json` for test files. If your tests use `paths` aliases from it, skip the line and import `test` and `expect` from `behaviorproof/playwright` instead of `@playwright/test`. Capture reads both imports with no config, and still reads `behaviorproof/playwright` when `.behaviorproof/config.json` lists other imports.

2. **Run the tests**, as you do now: `npx playwright test`. The recorder writes each Chromium test's recording to `test-results/behaviorproof-coverage/`. It records only tests that use `page`: a test that does not, such as a `request`-only test, gets no browser from it. Other browsers run as before and are not recorded.

**See the record on your own machine.** One command reads the recording beside a capture:

```bash
npx behaviorproof capture --base main --out capture.json && npx behaviorproof report --capture capture.json --coverage test-results/behaviorproof-coverage
```

The recording must come from the commit that capture reads as its head, with no edits since. `report` reads the changed lines from the same refs.

**In a pull request.** `setup` writes a report workflow that reads the `behaviorproof-coverage` artifact from your `Tests` workflow. In that workflow, check out the pull request's head commit, not GitHub's merge commit, then turn the recording into the evidence file and upload it:

```yaml
- uses: actions/checkout@<pinned SHA>
  with:
    ref: ${{ github.event.pull_request.head.sha || github.sha }}
# ...install, then run your tests as now...
- run: npx behaviorproof coverage --out behaviorproof-coverage.json
- uses: actions/upload-artifact@<pinned SHA>
  with:
    name: behaviorproof-coverage
    path: behaviorproof-coverage.json
```

**What it does not record.** Server code, browsers other than Chromium, pages a test opens itself (with `browser.newContext()`, `browser.newPage()` or `context.newPage()`, in a `beforeAll` hook or shared across serial tests), browsers a test launches itself, popups, workers and frames. Any of these, a second page load in one test, a script with no usable source map, a source map without the source text, or a script that maps to no file in the head tree, marks the recording incomplete. A Vite dev server's own scripts are not product code: its client at `/@vite/client`, the React plugin's refresh runtime at `/@react-refresh`, and the plugin's inline preamble in the page. `coverage` proves each one against the installed `vite` and `@vitejs/plugin-react` and leaves it out, so they do not make the recording incomplete ([ADR 0024](.agents/adr/0024-dev-tool-scripts-are-out-of-scope.md)). Anything it cannot prove does: `/@id/` virtual modules, `@vitejs/plugin-react-swc` on its own (with `@vitejs/plugin-react` also installed, its matching scripts are proved), any other inline script, or a Vite or plugin version that serves these scripts in a new way. With such a setup, a production build has none of these scripts: set `build: { sourcemap: true }` in `vite.config.ts`, and serve it with `webServer: { command: "npx vite build && npx vite preview --port 5173 --strictPort", url: "http://localhost:5173" }` in `playwright.config.ts`. A complete recording names the tests that run each changed line and says "No test runs these changed lines" for the rest. An incomplete recording still names the tests that ran a changed line; it never says "No test runs it" or "Run only in setup". Running a line is not checking it: a line that renders a button counts as run when the page renders, even if no test clicks it. Coverage never changes the status or an approval ([ADR 0011](.agents/adr/0011-coverage-evidence-is-advisory.md), [ADR 0023](.agents/adr/0023-ship-the-playwright-recorder.md)).

**It never changes a test's result.** If the recorder cannot write its files or reach the browser, or the page is still busy when a test ends, your tests pass or fail exactly as without it, with their own errors, and the recording is marked incomplete. After each test it waits at most two seconds, in the teardown time Playwright gives every test, so a test that ends close to its timeout keeps its recording. One known limit: `afterEach` hooks use that same teardown time first, so a test with a short timeout, slow `afterEach` hooks and a page still busy at its end can still time out. With a 4-second timeout, a 2.5-second `afterEach` and a busy page, the test times out where it passes without the recorder; earlier versions of the recorder did the same. It prints one warning line per worker process; Playwright starts a new worker process after each failed test, so a run with failures can print several. One case is not caught: if the last worker process to start can write nothing at all, the record can still say the recording is complete. The warning line in the test output is then the only sign. With `workers: 1` the one worker is always the last to start, so the recorder can notice a worker that wrote nothing only after a failed test restarted it.

**It runs code from your project.** `behaviorproof coverage` and `report --coverage` load and run the `@vitejs/plugin-react` entry installed in your project, to rebuild the preamble your dev server served. That is code from your `node_modules`, so run these commands only where you would run your own tests.

**Cost.** Recording slows a test run: it collects coverage after every test and fetches each script's source map from your app's origin. With a `baseURL`, scripts from other origins keep only their URL, and their maps are never fetched. Set `--from` on `coverage` when Playwright writes somewhere other than `test-results/`.

### Reach map

Where no recording is available, a reach map links code to behaviours by hand. To show which accepted behaviours sit under changed production code, add a `reach` map from path prefixes to catalogue keys. BehaviorProof reads it from the head config. A path reaches the keys of every prefix it starts with. A behaviour whose code changed while its test did not appears under **Code changed under these behaviours**. A full record lists changed app files with unknown test coverage under the same heading and leaves out the count when there are no accepted behaviours to list. It explains the gap and links to this setup guide. Binary and evidence assets, such as images, fonts and Playwright snapshot baselines, are left out of that line. A key that is not in the catalogue is listed in the folded details. A change to the map is named in the record. Reach never changes a commit status:

```json
{
  "playwrightImports": ["@playwright/test"],
  "reach": { "src/sessions/": ["session-list", "session-heading"] }
}
```

BehaviorProof also checks for E2E assertions that still quote text removed from changed production files. These static hints appear in Caution and the needs-a-look count. They require sign-off in blocking mode, but never cause a hard failure. They say the test may fail; test results decide whether it does. Capture bounds these hints to 32 strings per file and 256 per PR.

A scenario’s own `@key:<key>` tag gives it that key; scenarios, browser tests and spec entries with one key are one behaviour. An accepted catalogue entry keeps its key. An untagged scenario proposes a key from its title, and the record offers the tag that keeps it when the title changes.

A Cucumber scenario’s text is its proposed wording: accepted wording wins, then proposed wording, then derived wording. A PR declaration keeps its own words. When a spec entry with the same key uses different wording, the record notes it and picks no winner.

To read script-style E2E tests without `test()` blocks, name their paths in
`scripts`. It defaults to `[]` (off). For a suite of shell scripts:

```json
{
  "playwrightImports": ["@playwright/test"],
  "scripts": ["scripts/*-e2e.ts", "scripts/*-smoke.ts", "apps/*/scripts/*-e2e.ts"]
}
```

`*` stays within one path segment; `**` crosses segments. Use
`"scripts/**/*-e2e.ts"` to include nested script folders too. Patterns must be
repository-relative, without `..`; `**` must be a whole segment. Non-source
files are excluded. The head list selects tests on both refs,
like `ignore` and `cucumber`. Ignore prefixes still apply. Dropped globs name
the files that leave the record. Configured Playwright imports take precedence.

Each script is one test. A behaviour sentence in a file header supplies its
title; comments attached to declarations and instructions do not. Otherwise
the file name supplies the title. Its ID follows the path, so editing the
comment keeps its identity. Capture follows local calls and callback
references, including nested functions and const arrows, with a cycle guard.
Unreachable bodies supply no proof. Capture reads Playwright page actions,
local named callback steps and `node:assert` outcomes on locators or values. A literal assertion
message supplies the outcome; otherwise capture quotes a short source phrase.
Direct `if (...) throw` guards supply the condition required to continue.
Guards-only and exported-root scripts remain captured, with their outcomes,
but do not pin behaviours. Literals and environment, argument, platform or
timeout prerequisites supply no outcomes. A local check must throw, assert or
record its boolean; logging alone supplies no proof.
Launcher or build arguments name companion entries inside script scope or in
the same directory. These are followed one hop at the same ref, with
step provenance naming that file. Capture never runs a script and never waits
for results for it. Scripts with no readable steps or outcomes appear as
unread with a reason. `check("name", condition)` supplies a named outcome;
`check(condition, "failure message")` uses the condition, never the message.
Large lists keep 99 entries and a final count with a digest of the full list,
so a later edit remains visible.

Script assertion failure messages use the checked condition as their outcome.
Success messages and named checks keep their wording. Setup requirements,
bare identifier truthiness checks and helper outcomes stay in the contract,
but real script outcomes lead the short statement.

Capture records the production modules each script imports, through four
hops, with cached reads at each ref. Type-only imports do not count. Without a reach map, changed production
files name up to five reaching behaviours and fold the full test list. Their
checks did not change, so the change is not proven either way. A script test
the pull request adds or changes links the files it imports, and the bullet
points to its entry above. A file it only names, such as one it passes to
Git, stays unlinked.
Known limit: a test that replaces or shadows require can be linked to code it does not load (#660).
Comment-only
files say "comments only, behaviour unchanged". If neither source links a
file to behaviours, the record says BehaviorProof cannot tell which
behaviours it reaches. A moved script stays quiet when its
only edits adjust relative path strings to the same repository paths.

Script records show "Given a fresh run, when <title> runs, then …", preferring
three human-written outcomes and naming how many remain. Changed scripts
show what they now also check or no longer check, with bounded lists.
Conditions, expected values and assertion methods are compared behind each
name; a change under one title breaks its contract and shows the source diff.
Companion and helper changes also produce script change records.
Complete captured lists remain in `report.json`; folded details share the
source budget. A file
link replaces the whole-file source preview. Playwright records stay the same.
See the [script adapter decision](docs/design/script-tests.md).

To read Python `unittest` E2E suites, set `unittest`. It is off by default:

Async unittest bodies count as running only with a resolved IsolatedAsyncioTestCase base. Unknown imported ancestry cannot prove them.

```json
{
  "unittest": true
}
```

`playwrightImports` is optional. Its default is `["@playwright/test"]`.

Capture reads `test*.py` and `*_test.py` inside E2E directories. It never runs
Python. It reads `TestCase` methods, driver actions, waits and assertions,
and follows same-file helpers through four levels. Local base classes supply
inherited tests and helpers. Docstrings supply titles;
method names keep test IDs stable. Skips and unread tests stay visible.
Other Python files in those directories count as E2E support files.

To read Swift XCUITest suites, set `xcuitest`. It is off by default:

```json
{
  "xcuitest": true
}
```

Capture reads `.swift` files named `*UITests.swift` or `*UITest.swift`, and
Swift files inside directories whose names end in `UITests`. Files there
without tests count as E2E support. Methods starting with `test` in an
`XCTestCase` class, including same-file base classes and extensions, supply test
facts. Nested test classes count too. Test methods must return `Void`.
A `///` comment above a method supplies its title; otherwise its name becomes
words. Launch settings supply setup, control actions supply steps, and
`XCTAssert*`, `XCTFail`, `XCTUnwrap` and XCTest expectation waits supply outcomes.
Element waits supply outcomes when asserted; discarded waits supply steps.
Same-file helpers are followed within a fixed read bound. Unknown branches
say "may", as do while bodies. Unread tests name their line and reason.
Unconditional `XCTSkip` marks tests as not running. `XCTExpectFailure` runs the
test with its outcomes not counted.
Swift shared-code scoping is narrow: any function or test containing a nested block or closure falls back to whole-file counting. So do uncertain references, including the common tokens `self`, `value` and `perform`. In flat files, changed or removed units count when a surviving base test refers to them. New ordinary named units never count alone, including a head-added unit that shadows an existing reference. Unused constants no longer count. String-based or runtime lookups beyond recognised forms stay uncounted. Overrides, lifecycle hooks and stored property declarations containing `(` or commas always count conservatively.
Capture never builds Swift or runs the suite. Both native flags can be enabled
together. Policy and the record use the same facts as before.

To read Cucumber `.feature` files for backend services, set `cucumber`. The default stays false; setup turns it on in a new config when it finds feature files, and a scenario is proof only when its test results show it passed (ADR 0007). Each scenario then appears as a test that needs results, and stays not pinned until results for the head commit show it passed:

```json
{
  "playwrightImports": ["@playwright/test"],
  "cucumber": true
}
```

### Cucumber results

Attach the names of fields checked by each Then step from its step definition:

```javascript
this.attach(JSON.stringify(["amount", "currency"]), "application/vnd.behaviorproof.asserted+json");
```

The adapter counts distinct names across the step's attachments. A suite without
this attachment will get an unasserted gap for each Then step when the record
reads step parts. Hooks never become step parts.


Run Cucumber with `--format json:cucumber.json`, then write and upload results for the tested commit:

```yaml
- run: npx behaviorproof results --cucumber cucumber.json --commit "${{ github.event.pull_request.head.sha || github.sha }}" --out behaviorproof-results.json
- uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02
  with: { name: test-results, path: behaviorproof-results.json }
```

Set the report workflow's `results-artifact` to `test-results`. Plain scenarios join capture by source line and test ID. Unmatched elements are named on stderr and skipped. Failed, ambiguous, undefined and pending steps fail the scenario; skipped steps mean it did not run. Cucumber timeouts remain failed. Outlines, backgrounds and hooks come in a later change. `--cwd` defaults to `.`; `--out` defaults to `behaviorproof-results.json`. Refused or unreadable reports exit 2 and write nothing.

The first run reports that no accepted catalogue exists. With no committed catalogue, the record says so in one line with the number of tested behaviours that have no entry; `report.json` lists each one with its ID under `uncatalogued`. With a catalogue, up to three behaviours with no entry get a line each, and more share one line. In advisory mode these findings do not fail the PR; in blocking mode they do. Committing the generated `.behaviorproof/catalogue.json` clears them. Run the CLI locally against the same base/head refs, review the generated `catalogue.json`, and commit it as `.behaviorproof/catalogue.json`. Each entry persists both the Given/When/Then contract and the stable IDs of its approved proof tests, so the model cannot silently remap an unrelated real test to an accepted behaviour. Catalogue identity is code-owned: policy matches assessed behaviours to committed entries by their approved test IDs and adopts the committed key and wording, and it verifies each entry's proof deterministically. Later behaviour changes regenerate that proposed catalogue locally; the committed file is the durable, approved index while the referenced E2E tests remain the executable proof.

For an existing product, the generated file is only a starting point—not proof that the old suite already covers the product. Baseline it against product requirements, support/error cases, roles, permissions, lifecycle states, and other feature documentation. Add known but untested behaviours to the catalogue with an empty `testIds` array; BehaviorProof will remain blocked until complete E2E evidence exists. The tool can enforce an accepted inventory, but it cannot infer requirements that were never supplied or observable in code/tests.

## CLI

Follow [Try it in a minute](#try-it-in-a-minute) to install the CLI from the pinned archive. Run these commands in the repository you want to read.

Capture deterministic facts from two Git refs without executing test code:

```bash
PR_BODY="$(gh pr view --json body --jq .body)" \
  npx behaviorproof capture \
  --base origin/main \
  --head HEAD \
  --out behaviorproof-capture.json
```

Run the constrained review and render `report.md` plus `report.json`:

```bash
npx behaviorproof report \
  --capture behaviorproof-capture.json \
  --out behaviorproof-report \
  --head-sha "$(git rev-parse HEAD)"
```

The CLI is advisory by default and exits successfully after producing findings. Add `--enforcement blocking` to make review or policy findings return exit code `1`. To run the opt-in semantic review instead of the deterministic default, add `--agent required` or turn it on in the committed config, which `--cwd` selects:

```json
{ "assessment": { "enabled": true, "model": "gpt-5.4" } }
```

The API key comes from `OPENAI_API_KEY` or, locally, from `openaiApiKey` in gitignored `.behaviorproof/local.json` (copy `example/local.json.example`). The committed config rejects a key. For each setting, the first one set wins: `--agent`, then `BEHAVIORPROOF_ASSESSMENT` (`1` or `0`), then `assessment.enabled`; `BEHAVIORPROOF_PROVIDER`, then `assessment.provider`; `BEHAVIORPROOF_MODEL`, then `assessment.model`. Without an explicit model, the model is chosen per provider: `gpt-5.4` for OpenAI and `claude-opus-5-5` for Anthropic. Anthropic reads `ANTHROPIC_API_KEY`, then `anthropicApiKey` in the same gitignored local file.

The report directory also contains `inventory.md` (the whole head suite, graded) and a proposed `catalogue.json`. Review the catalogue, then accept it in one motion:

```bash
npx behaviorproof accept --report behaviorproof-report
```

To do it by hand, copy the report’s `catalogue.json` to `.behaviorproof/catalogue.json` and commit it. `accept` does the same.

That writes the accepted wording to `.behaviorproof/catalogue.json` in the current repository (`--cwd` picks another); commit it to make the catalogue durable. From then on the report renders your accepted English instead of derived wording, and the **Was** side of intent changes quotes it.

The deterministic default deliberately marks changed-test intent as ambiguous. In advisory mode that is feedback; in blocking mode a textually matching PR declaration waits for write-access sign-off, while an undeclared change fails closed unless it is **renamed** or **tidied**, which still waits for sign-off. The opt-in semantic review refines wording and intent, never the gate.

To give a repository the agent kit this repository uses, an `AGENTS.md` index and the files under `.agents/`, run:

```bash
npx behaviorproof init --agents
```

It writes the kit files and `scripts/check-agents.mjs`, and sets an `agents:check` script in `package.json`, creating that file if there is none. It leaves every other existing file alone. A repository with neither `AGENTS.md` nor `CLAUDE.md` gets both. A repository with one keeps it as the entry point and does not get the other.

Exit codes:

| Code | Meaning                                              |
| ---- | ---------------------------------------------------- |
| `0`  | Report produced, or no blocking review is required   |
| `1`  | Blocking mode requires sign-off or a coverage repair |
| `2`  | Capture, validation, model, or report failure        |

### Every command and flag

Run `npx behaviorproof <command> [options]` in a repository where it is installed. In a pull request, the actions run it for you. This reference follows [`src/cli.ts`](src/cli.ts). `behaviorproof --help` lists the commands and `behaviorproof <command> --help` lists a command's options. Both print to standard output and exit `0`. `behaviorproof --version` prints the version. A bare call or an unknown command prints usage to standard error and exits `2`. Command-level `--version` remains an unknown option. `--out`, `--capture` and `--report` cannot be empty.

| Command     | Meaning                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------- |
| `capture`   | Read deterministic facts from two Git refs without executing test code.                           |
| `report`    | Read a capture, assess it, and write the report and proposed catalogue.                           |
| `coverage`  | Turn a Playwright run recorded by `behaviorproof/playwright` into coverage evidence.             |
| `inventory` | Grade the whole suite at one Git ref.                                                             |
| `compare`   | Compare the suite and accepted catalogue with the specs at one Git ref; findings always exit `0`. |
| `accept`    | Copy the report's proposed catalogue into the repository as accepted wording.                     |
| `init`      | Write the agent kit; requires `--agents`, otherwise prints usage and exits `2`.                   |

Write `--flag value` or `--flag=value`. Only `--agents` takes no value. An unknown option, an option given twice, an option with no value, or a stray argument stops the command with exit `2` and a one-line message naming it. A value that starts with `--` needs the `=` form.

| Command     | Flag             | Argument               | Default                       | Meaning                                                                                                                                    |
| ----------- | ---------------- | ---------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `capture`   | `--base`         | Git ref                | the default branch            | Base ref to compare. Without it, capture uses the remote's recorded default branch, then `origin/main`, `origin/master`, `main` or `master`, and says which. |
| `capture`   | `--head`         | Git ref                | `HEAD`                        | Head ref to compare.                                                                                                                       |
| `capture`   | `--cwd`          | directory              | `.`                           | Git repository to read; may be bare.                                                                                                       |
| `capture`   | `--out`          | file                   | `behaviorproof-capture.json` | Where to write the capture.                                                                                                                |
| `capture`   | `--pr-body-file` | file                   | `PR_BODY`, otherwise none     | Read the PR body from a UTF-8 file instead of the environment. With neither, on your own machine, nothing is checked against a description; in CI, it is an empty description.                    |
| `report`    | `--capture`      | file                   | no default (required)         | Capture artifact to read.                                                                                                                  |
| `report`    | `--out`          | directory              | `behaviorproof-report`       | Where to write the report files, inventory and proposed catalogue.                                                                         |
| `report`    | `--cwd`          | directory              | `.`                           | Repository whose committed assessment config and local key file are read.                                                                  |
| `report`    | `--agent`        | `none`, `required`     | environment, then config      | `--agent none` forces deterministic assessment; `required` opts in to model review and needs an API key; overrides environment and config. |
| `report`    | `--enforcement`  | `advisory`, `blocking` | `advisory`                    | In blocking mode, exit `1` for required review, hard failure or waiting for results.                                                       |
| `report`    | `--head-sha`     | commit SHA             | no default                    | Commit the report refers to; required with `--results` or `--coverage`.                                                                    |
| `report`    | `--results`      | file                   | no default                    | Read a test results input JSON file that names results, a run artifact or a reason none are readable.                                      |
| `report`    | `--coverage`     | file or directory      | no default                    | Read a coverage evidence input JSON file, an evidence file, or a recording folder; writes advisory `coverage.json` beside the report. An evidence file or folder defaults `--head-sha` and the exact refs to the capture's.                                               |
| `report`    | `--repository`   | directory              | no default                    | Git repository for the exact refs; with `--base` and `--head`, checks test workflow changes and reads changed lines for coverage evidence. |
| `report`    | `--base`         | Git ref                | no default                    | Exact base ref capture read; needed with the repository and head ref for test results from a run.                                          |
| `report`    | `--head`         | Git ref                | no default                    | Exact head ref capture read; needed with the repository and base ref for test results from a run.                                          |
| `report`    | `--run-url`      | URL                    | no default                    | Link the record to the report's Actions run.                                                                                               |
| `results` | `--cucumber`, `--commit`, `--cwd`, `--out` | report, SHA, directory, file | report and SHA required | Write results from Cucumber JSON for the explicit tested commit. |
| `coverage`  | `--from`         | directory              | `test-results/behaviorproof-coverage` | The recorder's folder.                                                                                     |
| `coverage`  | `--cwd`          | directory              | `.`                           | Checkout the recording ran; its `HEAD` is the commit the evidence names.                                                        |
| `coverage`  | `--out`          | file                   | `behaviorproof-coverage.json` | Where to write the evidence file.                                                                                             |
| `inventory` | `--ref`          | Git ref                | `HEAD`                        | Ref whose suite is graded.                                                                                                                 |
| `inventory` | `--cwd`          | directory              | `.`                           | Git repository to read.                                                                                                                    |
| `inventory` | `--out`          | file                   | `behaviorproof-inventory.md` | Where to write the inventory.                                                                                                              |
| `compare`   | `--ref`          | Git ref                | `HEAD`                        | Ref whose suite, catalogue and specs are compared.                                                                                         |
| `compare`   | `--cwd`          | directory              | `.`                           | Git repository to read.                                                                                                                    |
| `compare`   | `--out`          | file                   | `behaviorproof-compare.md`   | Where to write the comparison.                                                                                                             |
| `accept`    | `--report`       | directory              | `behaviorproof-report`       | Directory containing the proposed `catalogue.json` to accept.                                                                              |
| `accept`    | `--cwd`          | directory              | `.`                           | Repository where `.behaviorproof/catalogue.json` is written.                                                                              |
| `init`      | `--agents`       | none                   | absent (required)             | Write the agent kit.                                                                                                                       |
| `init`      | `--cwd`          | directory              | `.`                           | Repository where the agent kit is written.                                                                                                 |

With no `--agent`, `BEHAVIORPROOF_ASSESSMENT` takes precedence over `assessment.enabled`; with neither set, the mode is `none`. The results flag takes an input JSON file, not raw test results. The coverage flag takes the action's input JSON file, an evidence file from `coverage`, or the recorder's folder. Relative paths passed as CLI arguments use the shell's working directory; `--cwd` selects a repository rather than changing that directory. Paths named inside the results or coverage input JSON resolve relative to that JSON file's directory.

## Behaviour-orientation and readability deductions

Every deduction enforces a named principle from [`docs/PRINCIPLES.md`](docs/PRINCIPLES.md) and carries that principle's ID in `report.json`. Behaviour orientation starts at 100 and makes deterministic, explained deductions:

| Deduction                                    | Principle | Points |
| -------------------------------------------- | --------- | -----: |
| No user or product action                    | P2        |    −30 |
| No observable assertion                      | P3        |    −35 |
| Internal spy/call assertion                  | P4        |    −20 |
| Structural selector with no semantic locator | P5        |    −15 |

Test readability is scored the same way — deterministic, explained deductions from 100 — because a test a human cannot read produces a record a human cannot trust:

| Deduction                                             | Principle | Points |
| ----------------------------------------------------- | --------- | -----: |
| No asserted outcome could be described in English     | P7        |    −30 |
| Title is code-like or too short to name a behaviour   | P1        |    −25 |
| Actions target selectors, not named product elements  | P5        |    −20 |
| Most asserted outcomes cannot be described in English | P7        |    −15 |
| Waits on arbitrary timing instead of observable state | P6        |    −15 |

Entries scoring below 70 are flagged inline in the record with their top reason.

No model sets this score or makes CI green: scoring, gate policy, and catalogue verification are all deterministic code. The opt-in semantic reviewer (`agent: required`) only refines behaviour wording and intent classification into a strict schema, and only needs to reason about changed, new, and uncatalogued tests. That adapter uses the OpenAI Responses API with strict Structured Outputs, a 64,000-token output ceiling, one automatic retry on transient failures, a request timeout, and `store: false`; see the official [Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs).

## Agent actions

The record keeps change-scoped **Action bugs**, **Action improvements**, and **Action gaps** checkboxes inside its collapsed details section. When a write-access user checks one, the `behaviorproof-action.yml` workflow fires a `repository_dispatch` event — `behaviorproof-bugs`, `behaviorproof-improvements`, or `behaviorproof-gaps` — with the PR number, exact head SHA, and requester as payload. Wire any coding agent to those events to turn findings into fixes:

```yaml
on:
  repository_dispatch:
    types:
      [behaviorproof-bugs, behaviorproof-improvements, behaviorproof-gaps]
# then run your agent CLI against client_payload.pull_request / head_sha
```

The gate itself never depends on the agent: dispatching is human-triggered, fail-closed on permissions, and annotated in the report comment so the same finding is not dispatched twice.

## Gate policy

- Advisory mode is the default during dogfooding: it reports the same policy findings but always leaves the BehaviorProof commit status green. Blocking mode is an explicit opt-in.
- The PR comment is the record — behaviours pinned, changed (**Was → Now**), and unpinned, plus the conditional sections named above — scoped to changed E2E tests and test helpers, with gaps collapsed below it. Full-suite evidence remains in `report.json`.
- Every added, modified, renamed, or deleted E2E file requires review.
- Every altered Playwright test inside a file receives its own intent verdict; a file-level verdict cannot cover several different test changes.
- An accepted behaviour whose proof disappears while it stays in the committed catalogue is a hard failure. Removing the entry from the committed catalogue in the same PR is an explicit catalogue change that requires write-access sign-off instead.
- Unknown test IDs supplied by the model are dropped and noted. A head test absent from both the deterministic grouping and the catalogue, or a base test omitted from both, is a hard failure.
- The committed `.behaviorproof/catalogue.json` is the durable accepted behaviour inventory.
- An empty or missing catalogue is a hard failure if the head has any test that does not need results, or any test that needs results whose proof verifies.
- A completely proven behaviour with no accepted catalogue entry is a hard failure, so a new test with complete proof must commit its catalogue entry.
- Capture caps and refused files are hard failures, including changed source files capture could not read within its cap.
- A changed test file with no tests capture can read must be named under **E2E support changes** in the PR description or it hard-fails; a file that does not parse needs no declaration.
- Catalogue identity is code-owned: keys and accepted wording come from the committed catalogue matched by approved test IDs, never from model output, and each entry's proof is verified deterministically.
- Undeclared or PR-mismatched test intent is blocking and cannot be checkbox-approved. Ambiguous intent backed by a matching PR declaration requires write-access sign-off.
- A PR-declared behaviour with no complete E2E proof is a hard failure.
- Hard failures cannot be approved through the checkbox.
- Other gaps the code finds, and intentional catalogue changes, require write-access sign-off. A gap only the semantic review (`agent: required`) reports is listed on the record but never asks for sign-off.
- Approval is bound to the exact 40-character head SHA and the exact report content digest; a new push or a materially changed report reopens the gate.
- Invalid artifacts, model refusal, model outage, malformed output, or oversized reports never produce green.

## Current scope

The capture adapter recognizes TypeScript/JavaScript files whose real `import` or `require` statements name `@playwright/test` or a fixture module declared in `.behaviorproof/config.json`, and test files (`*.spec.*`, `*.test.*`, `*.e2e.*`, or anything in an E2E directory) that take `test` or `it` from a relative module that does; import syntax quoted inside a string does not count. A test file also counts when it loads a configured module with a dynamic `import()` of a literal specifier. From each test it extracts `test`/`it` titles, `test.step` titles, common interaction methods, `expect` matchers, and Playwright semantic locators. It follows the local functions, relatively imported helper functions, and page-object class methods a test calls, to a bounded depth, so a journey moved into a helper keeps its steps, outcomes, and proof. A helper change counts as a test change only when it changes what a test does or proves.

Tests generated in a `for…of` or `forEach` loop over a literal array are read as one test per value, with the loop variable resolved inside the body. Titles the capture cannot resolve statically, and test bodies that are not inline functions, are recorded as explicitly unread and surfaced in the record, so it never quietly under-counts behaviours. Each file is parsed as its extension implies, so a generic arrow in a `.ts` file is TypeScript, not JSX. A test file that does not parse is recorded as unread at the line of its first syntax error. It does not execute the suite or claim runtime proof. Capture reads Playwright focus across the whole suite. A test left out by `test.only` or `describe.only` elsewhere in the suite does not run. The report can read test results and coverage evidence when configured. Gherkin `.feature` and script-style E2E capture also exist, opt-in and off by default. Python `unittest` capture reads native E2E suites when `"unittest": true`, using the same facts and record. Swift XCUITest capture does the same when `"xcuitest": true`. The Cucumber results adapter ships. Broader NativeProof support and separate Cypress/Mocha adapters are [future features](#future-features-not-built-yet).

Completeness cannot be discovered from tests alone. BehaviorProof combines accepted base behaviour, explicit PR declarations, changed source, and test evidence. Candidate inferred gaps remain review claims, not objective product truth.

## Development

```bash
pnpm run check            # build, typecheck, lint, format check, tests
pnpm run dist:check       # committed dist/ matches src/
pnpm run demo:check       # committed sample report is current
pnpm run inventory:check  # committed fixture inventory is current
pnpm run compare:check    # committed fixture spec comparison is current
pnpm run agents:check     # AGENTS.md is within budget and every path it names exists
pnpm run pack:check       # the package holds what it should
actionlint example/*.yml .github/workflows/*.yml
```

These are the checks in [`.agents/DEFINITION_OF_DONE.md`](.agents/DEFINITION_OF_DONE.md). The composite actions run directly from the committed `dist/` after installing pnpm 11.3.0 in their own step, with `pnpm install --prod --frozen-lockfile --ignore-scripts`, so consumer CI never builds TypeScript at runtime. `pnpm run dist:check` proves the committed output matches `src/`.

## Working here with an agent

`AGENTS.md` is the entry point for every agent and every human, and the only agent file in the published repository root. The vision, glossary, conventions, decision records, and worked examples live under `.agents/`. `pnpm run agents:check` keeps that map within budget and every pointer in it valid. See `.agents/DEFINITION_OF_DONE.md` for when a change is done.

## Licence

BehaviorProof is open source under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution.

Everything published, in this repository and in the npm package, is under the Apache License 2.0, apart from the vendored code below.
Versions before 0.9.0 were developed in a private repository under other terms and are not part of this one.

The vendored anti-slop Oxlint rules in [tools/oxlint/anti-slop](tools/oxlint/anti-slop) and their vendored eslint-stylistic code keep their own MIT licences.
See the [anti-slop LICENSE](tools/oxlint/anti-slop/LICENSE) and [eslint-stylistic LICENSE](tools/oxlint/anti-slop/vendor/eslint-stylistic/LICENSE) files.
They are dev tooling and are not in the package that `pnpm pack` builds.

## Set up a repository

Setup also installs the agent kit and adds one BehaviorProof pointer to the existing entry file. `init --agents` runs only the kit step.

Run `npx behaviorproof setup` in the repository, or `npx behaviorproof setup --cwd <repository>`.
The repository must have a commit. Setup copies the four shipped workflows into
`.github/workflows/`. It keeps files that differ and leaves matching files alone.
Review the workflows before committing: they grant write access for reports and
approvals. In the report workflow, rename or remove the Tests workflow and test-results artifact
settings as its comments explain. Setup writes only inside the repository.

Setup reads committed tests at `HEAD` and writes `.behaviorproof/config.json`
with the Playwright libraries they import. When setup finds Cucumber feature files,
it turns on `cucumber` in a new config. The default stays false. Setup keeps any
existing config unchanged and says how to turn on Cucumber when needed.
Files that yield no tests are named in the setup summary.

Setup also writes a missing `.behaviorproof/catalogue.json` from readable tests.
Review its wording before committing: committing the catalogue accepts it.
Setup keeps an existing catalogue, including wording you have edited.

Known gap: capture does not follow two-hop fixtures imports, and setup may not
name those missed files. ct-vue, ct-svelte and ct-solid imports are not detected.

## History of a behaviour

Run `npx behaviorproof history --key <key> [--cwd dir]` to list
accepted changes to a behaviour, newest first, from the local git history of
`.behaviorproof/catalogue.json`. Each line names its PR or short commit SHA.
This command uses no token or network.

History reads at most 1,000 catalogue commits and says when older changes were left out.
A shallow clone warns that older changes may be missing. Fetch the full history and run it again.
An unreadable catalogue commit gets its own line; later changes compare the last readable snapshots.
