<!-- behaviorproof-local -->

# Architecture

Entry: `src/cli.ts` reads each command through one options table, accepts `--name=value`, and refuses unknown, repeated or missing options and stray arguments before running the command.
The pipeline is **capture → assess → policy → report → approve**. The reasons behind its shape are recorded in `.agents/adr/`. The spec layer (ADR 0005 and 0006) is implemented: the record reports stated versus proven behaviours, the CLI writes wording proposals to `spec-changes.md`, and `compare` renders the spec comparison. The assessment runner is still planned.

1. `capture` reads base and head Playwright source (`src/extract.ts`) and, when the head config sets `cucumber: true`, Gherkin `.feature` files (`src/gherkin.ts`), native Python (`src/unittest.ts`) and Swift XCUITest (`src/xcuitest.ts`) suites when `unittest: true` or `xcuitest: true`, the committed behaviour catalogue, and the committed spec under `.behaviorproof/specs/` (head only, since stated-versus-proven is a question about the head state) without executing tests and emits deterministic facts. When `scripts` selects source paths,
   `src/script-tests.ts` reads each script as one test without running it
   (ADR 0019). A configured Playwright import takes precedence over a script
   glob. Script support includes launched companions and imported helpers at
   either ref. A helper or companion change can modify or remove the script
   fact while the launcher stays unchanged. Removing a glob lists files that
   left the record as `newlyIgnored`. The read-token pull-request workflow validates this path; the trusted workflow repeats it from exact refs in a bare Git repository, so capture does not depend on Actions artifact storage. Test results do: the trusted workflow reads them as one named artifact from the pull request's own CI run, as untrusted data, and never runs them (ADR 0007). Capture also lists the changed production code as `codeChanges`, and changed files under `.behaviorproof/specs/` as `specChanges`, from the same name-status diff it already runs between the exact refs, with no checkout and no execution. One function in `src/capture.ts`, `isProductionCode`, applies the glossary's rule with the head config. Both fields are optional and absent when empty, so `schemaVersion` stays 1. `report.json` copies them as `code.changes` and `specChanges` after every gate decision, and no gate reads them.
2. `assess` compares those facts, accepted base behaviour, and the PR's explicit behaviour declarations. The default reviewer is fully deterministic; a constrained model with structured output is opt-in (`agent: required`) and only refines wording and intent classification.
3. `policy` reconciles every base/head test ID, PR declaration, changed-test intent review, and durable catalogue entry before calculating scores and status. Catalogue identity is code-owned: assessed behaviours are matched to committed entries by their approved test IDs and adopt the committed key and wording, each entry's proof is verified deterministically, and accepted behaviours the model omits are synthesized from the catalogue. Every hard failure that depends on which behaviour a test backs, or on a changed test's intent, reads the deterministic reviewer's assessment, never the model's, and a model claim the capture does not support is dropped and noted, never failed (see "The grouping the gate reads"). Model output cannot directly make a check green, and model drift cannot make an accepted behaviour red.
4. `report` renders a compact Markdown PR digest and complete JSON evidence. The
   digest opens with the summary line and lists changed E2E entries, their
   human-readable test names, Given/When/Then context, intent, and change-scoped
   gaps. Scores are available in `report.json` and `inventory.md`. Gaps in
   untouched tests are counted on the Whole suite line; every gap stays in `report.json` and still asks for sign-off
   as before. It also lists accepted behaviours under
   changed production code, and a pull request with no behavioural content
   gets the one-line record instead (see "The record's shape" below). Each
   modified test carries a deterministic contract check (`src/contract.ts`)
   that compares captured step lists in order between base and head. Capture
   lists each phrase once, in first-occurrence order, with its original text.
   When a phrase repeats, the test fact also carries `stepCounts`, a parallel
   list of positive safe integers with the same 100-item cap and the same
   length as `steps`. It is absent otherwise, so artifacts without repeats
   stay byte-identical. Counts never enter wording or catalogue identity.
   Optional `stepHelpers` names the innermost helper each step phrase was
   first read from; it is display-only and never enters identity, hashing
   or the contract comparison. Helper names use the existing display-text
   cap, so a long name never drops its test's proof.
   The item and text caps still measure the original phrases. The source hash
   includes counts when present, so a helper count change changes its tests.
   Counts are counts as written: a loop body counts once, and `Promise.all`
   items count in written order. The same phrases written in a different order
   give `journey-changed`, with no additions or removals. A changed count also
   gives `journey-changed`, and the contract delta carries `stepCountChanges`
   with each shared phrase's before and after counts. Missing `stepCounts`
   means one per phrase. When a state matcher's own option is not a literal
   boolean, the outcome has no phrase, and the test fact lists it in
   `unphrasedOutcomes` by its target, `.not` and option. An options variable
   reads as its object when the file declares the name once, as a top-level
   `const` it does not export and uses it only as the options of expect
   matchers; an import, an export, a `let`, or an object the file
   writes to or passes on stays unread. The list is absent
   otherwise and has the same 100-item cap. Each entry is no longer than the
   phrase it replaces. The contract check counts the entries as asserted
   outcomes, and the source hash reads them with the phrases in the order
   asserted. Capture also reads `node:assert` on awaited locator values, including
   string, number or null fallbacks with `??` or `||`, and local `const` bindings of those reads.
   It reads an awaited page title and a synchronous page URL from a test's
   `{ page }` fixture or a `const` created with `await browser.newPage()`.
   Checks on other values stay unread. Capture reads
   `locator.waitFor()` as outcomes with the matching `expect` wording and
   assertion names; an unreadable wait state stays an unphrased outcome.
   A locator is a chain containing `getBy*`, `locator`, `$` or `$$`, or a local
   `const` whose initializer resolves to such a chain.
   Optional `assertionCounts` records written matcher counts, parallel to
   `assertions`, only when a name repeats. It uses the same caps and validation
   as `stepCounts` and enters the source hash. A falling count prevents a
   matcher-only addition from reading as widened. A running Playwright test reads
   as narrowed when it would otherwise read as kept, both revisions have
   complete checks that count as proof, a matcher count falls, and none rise.
   Missing counts mean one.
   Steps, asserted outcomes and assertion names use set
   differences for additions and removals. The record names an order-only
   change in the existing journey-change entry. A count change gets one line,
   such as `~ written 2 times, now 1: clicks the "Add to cart" button`, never a
   claim that the step disappeared. An interleaving change that keeps each
   phrase's first-occurrence order and count, such as A,B,A → A,A,B, still
   reads `kept`. This limit is an owner decision. The check names a breach of P8 when
   outcomes change under an unchanged title; it can
   prove change but never preservation, so it informs the reader and the
   rationale, not the gate. There is one exception, the quiet-label fix below.
   Policy reads the deterministic verdict, never reviewer or model
   output (ADR 0002). A `retitled` or `kept` verdict relaxes exactly one
   hard-failure reason: a changed test with no explicit matching intent in the
   PR description. The record shows the quiet label (**renamed** or
   **tidied**) instead of the **undeclared** badge. `reviewRequired` stays
   true for every test change, so blocking mode still asks for **Approve
   catalogue changes**: tidied means no captured step or outcome moved, not
   that behaviour was preserved. Every other verdict hard-fails an undeclared
   change exactly as before, and no other status logic changes. The
   full-suite assessment remains in `report.json`; the whole head suite
   graded against `docs/PRINCIPLES.md` is written to `inventory.md`
   (`src/inventory.ts`); pagination remains a safety net rather than the
   normal reading experience.
5. Dogfood mode is advisory by default, so findings cannot fail a PR. Blocking
   enforcement is an explicit input; its approval workflow verifies write access
   and binds sign-off to the exact head SHA plus the exact report content digest,
   so an approval cannot survive a report that later changed for the same commit.
6. `spec` (`src/spec.ts`) reads the committed spec and joins stated intent to
   proven behaviour on the key: a spec entry whose key names an accepted
   behaviour with verified proof is proven, one with no such key is stated but
   not proven, and an accepted behaviour no entry names is proven but not
   stated. Spec coverage is reported as a fourth number, never blended into
   the three scores. The comparison is computed after every gate decision and
   read by none of them, so a spec can never change a commit status. A key
   whose stated and proven wording have drifted becomes `spec-changes.md`
   beside the proposed catalogue: a proposal for a person, because the spec
   carries narrative this tool must not rewrite. A repository with no spec
   files gets a record identical to one taken before the layer existed.
   The spec sections render only when the pull request has behavioural
   content or changes a file under `.behaviorproof/specs/`; otherwise the
   one-line record wins (locked default; a later decision may change it).
7. `reach` (`src/reach.ts`) answers one question: which accepted
   behaviours does this changed production path reach? One resolver
   function, `resolveReach`, answers it from the committed reach map in the
   head config, which capture carries on the artifact beside the base map. It is the seam where a
   later blast-radius source, such as GitNexus, can replace the
   map without changing the record. Reach is computed after every gate
   decision and read by none of them, as the spec comparison is, so a reach
   map can never change a commit status.
8. The agent-action workflow turns the report's Action bugs/improvements/gaps checkboxes into `repository_dispatch` events for a consumer-chosen coding agent. It is human-triggered, write-access gated, and never part of the CI gate.

## Modules and roles

`eslint.config.js` gives every module in `src/` one role and lists the roles
each may import by value (ADR 0016). A type-only import crosses any boundary,
since it carries no runtime coupling. The pipeline runs capture, then policy,
then report, so no stage imports a later one.

| Role     | Modules                                                                                  | May import                     |
| -------- | ---------------------------------------------------------------------------------------- | ------------------------------ |
| entry    | `cli`, `index`                                                                           | every role                     |
| kit      | every module in `src/agent-kit/`                                                         | kit                            |
| capture | `capture`, `capture-paths`, `capture-literals`, `capture-static`, `capture-script`, `capture-modules`, `capture-text`, `script-tests`, `script-functions`, `script-assertions`, `script-companions`, `script-source`, `extract`, `extract-source`, `extract-declarations`, `extract-grade`, `gherkin`, `unittest`, `unittest-blocks`, `unittest-scan`, `unittest-phrases`, `unittest-inspect`, `unittest-conditions`, `unittest-bindings`, `unittest-flow`, `unittest-helpers`, `xcuitest`, `xcuitest-scan`, `xcuitest-blocks`, `xcuitest-phrases`, `xcuitest-conditions`, `xcuitest-bindings`, `xcuitest-flow`, `xcuitest-inspect`, `xcuitest-helpers` | capture, base |
| policy   | `policy`, `declaration-proof`, `record-metadata`, `deterministic-reviewer`, `outcome-polarity`, `contract`, `reach`, `suite-summary`, `literal-findings`, `claim-check`                                  | policy, base                   |
| report   | `report`, `report-headline`, `report-compact`, `report-scope`, `report-code`, `code-kinds`, `github-report`, `inventory`, `compare`, `script-record`, `report-source`, `report-assessment`                                        | report, policy, evidence, base |
| evidence | `coverage`                                                                               | base                           |
| model    | `openai-reviewer`, `model-call`, `claim-request`                                                                        | base and `model-call`           |
| config   | `runtime-config`                                                                         | base                           |
| lookup   | `run-artifact`                                                                           | base                           |
| base     | `types`, `english`, `fact-proof`, `script-wording`, `test-evidence`, `diff`, `caps`, `artifact`, `results`, `pr-body`, `spec`, `markdown` | base                           |

Only `cli`, `runtime-config`, `capture` and `src/agent-kit/init-agents.ts` touch the
disk or run processes. Only `model-call` calls `fetch`; `run-artifact`
reaches GitHub only through the client the action step passes in.

- **Entry.** `src/cli.ts` wires the commands and writes their files.
  `src/index.ts` is the package API.
- **Config.** `src/runtime-config.ts` resolves the assessment mode and model
  from the command options, the environment and the committed config, and
  the API key from the environment or the gitignored
  `.behaviorproof/local.json`. The committed config cannot hold a key.
  A committed config the report cannot read gives the defaults, and the record says so.
- **Base.** `src/types.ts` holds the shared contracts. `src/artifact.ts`
  parses the capture artifact and holds its caps, and `src/caps.ts` writes the
  sentence for each cap and refusal. `src/results.ts` binds and reads the test
  results file and joins it to captured tests. `src/spec.ts` reads the spec
  layer, and `src/pr-body.ts` reads PR declarations and support changes with
  the Given/When/Then grammar they share. `src/english.ts` supplies shared
  wording, `src/markdown.ts` escapes display text and holds the one-line
  record's sentences, and `src/diff.ts` renders line differences.
- **Agent kit.** `behaviorproof init --agents` calls
  `src/agent-kit/init-agents.ts`. It installs the templates in
  `src/agent-kit/skeletons.ts` and the check script in
  `src/agent-kit/check-agents-source.ts`. It writes an `AGENTS.md` and a
  `CLAUDE.md` only in a repository that has neither, keeps the files a
  template marks to preserve, and adds the `agents:check` package script.
  `setup` also calls `initAgents` and adds a BehaviorProof pointer to AGENTS.md,
  or CLAUDE.md when it is the only entry file.

## Workflow trust

The unprivileged pull-request workflow validates capture. The privileged `workflow_run` workflow owns model access, PR comments, and commit statuses; it fetches exact refs into a bare repository for static recapture and never checks out or runs pull-request code. In the example workflow it also runs when the named test workflow completes, and reads that run's results artifact with `actions: read` (ADR 0007). This repository's own report workflow runs only after a successful capture and reads no test results.

The trusted report workflow also follows these rules:

- **Triggers.** When the test-results inputs are set, as in the example
  workflow, its `workflow_run` trigger lists the named test workflow beside
  the capture workflow. A capture run triggers a report only when it
  succeeded, as today. A test-workflow run triggers one whatever its
  conclusion, but only when that run's event is `pull_request`, so
  default-branch results never touch a pull request's status. A run the test
  workflow triggered does not know whether capture succeeded, and proceeds
  anyway: the trusted recapture from exact refs is authoritative, and the
  capture workflow only validates.
- **Concurrency.** Report runs for one pull request share one group, keyed on
  the head repository plus the head branch, because a `workflow_run` payload
  often has no pull-request number for a fork. In-progress runs are never
  cancelled. The report job declares exactly:

  ```yaml
  concurrency:
    group: behaviorproof-report-${{ github.event.workflow_run.head_repository.full_name }}-${{ github.event.workflow_run.head_branch }}
    cancel-in-progress: false
  ```

  GitHub keeps one pending run per group, so a superseded pending run drops
  on its own. Nothing is lost, because every run recaptures and looks up the
  results for the head commit itself.

- **Stale runs.** A run whose head SHA is no longer the pull request's head,
  including one where no open pull request has that head, posts nothing,
  sets no status, and ends with this notice, not a failure:
  `BehaviorProof run is stale for the current pull-request head, so it posts nothing.`
  GitHub's commit-to-pull-request lookup can miss a fork's pull request, so
  when it finds no open pull request with the run's head, the run also lists
  open pull requests by the run's head repository owner and head branch
  (`head: <owner>:<branch>`) and keeps the one from the run's head
  repository. The run is current when that pull request's head is the
  run's head SHA. It is stale only when that head differs, or when no such
  pull request exists. The report action's own context step uses the same
  lookup.
  Before results support, such a run failed with
  `BehaviorProof capture run is stale for the current pull-request head.`
  With a second trigger, stale runs are routine.
- **Results inputs.** The report action has two optional inputs,
  `test-workflow` (the test workflow's name, as in the `workflow_run`
  trigger) and `results-artifact` (the artifact's name). Only the trusted
  report workflow on the default branch sets them. The config schema has no
  results keys, so head config cannot name them. With either input unset,
  the lookup step is skipped: no runs or artifacts API call, no `--results`,
  and `report.json`, the record and the status are what they were. The
  example report workflow sets both beside its trigger; this repository's
  own report workflow leaves them unset, so its records do not change.
- **Exit code.** `behaviorproof report` treats a waiting report (see "Test
  results on the record") like one that needs review: it exits 1 in blocking
  mode and 0 in advisory mode. The commit status still comes from
  `report.json`, never from the exit code.

## The grouping the gate reads

ADR 0002 says of the model: "It may never set a score, make a check green or
red, or add a behaviour that the catalogue and the captured facts do not
support." It gives the reason: "We chose this because a CI gate that a model
can flip is a gate nobody can trust, and because model drift must not turn an
accepted behaviour red." ADR 0008 applies the same rule to the assessment:
"Nothing JEV says sets a status, completes a mapping, or rewrites accepted
wording."

So policy builds the report's behaviours twice, from the same capture and
catalogue: once from the assessment it was given, and once from the
deterministic reviewer's assessment of the same capture
(`reviewDeterministically`). Every hard failure that depends on which
behaviour a test backs reads the deterministic build, its grouping and its
mapping as code verifies it:

- `Head E2E test <id> was not mapped to any behaviour.`
- `Accepted base E2E test <id> was omitted from the behaviour review.`
- `PR-declared behaviour “<statement>” was omitted from the assessment.`
- `Declared behaviour “<statement>” has only partial / no / contradictory E2E proof — <id>.`
- `Declared behaviour “<statement>” is mapped to E2E evidence that does not match its wording.`
- `Test "<title>" (<path>) has no accepted catalogue entry; accept the regenerated catalogue to add <id>.`

The caution shows these reasons without behaviour IDs (`visibleReason`); `report.json` keeps them.

Catalogue reasons come last, after the pull request's own findings. When the
head has no catalogue entries there is one reason, with the number of tested
behaviours that have no entry. It says the catalogue is missing or empty, was
removed or emptied by this pull request (the base had entries), or could not
be read (capture refused the head file). With a catalogue, up to three
behaviours keep the line above each. More fold into `<n> tested behaviours
have no accepted catalogue entry ("<title>", "<title>", "<title>" and <m>
more); ...`. A listed title that another listed test shows the same, after
the 120-character cut, is told apart by path, then by suite or class, then by
line. A catalogue entry has no ID, and with the agent on `behaviours[]` may
show the assessment's IDs, so `report.json` carries `uncatalogued`: each
behaviour's ID with the test ID, title, path and line of the test that proves
it, as the gate captured them.

Each stays only where the code facts alone trigger it. An agent cannot fail
the check by calling a proven declared behaviour partial, by leaving a test or
a declaration out, by grouping a test with evidence that does not match the
declaration, or by reading a second behaviour into a catalogued test. Nor can
it pass the catalogue check by calling a proven test partial. With
`agent: none` the assessment is the deterministic one, so the two builds are
the same and nothing moves.

The summary's counts and mapping score read the deterministic build too,
so `X% of behaviours mapped` is the code's figure.

The agent's view stays advisory and renders as it always has: its behaviours,
mappings, grouping and gaps are the report's behaviours and gaps, and the
record and the derived gaps read them. One thing is added: a real
head test the agent leaves off every behaviour falls back to the deterministic
behaviour that holds it, placed after the agent's, so the record still lists
it and the section headings judge it from its own facts. A fallback whose key
an agent behaviour already holds (both claimed the same multi-test catalogue
entry) is not added, so keys stay unique. No test goes unjudged: when a shown
behaviour still does not hold a changed head test that the deterministic build
holds, its record carries that test's own facts as `facts`, copied from the
capture, and the headings judge it from those. With `agent: none` every
test the deterministic build holds is shown, so no record carries `facts`.

A declared-behaviour failure without complete proof quotes the declared
sentence and says whether its proof is partial, missing or contradictory.
The sentence is cut at 200 characters with `…` when longer, so the ID after
it survives the record's line cap. The deterministic behaviour's ID follows
as provenance. When the agent shows that declaration under a different ID,
the agent's follows in brackets, so a reader can find it in the agent's list:
`Declared behaviour “<statement>” has only partial / no / contradictory E2E proof — <id> (agent: <agent id>).`

### Intent and the claims the capture does not support

ADR 0002 says first what a model may do: "A model may refine the English of a
behaviour and classify a modified test's intent." Then what it may not: "It
may never set a score, make a check green or red, or add a behaviour that the
catalogue and the captured facts do not support." And why: "We chose this
because a CI gate that a model can flip is a gate nobody can trust, and
because model drift must not turn an accepted behaviour red."

So the agent's intent review is a classification it may make, shown on the
record as it always has been, and never a gate. Whether a changed test has
explicit matching intent in the PR description reads one rule, which the
record's badge reads too (ADR 0025): the deterministic reviewer's intent
review for that change (its `prMatches`, from the PR's declarations matched
against the test in code), and, for a test in the head, a declaration the
gate gave it or one no other changed test outmatches by a word of the
sentence's When or Then. The quiet-label fix is as before. An agent cannot fail the check by saying `prMatches: false`, by
classifying a change `undeclared-change`, or by leaving the change out of its
intent reviews, and it cannot pass one the code does not match by saying
`prMatches: true`. `Changed E2E test <label> has no intent review.` stays only
where the deterministic reviewer has none, which it always has.

A claim the capture does not support is dropped, policy reads the code in its
place, and the report notes it as a gap with source `assessment`, which only
policy writes (the agent's own gaps cannot claim it). Nothing here is a hard
failure:

- A behaviour naming a head or base test ID the capture does not have loses
  those IDs: `Assessment <key> references unknown head test ID(s): <ids>; policy dropped them.`
- A behaviour key the agent's build holds twice keeps its first behaviour:
  `Assessment contains duplicate behaviour key(s): <keys>; policy kept the first of each.`
- A real head test the agent leaves off every behaviour falls back, as above:
  `The assessment left head E2E test <id> off every behaviour; it is shown as code groups it.`
- An accepted base test it leaves out:
  `The assessment left accepted base E2E test <id> out of its review; policy reviewed it from code.`
- A declaration it leaves out:
  `The assessment left out PR-declared behaviour “<statement>”; policy checked it from code.`
- A changed test with no intent review from it:
  `The assessment has no intent review for changed E2E test <label>; policy judged its intent from code.`

The two invalid-claim reasons stay hard failures only where the deterministic
build itself yields them. A note sits after every other gap, so the gaps shown
before it do not move. A note never asks for sign-off on its own ("What asks
for sign-off"). Where a note replaces a hard failure, the deterministic build
has none, so it never needed the sign-off. With `agent: none` there is no agent
claim to drop, so there are no notes and nothing moves.

### What asks for sign-off

ADR 0008 says "Nothing JEV says sets a status", and it rejects "letting a
confident 'no' block in blocking mode" because "a gate that a model can flip is
a gate nobody can trust". In blocking mode `reviewRequired` is a block: the
tail reads `blocking: waiting for approval` until someone approves. So
`reviewRequired` reads only code facts and the deterministic build. It is true
when any of these holds:

- the pull request adds, changes or deletes an E2E entry;
- the committed catalogue changed;
- the pull request changes the workflow that produced its test results;
- there is a hard failure;
- a head E2E assertion quotes a literal removed from production code (ADR 0018);
- a behaviour in the deterministic build is added, modified or removed;
- the deterministic build has a gap: a behaviour without complete proof, a
  removed or retitled catalogue entry, a changed test that does not run, a
  test result that timed out or failed, an unreadable test entry, or newly
  ignored E2E files.

A changed test's intent review needs no line of its own: only a test change
has one, and any test change already asks for sign-off. A changed file named
like a test that yields no test is not a test change. It asks for sign-off
through its unreadable test entry, and must be declared as a support file is.
A gap the
deterministic build finds that the agent's gaps leave out is listed after
them, before the notes, so a record that waits always says why.

The agent's own behaviours, mappings, gaps and intent reviews, and the notes
policy writes when it drops an agent claim, render on the record as before:
each gap and note about this PR is a line in the folded details block's gap list, and the
block lists the **Action gaps** item. A gap keeps the full record ("The
one-line record"). They never ask for sign-off
on their own: a person reads them and decides. The summary line, the tail and
the commit status say what code found.
Any test change already asks for sign-off, so this only changes a pull
request with no test change and no catalogue change. With `agent: none` the
two builds are the same, so nothing moves.

### The regenerated catalogue

ADR 0004 says a behaviour's identity is its catalogue entry, and that
"Assessed behaviours are matched to entries by test ID, not by wording". The
regenerated catalogue (`catalogue.json`, which `behaviorproof accept` writes
to `.behaviorproof/catalogue.json` for a person to commit) is built from the
deterministic build: its entries, keys and test IDs are the code's grouping,
so accepting it always clears every `has no accepted catalogue entry` failure
on the next run. An agent cannot add an entry the code does not group that way,
or regroup an accepted entry's tests.

ADR 0002 lets a model "refine the English of a behaviour", and ADR 0004 lets
new wording enter "only through `behaviorproof accept`, which a human runs
and commits". So a new entry takes the agent's wording and key when the agent
shows a complete behaviour with exactly the entry's test IDs. It keeps the
code's wording when any of these holds:

- either behaviour has the key of a catalogue entry at either ref. A behaviour
  that took an entry's identity carries that entry's wording, not the agent's,
  so an agent cannot give a new test a removed entry's key;
- the entry is a PR-declared behaviour, so it keeps the author's words;
- the agent also shows a behaviour under the entry's own key;
- another entry holds exactly the same tests (two declarations of one test).

So no two entries share a key. The failure names the ID the entry will carry,
which is the agent's ID when its wording is taken. With `agent: none` the two
builds are the same, so nothing moves.

## Static loop titles

Capture can omit an unread-title entry when the call resolves to the
`test` import from the Playwright Test package. This applies to unnamed groups with an
inline block callback and to `slow`, `fixme` or `skip` annotations whose
arguments can be read without crossing functions, classes or spreads, or
whose first argument is a fixture predicate function and whose second is a
string description. `fail` qualifies only in that predicate form; its other
forms keep the unread entry.
Capture still visits annotation arguments and keeps the unread entry when
classification runs out of work or the arguments could declare a test.
Unnamed groups keep the existing `(dynamic suite)` path in test IDs.
This classification leaves skip status unchanged.

The Playwright adapter expands `for...of` and `.forEach` titles from literal
arrays. Rows may be strings, numbers, booleans, null, undefined, objects or
tuples. Object properties and destructured bindings keep the values of one
row together, including across a suite and its tests. The title reader
supports template literals, `??`, and `JSON.stringify` of primitive values.
Object fields are read only in titles. Body wording keeps primitive bindings
that the callback neither shadows nor writes.
An unknown value is distinct from a known null or undefined, so a fallback
cannot turn an unread expression into a title.

Array names resolve to top-level declarations in the same file, or named
imports of directly exported `const` declarations in a local module. Import
aliases are read. The existing capture resolver supplies source from the same
Git ref; extraction never loads or runs the module. Unused object fields, such
as callbacks or regexes, need not be read. Writes, escapes and shadowing the
reader can see are refused. Rows that are all primitive can still be passed
to calls, and their array's properties read, as they always could. Dynamic producers, spreads,
computed keys, getters, rest bindings, package imports and re-exports remain
unread. Each expansion is capped at 50 rows, and alias reads at 20 nodes.
Empty arrays keep the existing empty-loop result; unsupported titles keep
the existing unread reason. No policy or report schema changes.

## Production code

`isProductionCode` in `src/capture.ts` applies the glossary's rule with the
head config. A changed path is production code unless it is a candidate test
file, an E2E file, under `.behaviorproof/`, under `.github/`, under an
`ignore` prefix, or documentation. The `.github/` folder holds CI workflows,
issue forms and code owners, never product code. A test, an E2E file or an
ignored path there keeps its own place: a script glob or a Playwright import
wins. Capture lists the other changed `.github/` files as `githubChanges`, and
the full record names them on one line, `**Files under `.github/` changed:**`,
because a workflow or composite action can change how the suite runs. No gate
reads them. A `.feature` file is a candidate test file when the head
config sets `cucumber: true`, so a changed one is then never production code. An E2E file is an E2E test or a support
file. Capture finds them from the exact refs:

- inside an E2E directory, a named test file, a file read as a Playwright test
  file, or support established by the suite read. Support is a file
  reached through the existing bounded static import traversal from a test
  or configured fixtures module, or TypeScript or JavaScript code in the same
  directory as a file that imports a configured Playwright module. The
  directory rule does not extend to child directories, stylesheets or data;
- with `unittest: true`, Python tests and support inside E2E directories;
- with `xcuitest: true`, Swift tests named `*UITests.swift` or `*UITest.swift`, and Swift tests or support inside a directory ending in `UITests`;
- a TypeScript or JavaScript file anywhere else that imports a configured
  Playwright module (`playwrightImports`) at either ref, such as a page helper
  in a shared test-utils folder, or `playwright.config.ts`.

Either ref can establish support, so deleting an import does not hide the
support file it used. Documentation and ignored paths never count. The
support rule reuses the suite's module resolver and its existing depth,
module and file-read caps; it adds no repository-wide import graph or read
budget. A tracked import target still counts when it is empty or its read
is refused; the existing cap or unread reason remains visible.

A candidate test file is also read as a Playwright test file when it takes
`test` or `it`, under that name, from a relative module that imports a
configured specifier: a spec importing `{ test }` from `"../fixtures"` where
`fixtures.ts` builds `test.extend` on the configured Playwright module, at any
depth. That is one hop. The check does not follow that module's own
imports, nor any non-relative specifier. In the module, only non-relative
configured specifiers count: a relative one such as `"./fixtures"` names a file
from the spec's directory, so the same string in the module names a different
file. Its tests reach the record like any
other test file's. Capture follows only the import that supplies the test
function. So a unit test that imports a Playwright page helper is still a unit
test, and capture never reads a unit test's other imports. Capture reads the
module like a helper. It counts toward the imported-module cap, and the record
names it when capture cannot read it whole. Only candidate test files take the hop. They are never
production code, so the hop can only bring a file into the record; a helper or
a production module outside the E2E directories is still judged by its own
imports.

In a file whose test function comes from neither a configured module nor a
relative fixtures module, such as a `node:test` file, capture reads a test
only when it, or a helper it calls, uses a Playwright action, locator or value
binding imported from a configured module. Type references alone do
not count. Other tests in that file are plain unit tests and are left out.
Tests owned by a configured runner or a relative fixtures module stay as they
were, including API-only tests. Unread test entries stay visible.

An E2E file that holds no test is a support file. It is listed under **Test
helpers changed**, never as production code, so a pull request that
touches only support files gets a full record, never a one-line record. It
needs declaring in the PR description like any other support file.

An added, modified or renamed E2E file named like a test (`*.spec.*`,
`*.test.*`, `*.e2e.*`) that yields no test and no `unparsed` entry at either
ref is not a support file. Capture gives it one `unparsed` entry at the
head. A file named like a test outside the E2E directories joins this rule
when it parses and statically imports a Playwright library that
`playwrightImports` does not list. The record lists it under **Unread
test entries** with one reason:

- `test file does not parse, so its tests cannot be read`, at the line of its
  first syntax error.
- `test file imports no configured Playwright module, so capture read no tests from it`.
  An empty file gets this reason. So does a spec that takes a renamed test
  function, such as `authedTest`, from a fixtures module that
  `playwrightImports` does not list.
- `test file imports playwright, which playwrightImports does not list, so capture read no tests from it; add playwright to playwrightImports to read them`.
  This names the first unconfigured Playwright library the file imports:
  "@playwright/test", `playwright`, `playwright-core`, `playwright-chromium`,
  `playwright-firefox` or `playwright-webkit`.
- `no test found in this test file, so capture read no tests from it`.
  This is the reason for the same spec when `playwrightImports` lists its
  fixtures module.
- `test title loops over an empty list, so capture read no tests from this test file`,
  at the line of the first such `test` or `describe` call.

The entry carries `changed: true`, and folded **Change counts** lists it as
`1 test file unread` (segment 12). It must be declared as a support file is:
by path, under "E2E support changes" in the PR description.
Undeclared, it is a hard failure, so the gate is never quieter than when the
file read as a support file. Such a spec can still run green in CI, so a
change to it can weaken proof. Declared, its unreadable test entry is a gap,
so it waits for approval ("What asks for sign-off"). The record lists only
changed entries under **Unread test entries**, marks an undeclared one
`· **undeclared**`, and says how many it hides past twelve.

A test file that does not parse but whose text names a configured import is
read as a test file, so its entry comes from extraction, not from this
rule. When the pull request adds, modifies or renames it, that entry carries
`changed: true` too, and segment 12 counts it. It also carries
`inSuite: true`, because the suite capture at the same ref names it as well.
So the **Whole suite** unread figure and `inventory.md` keep it, and they
still match the standalone inventory. It needs no declaration: it never read
as a support file, and Playwright cannot load it, so CI fails on its own. It
waits for approval, as before. An unread entry in a file the pull request
does not change carries neither field.

A test file capture reads can still hold a test it cannot read, such as one
with a dynamic or empty title. When the pull request adds or edits such a
test, its entry carries `changed: true` and `inSuite: true` too (#641).
Capture compares each head entry with the base entries of the same file, by
reason and by the parse tree of the test or describe call it came from: the
kind of each node and the text of each token, without comments or the
whitespace between tokens. So a line break that ends a statement, as after
`return`, counts, and a reindent or a line break inside a statement does
not.
Extraction records where that call starts and ends, keyed by the entry and
outside the artifact, so another call on the same line, a read test or an
annotation such as `test.skip(true, why)`, is never compared in its place.
An entry read from no call compares by its line's text. An entry that only
moved or was reindented keeps no mark, and any other edit inside the call,
to its title, its body or the spaces in a string, marks it. Only an exact
match pairs, so a test inserted above one that opens the same way is the
one marked. Each revision of a file is parsed once, and a file with no
base entries needs no match. A file whose only change is such a test
is a test file, never a test helper. Segment 12 counts each changed file
once, however many of its entries are listed.

The record's note that it may under-count behaviours counts only changed
unread entries. Untouched entries stay on the Whole suite line and in
`inventory.md`. For a unit test inside an E2E directory, a vitest file say,
that note overstates the gap, because the file holds no Playwright test.
The reason line says which case it is.

When only a node:assert outcome is missing, the gap names BehaviorProof's
reader limit.

A newly inferred added behaviour contributes a PR gap only when its test
evidence names a changed test file. This keeps a newly readable, untouched
suite out of the PR's gaps. Removed and modified behaviours keep their gaps
in the PR, even when they have no head-test evidence.

Capture does not read a renamed test function as a test. These stay as they
were:

- A recognised fixtures module not named like a test is a support file.
- A test file whose tests did not change is a support file change.
- A test file whose tests stop being read still shows them as deleted.
- A deleted file named like a test that yields no test is a deleted support
  file, so the record still says `(deleted)` and it needs declaring.
- A file named like a test with an `unparsed` entry at either ref, such as a
  test with a dynamic title in a loop, keeps those entries. It is still a
  support file change too, even when the other ref holds nothing capture can
  name.

These are intended, not missed:

- A helper outside the E2E directories that imports no Playwright module,
  such as a plain data builder, is production code. Import reach changes
  support classification only inside E2E directories.
- Markdown inside an E2E directory is documentation, so a pull request that
  changes only an E2E README gets `No production code or E2E changes.`
- Unimported stylesheets and data inside an E2E directory are not support
  files. They are production code unless another exclusion applies. Source
  files there remain candidate test files, so those with no support or test
  evidence are neither production code nor support. Named test files keep
  the unread and deletion rules above.
- A unit test outside the E2E directories, a `*.test.ts` file that imports no
  Playwright module and takes no test function from a relative module that
  does, is neither production code nor an E2E change, as before.

Capture reads every path from Git with NUL separators (`diff -z` and
`ls-tree -z`), so a name with non-ASCII or special characters arrives exactly
as committed, never in Git's quoted form. One name-status reader feeds test
changes, `codeChanges`, and `specChanges`. For a possible move-only record,
one extra raw diff reads full blob IDs within the same listing byte bound.
An incomplete read makes no move claim. Equal blob IDs prove equal bytes;
a similarity score alone cannot prove them.

### Removed production literals

ADR 0018 defines the optional `removedLiterals` capture facts, their bounds,
`literalLines` locations, and the policy-owned `literalFindings` in report JSON.
`src/capture-literals.ts` reads strings and complete removed-line ranges.
`src/literal-findings.ts` compares them with captured head expectations.
Findings appear under **Code and tests may disagree:** in Caution, ask for
sign-off, and never cause a hard failure. Findings say a test checks for text
removed from a named file. Multiline strings carry optional `removedLines`,
with at most 100 checked fragments and their first exact removed source lines.
If a fragment has no exact removed line, `removedFrom.stringStart` marks the
fallback wording, "the string starting at" its base location. Single-line
strings keep their existing wording.
Findings do not infer polarity from English or predict
failure. Capture checks all tracked head production text for retained text,
whatever its extension, excluding test and E2E-support paths. Imported
production modules still count. Binary content with a NUL byte is skipped.
The search shares native helper lookup's tracked listing and batched file
reads. The 8 MiB text budget excludes binary content.
A path, listing, read or byte bound yields no hints.
The status names them as tests checking text removed from code.
`code.reachUnknown` distinguishes unknown reach from an empty accepted link.
Its absence is reserved for saved report JSON from before this distinction.

### The read bound

The claim diff has a 400,000-byte cap (`CLAIM_DIFF_BYTE_CAP` in `cli.ts`).
A diff at the cap runs; a larger diff gives a not run assessment.

To tell an E2E support file from production code, capture reads a changed
TypeScript or JavaScript file outside the E2E directories with `git show`, at
most once at each ref. The number of those reads is bounded before the first
one:

- A path under an `ignore` prefix of the head config is never read, in
  `codeChanges` or in test changes.
- Capture counts the changed paths it would read. The cap is 10,000, the same
  as the artifact schema's cap on `testChanges`, so at most 20,000 reads.
- Past the cap, capture reads none of them. None counts as an E2E file, so
  each is production code unless it is a candidate test file. The artifact
  carries the count as `unreadSources`, and policy fails closed with this
  hard failure in the stored JSON:

  `Capture did not read 10,001 changed source files, more than its cap of 10,000, so it could not tell E2E support files from production code; this record may miss E2E changes. Split the pull request, or add generated or vendored folders to ignore in .behaviorproof/config.json.`

The rendered caution says “test helpers” in place of “E2E support files”.

Catalogue acceptance is also a hard failure. It appears as its own line
before the details rather than in the caution, and that line says the record
failed and why (see "The caution").

A hard failure means the commit status reads
`Behaviour coverage is incomplete and cannot be approved` in blocking mode and
`Advisory: behaviour findings need attention` in advisory mode. A pull request
within the cap gets no `unreadSources` field, so its artifact is unchanged.

### The capture caps

Capture applies the artifact schema's caps itself, so a pull request past a
cap still gets an artifact the report can read, and so a posted record. Before,
capture wrote the whole list and the report step refused the artifact and
exited with no comment. One list of caps, with both shapes the artifact uses:

| What capture counts                                                             | Cap                                                 | Past the cap                              | On the artifact                                                                                                           |
| ------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Changed source files read to tell E2E support files from production code | 10,000                                              | reads none of them                        | `unreadSources: N`                                                                                                        |
| `codeChanges`, changed production code                                          | 100,000                                             | keeps the first 100,000 by path           | `overCaps: [{ "list": "codeChanges", "found": N, "cap": 100000 }]`                                                        |
| `specChanges`, changed files under `.behaviorproof/specs/`                     | 20,000                                              | keeps the first 20,000 by path            | `overCaps: [{ "list": "specChanges", "found": N, "cap": 20000 }]`                                                         |
| `githubChanges`, changed files under `.github/` that are not E2E files          | 20,000                                              | keeps the first 20,000 by path            | `overCaps: [{ "list": "githubChanges", "found": N, "cap": 20000 }]`                                                       |
| `testChanges`, changed E2E entries                                              | 10,000                                              | keeps the first 10,000 in capture's order | `overCaps: [{ "list": "testChanges", "found": N, "cap": 10000 }]`                                                         |
| Files this pull request changes, listed from Git                                | 256 MiB of listing                                  | keeps the entries that fit                | `overCaps: [{ "list": "changedFiles", "found": N, "cap": entries that fit }]`                                             |
| Test files to read at the base ref, unless both configs ignore them             | 20,000                                              | reads none at that ref                    | `overCaps: [{ "list": "baseTestFiles", "found": N, "cap": 20000 }]`                                                       |
| Test files to read at the head ref, after its own `ignore`                      | 20,000                                              | reads none at that ref                    | `overCaps: [{ "list": "headTestFiles", "found": N, "cap": 20000 }]`                                                       |
| Spec files under `.behaviorproof/specs/` at the head ref                       | 20,000                                              | reads none of them                        | `overCaps: [{ "list": "headSpecFiles", "found": N, "cap": 20000 }]`                                                       |
| Modules E2E tests import at the base ref, each read once                        | 20,000                                              | stops following imports                   | `overCaps: [{ "list": "baseHelperModules", "found": N, "cap": 20000 }]`                                                   |
| Modules E2E tests import at the head ref, each read once                        | 20,000                                              | stops following imports                   | `overCaps: [{ "list": "headHelperModules", "found": N, "cap": 20000 }]`                                                   |
| Tests at the base or head ref                                                   | 20,000                                              | keeps the first 20,000                    | `overCaps: [{ "list": "headTests", "found": N, "cap": 20000 }]`                                                           |
| Test entries capture could not read statically, at the base or head ref         | 20,000                                              | keeps the first 20,000                    | `overCaps: [{ "list": "headUnparsed", "found": N, "cap": 20000 }]`                                                        |
| `@cdc` scenarios at the head ref                                                | 20,000                                              | keeps the first 20,000                    | `overCaps: [{ "list": "headCdcScenarios", "found": N, "cap": 20000 }]`                                                    |
| Entries in the committed catalogue at the base or head ref                      | 20,000                                              | keeps the first 20,000                    | `overCaps: [{ "list": "headCatalogue", "found": N, "cap": 20000 }]`                                                       |
| Behaviours stated under `.behaviorproof/specs/` at the head ref                | 20,000                                              | keeps the first 20,000                    | `overCaps: [{ "list": "headSpecs", "found": N, "cap": 20000 }]`                                                           |
| Spec entries capture could not read at the head ref                             | 20,000                                              | keeps the first 20,000                    | `overCaps: [{ "list": "headUnreadSpecs", "found": N, "cap": 20000 }]`                                                     |
| The pull request description                                                    | 100,000 characters                                  | leaves it out                             | `overCaps: [{ "list": "prBody", "found": N, "cap": 100000 }]`                                                             |
| A test's steps, asserted outcomes or assertion names                            | 4,096 characters each                               | leaves the test out                       | `overCaps: [{ "list": "headTests", "field": "text", "found": longest, "cap": 4096, "dropped": N }]`                       |
| A test's nested suites, steps, asserted outcomes or assertion names             | 100 of each                                         | leaves the test out                       | `overCaps: [{ "list": "headTests", "field": "items", "found": most, "cap": 100, "dropped": N }]`                          |
| A stated behaviour's key, feature, given, when or then                          | 4,096 characters each                               | leaves the behaviour out                  | `overCaps: [{ "list": "headSpecs", "field": "text", "found": longest, "cap": 4096, "dropped": N }]`                       |
| A stated behaviour's then clauses                                               | 100                                                 | leaves the behaviour out                  | `overCaps: [{ "list": "headSpecs", "field": "items", "found": most, "cap": 100, "dropped": N }]`                          |
| A test file's path, at the base or head ref                                     | 4,082 characters                                    | does not read the file                    | `overCaps: [{ "list": "headTestFiles", "field": "path", "found": longest, "cap": 4082, "dropped": N }]`                   |
| A test file's lines, at the base or head ref                                    | 10,000,000                                          | does not read the file                    | `overCaps: [{ "list": "headTestFiles", "field": "lines", "found": most, "cap": 10000000, "dropped": N }]`                 |
| A spec file's path                                                              | 4,096 characters                                    | does not read the file                    | `overCaps: [{ "list": "headSpecFiles", "field": "path", "found": longest, "cap": 4096, "dropped": N }]`                   |
| A spec file's lines                                                             | 10,000,000                                          | does not read the file                    | `overCaps: [{ "list": "headSpecFiles", "field": "lines", "found": most, "cap": 10000000, "dropped": N }]`                 |
| A changed file's path                                                           | 4,096 characters                                    | leaves the entry out                      | `overCaps: [{ "list": "changedFiles", "field": "path", "found": longest, "cap": 4096, "dropped": N }]`                    |
| The committed catalogue at the base or head ref, when it is not valid           | the catalogue schema                                | leaves it out                             | `refused: [{ "ref": "head", "file": "catalogue", "reason": "…" }]`                                                        |
| The committed config at the base or head ref, when it is not valid              | the config schema                                   | reads that ref with the default config    | `refused: [{ "ref": "head", "file": "config", "reason": "…" }]`                                                           |
| The reach map in a config that is otherwise valid                               | 1,000 prefixes of 1,000 keys, 4,096 characters each | leaves the reach map out                  | `refused: [{ "ref": "head", "file": "reach", "reason": "…" }]`                                                            |
| A test's title and each suite name (display text)                               | 4,096 characters                                    | cuts it with a marker                     | nothing; the marker is in the text                                                                                        |
| A test's quoted source (display text)                                           | 20,000 characters                                   | cuts it with a marker                     | nothing; the marker is in the text                                                                                        |
| An unread spec entry's text and reason, a refusal's reason (display text)       | 4,096 characters                                    | cuts it with a marker                     | nothing; the marker is in the text                                                                                        |
| A test, spec or module file, or a changed source file, read from Git     | 10 MiB (10,485,760 bytes)                           | does not read the file                    | `overCaps: [{ "list": "headTestFiles", "field": "bytes", "found": largest, "cap": 10485760, "dropped": N, "path": "…" }]` |
| A file the ref holds that Git could not read for another reason          | none                                                | leaves it out                             | `refused: [{ "ref": "head", "file": "test", "path": "…", "reason": "…" }]`                                                |
| The committed catalogue or config, read from Git                         | 10 MiB (10,485,760 bytes)                           | as when it is not valid                   | `refused: [{ "ref": "head", "file": "catalogue", "path": ".behaviorproof/catalogue.json", "reason": "…" }]`              |

`unreadSources` stays unchanged. Every newer cap is one entry
in `overCaps`, absent when nothing is over. The caps come from one value,
`CAPTURE_LIMITS` in `src/capture.ts`, built from the schema constants in
`src/artifact.ts`. `captureRepository` takes it as an optional second
argument so a test can reach a boundary with small caps; production callers
never pass it. The lists cut here depend only on reads the read bound already
limits, so counting them adds no unbounded work.

Each entry in `overCaps` is a hard failure, which the caution shows. With the
default caps the sentences read:

- `This pull request changes 100,001 production code files, more than the record's cap of 100,000, so the record lists only the first 100,000 by path and may miss behaviours under the rest. Split the pull request, or add generated or vendored folders to ignore in .behaviorproof/config.json.`
- `This pull request changes 20,001 spec files, more than the record's cap of 20,000, so the record lists only the first 20,000 by path. Split the pull request.`
- `This pull request has 10,001 E2E test changes, more than the record's cap of 10,000, so the record checks only the first 10,000 and not the rest. Split the pull request.`
- `This pull request changes 4,500,000 files, more than capture can list, so the record covers only the first 4,123,456 and may miss changes in the rest. Split the pull request.`
- `The base ref has 20,001 test files to read, more than capture's cap of 20,000, so capture read none of them and this record cannot compare against the base's tests. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.`
- `The head ref has 20,001 test files to read, more than capture's cap of 20,000, so capture read none of them and this record cannot show the head's tests. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.`
- `The head ref has 20,001 spec files under .behaviorproof/specs/, more than capture's cap of 20,000, so capture read none of them and this record cannot compare the spec with the tests.`
- `E2E tests at the base ref import at least 20,001 modules, more than capture's cap of 20,000, so capture stopped following their helpers and may misread what those tests do.`
- `E2E tests at the head ref import at least 20,001 modules, more than capture's cap of 20,000, so capture stopped following their helpers and may misread what those tests do.`

The source-read sentence names the cap it was given in the same way. Only a cap other
than the default 10,000 travels as `unreadSourcesCap` beside `unreadSources`;
without it the cap is 10,000, so default output is unchanged.

### The reads across the repository

Capture reads the base at the merge base of the two refs, where the three-dot
diff starts. The record keeps the base ref the caller passed. With several
merge bases, capture uses the one `git merge-base` names, as `git diff` does.

- “The base ref main and the head ref feature share no commit, so capture cannot tell what the pull request changed.”
- “Git found no commit that the base ref main and the head ref feature share in this shallow clone. Fetch the full history, for example with fetch-depth: 0, and capture again.”

Capture asks Git for the candidate files it may read, counts them, and only
then reads their bodies. Script import lookup may also list tracked paths
within its byte cap (ADR 0018):

- Test files: `git diff-tree` from the empty tree to the ref, with
  case-insensitive glob pathspecs for the candidate-test names and the E2E
  directories, so the listing holds the same files as before and nothing
  else. The cap counts every file capture will read: each one the base or
  the head config leaves visible. At the base the head's `ignore` decides
  what counts, and a file only the head hides is still read so the record
  can name it in `newlyIgnored`; a file only the base hides is read too.
- Spec files: `git ls-tree` under `.behaviorproof/specs/`.
- Test and spec reads use two batched Git calls per kind and ref,
  with another blob call for each group past 64 MiB, rather than one per file.
- Imported modules: each relative import is located with one `git ls-tree`
  of its candidate paths, and each module is read at most once per ref,
  however many test files import it. Imports are found while reading, so the
  count is the modules read plus the distinct ones still wanted when the cap
  stopped it; the sentence says "at least" for that reason.
- Changed files: the name-status listing is read up to 256 MiB, the
  listing cap in `CAPTURE_LIMITS`. Past it capture keeps the entries that
  fit and takes the true count from `git diff --shortstat`.

With native capture on, local helper checks also take one lazy listing of
tracked `.py` and `.swift` paths per ref. The listing uses the same bounded Git reader.
It supplies path membership only and reads no helper body.

A listing larger than its 256 MiB read is over its cap by construction: 256
MiB holds more than 20,001 paths of the 4,096-character maximum, so a test or
spec listing that does not fit is reported with the count of the paths that
did.

`captureSuite`, which feeds `inventory` and `compare` and posts no record,
applies the same caps and stops with one sentence instead of a record:

- `HEAD has 20,001 test files to read, more than capture's cap of 20,000. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.`
- `HEAD has 20,001 spec files under .behaviorproof/specs/, more than capture's cap of 20,000.`
- `E2E tests at HEAD import at least 20,001 modules, more than capture's cap of 20,000.`

`captureSuite` also counts test files that import an unconfigured Playwright
library, grouped by library in the optional `unconfiguredImports` field.
Inventory and compare name the import to add to `playwrightImports`.
The PR record, its whole-suite unread figure and the capture artifact stay
unchanged. The PR-run `inventory.md` does not carry this suite-only hint.

### What capture can only count after reading

Some caps can only be checked once a file is read: how many tests a file
holds, how long a step is, whether the committed catalogue is valid. One rule
decides what happens past each of them:

- Anything that feeds proof or policy is left out whole, counted in
  `overCaps`, and is a hard failure with its own sentence. It is never cut
  short, because a cut step or a cut list could make a changed test read as
  unchanged.
- Only display text may be cut, and only with a marker that says so.

Capture applies the rule in this order, so each count is taken once:

1. Paths, before any read. A candidate test file whose path is longer than
   4,082 characters is not read (a test ID is its path plus 14 characters,
   so the ID still fits in 4,096). The same holds for spec files and changed
   files past 4,096 characters. A path capture would not read because
   `ignore` hides it is not counted; a changed file counts unless the head
   config ignores both sides of it, so a rename out of an ignored folder
   still counts.
2. Lines, after the read and before extraction. A test or spec file with more
   than 10,000,000 lines is not extracted, so no entry can carry a line
   number past the schema's cap. Lines are counted at `\n`, `\r\n`, `\r`,
   U+2028 and U+2029, as TypeScript counts them.
3. Fields, after extraction. A test with a step, asserted outcome or
   assertion name longer than 4,096 characters, or with more than 100 nested
   suites, steps, asserted outcomes or assertion names, is left out of its
   ref's `tests`. A stated behaviour with a key, feature, given, when or then
   longer than 4,096 characters, or with more than 100 then clauses, is left
   out of `specs`. Each entry in `overCaps` names the field kind (`text` or
   `items`), the longest or most it found, the cap, and how many it left out.
4. Lists, last. `tests`, `unparsed`, `catalogue`, `specs` and `unreadSpecs`
   keep their first 20,000 entries, in capture's order.
5. Display text, which never changes a count.

Steps and asserted outcomes used to be cut to their first 12 without a word,
so a change to a test's thirteenth asserted outcome read as `kept`. They now
travel whole, up to 100 each, like assertion names.

The display markers read:

- Title, suite name, unread spec text and reason, refusal reason: the text is
  cut so that, with the marker, it is 4,096 characters, and the marker reads
  `… [cut from 5,000 characters, sha256 0123456789ab]`, where the hash is the
  first 12 hex digits of the SHA-256 of the whole text. Two long titles that
  differ only past the cut therefore still compare as different.
- Quoted source: cut to fit 20,000 characters with a last line
  `// … 1,234 more characters`, after the existing 80-line cut.

Each new entry in `overCaps` is a hard failure. With the default caps, and
two entries left out where a count applies, the sentences read:

- `The head ref has 20,001 tests, more than the record's cap of 20,000, so the record keeps the first 20,000 and cannot show the rest.`
- `The head ref has 20,001 test entries BehaviorProof can't read, more than the record's cap of 20,000, so the record lists the first 20,000 and cannot show the rest.`
- `The committed .behaviorproof/catalogue.json at the head ref has 20,001 entries, more than the record's cap of 20,000, so the record checks the first 20,000 and not the rest.`
- `The spec under .behaviorproof/specs/ states 20,001 behaviours, more than the record's cap of 20,000, so the record compares the first 20,000 with the tests and not the rest.`
- `The spec under .behaviorproof/specs/ has 20,001 entries capture could not read, more than the record's cap of 20,000, so the record lists the first 20,000 and cannot show the rest.`
- `The pull request description has 100,001 characters, more than the record's cap of 100,000, so capture left it out and this record cannot read what it declares. Shorten the description.`
- `2 tests at the head ref have a step, asserted outcome or assertion name longer than 4,096 characters (the longest has 5,000), so capture left them out and this record cannot show them.`
- `2 tests at the head ref have more than 100 nested suites, steps, asserted outcomes or assertion names (the most is 101), so capture left them out and this record cannot show them.`
- `2 behaviours stated under .behaviorproof/specs/ have a key, feature, given, when or then longer than 4,096 characters (the longest has 5,000), so capture left them out and this record cannot compare them with the tests.`
- `2 behaviours stated under .behaviorproof/specs/ have more than 100 then clauses (the most is 101), so capture left them out and this record cannot compare them with the tests.`
- `2 test files at the head ref have a path longer than 4,082 characters (the longest has 5,000), so capture did not read them and this record cannot show their tests.`
- `2 test files at the head ref have more than 10,000,000 lines (the most is 10,000,001), so capture did not read them and this record cannot show their tests.`
- `2 spec files under .behaviorproof/specs/ have a path longer than 4,096 characters (the longest has 5,000), so capture did not read them and this record cannot compare them with the tests.`
- `2 spec files under .behaviorproof/specs/ have more than 10,000,000 lines (the most is 10,000,001), so capture did not read them and this record cannot compare them with the tests.`
- `2 files this pull request changes have a path longer than 4,096 characters (the longest has 5,000), so the record leaves them out and may miss changes in them.`

The base ref's forms say "the base ref" in place of "the head ref". With one
entry left out, a sentence reads "1 test … has … it" (or "1 test file", "1
behaviour", "1 spec file", "1 file this pull request changes"), and so on.

A committed file that cannot be read is no longer a crashed capture job. It
travels in a new optional field, `refused`, and is a hard failure:

- `The committed .behaviorproof/catalogue.json at the head ref is not a valid catalogue (0.key: Too small: expected string to have >=1 characters), so capture left it out and this record cannot check the accepted behaviours against it.`
- `The committed .behaviorproof/config.json at the head ref is not a valid config (playwrightImports: Invalid input: expected array, received undefined), so capture read that ref with the default config and may have read the wrong files.`
- `The reach map in .behaviorproof/config.json at the head ref is past its caps (reach has more than 1000 prefixes), so capture left it out and this record cannot place changed code under behaviours.`

The reason is the first problem the schema found, or the JSON error, cut
like other display text. A catalogue with more than 20,000 valid entries is
not refused: it keeps its first 20,000, as above.

`captureSuite` applies the same rules. It posts no record, so past any of
these caps, or given a file it cannot read, it stops with the record's
sentence, naming its ref (for example `HEAD`) in place of "the head ref" (or
"The head ref").

The rest of the artifact is within its caps by construction, so capture
counts nothing more for it:

- `interactions` and `semanticLocators` name a fixed vocabulary of 14 and 6.
- Deductions, unparsed reasons and skip reasons are fixed sentences.
- A test ID is its path plus 14 characters, and paths are bounded above.
- `newlyIgnored` has at most one entry per base test file, which the
  test-file cap bounds. Its count of tests in a file may be any safe
  integer: `test(a,f),` is ten characters and one unparsed test, so a file
  within Git's 10 MiB read can hold more than the million the schema used to
  allow.
- `testChanges` take their titles and IDs from the facts above, and their
  paths from the changed-file listing.
- `diffs` is one entry, already cut to 200,000 characters.
- The ref names come from the caller (the action passes commit SHAs).
  Capture stops before reading if one is longer than 4,096 characters, with
  `The base ref name has 4,097 characters, more than the record's cap of 4,096.`
  (or `The head ref name …`).

Counts in `overCaps` and `unreadSources` may be any safe integer, so a count
taken from Git never breaks the artifact.

Capture's own reasons lead the hard failures: first `unreadSources`, then
`overCaps` in order, then `refused`, then everything policy finds. The
caution shows ten reasons, and a record past a cap usually has thousands of
reasons that follow from it (every accepted behaviour whose tests were left
out, say), so the caution always opens with why the record is incomplete.
Within every cap there are none of these, so nothing moves.

### What capture cannot read whole

Every file capture reads goes through one place, `refFiles` in
`src/capture.ts`. Candidate test and spec files use `readAll`: one
`git cat-file --batch-command` with `info` gives each file's type and size.
A blob within the read cap is read through `git cat-file --batch`, in
groups of at most 64 MiB. A group always takes at least one blob. A blob
past the cap is too large, with its size from `info`, and is never read.
Cached paths are skipped. Paths with a newline, non-blob answers and failed
batch calls fall back to the per-file read below. Every other file uses
`git show <ref>:<path>` directly. Previously any failure
there read as "no such file", so a test file larger than Git's 10 MiB read,
or one whose object was missing, vanished from the record without a word.
Now only a path that is not in the ref's tree is a quiet absence. Capture
tells the cases apart like this:

1. `git show` succeeds: the file is read.
2. Its output passes the read cap: the file is too large. Capture asks
   `git cat-file -s` for its size and does not read it.
3. Git says the path does not exist at the ref (`path '…' does not exist in
'…'` or `exists on disk, but not in '…'`; capture runs Git with
   `LC_ALL=C`, so the words do not depend on the runner's language): a quiet
   absence, as before.
4. Any other failure: capture asks `git ls-tree` whether the ref's tree holds
   the path as a file. If it does not, a quiet absence; if it does, the file
   could not be read, with Git's first line as the reason.

The read cap is 10 MiB (10,485,760 bytes), `fileBytes` in `CAPTURE_LIMITS`.
It stays where Git's buffer always put it, on purpose:

- A test file that large holds more tests than a ref may carry. Ten MiB of
  ordinary four-line tests is about 62,000 tests, past the 20,000 cap on
  `tests`, so a larger read would only trade this sentence for that one.
- Parsing is the cost, not reading. Extracting a 10 MiB test file takes
  about 3 seconds and 470 MiB of memory; the 256 MiB the listings read
  would need gigabytes for one file.
- The line cap still bites inside it: 10,000,001 lines fit in 10,000,001
  bytes, so a file can pass the 10,000,000-line cap without passing this one.
- A catalogue at its cap fits while its entries average under 524 bytes.
  This repository's entries are about 300 bytes, so 20,000 of them are about
  6 MB. A catalogue with longer entries passes 10 MiB before it reaches
  20,000 entries, and is then refused with its size, a hard failure with a
  sentence, before its entry cap can apply. The read stays at 10 MiB,
  because real catalogues are far smaller than either cap.

A file too large to read is left out whole, counted in `overCaps` with the
field `bytes`, the largest size found, the cap, how many were left out, and
the path of the largest, and is a hard failure. A file Git could not read for
any other reason is named in `refused` with its path and Git's reason, with
how many files of that kind at that ref failed (`files`) when more than one did, and is
a hard failure. The catalogue and config are single files that `refused`
already covers, so either one too large to read is refused too, with its size
as the reason. With the default cap, the sentences read:

- `1 test file at the head ref is larger than capture's read of 10,485,760 bytes (e2e/huge.spec.ts has 12,000,000 bytes), so capture did not read it and this record cannot show its tests.`
- `2 test files at the head ref are larger than capture's read of 10,485,760 bytes (the largest, e2e/huge.spec.ts, has 12,000,000 bytes), so capture did not read them and this record cannot show their tests.`
- `1 spec file under .behaviorproof/specs/ is larger than capture's read of 10,485,760 bytes (.behaviorproof/specs/huge.md has 12,000,000 bytes), so capture did not read it and this record cannot compare it with the tests.`
- `1 module that E2E tests at the head ref import is larger than capture's read of 10,485,760 bytes (e2e/support/huge.ts has 12,000,000 bytes), so capture did not follow it and may misread what those tests do.`
- `1 changed source file is larger than capture's read of 10,485,760 bytes (src/huge.ts has 12,000,000 bytes), so capture could not tell whether it is an E2E support file; this record may miss E2E changes.`
- `Capture could not read the test file e2e/a.spec.ts at the head ref (bad object feature:e2e/a.spec.ts), so this record cannot show its tests.`
- `Capture could not read 3 test files at the head ref, the first e2e/a.spec.ts (bad object feature:e2e/a.spec.ts), so this record cannot show their tests.`
- `Capture could not read the spec file .behaviorproof/specs/a.md at the head ref (bad object feature:.behaviorproof/specs/a.md), so this record cannot compare it with the tests.`
- `Capture could not read the module e2e/support/page.ts at the head ref (bad object feature:e2e/support/page.ts), so capture did not follow it and may misread what the tests that import it do.`
- `Capture could not read the changed source file src/page.ts at the head ref (bad object feature:src/page.ts), so capture could not tell whether it is an E2E support file; this record may miss E2E changes.`
- `Capture could not read .behaviorproof/catalogue.json at the head ref (it has 12,000,000 bytes, more than capture's read of 10,485,760), so capture left it out and this record cannot check the accepted behaviours against it.`
- `Capture could not read .behaviorproof/config.json at the head ref (it has 12,000,000 bytes, more than capture's read of 10,485,760), so capture read that ref with the default config and may have read the wrong files.`

The base ref's forms say "the base ref". Plural forms follow the second test
file sentence: "3 spec files", "3 modules", "3 changed source files", with
"them", "their", "the tests that import them" and "whether they are E2E
support files". The path and the reason are display text, cut like the
others.

Where each is counted:

- A test file at either ref, including a base file only the head ignores,
  read to report `newlyIgnored`: `baseTestFiles` or `headTestFiles`, after
  the file count and before the line count.
- A spec file: `headSpecFiles`, in the same place.
- A module E2E tests import: `baseHelperModules` or `headHelperModules`,
  after the module count.
- A changed source file read for the source rule: `changedFiles`,
  counted only when the file reads as production code, since a file that
  imports Playwright at the other ref is an E2E file whatever this ref says.
  Its entry comes last in `overCaps`, after the changed-path lists, because
  the rule is asked while those lists are built.

A file read as two kinds, such as a support module in the E2E directory that
is both a candidate test file and an imported module, is counted under each,
because each sentence says something different the record cannot do.

`refused` keeps base before head and, at each ref, config, catalogue, test
files, spec files, modules, changed source files, then changed files whose
object is missing. `captureSuite` stops with the same sentences, naming its
ref.

A candidate test file capture did not read at either ref, past the
test-file, path, byte or line cap or refused, is named by that entry and
gets no entry in `testChanges`, since capture cannot say what it holds.
Past the test-file cap no candidate test file is read, so none gets
one, listed or not.

Capture parses each file with the script kind its extension implies:
`.ts`, `.mts` and `.cts` as TypeScript, `.tsx` as TSX, `.js`, `.mjs` and
`.cjs` as JavaScript, and `.jsx` as JSX. A candidate test file that does not
parse is not read at all. It gets one `unparsed` entry at the line of its
first syntax error, with the fixed reason `test file does not parse, so its
tests cannot be read`, and no entry in `testChanges`, as above. A syntax
error can hide the Playwright import (an unclosed comment above it, say), so
a candidate file that does not parse counts as a Playwright test file when
its text names a configured import anywhere. A broken file whose text names
none, such as a Flow-typed unit test, is not named.

Every other Git call in capture either reads a listing up to its own cap,
reads at most 1 MiB of the diff, or returns a few lines (`rev-parse`,
`ls-tree` of a few paths, `--shortstat`, `cat-file -s`), and none of them
hides an error: a failure stops capture. One failure is the exception.
The diff, the changed-file listing's rename search and `--shortstat`
read the objects of the files a pull request changes, so a missing object
fails them before capture reads any file. When one of them fails, capture
asks Git which changed files' objects are missing, with `git diff --raw
--no-renames` and `git cat-file --batch-check`, neither of which reads a
file. If none is, including one past that listing's cap, the failure stops
capture as before. Otherwise capture keeps the diff Git wrote before it
failed, cut with the usual marker, lists the changed files with exact
renames only, which Git finds without reading a file, and names the missing
objects in `refused`, one entry per ref, as `file: "change"`. A rename that
also edits the file then reads as a deletion and an addition, and the record
is a hard failure, so neither is silent. Here the base ref is the merge base, where the three-dot diff
starts. When capture also reads the file, that read names it too, because
each sentence says something different the record cannot do:

- `Capture could not read the changed file data/table.csv at the head ref (unable to read 54a5…), so the diff this record carries stops short and may show a rename as a deletion and an addition.`
- `Capture could not read 3 changed files at the head ref, the first data/table.csv (unable to read 54a5…), so the diff this record carries stops short and may show a rename as a deletion and an addition.`

A pull request whose files all read gets no new field, so its artifact and
record are byte-identical.

The repository diff that travels with the artifact is already cut to 200,000
characters. Capture now reads at most 1 MiB of it from Git and cuts that, so
a pull request whose diff is larger than Git's 10 MiB read buffer no longer
stops capture. The kept text is the same as before.

A pull request within every cap gets no `overCaps` field, so its artifact and
record are byte-identical.

## The record's shape

Written down before it is built, as ADR 0006 requires. Tests pin their
goldens against this section.

### The core grid

One row is one catalogue behaviour, identified by its key and its test IDs
(ADR 0004). "Test changed" means a captured test change touches one of its
test IDs, following retitles the way policy already does. "Code changed"
means a changed production path reaches its key. New and deleted tests stay
in **New behaviours proven by E2E** (or **New behaviours not pinned**, below) and
**Behaviours no longer pinned** (or **Deleted tests whose behaviour is still
pinned**, below).

| Test changed           | Code changed | Section                             | Wording                                                     | Status effect                                         |
| ---------------------- | ------------ | ----------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------- |
| No                     | No           | not listed                          | none                                                        | none                                                  |
| Yes (meaning)          | No           | Behaviour intent changes            | Was/Now and the diff                                        | as before                                             |
| Yes (renamed, tidied)  | No           | Behaviour intent changes            | quiet label                                                 | no hard failure when undeclared; review still needed  |
| No                     | Yes          | Code changed under these behaviours | the product moved and the test did not, then the files      | none, ever                                            |
| Yes                    | Yes          | Behaviour intent changes            | Was/Now and `Code under this behaviour also changed: files` | the same as the row it would be without the code line |
| (no behaviour reached) | unmapped     | last line of Code changed under ... | reach unknown without a map; no mapped behaviour with one                                  | none                                                  |

Unmapped code goes on the last line of **Code changed under these
behaviours**, or becomes one-line case 2 when nothing else renders. A change
to the reach map counts as behavioural content: the full record renders and
names the map change as **Links between app code and behaviours changed**,
so an edit to the map cannot move code out of view without a reader seeing it.

Binary and evidence assets are left out of that unmapped line and its summary
count. Binary extensions are case-insensitive: `png jpg jpeg gif webp
avif bmp ico tif tiff woff woff2 ttf otf eot mp3 mp4 webm wav ogg mov pdf zip gz
tgz`; SVG is not a binary asset. Evidence assets are any file under a directory named
`__snapshots__` or ending in `-snapshots`, or any non-JavaScript/TypeScript
file under a directory named `evidence`, at any depth. Source extensions match
`/\.[cm]?[jt]sx?$/i`. Assets stay in `code.changes` and `code.reach` in
`report.json`, and a mapped asset still reaches its behaviour.

### The section headings

A full record's sections render in this order, each only when it has
something to show, under exactly these headings (`N` is the entry count):

1. `### ✅ New behaviours proven by E2E — N`
2. `### ⭕ New behaviours not pinned — N`
3. `### ⚠️ Behaviour intent changes — N`, or
   `### 🔁 Behaviour intent changes — N` when the description was read and
   every entry under it is declared and its own test proves the change, by
   the rule behind "Behaviour changed" (`showsChangedOutcome`): `entryProof`
   says proof, and the entry has a comparison whose outcomes can be read. A
   test that does not run, may not run, failed, timed out or has no results
   yet, or whose outcomes cannot be compared, keeps the warning sign.
4. `### 🛠️ Code changed under these behaviours — N`, or
   `### 🛠️ Code changed under these behaviours` when it lists only files
   that have no accepted reach-map link. When this section has only unmapped
   app code, it uses `**Code changed:**` if there is no reach map. It also uses
   that heading when a configured reach map links no accepted behaviours to
   the changed files and there is no coverage input.
5. `### ❌ Behaviours no longer pinned — N`, for a deleted test that could
   prove at base and whose behaviour no head test proves now. One rule,
   `lostProof` in `src/deterministic-reviewer.ts`, decides this entry, the
   review's lost-proof gap, the `Behaviour changed` opening and the
   catalogue check (#620, #678). A head test proves now when it passes the
   static rule and, if it needs results, they passed; one still waiting for
   results proves nothing yet, and the entry's provenance names it: `“X”
   still waits for results`. It vouches for the deleted test through the
   accepted entries that name it, or, with none, through the same test
   body, actions and outcomes: an equal `proofSignature` and an equal
   `sourceHash`, which covers the body and local helpers but not the title.
   A look-alike without a hash on both sides vouches for nothing, and
   neither does a shared title alone. Head tests are indexed by ID and proof signature once per
   capture, and the review, policy and the record share that index, so the
   search stays linear in the suite. A deleted test in two or more accepted
   entries reads once per entry: each entry is decided with its own proof
   and keeps its own wording, survivor and waiting test
   (`ChangeRecord.acceptedEntries`), so one entry can be lost here while
   another is still pinned in section 6. A deleted test's file and line are
   the base's, so in sections 5 to 7 its script link names the base commit
   capture read (the fork point of `--base` and `--head`); without one it
   names the place with no link.
6. `### 🗑️ Deleted tests whose behaviour is still pinned — N`, for a deleted
   test whose accepted entry another head test still proves (#605). The entry
   is found by its key in the base or head catalogue, so a pull request that
   also accepts the regenerated catalogue still finds it. Each entry naming
   the test needs a surviving test under its key at head, and one that needs
   results needs them passed. A stale ID is a sign-off gap, like a retitled
   one, not a hard failure. It also lists an uncatalogued deleted test
   whose behaviour a head test with the same test body, actions and outcomes
   proves now (#678). It never names a test the catalogue check calls gone.
7. `### 🗑️ Deleted tests that proved nothing — N`, for a deleted test that
   could not prove at base. Its provenance says what evidence it lacked,
   without guessing why: it was skipped, its skip state could not be read,
   it only had failure guards (every assertion one), its checks read
   exported functions it never called, or it never acted as the user,
   checked a result (no assertion at all, guard or not), or either
   (`missingProof` in `src/fact-proof.ts`, #678).
8. `**Test helpers changed — N**`
9. `**Links between app code and behaviours changed**`
10. `### 📋 Behaviours stated but not proven — N`, then
   `**Behaviours proven but not stated — N**` beneath it, or
   `### 📋 Behaviours proven but not stated — N` on its own.
11. `### 🧭 Assessment — N` after the proof sections when the claim assessment
   has findings. Without findings, the assessment uses `### 🧭 Assessment`.

A heading never says pinned for an entry that is not pinned. An added test
goes under **New behaviours proven by E2E** only when the test itself is code-proven
proof: it runs, acts on the product and asserts the outcome (the
static rule), and when it needs test results, they show it passed. Other
additions, including skipped tests, go under **New behaviours not pinned**
and count in segment 11. Added or changed Cucumber scenarios whose results
show undefined or pending steps go under **Behaviours stated but not proven**.
The record judges proof for each test:

- A test skipped in code does not run, so it is not pinned, whatever
  its results say.
- A test that asserts nothing, or never acts on the product, is not pinned.
- A test whose results failed, timed out or did not run is not pinned.
- A test that needs results that have not arrived is not proven yet. It has no
  gap, by design ("Not proven yet"), and is still not pinned: it waits,
  and its ` · No test results for this commit yet` badge says so.
- Otherwise it is pinned.

Capture reads Playwright focus across the whole suite. A test left out by `test.only` or `describe.only` elsewhere in the suite does not run.

Capture reads `test.skip()` and `test.fixme()` calls in a describe body or at the top of a file, by dot access or a literal key (`test["skip"]()`). The call must be on a Playwright test object: Playwright's `test`, a `test` taken from a fixtures module, or a const alias or `.extend()` of one. It must also have a shape Playwright reads as a suite skip: `()`, `(condition)`, `(condition, description)` or `(callback, description)`. A string title and a function body declare one skipped test instead, so two arguments skip the suite unless the second is a function, or the first is a title and the second may be one. Playwright marks the suite being loaded, so the call covers every test in that scope and its nested suites, wherever it sits among them. Only a call capture can evaluate fully as true skips the tests: no argument, `true`, a const bound to `true`, or `!`, `&&`, `||`, `??` and `?:` whose every deciding operand is one of those. A condition that is `false` in the same way changes nothing. Any other call leaves the skip state unknown (`skipUnknown`): a condition capture cannot read, a call on only some code paths, after a possible early `return` (read in order, nested blocks too), after a possible `break` or `continue` until its target ends, or inside a comma expression. Such a test may not run, so it is not pinned, and its entry and gap say why. A function called where it is written, `(() => …)()`, runs in its scope; any other function, such as a hook, runs later and is not read. Skip state is part of the source hash and never of the test ID.

The assessment never moves the heading (ADR 0002, ADR 0008). Its gaps, keyed
to a behaviour or not, its mappings and the way it groups tests into
behaviours are advisory: they render as they always have, and they are never
read here. An agent cannot pin a test that asserts nothing by grouping it with
a test that proves the behaviour, and it cannot unpin a test that proves it by
calling the mapping partial or filing a gap against it. Policy's own per-test
gaps (the skipped sentence and the timeout and failure sentences) come from
the same facts, so a test they name is never pinned. An added test whose facts
are on no behaviour cannot be judged and is not pinned. An assessment that
leaves a real head test off every behaviour no longer does that: the test falls
back to its deterministic behaviour, or its record carries its own facts, and
it is judged from those (see "The grouping the gate reads").

The judgement is one function, `entryProof` in `src/policy.ts`, beside
`proofVerifies`, which it runs over the test's own evidence alone. It reads
the report policy wrote: the entry's test is `testChanges[i].testId` for
`changeRecords[i]` (policy writes both from the capture's test changes, in
order), its facts are that test's evidence as policy copied it from the
capture (the same on every behaviour that lists it, or the record's `facts`
when no shown behaviour lists it), and its outcome is the
one policy wrote on the record's `results` from the joined outcomes it decided
from. It answers `proof`, `not-proof` or `not-proven-yet`. The renderer asks
it and knows no proof rule of its own. A test re-derives the same per-test
judgement independently, and checks that every synthetic state and dogfood run
puts an entry under **New behaviours proven by E2E** exactly when its test is
code-proven proof, and never beside one of policy's own per-test gaps. Its
entry is rendered the same under either heading, with the same badges, and
segment 10 still counts a test that does not run. Only the heading and segment
11 read the judgement: the mapping, `resultsTookProof`, the gaps, the
hard-failure reasons, `reviewRequired`, the proposed catalogue, the status and
`report.json` are what they were. Nothing in `report.json` counts entries as
pinned, so the digest, which covers it, does not move.

### Quiet labels

Two contract verdicts change no captured proof, so the record gives them a
quiet label and no warning: `retitled` shows as **renamed**, and `kept` shows
as **tidied**. Only the record's wording changes. The verdict names in
`report.json` stay `retitled` and `kept`. The record label **renamed** is not
the `renamed` status of a test change, which means the file moved; the record
never uses the word for a moved file.

A moved test with `fileMovedOnly: true` in capture reads "The file moved; the
test did not change." The test file must have the same Git blob ID at both
refs and stay in the same folder. A different folder can change relative
imports even when the file's bytes are identical.
Every other changed path must be a content-identical rename or
documentation under `isDocumentation`. Any other edit, including config,
setup or assets, keeps the cautious contract wording for every adapter.
An incomplete changed-path listing prevents the claim.

Saved report JSON without `code.reachUnknown` keeps its archived forms:
`1 file reaches no known behaviour` and `2 files reach no known behaviour`.
New reports always set this flag, including reports rebuilt from old captures.

### The one-line record

The one-line record can add a second line for grouped changes. See “Compact
non-behaviour records” below. The plain one-line record renders when nothing
else would: no record section,
no caution, no unread note, no entry under **Code changed under these
behaviours**, no reach-map change, no change under `.behaviorproof/specs/`
or `.github/`,
nothing needing sign-off, and no gap. An agent gap or note asks for no
sign-off, so it alone keeps the full record, where it renders as a
warning. The record opens with one of three case sentences:

- `No production code or E2E changes.` when no production code, E2E test, or
  test helper changed.
- `Production code changed; no E2E proof changed.` when production code
  changed, no E2E test or test helper changed, and no changed path reaches
  a known behaviour, unless every changed production path is comment-only.
  The sentence is followed on the same line
  by the changed production files and a final full stop, for example
  ``Production code changed; no E2E proof changed. `src/capture.ts`.``
  The list uses the full record's backtick formatting and ten-file cap, with
  ``…and N more in `report.json` `` for the rest. Older records without files
  still count as one-line records.
  A second line may follow (ADR 0006, 2026-12-06). It names the other
  changed files by kind (`Changed: docs, 1 file (…)`), only when every one
  is CI, docs or BehaviorProof setup and together with the app files they
  account for every changed file. When the PR says "Behaviour change: none",
  it says how far the evidence supports that: comment-only app code agrees;
  app code the evidence cannot link “can't confirm” it. When the evidence
  cannot link a changed app file that is not comment-only to its tests (the
  same rule as **Plain explanation when app-code links are absent**), the
  line ends with “BehaviorProof can't yet link app code to the tests that
  cover it in this repository.” and its one setup link. The record is still
  a one-line record and carries no page banner.

- `Only comments or whitespace changed in production code; no E2E proof changed.`
  when the same conditions hold and every changed production path has
  `commentOnly: true` in capture. It uses the same file list and cap.
  Capture checks modified `.ts`, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`, `.swift`,
  `.html` and `.htm` files. HTML compares the markup with its `<!-- -->`
  comments removed; a comment alone on its line goes with its line, unless the
  file holds `<pre>`, `<textarea>`, `<listing>`, `white-space` or a Tailwind
  `whitespace-pre` or `whitespace-break-spaces` class. Text, tags, attribute
  values and the content of script, style and other raw-text elements must
  match exactly. These comments keep the production-code sentence, because a
  browser, server, template engine or build tool reads them: a conditional
  comment, a server-side include, a build or inject block, a Knockout binding,
  a source map comment, a template tag (`{%`, `{{`, `<%`), a Thymeleaf block
  (`/*/`), an ESI tag, an AngularJS `directive:` comment, and an unclosed
  comment. So does a comment a browser closes early: `<!-->`, `<!--->` or one
  that holds `--!>`. Vue and Svelte files are not checked. Swift compares token text with comments and whitespace removed, using
  `scanSwift`. It respects raw and multiline strings and nested block comments.
  Python comment-only detection is not implemented. For JS and TS, both bounded
  blobs must parse without diagnostics, then print alike with TypeScript's
  `removeComments: true`. Added, deleted, renamed, TSX,
  JSX, unreadable and unparsed files keep the production-code sentence.
  Past the source read cap, capture marks no path comment-only.
  The optional flag stays outside `report.json`'s `changes` list. Report
  copies the flagged paths to `code.commentOnly`, so the commit status can
  read them, and they are part of the approval digest. The flag only changes
  wording: no gate reads it.

A full record names each comment-only production file on one line under changed
code, using the same capture flag. These files are never unmapped: the summary
line counts them in their own segment, not as code changed, and no reach line
names them. Existing suite gaps can keep the full record visible.

The three sentences, the line builder and `isOneLineRecord` live in
`src/markdown.ts`. Both production-code sentences count as one-line records
with or without a file list. `src/capture-paths.ts` compares the parsed blobs
and holds the path-change helpers that capture uses.

The hidden markers (report, page, SHA, digest, hard failure) stay. There is no
heading, no summary line, no details block, and no checkbox. In a repository
with a spec, the spec sections are suppressed in one-line mode. This is a
locked default that a later decision may change.

Coverage outcomes can expand this record into a full one, as the ADR 0011 amendment to ADR 0006 defines.

### The summary line

Ben approved the answer-first opening on 6 Dec 2026 (ADR 0006). A full
record opens with one bold sentence that answers whether the evidence shows
a behaviour change and, when the PR has Given/When/Then declarations, how
many have E2E proof. A middle dot separates the sentence from the mode tail.

The answer says `Behaviour changed` for a proved changed, narrowed or
widened contract on an existing test, or a removed behaviour with no
surviving proof. When the record only proves declarations at head, it
attributes the change to the PR description. Reach, coverage and import
links describe what tests touch.

The answer agrees with a declaration of none only when the PR leaves E2E
files and test scope alone, changes no production code beyond comments or
whitespace, and capture has no cap, refusal or unread entry in a changed
file. A catalogue addition can still agree when it records tests in
unchanged files. Otherwise, when the evidence cannot establish a change,
the answer says `Behaviour change is not established`.

BehaviorProof reads the tests; it never runs them. A browser test proves by
what its code does, so a record cannot tell a failing run from a passing one.
When the opening claims proof that rests on such a test, one more line follows
it as its own paragraph, right under it:

`_Proof is read from the test code. BehaviorProof did not run the tests: check that your own test run passes._`

It shows when the opening says `Behaviour changed`, or counts at least one
declared behaviour as proven, and at least one test that claim rests on proves
with no result from a run (it does not need results, as a browser test does
not). A claim rests on each changed test whose own proof gives `Behaviour
changed`, and on the evidence of each declared behaviour the record shows as
proven (`declaredInPr` with a `complete` mapping). A removed test adds no
test, since nothing ran to judge it. When the shown behaviours cannot account
for the count, the line shows. A test that needs results and passed was seen
to pass, so on its own it gives no line. An opening that claims no proof,
such as `Behaviour change is not established: E2E tests prove 0 of 1 declared
behaviour`, has no line. The line is rendering only (`readNotRunNote` in
`src/report-headline.ts`): `report.json`, the digest, the count, the signs and
the gate are unchanged. Reading results for browser tests is a later change
(#724).

`declarationProof` counts parsed declarations whose deterministic mapping
is complete and whose evidence matches their wording. Pending, skipped,
failed, unrelated and missing proof cannot complete a declaration. Unread
declaration text is reported without a count. A description past its cap
gives `descriptionUnread` and no `declared` or `proven` count. The declaration facts live in
`report.json`, so the approval digest covers them.

The fixed-order segments in the table appear under **Change counts** in the
folded details. The non-zero segments form one bold span separated by middle
dots. Legacy report JSON without `declarationProof` keeps that span and the
mode tail as its opening.

| #   | Segment                    | Singular                            | Plural                             | Counts                                                                                    |
| --- | -------------------------- | ----------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | new behaviours proven by E2E      | `1 new behaviour proven by E2E`            | `2 new behaviours proven by E2E`          | entries under **New behaviours proven by E2E**                                                   |
| 11  | new behaviours not pinned  | `1 new behaviour not pinned`        | `2 new behaviours not pinned`      | entries under **New behaviours not pinned**                                               |
| 2   | behaviours changed         | `1 behaviour changed`               | `2 behaviours changed`             | intent-change entries that are not renamed or tidied, with ` (N undeclared)` when any are |
| 3   | under changed code         | `1 under changed code`              | `2 under changed code`             | entries under **Code changed under these behaviours**                                     |
| 4   | need a look                | `1 needs a look`                    | `2 need a look`                    | segment 2 plus segment 3 plus literal findings on tests not already counted                                                                  |
| 5   | renamed                    | `1 renamed`                         | `2 renamed`                        | intent-change entries labelled **renamed**                                                |
| 6   | tidied                     | `1 tidied`                          | `2 tidied`                         | intent-change entries labelled **tidied**                                                 |
| 7   | behaviours unpinned        | `1 behaviour unpinned`              | `2 behaviours unpinned`            | entries under **Behaviours no longer pinned**                                             |
| 15  | deleted tests still pinned | `1 deleted test still pinned`       | `2 deleted tests still pinned`     | entries under **Deleted tests whose behaviour is still pinned**: a deleted test whose behaviour another head test proves now, through its accepted entries (#605) or the same test body, actions and outcomes (#678) |
| 16  | deleted tests that proved nothing | `1 deleted test that proved nothing` | `2 deleted tests that proved nothing` | entries under **Deleted tests that proved nothing**: a deleted test that could not prove at base: skipped, an unread skip state, only guards or uncalled exports, or no action or checked result (#678) |
| 8   | test helpers changed      | `1 test helper changed`            | `2 test helpers changed`          | changed support files                                                                     |
| 12  | test files unread          | `1 test file unread`                | `2 test files unread`              | changed test files with entries under **Unread test entries**, each file once |
| 9   | unmapped code | `1 app file changed` | `2 app files changed` | app code without a configured reach map, or `N other files changed` when there are no app files; unit tests, build config and scripts appear on an Also changed line. The held reach sentence names only app files; with one: `1 changed file with no known behaviour` or `2 changed files with no known behaviour`. Comment-only files are not counted here |
| 13  | comment-only code | `only comments or whitespace changed in 1 app file` | `only comments or whitespace changed in 2 app files` | changed production files in `code.commentOnly` that no script test reaches. Each path is named by its kind, in this order: app file, unit-test file, build file, script, as in `only comments or whitespace changed in 1 app file and 1 script` |
| 10  | tests that do not run      | `1 test that does not run`          | `2 tests that do not run`          | added or changed tests that do not run, or whose test results show they did not run       |
| 14  | head tests not all read    | `head tests not all read`           | `head tests not all read`          | shown, with no count, when capture left out head tests past a cap, or the head may hold a deleted test unread (`headTestsUnread`) |

When every segment is zero in a full record, for example when only the spec
or the reach map changed, the bold span reads
`No E2E tests or test helpers changed`, as it does today.

The mode tail is exactly one of:

- `advisory`
- `blocking: cannot be approved until repaired` when there is a hard failure.
- `blocking: waiting for test results` when there is no hard failure and the
  pull request adds or changes a scenario whose test results for the head
  commit have not arrived (ADR 0007). No approval box renders yet.
- `blocking: waiting for approval` when review is required, there is no
  hard failure, and no test results are awaited.
- `blocking: nothing needs approval` otherwise.

The first that applies wins, in this order.

An answer-first opening with a changed contract can read
`**Behaviour changed: E2E tests prove 1 of 2 declared behaviours.** · blocking: waiting for approval`.

The same mode tail follows the count span in a legacy record.

`**1 behaviour changed · 2 under changed code · 3 need a look · 1 renamed · 1 app file changed** · blocking: waiting for approval`

These strings replaced the earlier summary sentences, such as "Advisory only
— findings cannot fail this PR.", which were not frozen strings. `summaryLine` in `src/report.ts` still counts from the same lists the
sections render. `report-headline.ts` renders the answer and the tail
restates the status policy already decided.
Nothing the assessment says appears in the summary line. JEV, the behaviour
assessment described in ADR 0008, is still planned.

In the folded details, **Changed tests** counts changed test records,
including deleted tests, and appears when there is a change to count.
The mapping percentage is available in `report.json`.

### The heading

A full record's heading is exactly `## 🧭 BehaviorProof`, in every mode. The
status is stated once, in the summary line's mode tail. Before, the
heading also named it (`advisory`, `blocked`, `review required`, or `no
behaviour changes`), so every record said it twice. The tail is the one kept
because it is the more precise of the two and is already written down above.
No workflow parses the heading.

### The caution

Catalogue acceptance stays a hard failure, with the same marker, status and tail.
Its reasons stay in `report.json`. Acceptance reasons do not enter the caution,
and in advisory mode the commit status stays green, so the record shows one line
just before the details that says so: "This record failed because 2 tested
behaviours are missing from the catalogue", then up to three of the tests that
prove them, by title and path, from `uncatalogued`, then what clears it: "To
clear it, accept their wordings (how: see the details below)." A test is the
test ID the gate captured with its entry in `uncatalogued`. The record never
looks a test up in `behaviours`, so an assessment that leaves out, groups or
adds behaviours cannot merge or drop a name. One test behind two behaviours is
named once, and "and N more" counts distinct tests. A `report.json` saved
before entries carried a test ID falls back to each entry's path, line and
title, so there two tests that share all three are named once. Two different
tests never share a label as displayed. The record shows a title as the test
wrote it: wherever Markdown prose is written (`markdownText`), an `&` that
starts a character reference, such as `&amp;`, `&#38;` or `&#x26;`, is escaped
as `\&`, so GitHub shows `A &amp; B` as written and never as `A & B`. Any
other `&`, and code, is left as it is. Labels are compared as a reader sees
them: after the title is cut, with backslash escapes decoded outside code,
code kept apart from prose, and white space collapsed. All labels are decided together: while two read the same, those that say
least say more, first the line and then the test's short ID, as in
``"opens" (`e2e/a b.spec.ts:2`, test `41e860bb63b6`)``. So a line number never
makes the label another file shows: tests in `a.spec.ts` on lines 2 and 3
beside one in a file named `a.spec.ts:2` read `a.spec.ts:2`, `a.spec.ts:3`
and `a.spec.ts:2:5`. Only two tests whose short IDs match could still share a
label. When the caution
lists other failures, it says "also failed" and "To clear the catalogue
failure", because accepting the wording clears only that one. It says "this
PR's catalogue" and "in this PR" when the PR changes the catalogue file, by
its wording or as a changed file the record lists, such as an edit to test IDs
alone, and "before approval" in blocking mode. It never says "after merge": nothing accepts wording after a merge, so a
record that fails here fails again on the next pull request. Missing, removed
and unreadable catalogues still enter the caution.

The caution block names each problem once. Undeclared changes are badged on
their entries, so the caution collapses them into count lines, with changed
tests and support files counted apart:

- `**1 changed test not declared in the PR description:**` then the test
  titles in quotes, or `**2 changed tests not declared in the PR description:**`.
- `**1 test helper not declared in the PR description:**` then the paths as
  code, or `**2 test helpers not declared in the PR description:**`.

Each line names at most eight, then `…and N more`. Policy's reasons in
`report.json` and the gate are unchanged.

When at least one changed test is undeclared and a declaration has no E2E
proof, the caution adds a hint about matching the declaration to the test.
Partial E2E proof does not trigger this hint.

Each reason sits under a heading that says what was found, so a reader knows
in one skim what the caution is about. Policy decides the heading when it
creates the reason and stores it in `report.json` `cautionDetails`, keyed by
the reason's index in `hardFailureReasons`; the record never sorts reasons by
their wording. The headings, in this order, each shown only when it has a
reason:

- `This record is incomplete:` capture caps and refused files, an unreadable
  catalogue, catalogue test IDs in files BehaviorProof could not read, and
  undeclared test files with no readable tests. Any other finding moves here
  exactly when evidence capture could not read could change it, decided from
  what that finding depends on:
  - A declaration with no proof: the head catalogue is unreadable, so any
    test could be linked to it; or a test its accepted entry names may be
    unread; or a head test is unread or head tests were left out and its
    outcome is one a test's words can prove. A negative outcome is proven
    only by a catalogue link, so an unread test the catalogue does not name
    leaves it where it is.
  - An undeclared changed test: a Behaviour changes line BehaviorProof could
    not read as Given/When/Then may declare it (at least the declaration match
    percentage of the line's words appear in the test); or the head catalogue
    is unreadable and the PR declares a behaviour, so an entry could link the
    test to it; or the change is named by path alone, the PR declares
    something, and its file has an unread test at either ref. Another test
    in its file never moves a test capture read. A test helper is declared by
    path, so it never moves.
- `BehaviorProof couldn't match these changes to the PR description:`
  undeclared changes, contradictory proof, and evidence that does not match
  a declaration's wording.
- `BehaviorProof found no E2E test that proves this declared behaviour:`,
  or `these N declared behaviours:`, for missing and partial proof.
- `BehaviorProof couldn't verify this catalogue entry's E2E proof:`, or
  `the E2E proof of these N catalogue entries:`, for accepted entries whose
  tests are gone, do not run, or no longer prove them.
- `This record needs attention:` everything else.

Each heading judges its own reasons: one unread file never moves a readable
change's count line. The caution shows the first ten reasons that are not in
a count line, and each heading counts the ones it leaves out. A report saved
before `cautionDetails` keeps the single heading `This record is incomplete
or inconsistent:`. A report whose reasons are all acceptance reasons has no
`cautionDetails`.

### Claims that rest on unread evidence

When capture could not read some evidence, the record says so and makes no
claim that depends on it (#605). One set of predicates in
`src/unread-evidence.ts` decides this for policy, the headline and the
summary line:

- Head tests left out past a cap: no missing catalogue test ID, no base test
  shown as deleted or no longer pinned, no undeclared deletion, no gap that
  says a behaviour has no proof, no `N of M` proof count in the headline, and
  segment 14 instead of `No E2E tests or test helpers changed`.
- A base test missing from the head in a file with an unread entry, such as
  a title that became dynamic (`testMayBeUnread`): its catalogue ID is
  `in test files BehaviorProof could not read`, not gone. Its deletion is
  not shown, counted or called undeclared, and it is not a removed behaviour.
  The change counts show segment 14, `head tests not all read`, so they never
  fall back to `No E2E tests or test helpers changed`. A script capture read whole and found checks nothing (`EMPTY_SCRIPT_TEST`)
  hides no test, so a test missing from it is still gone. When the pull
  request renamed the file, capture records the head path as `movedTo` on
  the deleted test, and the unread entry is looked for there too.
- A changed head test capture could not read: a declared behaviour with no
  proof reads `has no E2E proof BehaviorProof could read`, in its reason and
  its gap. One a readable test checks in part reads `is partly checked by
  “<title>”, and BehaviorProof could not read another changed test, which
  may check the rest`, not `has only partial E2E proof`. The headline says
  BehaviorProof could not read all the evidence and gives no proof count.
  This holds for a second test whose title became dynamic beside readable
  ones in the same file: capture marks its entry `changed` (#641, above).
- The PR description past its cap: no change is called undeclared. Its badge
  reads `declaration unread`, and the caution has no not-declared count line.
  `report.json` `declarationProof` has `descriptionUnread` instead of
  `declared` and `proven`.
- An unreadable head catalogue: the catalogue reason does not count tested
  behaviours with no entry, no accepted behaviour is shown as removed or
  added, and `report.json` lists no `uncatalogued` behaviours.
- An unreadable base catalogue: no accepted behaviour is shown as added,
  removed or reworded against it.
- A spec, when capture did not read the head tests, the head catalogue, or a
  test an accepted head entry names (`specNotCompared`): the spec is not
  compared. The folded details say
  `**Spec:** N stated behaviours not compared, because BehaviorProof could not read …`
  with the evidence it could not read. There is no spec coverage figure, and
  `report.json` `spec` has `notCompared` instead of `proven` and `coverage`,
  with its lists empty.

The record stays a hard failure: a cap or a refused file keeps its own
reason in the caution, and a declaration with no readable proof keeps its
reworded reason.

### The commit status

The `BehaviorProof` commit status restates the verdict the gate already
decided. One function, `commitStatusDescription` in `src/github-report.ts`,
writes its description, and the report action calls it:

| Mode     | Verdict                  | Description                                                                                       |
| -------- | ------------------------ | ------------------------------------------------------------------------------------------------- |
| advisory | hard failure             | `Advisory: behaviour findings need attention`                                                     |
| advisory | review required          | `Advisory: behaviour changes found`                                                               |
| advisory | otherwise                | `Advisory: no behaviour changes found`                                                            |
| blocking | hard failure             | `Behaviour coverage is incomplete and cannot be approved`                                         |
| blocking | waiting for test results | `Waiting for test results for this commit`                                                        |
| blocking | approved for this report | the approval's own description, restated (`Behaviour changes approved` when a caller passes none) |
| blocking | nothing needs approval   | `No behaviour changes require review`                                                             |
| blocking | waiting for approval     | `Behaviour changes need sign-off in the PR report`                                                |

When the summary line has segment 4 (need a look), the description names the
same count:

- A description that says nothing changed drops that phrase and keeps only
  the mode and the count: `Advisory: 1 needs a look` and
  `Advisory: 2 need a look` instead of `Advisory: no behaviour changes found`;
  `Blocking: 1 needs a look` and `Blocking: 2 need a look` instead of
  `No behaviour changes require review`. The state stays success. For
  example, a pull request with eight entries needing a look reads
  `Advisory: 8 need a look`.
- Every other description, except an approval, ends with the same segment
  after the record's separator: ` · 1 needs a look` for one and
  ` · 2 need a look` for more, for example
  `Behaviour changes need sign-off in the PR report · 1 needs a look`.

Exception (ADR 0011): coverage evidence never changes the status. When coverage changes
which behaviours **Code changed under these behaviours** lists, the record's segments 3 and 4 count
the entries it shows. The description keeps the count from `report.json`, which comes from the reach
map alone. So on a pull request with coverage the two counts can differ, and only there.

So a reader of the status is never told nothing changed while the record
lists behaviours to look at. When review is required but no test or E2E test helper changed, the status
first checks for a changed unread test file. It says
`Advisory: an unread test file changed; see the record` or
`An unread test file changed. Sign-off needed in the PR report` in blocking mode.
Otherwise it says `Advisory: only comments or whitespace changed in code; no E2E proof changed` when every changed production file is listed in `code.commentOnly`, then `Advisory: code changed; no E2E proof changed` (only with changed production code), otherwise `Advisory: no E2E proof changed; see the record` in advisory mode, or
`Only comments or whitespace changed in code; no E2E proof changed. Sign-off needed in the PR report` or
`Code changed; no E2E proof changed. Sign-off needed in the PR report` (only with changed production code), otherwise `No E2E proof changed. Sign-off needed in the PR report` in blocking
mode. The same need-a-look suffix applies. These words never change the verdict,
`reviewRequired`, or the gate's green result. Hard failures, waiting and approvals
still take precedence. With a zero count other descriptions are exactly as in the table. An approval keeps its own words, because the person signed off the whole record.
The count never changes the state: reach and quiet labels still move no gate.
The report action accepts an approval status only when its creator is
`github-actions[bot]`, its state is `success`, its description starts with
`Approved by @`, and it carries the current report digest (ADR 0003).
The approve workflow writes `Approved by @user · report:<digest>`, and
`Behaviour changes need sign-off in the PR report` when a person unticks the
box; it has no report to count from, so that one has no count.
A re-run whose gate accepts that approval writes the same description again,
with this run's `target_url`. So the approval holds for every re-run of the
same report, and a changed digest still reopens it.

The report action sets the status with this run's URL as its `target_url`
(`<server>/<owner>/<repo>/actions/runs/<id>`, from the environment). The
description and the state are unchanged. The `target_url` is the thread the
approve workflow pulls to reach the run that produced the report, which is the
one input a human editing the record comment cannot forge (ADR 0003). The
approve workflow writes the same `target_url` on the status it sets.

The report owns only record comments posted by `report-bot-login`. It keeps
the oldest comment per page and deletes its own newer copies and surplus
pages. It never touches another author's comment.

`github-actions[bot]` is shared by every workflow in the repository, including
comments. A writer can push a branch workflow that sets or forges the
`BehaviorProof` status.
This risk predates this change; fork pull requests cannot do this. Close it by
requiring review on `.github/workflows/**` through CODEOWNERS plus branch
protection or a ruleset. Or move the report and approve workflows to a dedicated
GitHub App and pin the required check's expected source to that App.

The approve workflow ignores an edit unless its before and after bodies show
a change to the Approve box's checked state. A missing previous body is ignored
silently too. An unrelated edit never records approval or an untick. Each edit
decides for itself: its own after-state says approve or untick, credited to its
own sender. A job whose edit the fresh box no longer shows writes nothing,
because the newer edit's job decides. So a tick made while a writer's untick is
running is never credited to that writer.

After any refusal, an undo step makes the box and the status agree. It acts
only on the same trusted record, for the same head, while the box still shows
the refused edit. A refused tick is reset to unchecked, unless an approval
already stands behind the box, as when a re-run of a recorded approval is
refused. An unchecked box never sits beside an approval: a refused untick still
takes the approval away and drops the approval note. Taking an approval away
credits nobody, so it needs no trust. GitHub keeps one waiting job per
concurrency group, so an untick can be dropped for a newer edit. If that edit
is a refused tick, the ticked box and the standing approval still agree, and
the untick can be made again.

The approve workflow verifies the record before it writes any status, because
the comment is human-editable. In order: the fresh comment must be authored by
the trusted report bot (`github-actions[bot]` by default, the identity
`GITHUB_TOKEN` posts as); it keeps the existing hard-failure, waiting, marker
and box parsing, and the write-access check; it fetches the pull request and
refuses the author (nobody approves their own pull request, ADR 0010, no
allow-list); it requires the head SHA to equal the record's SHA marker; then it
finds the report run from `listCommitStatusesForRef` on the head, the newest
`BehaviorProof` status set by the report bot. It requires that status's
`target_url` to be a run URL for this repository, without falling back to an
older status, and requires `getWorkflowRun` to report that run as this
repository's own report workflow (`behaviorproof-report.yml` in
`.github/workflows/` by default), event `workflow_run`, on the default branch, completed and
successful. It then downloads that run's `behaviorproof-report` artifact,
recomputes the digest exactly as the gate does (SHA-256 of `report.json`, hex,
first twelve), and requires the artifact's `report.json` to have no hard
failure and not be waiting, and its `report.md` SHA and digest markers to match
the record's. Approve jobs share a concurrency group keyed on the pull request
number, with `cancel-in-progress: false`. Each download uses a directory keyed
on the approval run ID and attempt. A failed download is treated as a missing
artifact before any file is read. Immediately before writing, the job re-reads
the comment, requires the same trusted author, SHA and digest with no
hard-failure or waiting marker, and writes nothing unless that fresh box still
shows this edit's own state, which is the decision. It re-reads the head and
the newest trusted status, and writes only while the head still matches and
that status still points to the verified run. Immediately before annotating the
box, it re-reads the comment again. If its body changed since the decision read,
it skips the annotation so the queued run can decide from the latest edit.
The two trusted constants (the report bot login and the report workflow path) sit together at the top of the verify step, for a
consumer whose report runs under a different token or file name to change. A
report verification failure after the author and permission checks leaves one
plain refusal comment that says the approval was not recorded and why, except a head
that has moved on. A moved head is ignored silently because the next report
supersedes the record. A comment that is not from the trusted bot, or not a
record, is ignored silently too.
The job's permissions gain `actions: read` and nothing else. With an older
report action that sets no `target_url`, the run cannot be found and every
approval is refused (fails closed).

The waiting row is the only one whose state is neither success nor
failure: its state is `pending`. In blocking mode a hard failure still wins
(`failure`). Otherwise a waiting report (see "Test results on the record")
sets `pending` with that description, ignores any earlier approval, and
renders no approve box. So in blocking mode the first verdict that applies
wins: hard failure, waiting for test results, approved for this report, then
waiting for approval or nothing needs approval. A failed or timed-out result
on a scenario the pull request adds or changes is never the hard failure here:
it leaves that entry not pinned (see "Test results on the record"). Advisory
mode never shows the waiting row: its state stays success and its descriptions
are the three above. The need-a-look rule applies to the waiting row as it
does to every description except an approval, so the segment is appended:
`Waiting for test results for this commit · 1 needs a look` and
`Waiting for test results for this commit · 2 need a look`. The approve
workflow refuses a waiting record (below), so it writes no status while a
report waits.

The report action's gate decides the state. It is `pending` exactly
when the mode is blocking, `report.json` carries `"waiting": true`, and there
is no hard failure. While a report waits, the gate ignores any earlier
`Approved by @… report:<digest>` status, so its `approved` output is `false`
and the status is never green. The action gains one output, `waiting`, beside
`review-required` and `hard-failure`. It is `true` when the report waits, in
either mode, so a consumer's workflow can tell waiting from failing.

### Test results on the record (ADR 0007)

Test results come from the pull request's own CI run, so the record says so
where they are used. Each entry whose proof uses those results carries one
source sentence, exactly:

`Test results are from this pull request's own CI run.`

An entry with no readable results for the head commit says
`No test results for this commit yet` and counts as not proven yet, never as a
failure. Results that show a test did not run, or that have no row for it,
make the test not proof, and the existing hard-failure rules apply. When the
pull request changes the workflow that produced its own results, review is
required and the record says so. When results arrive, the record re-renders,
its digest changes, and any earlier approval reopens (ADR 0003).

The strings below were left open by the sources and are pinned here before
any code.

**The results file.** The named test workflow uploads one artifact,
which Actions stores as a zip, holding exactly one JSON file. This is the
contract a results adapter emits and `src/results.ts` reads:

```json
{
  "schemaVersion": 1,
  "commitSha": "<the 40-character head SHA the run tested>",
  "rows": [
    { "testId": "<captured test ID>", "outcome": "passed" },
    {
      "testId": "<captured test ID>",
      "outcome": "timed-out",
      "path": "features/payment.feature",
      "line": 12,
      "message": "waiting for PaymentCompleted",
      "durationMs": 5000
    }
  ]
}
```

| Field           | Rule                                                                       |
| --------------- | -------------------------------------------------------------------------- |
| `schemaVersion` | exactly `1`                                                                |
| `commitSha`     | 40 lowercase hex characters, and equal to the pull request's head SHA      |
| `rows`          | at most 100,000                                                            |
| `testId`        | 1 to 4,096 characters; the only thing a row joins on                       |
| `outcome`       | one of `passed`, `failed`, `timed-out`, `did-not-run`                      |
| `path`          | optional, 1 to 4,096 characters; provenance only                           |
| `line`          | optional, 1 to 10,000,000; provenance only                                 |
| `message`       | optional, 1 to 4,096 characters; quoted in the failure or timeout sentence |
| `steps`         | optional, 1 to 100 strict step parts; see the table below |
| `durationMs`    | optional, a whole number of milliseconds; shown only on a timeout          |

The following step-parts contract is pinned for item 5; implementation follows
in later pull requests. Each row may carry `steps`, with one part for each
Background and scenario step. Parts keep the row's test ID. Outcome collapse
stays unchanged, and the winning row supplies its parts.

```json
{
  "testId": "features/payment.feature::0123456789ab",
  "outcome": "passed",
  "steps": [
    { "line": 4, "keyword": "Given", "outcome": "passed" },
    { "line": 5, "keyword": "When", "outcome": "passed" },
    { "line": 6, "keyword": "Then", "outcome": "passed", "asserted": 3 }
  ]
}
```

| Field      | Rule                                                                  |
| ---------- | --------------------------------------------------------------------- |
| `steps`    | optional, 1 to 100 parts (the capture item cap), strict               |
| `line`     | 1 to 10,000,000; provenance only                                      |
| `keyword`  | `Given`, `When` or `Then`, after the And/But/`*` carry                |
| `outcome`  | `passed`, `failed`, `unbuilt` or `did-not-run`                        |
| `asserted` | optional, 0 to 1,000 distinct field names the run reported            |

`schemaVersion` stays `1`, as it did for `unbuilt`. A reader older than the
writer refuses the file as unreadable, which fails closed. The README says to
keep the CLI and the action on one version.

Every object is `.strict()`: any other field anywhere makes the file
unreadable. Rows are final, post-retry outcomes.

`src/results.ts` is pure. It makes no network call, writes no file, and runs
nothing. `bindResults` takes the head SHA, this repository, the configured
artifact name, the candidate attempts of the named workflow's runs (run ID
and URL, event, repository, head SHA, attempt, status, when the attempt
started, workflow path) and the chosen run's artifacts (ID, run ID, name,
declared size, created time, expired), and says which artifact to download.
`readResults` takes the same plus the downloaded bytes, repeats the binding,
and returns either readable results (run ID and URL, attempt, workflow path,
the SHA-256 of the artifact's bytes, the commit SHA and the rows) or no
results with one reason. It never throws. Unreadable results count as no
results, so every failure below can only make a pull request wait, never
pass. The checks run in this order, and the first that fails gives its
reason, exactly:

1. `no pull_request run of the test workflow`
2. `no pull_request run of the test workflow in this repository` (a fork's own
   Actions run is in the fork)
3. `no run of the test workflow for the head commit`
4. `no completed run of the test workflow for the head commit`
5. The latest completed attempt wins, by when it started. Its artifact is the
   newest one with the configured name, from that run, created at or after
   that attempt started and before any later attempt of the run started, so
   a re-run's results replace the earlier attempt's and never mix with them:
   `the run has no results artifact`, or
   `the results artifact is from another attempt of the run`
6. `the results artifact has expired`
7. `the results artifact declares N bytes, more than the 10,485,760-byte cap`
8. `the downloaded artifact has N bytes, more than the 10,485,760-byte cap`
9. `the artifact is not a readable zip archive`
10. `the archive holds N entries, not exactly one`
11. `the archive entry's path escapes the archive`
12. `the archive entry is a link`, or `the archive entry is not a regular file`
13. `the archive entry is not a .json file`
14. `the archive entry is encrypted or uses an unsupported compression method`
15. `the archive entry declares N bytes, more than the 10,485,760-byte cap`
16. `the archive entry's local and central headers disagree`
17. `the archive entry unpacks to more than the 10,485,760-byte cap`
18. `the archive entry declares N bytes but unpacks to M`
19. `the archive entry fails its CRC-32 check`
20. `the results are not valid UTF-8 JSON`
21. `the results fail the schema at <path>: <zod issue code>`, for example
    `the results fail the schema at rows.0: unrecognized_keys`, with
    `the top level` as the path for the outermost object
22. `the results are for another commit`

A reason never quotes the artifact's contents: only counts, sizes, schema
paths and zod issue codes. Unpacking happens in memory, with the inflated
size capped while inflating, so a zip bomb stops at the cap. Only stored and
deflated entries are read. The reader is about 150 lines on `node:zlib`, not
a package (CONVENTIONS keeps two runtime dependencies), and refuses anything
it does not need: a second entry, a path with `..`, a leading `/`, a drive
letter, a backslash or a NUL, a link or any non-regular file, encryption,
zip64, and headers or sizes that disagree.

**Joining results to captured tests.** A captured test that needs
results carries `needsResults: true` in the capture artifact. The field is
optional and adapter-owned: the adapter that captured the test sets it, config
never does, and when it is absent the test does not need results. `true` is
its only value. `schemaVersion` stays `1`, so artifacts without the field still
parse, and any other unknown field still fails. The Playwright adapter never
sets it. Before Cucumber capture no shipping adapter did, so only synthetic captures
carried it. The Cucumber adapter sets it on every scenario it captures.

`joinResults` in `src/results.ts` takes the head ref's captured tests and
either readable results or none. It gives one joined result per captured test
ID, in capture order, plus the unmatched rows:

- A row joins a captured test only when the two test IDs are equal. A row's
  `path` and `line` are provenance kept beside the outcome, never identity, so
  the same test ID on another line joins, and another test ID on the same line
  does not.
- Several rows for one test ID collapse to one outcome: the first present in
  the fixed order `timed-out`, `failed`, `passed`, `did-not-run` wins. Rows are
  final, post-retry outcomes, so the collapse runs across shards, projects and
  examples, and retrying is the producer's job. The provenance, message and
  duration come from the first row with the winning outcome, in the order the
  results list them.
- With readable results, a test that needs results and has no row is
  `did-not-run`. With no results it is `no-results`: not proven yet, never did
  not run.
- A row for a test that does not need results, which today means every browser
  test, is joined and kept for `report.json`, marked as not read by policy. It
  is not unmatched.
- A row whose test ID matches no captured test is ignored and listed as
  unmatched, in the order the results list it. Results never add a test or a
  behaviour.

Policy and the `report.json` results block read the join.

**Not proven yet.** For a test that needs results, `proofVerifies`
gives one of three answers instead of yes or no: proof, not proof, or not
proven yet. The static rule still comes first. A test that does not run, does
not act on the product, or asserts nothing is not proof whatever its results
say, so results can take proof away but never add it. Otherwise the test's
joined outcome decides: `passed` is proof; `failed`, `timed-out` and
`did-not-run` are not proof; `no-results` is not proven yet. A test that does
not need results answers by the static rule alone, as before, and a row for it
changes nothing. When several tests stand behind one behaviour, it is proof if
any test is proof, otherwise not proven yet if any test is, otherwise not
proof.

- Not proof goes through the existing rules. On an accepted entry the pull
  request does not touch, it is
  `Accepted catalogue behaviour <key> no longer has complete E2E proof.`
  On a scenario the pull request adds or changes, which is an entry or
  behaviour with an added, modified or renamed test among its tests, results
  that take proof away leave the entry not pinned and add no hard failure.
  That holds whether the pull request declares the scenario or already lists
  it in its catalogue.
  Results take proof away when a test would be proof by the static rule but
  its outcome is `failed`, `timed-out` or `did-not-run`. Not proof by the
  static rule keeps every existing hard failure.
- Not proven yet is never a failure, never partial proof and never a gap. A
  behaviour that is only not proven yet has the mapping `not-proven-yet` in
  `report.json`. It adds no hard-failure reason and no gap, and a declared
  behaviour that is only not proven yet does not lack complete E2E proof.
  The proposed catalogue keeps an accepted entry that is only not proven yet,
  so accepting a report written before results arrived never drops it. A new
  behaviour that is only not proven yet joins the catalogue once its results
  pass.
- `compare` reads no results, so there a test that needs results is not
  proven yet and counts as unproven, never as a failure. The spec comparison
  treats it the same way.

Each change record whose head test needs results carries its joined outcome
as `results` in `report.json`, `no-results` included. A new or changed entry
whose outcome is `no-results` says so after its other badges, as
` · No test results for this commit yet`: on a new behaviour's provenance
line, and on an intent change's title line.

**Results that exist.** Once results for the head commit are
readable, each outcome renders with the strings above and nothing new:

- A new or changed entry whose head test needs results carries the source
  sentence in the place of the no-results badge, after its other badges, as
  ` · Test results are from this pull request's own CI run.`: on a new
  behaviour's provenance line, and on an intent change's title line. It
  carries it whatever the outcome, did not run with no row included, because
  that outcome comes from the same run. It appears once per entry, and never
  on an entry whose test does not need results.
- Each timeout and failure sentence below is one entry in `gaps`, with
  `"source": "results"` and `"severity": "high"`, after the gaps for tests
  that do not run, in the head ref's test order. There is one per test that
  needs results whose collapsed outcome is timed out or failed, whether or not
  the pull request touches it. `report.json` keeps the whole sentence; the gap
  list escapes and cuts it like any other gap.
- Segment 10 counts a new or changed entry once when its test does not run
  by the static rule, when its results show it did not run, or both.
- A behaviour whose assessed mapping is complete and whose test results took
  its proof away carries `"resultsTookProof": true` in `report.json`, absent
  otherwise. Its mapping is `partial`, as for any behaviour without complete
  proof. The proposed catalogue keeps such a behaviour when it is an accepted
  entry:
  results describe one run and catalogue identity is code-owned (ADR 0004),
  so a red run never drops an accepted entry. The entry still shows as not
  pinned, with its gap and the sentence, and is never proof. A static-check
  failure behaves as before: the entry is left out, and the existing rules
  decide whether it hard-fails.

**The results input.** The `report` command takes one optional input,
`--results <file>`: a JSON file the trusted workflow writes, never the pull
request. Without it, results are not configured, nothing waits, and
`report.json`, the record, the exit code and the status are what they were. It
names the configured workflow and artifact, and says what to read in one of two
forms, with paths relative to the input file:

```json
{
  "workflow": "Tests",
  "artifact": "test-results",
  "repository": "acme/app",
  "runs": [],
  "artifacts": [],
  "archive": "test-results.zip"
}
```

```json
{ "workflow": "Tests", "artifact": "test-results", "file": "results.json" }
```

The first carries what the action's lookup hands over: the candidate
attempts and their runs' artifacts with the configured name, in the shapes
`bindResults` takes, and the downloaded archive when there is one. A third
form, `{ "workflow", "artifact", "reason" }`, carries a reason the lookup
itself gave (below), and means no results with that reason. Without an archive, the binding
must refuse; a binding that picks an artifact with no archive to read stops
the command. The second reads a results file directly, for synthetic proof. It
still has to be valid UTF-8 JSON that passes the schema and names the head
commit (reasons 20 to 22), and a file over the 10,485,760-byte cap stops the
command. `--head-sha` is required with `--results`. The input is trusted, so a
malformed one stops the command. The artifact and the results file are not,
so anything wrong with their contents is no results.

**The results lookup.** The four calls for results and coverage live once, in
`src/run-artifact.ts` (`lookupRunArtifact`). Both steps import it from
committed `dist/`, each with its own binder and reasons. The results step runs only
when both inputs are set. The lookup asks GitHub for metadata, then for one
artifact's bytes, in this order:

1. The workflow runs for the head commit, one page of 100
   (`GET /repos/{repo}/actions/runs?head_sha=<head>`), keeping those whose
   workflow name equals `test-workflow`.
2. Each kept run's attempts: the latest from the run itself, each earlier one
   from `GET .../runs/{id}/attempts/{n}`.
3. Each kept run's artifacts named `results-artifact`, one page of 100
   (`GET .../runs/{id}/artifacts?name=<artifact>`).
4. `bindResults` on that metadata, imported from the action's committed
   `dist/`. Only when it binds an artifact, after the declared-size check, is
   that one artifact downloaded as a zip into a scratch directory.

Binding, caps on the input, unpacking and validation stay in
`src/results.ts`. The lookup never deletes an artifact and never downloads
any artifact but the bound one. Past a page or an attempt cap it reads
nothing further and hands over a reason instead, so the report gets no
results and fails closed (it waits). Its reasons, exactly:

- `the head commit has more than 100 workflow runs`
- `the test workflow has more than 100 attempts for the head commit`
- `a run of the test workflow has more than 100 results artifacts`
- `the lookup could not read the test workflow's runs or artifacts`, when a
  metadata call fails
- `the results artifact could not be downloaded`, when the download fails

The sentences live once, in `src/results.ts` as `LOOKUP_REASONS`; the action
step passes them to the lookup, and the report command's input schema accepts
no other reason.
A reason never quotes an API error. Within the caps the lookup hands over at
most 100 attempts and 10,000 artifacts (100 runs of one page each), and the
input schema allows 1,000 runs and 10,000 artifacts, so a lookup within its
caps never fails the input. Because the lookup asks only for the head commit's runs in this repository,
the binding never gives `no pull_request run of the test workflow in this
repository` or `no run of the test workflow for the head commit` for a live
lookup; with no matching run it gives `no pull_request run of the test
workflow`. The module still checks both. Each run looks up the results
for the head commit itself, so capture-first and tests-first reach the same
final record.

**The `results` block.** `report.json` gains an optional `results`
object, after `hardFailureReasons` and `waiting` and before `summary`. It is
absent without `--results`, so a report with the inputs unset is byte for
byte what it was. Unlike the `code` and `specChanges` blocks, which are
copied after every gate decision, it is built from the join before any gate
decision, because results are a gate input. When results are read:

```json
{
  "readable": true,
  "runId": 77,
  "runUrl": "https://github.com/acme/app/actions/runs/77",
  "attempt": 1,
  "workflowPath": ".github/workflows/tests.yml",
  "workflowChanged": false,
  "artifactSha256": "<64 hex characters>",
  "commitSha": "<the head SHA>",
  "joined": [
    {
      "testId": "<captured test ID>",
      "outcome": "passed",
      "readByPolicy": true
    }
  ],
  "unmatched": []
}
```

`joined` is the join above in capture order, with each entry's provenance,
message and duration when present, and `unmatched` the rows that match no
captured test. A results file read directly, for synthetic proof, read no run
or artifact, so its block has no `runId`, `runUrl`, `attempt`,
`workflowPath`, `workflowChanged` or `artifactSha256`. When results are
configured but none are readable, the block is exactly
`{ "readable": false, "reason": "<reason>" }`, and the record shows only
`No test results for this commit yet`.

The action's digest is taken over `report.json`, so it covers the results the
report read. When results arrive or change, the digest changes and an
earlier approval no longer matches (ADR 0003); no approval logic changes.

Not proven yet stays inside `summary.missing`, and the block has no count of
its own. With readable results nothing is not proven yet, because a test that
needs results and has no row did not run. Without them, every behaviour that
is only not proven yet already says so as `"mapping": "not-proven-yet"`.

**While a report waits.** The report's waiting flag is true only when results
are configured, there are no readable results for the head commit, the pull
request adds or changes a test that needs results, and nothing hard-fails. It
is `"waiting": true` in `report.json`, and absent otherwise, so a report that
does not wait is byte for byte what it was. A test change that needs results
is an added, modified or renamed test whose head test needs results.
While it is true, in either mode, the record carries one more hidden marker,
exactly:

`<!-- behaviorproof-waiting -->`

It renders beside the other hidden markers, in the place the hard-failure
marker takes. The two never appear together, because a hard failure ends the
wait. Pagination repeats it on every page, as it does the hard-failure
marker. The approve workflow refuses a comment that carries it, the same way
it refuses `<!-- behaviorproof-hard-failure -->`, so nobody can approve proof
that has not arrived. Once the approve workflow matches it, it is a frozen
string (CONVENTIONS). A waiting record is never the one-line record, because
it has a test change.

The folded details of a waiting record name what it is waiting for, in the
line straight after the changed-entries line, exactly (with the two trusted
inputs as code):

```
- **Test results:** waiting for the `<artifact>` artifact from the `<workflow>` workflow.
```

The named workflow must run on every pull request that can add or change a
scenario. Path filters or a disabled workflow leave a waiting pull request
pending.

**When a pull request changes its own test workflow.** When results are
read from a run whose `workflow_run.path` is one of the pull request's changed
files, review is required and the record says so, exactly:

`This pull request changes the workflow that produced its own test results.`

The changed files are the full name-status diff between the exact refs, never
`codeChanges`, which the head config's ignore list filters. The sentence
renders once, as a quoted line of its own, straight after the caution and
before the unread note:
`> This pull request changes the workflow that produced its own test results.`

It renders whatever the outcomes are: when every result passed, when some
failed, and when there is a hard failure. A record that requires review is
never the one-line record, so the sentence always has a place.

How the report tells: the workflow review rule applies only when results were read from a
run, so the `results` block has a `workflowPath`. No results, or a results
file read directly, never trigger it. The report command asks Git about that
one path between the same exact refs capture reads, with the same three-dot
range, and nothing else:

```
git diff --name-status --no-renames -z <base>...<head> -- :(literal)<workflowPath>
```

So any change status counts, and both sides of a rename. The head config's
ignore list never applies. The path is read literally, never as a glob, and
policy then compares each path Git names with `workflowPath` exactly: another
workflow, a prefix of it, or the same path in another case does not trigger
the workflow review rule. One path's listing needs no cap of its own.

The report command takes the exact refs as `--repository <bare repository>`,
`--base <ref>` and `--head <ref>`, and the report action as three optional
inputs, `repository-path`, `base-ref` and `head-ref`, which the trusted report
workflow sets exactly as it sets capture's. With results read from a run and
no refs, the command stops (exit 2), so no status is set and the pull request
stays blocked, exactly:

`Results read from a run need --repository, --base and --head to tell whether the pull request changes that run's workflow.`

When Git fails, it stops the same way, exactly:

`Git could not tell whether the pull request changes the workflow that produced its test results.`

Then `reviewRequired` is true. In blocking mode, with no hard failure, the
tail is `blocking: waiting for approval` and the approve box renders, so
passed results are never green without an approval for the exact commit and
digest. Advisory mode keeps its tail. A hard failure still wins. The commit
status description follows `reviewRequired` as it always has. The `results`
block records it as `workflowChanged`, straight after `workflowPath`.

**Timeout and failure sentences.** For each test that needs results whose
collapsed outcome is timed out or failed, one sentence says why it is not
proof. It is a gap reason, never a hard-failure reason: it joins `gaps` and
renders where gap reasons go, in the folded details' gap list beside
`Test "<title>" (<path>) does not run — it is marked test.skip — so it proves nothing.`,
and never in the caution. A failed or timed-out result on a scenario the pull
request adds or changes leaves that entry not pinned, as ADR 0007 states, and
adds no hard failure: the pull request's own CI is already red.
On an accepted entry, the existing rules alone decide whether it hard-fails: a
behaviour left with no passing proof fails with the existing
`Accepted catalogue behaviour <key> no longer has complete E2E proof.` reason,
which covers a timeout on any accepted entry once results exist (ADR 0007).
The sentence names the captured test the way other reasons do, then says
what the results say. The duration appears only on a timeout, in seconds to
one decimal place (`5.0s`). The row's optional short message follows it, in
quotes because they are the pull request's own words, escaped and cut like
other display text. When several rows collapse, the message and duration come
from the first row with the winning outcome, in the order the results list
them. Exactly:

| Outcome   | Duration    | Message | Sentence                                                           |
| --------- | ----------- | ------- | ------------------------------------------------------------------ |
| timed out | yes         | yes     | `Test "<title>" (<path>) timed out after <duration>: "<message>".` |
| timed out | yes         | no      | `Test "<title>" (<path>) timed out after <duration>.`              |
| timed out | no          | yes     | `Test "<title>" (<path>) timed out: "<message>".`                  |
| timed out | no          | no      | `Test "<title>" (<path>) timed out.`                               |
| failed    | never shown | yes     | `Test "<title>" (<path>) failed: "<message>".`                     |
| failed    | never shown | no      | `Test "<title>" (<path>) failed.`                                  |

For example, a timeout with a message reads
`Test "Pays by card" (features/payment.feature) timed out after 5.0s: "waiting for PaymentCompleted".`

Did not run gets no sentence of its own. It renders through the wording
that already exists: the existing hard-failure reasons, a new scenario left
not pinned, and segment 10.

### Coverage on the record (ADR 0011)

Coverage is opt-in through both `coverage-workflow` and `coverage-artifact`.
The package ships a browser recorder, imported `from "behaviorproof/playwright"`
(`src/playwright.ts`), and the `coverage` command builds the evidence file
from its recording (`src/recording.ts`, `src/recording-lines.ts`,
`src/source-map.ts`); ADR 0023. It leaves out a dev server's own scripts
only when `src/recording-tools.ts` proves them against the installed tools
(ADR 0024). Both run in the consumer's own test run,
never in the trusted workflow. The trusted reader reads only data from the
pull request's own CI run, or, for a local record, from an evidence file or
recording folder that `report --coverage` names; that record says the
coverage is from a local recording, not a CI run. It writes `coverage.json` beside `report.json`,
with its own SHA-256, run provenance, completeness, filtered row count and
per-path outcomes. None enters `report.json`, the approval digest or a gate.

The reader filters rows against captured head test IDs, excluding `file:`
support IDs, then caps the kept rows at 20,000 in file order. Filtered-out
rows cannot name a test. Their lines are unavailable unless a kept test also
ran them; they never support unrun or setup-only claims. One bounded Git
diff gives the head-side changed lines. A failed or oversized diff keeps the
reach map on every path.

| Outcome                                              | When                                                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Run by tests                                         | A kept test holds the changed line.                                                                            |
| Run only in setup                                    | The recording is complete, shared setup holds the line, and no kept or filtered-out test holds it.             |
| Observed in setup; per-test execution is unavailable | The recording is incomplete and shared setup holds the line, with no kept or filtered-out test holding it.     |
| No test runs it                                      | The recording is complete, the path is recorded, the line is executable, and no test or shared setup holds it. |
| Unavailable                                          | Everything else, including comments and unclassified lines.                                                    |

Entries under `### 🛠️ Code changed under these behaviours — N` follow the
head catalogue's order, as `placeReach` in `src/reach.ts` does. `N` counts
shown behaviour entries. Only accepted head behaviours whose
tests did not change appear here. Each entry leads with its accepted wording.
Its next line is `1 test runs the lines you changed: <ranges>`, or
`2 tests run the lines you changed: <ranges>`. Its `<sub>` line names only
those tests, using the existing ` and N more` suffix.

A path with any unavailable or setup line, or a pure deletion, keeps its
reach links: `No named test run is recorded for these changes, so the link
comes from BehaviorProof's settings: <items>`. Each item is a changed range
with no named test (run only in setup, observed in setup, or unavailable), as
`path:a-b`. It is the whole path when coverage records no outcome for it, or
for a deletion. The line never says a whole file had no run when a named
test ran some of its changed lines. This replaces
`The product moved and the test did not:` when there is no coverage line,
and is a second line when there is one. A path whose every changed line is
run by tests or unrun contributes no reach link. A behaviour whose tests ran
none of those lines drops out.

After the behaviour entries, these lines appear in this order when they have
items:

- `- "<title>" (` followed by `<spec>:<line>` in code formatting and `) runs the lines you changed but backs no accepted behaviour: <ranges>`; one line per test.
- `- No test runs these changed lines: <ranges>`
- `- Run only in setup, so no test is named: <ranges>`
- `- Observed in setup; per-test execution is unavailable: <ranges>`
- `- No line coverage for: <items>`
- The unmapped-files line. Without a reach map, a file outside the setup
  group that a named test runs reads `- Coverage names a test that runs
  changed lines in this file. No links between app code and behaviours are
  configured, so BehaviorProof can't tell which other behaviours it
  reaches:`, then the grouped files. Only the setup group gets the setup
  sentence and its link, once. With a reach map, a file the map leaves out
  reads `- BehaviorProof's settings link no accepted behaviour to this
  file: <paths>`, with `, though coverage names a test that runs changed
  lines in it` before the colon when a named test runs any of its changed
  lines. A saved
  report without `code.reachUnknown` keeps the archived
  `- N files reach no known behaviour: <paths>` line.

Ranges use `path:a-b`, or `path:a` for a single line, in code formatting.
An unavailable item names the whole path when it has no coverage outcome,
or for a deletion only; otherwise it names the unavailable ranges. Lists
show at most `FILE_LIMIT` (10) items, then `…and N more in ` followed by
`coverage.json` in code formatting. Extra tests use `- …and N more tests in `
followed by `coverage.json` in code formatting and a full stop. Segment 9 is
unchanged. After a blank line, this sentence appears once:

Coverage is advisory and from this pull request's own CI run. Running a line is not checking it.

Under **Behaviour intent changes**, the code lines are
`  - This test runs the lines you changed: <ranges>` and
`  - No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: <items>`,
with the items above. With neither, no code line
appears. A refused or missing file keeps the existing record text, plus the details line.

The details block adds one line after the waiting line:

- Read: `- **Coverage evidence:** the ` followed by `<artifact>` in code formatting, `artifact from the`, `<workflow>` in code formatting, and `workflow, [run <id>, attempt <n>](<url>), SHA-256` with the first 12 hash characters in code formatting. End with `. The recording is complete.`
- Incomplete: end instead with `. The recording is incomplete, so no line is called unrun or run only in setup.`
- Local file form: say `file` instead of `artifact` and omit the run link.
- Not read: `- **Coverage evidence:** not read: <reason>. Every changed path keeps the reach map.`

With `complete: false`, the record never prints the unrun or setup-only lines.
Run-by-test claims still stand. A one-line record still wins when there is no
coverage outcome, so it has no details block.

The first trust check that fails supplies the refusal reason:

1. Binding reuses `bindResults` unchanged. Its translated reasons are `no pull_request run of the coverage workflow`, `no pull_request run of the coverage workflow in this repository`, `no run of the coverage workflow for the head commit`, `no completed run of the coverage workflow for the head commit`, `the run has no coverage artifact`, `the coverage artifact is from another attempt of the run`, `the coverage artifact has expired`, and `the coverage artifact declares N bytes, more than the 10,485,760-byte cap`.
2. Download and zip checks reuse the results reader's reasons, including the byte cap, single regular JSON entry, headers, size and CRC checks. No artifact is deleted.
3. File checks say `the coverage is not valid UTF-8 JSON`, `the coverage fails the schema at <path>: <code>`, or `the coverage is for another commit`.
4. Ordering says `the coverage <list> must be sorted and unique`, or `the coverage <list>.<index> line ranges must be sorted and merged`. Lists are executions, tests, omitted, recorded, shared or a test's files.
5. Completeness says `the coverage is complete but has no executions`, `the coverage is complete but has an unreported execution`, or `the coverage is complete but has omissions`.

The coverage step runs the same `lookupRunArtifact` from `src/run-artifact.ts`,
with `bindCoverage` and `COVERAGE_LOOKUP_REASONS`.

Lookup limits say `the head commit has more than 100 workflow runs`,
`the coverage workflow has more than 100 attempts for the head commit`, or
`a run of the coverage workflow has more than 100 coverage artifacts`.
Lookup failures say `the lookup could not read the coverage workflow's runs or artifacts`
or `the coverage artifact could not be downloaded`. Local failures say
`the coverage file could not be read` or
`the coverage file is larger than the 10,485,760-byte cap`.
Missing refs say `the report has no exact refs for the changed lines`; a failed diff
says `Git could not give the changed lines`.

### The claim check

ADR 0021 fixes this planned design. The check is opt-in and off by default,
using the existing behaviour assessment switch. With it off, every record
stays byte-identical to today. No second switch is added.
While it is off, no claim request is made, no PR text or diff leaves the
runner, and no `assessment.json` is written.

A strict zod schema checks each finding: `question` is `claim` or `change`;
`answer` is `yes`, `no` or `not sure`; `confidence` is an integer from 0 to
100; `reasons` holds 1 to 300 characters; `citations` holds 1 to 5
`{ path, line }` locations. Only `claim` requires and permits a `quote`.
An invalid shape makes the whole response unreadable.

Every citation must resolve to a regular file blob in the head tree.
Relative paths cannot contain `..`, a leading slash or a backslash.
Links and submodules do not resolve. Lines must be positive integers within
the blob's line count. One unresolved citation drops the whole finding.
A claim quote must occur in the PR body after whitespace is collapsed.
A removal cites the nearest surviving line of that file or is dropped.
Drops are counted and never shown as findings. Exact duplicates merge;
findings sort by question, answer (`no`, `not sure`, `yes`) and first
citation. At most 50 survive; the rest count as dropped.

Only `cli.ts` runs the bare-repository reads:
`git diff --no-ext-diff --no-textconv --no-color <base> <head>` and
`git cat-file --batch` without `--filters`. Nothing is checked out or run
from the PR. No hook, driver or filter runs. The request marks the PR body
and diff as untrusted data and ignores their instructions.

`model-call` owns raw HTTP; `claim-request` owns the request;
`claim-check` validates findings; `report-assessment` renders them.
The provider is OpenAI by default or Anthropic by choice. Keys come only
from environment variables or the existing gitignored local file, never
arguments, logs or the record. Errors redact key values before output.

The report action passes `assessment-provider` as `BEHAVIORPROOF_PROVIDER`
and the two key inputs as `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`, only
through the report step's environment. The report command carries neither
provider nor key. With `agent: required`, the shell checks only the chosen
provider's key and exits 2 naming its input when empty. An empty provider or
model input leaves the CLI to choose its default. The upload includes the
whole report folder; approval reads only `report.json` and `report.md`, so
`assessment.json` does not affect approval.

`assessment.json` sits beside `report.json`. Every state carries
`label: "Assessment, not proof"`, set by code; the model cannot set it.
The file holds no status field. Its states are `done` with
provider, model, findings and dropped count; `unavailable` with provider,
model and reason; or `not run` with reason. HTTP errors, refusals, unreadable
output and timeouts give `unavailable`. Missing exact refs, a cut or empty
PR body, or an oversized diff give `not run`. Neither changes the exit code.
Nothing enters `report.json`, the approval digest, status, `reviewRequired`,
summary line or proposed catalogue.

The Assessment section follows every proof section and precedes folded
details. It names the AI and labels assessments "Assessment, not proof".
Assessments never set a status. A one-line record keeps its exact strings;
its findings live only in `assessment.json`. The per-entry assessment is
separate and remains planned.

## The Cucumber adapter

Cucumber capture and keys are built: capture reads `.feature` files, policy
resolves their keys and wording, and "What the Cucumber capture decided" below
records the choices the design left to it. The results adapter ships; edge
tags are still planned. The rest is the
design that later adapter work builds, written down before any adapter
code. Where it names behaviour, the change that lands that behaviour also lands its code, its tests
and any glossary change. The rules for test results are in "Test results on
the record" above, and this section adds what is specific to Cucumber. It
amends four existing rules, each in the change that builds it: the
**Production code** rule (with `cucumber: true`, a `.feature` file is a
candidate test file), the
static rule in `proofVerifies` (an edge tag), the results file's outcomes and
collapse order (`unbuilt`), and the heading rule for an added test that
is unbuilt.

The Cucumber adapter is the second adapter. A Cucumber scenario proves a
backend behaviour: an emitted event or an API response. It has two inputs
(ADR 0007). Capture reads the `.feature` file statically, as it reads
Playwright source. The consumer's own CI runs the suite and emits a results
file for the commit. BehaviorProof never runs the suite, and never reads
step definitions, which are usually in another language. A scenario joins
the existing catalogue on its key, under the same approval (ADR 0009). The
record does not change shape for it.

### Reading a `.feature` file

When the head config sets `cucumber: true`, capture finds every file whose
name ends in `.feature`, through the same Git listing, read bound and caps as
other candidate test files ("The read bound", "The capture caps", "What
capture cannot read whole"). It reads the file as text and runs nothing. A
`.feature` file then becomes a candidate test file, so a changed one is never
production code. Without that setting, a changed `.feature` file stays
production code. Treating a `.feature` file as a test file changes this rule
and the glossary's **Production code** entry, and Cucumber capture changes both
together.

The reader is written here, on `node:` built-ins, not a package, because
CONVENTIONS keeps two runtime dependencies. It reads English keywords only,
with Gherkin's English synonyms: `Example:` for `Scenario:` and
`Scenario Template:` for `Scenario Outline:`.
A file with a `# language:` header other than `en` is listed as unparsed,
with a reason, and none of its scenarios is captured.

Each scenario becomes one test fact:

| Field          | Value                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------- |
| `id`           | the Playwright form, `<path>::<12 hex>`: SHA-256 of the path, the suite and the title         |
| `suite`        | the Feature's name, then the Rule's name when the scenario sits in a Rule                     |
| `title`        | the scenario's name, as written                                                               |
| `line`         | the line of the `Scenario:` or `Scenario Outline:` keyword; provenance only                   |
| `steps`        | each step with its keyword, Background steps first (the Feature's, then the Rule's)           |
| `interactions` | the When steps                                                                                |
| `assertions`   | the Then steps                                                                                |
| `needsResults` | `true`, on every scenario the adapter captures                                                |
| `sourceHash`   | SHA-256 of the scenario's text with its Background steps, so a changed Background changes it  |
| `skipped`      | never set: tags and runner configuration decide whether a scenario runs, and only results say |

The static rule then reads a scenario as it reads a browser test. A scenario
with no When step does not act on the product, one with no Then step asserts
nothing, and one with no edge tag (below) cannot say where its Then is
observed, so none of them is proof whatever its results say. A Then step's
text does not show what its step definition checks, so a scenario is proof
only when its results show it passed (ADR 0007, "Not proven yet"). The
capture work decides the remaining fields (`expectations`,
`semanticLocators`, `orientation`, `readability`, `source`) and how
`docs/PRINCIPLES.md` grades a scenario.

- **Test ID.** It hashes the path, the suite and the title, as the glossary's
  **Test ID** entry and ADR 0007 say, not the path and title alone. So two
  scenarios with one name in two Rules have two IDs. Renaming the Feature
  changes every scenario's ID, as renaming a `describe` block does. The
  results adapter computes the same ID for each row, so a row joins its
  scenario by test ID only.
- **Scenario Outline.** An outline is one test, titled with its name as
  written, with any `<placeholder>` left in. Every Examples row reports under
  that one test ID, and the join's collapse turns the rows into one outcome,
  as it does across shards and projects. Inserting a row never changes an ID.
- **Unparsed scenarios.** A scenario with no name is listed as unparsed with
  a reason. So is every scenario that shares its suite and title with
  another in the same file, the first one included: their IDs collide, and
  one scenario's rows would decide the other's outcome.

### Reading a Python `unittest` file

Async unittest bodies count as running only with a resolved IsolatedAsyncioTestCase base. Unknown imported ancestry cannot prove them.

The head config's `"unittest": true` opts both refs into Python capture.
It is off by default. Capture reads `test*.py` and `*_test.py` inside an
E2E directory. Other Python files there count as E2E support files.
It reads committed text and never imports or runs Python.

`src/unittest.ts` owns the adapter. `src/unittest-phrases.ts` reads calls and
phrases their facts. `src/unittest-blocks.ts` indexes blocks, class bases and
method ownership. `src/unittest-scan.ts` scans logical lines,
indentation, strings, comments, brackets and line continuations. It is a small
reader, not a full Python parser. A syntax form it cannot follow is listed as
unread with its line and reason. Tabs in indentation are unread too.

Each method whose name starts with `test` in a class with a dotted or plain
base name ending in `TestCase` becomes one existing `TestFact`. Local bases resolve transitively. Inherited methods
become tests of each subclass too, with that subclass in their ID. Local
helper lookup follows Python's base order. Plain mixins supply methods to their
`TestCase` subclasses without unread entries. Other plain classes and known
non-callable attributes are ignored. Imported bases that cannot resolve to
`TestCase` in the file leave their test methods unread, with a reason.
An imported base ending in `TestCase` allows its class's own methods to be
read, but leaves an unread note for inherited tests. Only `TestCase`,
`unittest.TestCase`, `IsolatedAsyncioTestCase` and
`unittest.IsolatedAsyncioTestCase` need no such note. One-line class bodies count too. Async methods without a resolved
IsolatedAsyncioTestCase base are captured as skipped. CR, CRLF and LF lines are read.
Block ownership, class bases and methods are indexed once per file.
The first docstring line, without trailing sentence punctuation, is
the title, or the method name without `test_`, in words. The suite is the class
name in words without a trailing `Test` or `Tests`. When removing those parts
leaves no words, the suite keeps the raw class name. Actions with no spoken
words keep a code span and their raw method name, so required artifact text
never becomes empty. Identity uses the raw class
and method names with `stableTestId`. A docstring-only edit keeps its ID and
body hash and becomes a retitle. The source keeps the docstring.

A context manager supplies setup when an attribute of its bound name supplies
the driver. The binding can have any name. An unrelated temporary directory
supplies no setup. Setup names its arguments and settings keys, with short
code spans when the values cannot be phrased. Driver expression statements
supply steps.
`app`, `self.app`, a dotted `.app`, and names assigned from them are drivers.
Assigned calls are reads. `self.assert*`, mock `assert_*` calls and a
TestCase passed into a helper supply matcher names and English expectations. Driver `wait_for_*` expression
statements supply outcomes only with a non-numeric first positional target.
Waits used as values keep their code spans and only their assertions count.
Other waits supply steps, with their keywords in a short code span. A saved
read keeps its phrase only when every intervening statement is an assertion.
Waits, actions, calls, assignments and loops end that phrase. Two assertion
sides never substitute into the same read phrase.
Inside `assertRaises`, `assertRaisesRegex`, `assertLogs` and `assertWarns`
contexts, bodies supply steps but no outcomes. The context supplies the
assertion. The `assertRaises` call form follows its callable with the same
rule. `self.fail` means "never reaches the failure", including in a guard.
Short containers and enum members use code spans. Lengths name the number of
items. Unbound names and complex assertion sides each keep their own bounded code span. String literals keep their text,
and adjacent literals join. Setup dictionaries show keys and short literal values.
Whitespace-only strings use words for one or two spaces. Other significant
whitespace uses quoted escapes in code spans, including inside containers,
so Markdown cannot collapse the value into a different assertion.
Passing a TestCase, an asserting bound method or an asserting lambda to an unread call,
or raising `AssertionError`, leaves the outcome unread. It supplies no proof
and never reads as a test that asserts nothing.
An ordinary TestCase attribute supplies no such evidence. Bound methods count
only when they name `assert*` or `fail`, or the same-file class chain resolves
the method and its body asserts. A method that does no checks stays ordinary.
`src/unittest-helpers.ts` resolves helpers and records local imported names.
A call through a local `from` or `import` binding, including a name passed as
a callback, leaves an unread outcome when the test has no readable assertion.
Relative imports count as local. Other dotted modules are resolved from the
test's directory up to the repository root, accepting a module's `.py` file or
a package's `__init__.py`. One lazy Python path listing per ref supplies these checks;
imports never spawn a Git process per module. Capture reads neither the imported
module's body nor the working tree. Third-party imports without a matching local
path supply no evidence of an assertion. Imported page objects assigned to
`self` attributes in setup also leave method-call outcomes unread. Lambda
bodies and keyword callbacks are inspected for unread checks without counting
their assertions as proof.
Module functions and same-class methods are followed in the
same file, through four helper levels, including class-qualified calls, saved
methods and calls whose results are used. One-line contexts retain their steps.
Nested functions are followed when called or passed to another call. Cycles
stop. Steps name their helper. Helper arguments supply display wording from positional values, keywords and defaults.
`src/unittest-bindings.ts` keeps condition decisions apart from that wording.
Only a helper parameter supplied by a literal argument can decide a name.
Calls with spreads and signatures with variadic parameters cannot decide names.
Any write or possible mutation in the helper, including nested functions, rules
out that parameter. Plain locals never decide conditions, and a nested helper
never inherits its caller's parameter decisions. `src/unittest-conditions.ts`
reads literal conditions, `and`, `or`, `not`, equality and singleton identity. A true branch is certain; a false branch contributes no facts. Other
conditions mark actions and outcomes with "may", including followed helpers.
A conditional negative says "may check that" before its unchanged assertion.
Possible assignments cannot make later conditions certain. Local dictionary
assignments on a certain path join scenario settings and environment setup.
Deleting keys or calling `pop`, `update`, `clear` or `setdefault` invalidates
the dictionary's keys; setup then names the local in a code span.
Loop bodies stay on the main path, as in Playwright. Literal tuples and lists
expand once per item; empty literal containers contribute no body. Other loop
variables stay code spans. A loop inside a possible branch stays possible.
A loop with a possible `continue` or `break` does not expand literal items;
its later body says "may". A loop that can return also makes its following
path possible.
`src/unittest-flow.ts` removes dead statements after returns and skips. An
undecided guard may omit only an assertion that repeats its own condition.
Only a guard ending in a skip, or otherwise only repeating its own condition,
leaves the following path as the main path. Other return guards make that
path possible. Match arms stay possible. Lambda bodies supply no facts;
calls around a lambda still supply their steps and outcomes. Conditional
setup says "may". Python new-behaviour and Was/Now statement lines have an
800-character cap. Other adapters keep 400 characters.
`src/unittest-inspect.ts` caches completed helper inspections by helper, bindings,
class and active helper chain. Each test has a fixed budget of 65,536
characters in its scanned tokens, counting cached expansions too. A test
past that budget is unread with reason "helper expansion exceeds the read bound";
other tests remain captured. A shared per-file budget also charges helper
and loop bodies by token characters plus token count, weighted by the
signature's parameter count plus one. Cached helper uses count too. It stops
after 1,048,576 units, leaving earlier facts and one unread entry for the
remaining tests. Local binding lookup indexes name mentions
once instead of searching every statement for every local. Neither bound
uses the clock. Identical unread entries appear once. Each file has at most
2,097,152 source characters and 65,536 scanned tokens. Statements have at most 4,096 tokens, and bracket and block nesting stop at 64. Class
ancestry has a per-file visit budget of 65,536. Inherited test expansion stops
at the configured item limit and leaves one unread file entry. Any file error
leaves an unread entry while capture continues with other files.
Helpers beyond four levels still enter the source hash through a bounded walk;
unread notes say their steps were cut. Unresolved mixin bases and module
`load_tests` hooks also leave unread notes. Deleted module classes, nested
classes, false conditional methods, properties and main-only classes are not
loader tests. Classes and methods under undecided module or class control
flow leave unread entries naming their declarations. Each Python unread entry
carries an explicit scope: the file, one class name with its declared test
IDs, or named test IDs. Names in unread scopes and reasons keep at most 120
characters, ending in an ellipsis when cut. Test IDs always hash the full names.
Class IDs include local inherited declarations, so a later pull request needs
no readable base fact to recognise them as unread.
Older captures without class IDs still match the base fact's raw class name.
Python facts keep their raw class in `testClass` beside the display suite.
A raw class past the text cap leaves out its fact through the existing text-cap
failure, so it cannot abort artifact parsing.
A file parse failure covers the file; unresolved or conditional classes cover
that class; method notes and read bounds cover only the named tests. The
per-file work bound lists the remaining test IDs. Missing tests inside those
scopes are unread, never presumed removed. Other tests in that file can still
be removed and trigger missing-test failures, including when they share a
catalogue entry with unread tests.
Helper text and lifecycle methods from the class chain enter the hash, so a
setup, teardown or reached helper edit changes the affected tests. A Python
file edit that changes no test gets the shared support-code record. Python
also hashes all source outside test definitions, including their decorators.
Docstrings, comments and imports enter neither hash. Constants, decorators
and helpers stay in the support hash. A changed support hash adds a record
beside test changes, except when a newly added test file was fully read.
A readable test file with only shared code changed is listed by its path
alone under **Test helpers changed**, with no status or declaration badge,
and that entry alone never hard-fails. Its stored title stays "Shared code
in this test file changed". Browser and
Cucumber support detection stays the same. The hash
keeps logical tokens and nesting. It ignores layout and optional trailing commas,
while preserving singleton tuples. A changed method's source with the same hash
reads as a formatting-only change: captured steps and asserted outcomes are
identical. A changed token or helper keeps the usual contract comparison.

Skip decorators, skipped classes, and unconditional `skipTest` or raised
`SkipTest` calls in tests, `setUp` or `setUpClass` mark tests as not running.
Lifecycle lookup follows the class chain. Conditional skip decorators make
the test's steps and outcomes possible unless a literal condition proves
whether it skips. `expectedFailure` runs, with no counted assertions or
outcomes. An unread note says "expected to fail, so its outcomes are not
counted". No results flag is added.
The shared title rule grades titles. Missing actions and assertions take the
existing P2, P3 and P7 deductions. Python P2 says "no user or product action
could be read". An unread outcome says "no outcome could be read". The points
and principle IDs stay the same. The [unread-test repro](../docs/proof/unittest-round12.png)
shows the status and framework-neutral empty-suite wording under the former product spelling. Browser locator
rules do not grade a native driver. The usual item, line, text and source caps apply. Source keeps at most
`SOURCE_LINE_LIMIT` lines (80), followed by a Python `# … N more lines` marker.
The contract check recognises this marker and Gherkin's, as well as JavaScript's
`//` marker, so a hidden body edit cannot look like only a helper changed.
Non-raw strings decode Unicode and hex escapes, common Unicode names, and
escaped newlines. Unknown named escapes stay as written. Policy, report and
their schemas read the same facts as before.

### Reading a Swift XCUITest file

The head config's `"xcuitest": true` enables Swift capture for both refs.
It is off by default. Capture reads `*UITests.swift`, `*UITest.swift`, and
`.swift` files below a directory whose name ends in `UITests`. Files there
that contain no tests count as support files. A named UI test file with no
tests is unread. Changes outside test bodies get a shared support record.

`src/capture-static.ts` selects the static adapter. `src/xcuitest.ts` builds
the same `TestFact` as the other readers. `xcuitest-scan.ts` scans strings,
including raw and multiline strings, nested comments and balanced brackets.
`xcuitest-blocks.ts` indexes classes, same-file bases, methods and lifecycle
hooks. Each visible instance `func test*()` without parameters, returning
`Void`, in an `XCTestCase` class becomes a test. Same-file extensions retain
the class identity. Test classes nested in structs or enums count too. An
extension with test methods but no same-file class stays unread. Private,
static and nested functions are not tests. Inherited methods count for each subclass. Unresolved imported
bases and unreadable text get a line and reason rather than vanishing.
The reader never builds Swift, launches an app or runs a test.

The raw class and method names determine identity. A directly preceding `///`
comment supplies the title, without final sentence punctuation. Otherwise the
method name becomes words, without `test`, preserving acronyms. The suite is
the class name in words without its final `UITests`, `UITest`, `Tests` or `Test`.
Doc comment edits keep identity and the body hash. Source includes attributes
and the method block, in a Swift fence, with at most 80 lines followed by
`// … N more lines`. The contract check already recognises this marker.

`xcuitest-inspect.ts` reads launch arguments and environment keys with short
values as setup. Launch environment helper calls and routine `launch()` calls
add no setup wording. It records element clicks, taps, typing, presses and
swipes as steps, naming each control. `xcuitest-phrases.ts` phrases assertions
and asserted `waitForExistence` and `waitForNonExistence` as appearance
and disappearance outcomes. Discarded element waits are steps, never proof.
XCTest expectation waits assert that expectations are fulfilled. A `wait(for:)`
needs an array argument and a timeout; a same-file declaration takes precedence.
Only documented element waits count as known calls; other wait helpers stay unread. Waits used
as assertion values keep their polarity; only the enclosing assertion counts. Numeric wait arguments are not targets.
Last-string assertion messages are not outcomes. `XCTFail` reads as a failure
the test never reaches. A throwing assertion reads its argument for steps
without positive outcomes. A saved read keeps its wording only across
assertion statements; other statements end that wording. Significant whitespace
uses words or escaped literals so Markdown cannot collapse its meaning.
Unbound names and complex comparison sides keep separate code spans.
Element queries supply semantic locators. The shared title rule and existing
P2, P3 and P7 deductions grade the facts; browser locator rules do not grade
native controls. No results flag is added.

Same-file helpers bind positional arguments, labels and defaults for wording.
Helper overloads match argument labels in order and argument count, including
omitted defaults and variadic arguments. Only one matching overload is followed;
ambiguous calls stay unread. Known protocol conformances after a resolved class
base do not create unresolved test bases.
Only a helper parameter supplied as a literal and never written or mutated
within that helper can decide a condition. Plain locals and default arguments
never decide. Each helper has its own lexical scope. Four helper levels are
followed. Deeper reachable helpers still enter the hash and leave
an unread note. Closures supply no proof unless their body is called; the
reader never assumes a closure runs. Completed inspections are cached by
helper, bindings,
class dispatch and active helper chain. Every test has the same budget of
262,144 scanned token characters, including cached expansions. Only a test
that exceeds it becomes unread. Lifecycle methods, class fields and reached
helpers enter its hash. `xcuitest-conditions.ts` decides literal Boolean
conditions; unknown branches say "may". Guard branches are not outcomes.
Guards and returns remove dead statements. An undecided exit branch says
"may" for its outcomes, apart from an assertion that only repeats the guard.
Only a skip guard, or an assertion repeating its own condition followed by
a bare return, keeps the following path certain. Other undecided returns make
the remaining path possible. A skip following a possible exit never marks
the whole test skipped. Compile-time conditions and switch arms are possible
branches. For and repeat loops stay on the main path, except a loop over an
empty literal. A possible continue or break makes the
rest of its body possible; polling returns make the following path possible.
While bodies are possible paths. Conditional negative outcomes say "may check
that" to avoid sounding like permission. Unconditional `throw XCTSkip` in the test or setup marks it as not running. `XCTSkipIf` and `XCTSkipUnless`
are conditional unless their argument decides them. `XCTExpectFailure` runs
with no counted outcomes, with an unread note explaining why. A TestCase or
asserting callback passed to an unread helper leaves its outcome unread; it
never reads as a test that asserts nothing. An ordinary `self` field is not
an asserting callback. The reader follows a method in the class chain before
counting it as one, including a saved method or a TestCase alias. Dead
assertion branches do not count. P2 says "no user or product action could be
read". P7 says "some outcomes could not be read" beside directly read outcomes,
and "no outcome could be read" when none were read.

The reader follows helpers in same-file extensions and struct instances. If no
assertion is read, a call the reader cannot follow leaves the outcome unread,
including page objects, external extensions, free functions and Nimble calls.
Known calls such as `print` and `sleep` alone still read as asserting nothing.
Passed closures carry local helper names without adding their outcomes; an
unused closure carries no evidence into its test.
`xcuitest-helpers.ts` resolves local names from one shared native file listing
per ref and caches declarations for each test directory. It reads text only.
Swift-built display text, reasons, scope names, helper names and composed
phrases fit the artifact's text cap; source fits its source cap. Raw names
still determine test IDs.

Policy, report and the artifact schema receive the existing facts. Swift statement lines have the
same 800-character limit as Python; Playwright and Cucumber keep 400.

Before expanding calls, each statement has a bound of 2,048 tokens. A test with
an oversized statement stays unread while other tests and files remain captured.
Each Swift file has a 1,048,576-character source bound and at most 128 nested
brackets or class bases, and raw string delimiters have at most 128 hashes.
Acronym splitting takes linear work even for very long names. Inspection
shares a 2,097,152-unit work budget across all tests in the file. Scanned token characters, scope copies, cached helper
costs weighted by parameter count plus one, and hashed helper text spend it.
The bound uses deterministic counts. Earlier facts stay captured; one unread
entry lists the remaining test IDs. Cached token costs avoid rescanning
shared helpers just to count them. Inherited test expansion respects the item cap.
Any file-level reader error leaves that file unread while other files stay
captured. Swift unread entries use the same explicit file, class or test-ID
scopes as Python. Class scopes list their declared test IDs, so later pull
requests need no readable base fact to recognise an unread test. Budget-unread
tests also retain their IDs. A declared method that is really deleted still
hard-fails, even in the same unread class or file. Facts retain the class in
`testClass`, capped only for display. Tests moved to an imported base or
a compile condition stay unread rather than reading as removed.

Swift hashes source outside test definitions for support changes, including
constants, attributes and helpers. Comments, doc comments and imports enter
neither hash. A changed support hash gets a record beside test changes.
A newly added test file whose tests were all read gets no support record.
Shared changes in a readable test file alone never hard-fail. Swift inventory
statements use the same 800-character bound as its record statements.

### What Cucumber capture decided

The reader is `readFeature` in `src/gherkin.ts`. Capture calls it for every
listed `.feature` file, in place of the Playwright reader, and needs no
import to know it is a test file. These choices were left to Cucumber capture:

- **Opt-in with results.** Capture lists and reads `.feature` files only
  when `.behaviorproof/config.json` sets `"cucumber": true`. The
  `results --cucumber` command reads a Cucumber JSON report and writes the
  results file. A repository that already commits `.feature` files must see
  no change on upgrade. Without the key, a changed `.feature` file is
  production code, as before Cucumber capture. The head config decides for
  both refs, as `ignore` does, so turning it on shows only the scenarios a
  pull request changes. The default stays off so repositories that do not
  run the adapter see no change on upgrade.
- **No results set up.** A report with no results block read no results at
  all. A scenario then says `Test results are not set up, so this cannot be
proven`, never `No test results for this commit yet`, which promises
  results that no workflow will produce. A test that needs results and has
  no passing results never makes an empty accepted catalogue a hard failure:
  the regenerated catalogue cannot hold it yet.
- **Background budget.** Each scenario carries its own copy of the Background
  steps. A file whose steps would grow past 16 times its own size (with a
  64 KiB floor) is refused whole, with a reason, as an unreadable test file
  is, so a small file cannot make a capture too large to write.
- **Clashes by test ID.** Two scenarios clash exactly when their test IDs
  would, so a title holding a NUL cannot share an ID with a scenario in a
  Rule.

- **Keywords.** All of Gherkin's English keywords and synonyms:
  `Feature:` (also `Business Need:` and `Ability:`), `Rule:`, `Background:`,
  `Scenario:` (also `Example:`), `Scenario Outline:` (also
  `Scenario Template:`), `Examples:` (also `Scenarios:`), and the steps
  `Given`, `When`, `Then`, `And`, `But` and `*`. A description, a comment, a
  data table and a doc string are not steps.
- **`steps`, `interactions` and `assertions`** hold each step as written,
  keyword included, in the order Cucumber runs them. `And` and `But` take the
  keyword of the step before them, across the Backgrounds into the scenario,
  as Cucumber does, so an `And` after a When is an interaction. `*` does the
  same, as "Proposed wording" says. Cucumber gives `*` no keyword type, and
  so none to an `And` or `But` after it, where the reader carries the
  keyword through. A first step that is one of them counts as a Given, which
  neither acts nor asserts, as Cucumber's untyped step does not. A scenario with no
  steps of its own runs no Background, as in Cucumber, so its lists are empty
  and it neither acts nor asserts.
- **Step arguments.** A data table, a doc string and an Examples row are not
  in `steps` or `expectations`, so the contract check (P8) does not compare
  them. A step's argument can be a request body of any length, and a step
  past the text cap of 4,096 characters would drop the scenario and stop the
  record. A changed argument still changes `sourceHash`, so the scenario is
  listed as a modified test with its source, and its contract reads `kept`,
  which says preservation is not proven.
- **`expectations`** are the Then steps without their keyword. They are the
  scenario's asserted outcomes in plain English, which the contract check
  (P8) compares and derived wording shows as the Then.
- **`semanticLocators`** is always empty. A scenario names no locator.
- **`orientation`** deducts P2 (30) for a scenario with no When step and P3
  (35) for one with no Then step, with the browser reasons. P4 and P5 are not
  checked, because a step's text does not show what its definition reads.
- **`readability`** deducts P1 (25) for a title that is code-like or shorter
  than three words, where an outline placeholder such as `<amount>` counts as
  one word, and P7 (30) for a scenario with no Then step. A Then step is
  plain English, so its outcome is always sayable. P5 and P6 are not checked.
- **`source`** is the scenario as written, from its own tags to its last step
  or Examples row, dedented to its keyword and cut at 80 lines with
  `# … N more lines`. Its Background steps are in `steps`, not in `source`.
- **`sourceHash`** covers the Feature's Background, the Rule's Background and
  the scenario, each as written without the blank lines and comments after
  its last line. So a changed Background, a changed tag on the scenario or an
  added Examples row changes it. A Background is hashed as written, so an
  edit to its description changes every scenario under it. A changed Feature
  description, or a blank line or comment between two scenarios, does not. A
  scenario with no steps of its own runs no Background, so its hash covers
  only itself.
- **`@cdc` scenarios** are listed in a new optional field on the head ref,
  `cdcScenarios`, each with `path`, `line`, `suite` and `title`, and no test
  ID. The field is absent when there are none, so `schemaVersion` stays
  `1`, as it did for `codeChanges`. The base ref lists none: only the head is assessed.
  Past 20,000 the list keeps the first 20,000 and `overCaps` names
  `headCdcScenarios`, a hard failure like every other cap. Since a `@cdc`
  scenario has no test ID, it needs no name, and two may share one, so its
  `title` may be empty. A `@cdc` scenario whose suite and title match a
  test's makes both unparsed, since its results row would join the test.
- **Unparsed reasons**, exactly:
  - `scenario has no name, so it has no test ID`
  - `scenario outline has no example rows, so Cucumber never runs it`, for
    a scenario whose Examples blocks hold no row under their header, or no
    table at all. Cucumber runs a scenario once per Examples row, so such a
    scenario never runs and could never be proven. One Examples block with
    rows is enough. Since it is not a test, its title clashes with no other
    scenario. A `@cdc` scenario needs no results, so it is still listed in
    `cdcScenarios`.
  - `another scenario in this file has the same suite and title, so their test IDs would collide`
  - `feature file is in language "<code>", and capture reads English keywords only, so its scenarios cannot be read`
  - `feature file repeats its Background under so many scenarios that its steps would be more than 16 times its size, so capture does not read it`,
    at line 1, when the expanded step text would pass 16 times the file's
    length plus 65,536 characters.
  - `feature file does not parse, so its scenarios cannot be read`, at the
    first line Cucumber's own parser would refuse. The reader reads each line
    by where it stands, as Gherkin's grammar does. Free text straight after
    a header is description, over any number of lines, even when it looks
    like a step or a table. After a step come only steps, data tables, doc
    strings, tags and headers, so free text there refuses the file and no
    step is silently lost. Tags must be followed by a header, and a
    Background cannot follow a scenario of its Feature or Rule. A step takes
    one data table and one doc string at most, in either order. Every row
    of a data table, and of an Examples table with its header, holds the
    same number of cells, as Cucumber requires. Cells split as Cucumber
    splits them: `\` escapes the character after it, so `\|` is cell text,
    and text after the last `|` is no cell. Tags split
    as Cucumber splits them: a comment starts at whitespace before `#`,
    every `@` starts a tag, so `@smoke@cdc` holds `@cdc`, and a tag that
    holds whitespace refuses the file. Lines end at `\n` or `\r\n`, as in
    Cucumber. `# language:` counts only before the first tag, and only with
    Cucumber's letters, `-` and `_` in its code, so `# language: fr.` is a
    comment.

  The last three are file-level, like a TypeScript file that does not parse.
  The file gets one entry and no test change, and none of its
  scenarios is captured.

- **The item cap.** A scenario carries its Background steps, so one long
  Background can put every scenario under it past the cap of 100 steps. Such
  a scenario is left out and counted in `overCaps` as `baseTests` or
  `headTests` items, as
  any test is, and the reader never builds it. A file the head config newly
  ignores is read with the same cap, and such a scenario counts in its
  `newlyIgnored` entry.
- **Test changes.** A changed `.feature` file gives a test change for each
  scenario it adds, removes or changes, as a Playwright file does. A change
  that moves no scenario, such as an edited description or `@cdc` scenario,
  gives none. It is never shown as Playwright support code.
- **Scoring.** `docs/PRINCIPLES.md` grades a scenario with P1, P2, P3 and P7
  as above. P9 and P10 stay ungraded: both need what a step definition does,
  which capture never reads.

The item 5 contract reads and labels inherited `@events` and `@http`
edge tags. The static rule that a scenario with neither is not proof stays
deferred to a separate issue. States 15 to 29 use synthetic scenarios with
no edge tag. Until that later decision, these scenarios are labelled
`no edge tag` and their results still decide proof. The `results --cucumber`
command writes results from Cucumber JSON.

### What the run checked

Pinned contract for item 5; later pull requests implement these strings.
Cucumber facts use `Event` for `@events` and `API` for `@http`, in that order.
Playwright and XCUITest facts use `UI`. Python unittest and script facts
have no edge label.

- **What the run checked.** This is its own `<sub>` line under the provenance
  line of a pinned, not-pinned or intent-change scenario entry. It renders
  only when that test's joined result carries step parts, so a results file
  without parts, and every existing golden, stays byte for byte the same.
  - `` Event · `features/payment.feature:12` · ran · 3 fields asserted ``
  - Edge: `Event`, `API`, `Event, API`, or `no edge tag`. The path and line
    are the captured fact's, never the row's.
  - Outcome: `ran`, `failed`, `timed out`, `did not run`, or
    `has undefined or pending steps`.
  - Fields, shown only after `ran`: `1 field asserted`, `N fields asserted`,
    or `no fields asserted`. This is the sum of `asserted` over the Then
    parts.
- **Unasserted Then gap.** There is one for each test, with severity `medium`
  and source `results`:
  - `Test "<title>" (<path>) ran a Then step at line 14 with no assertion behind it.`
  - `Test "<title>" (<path>) ran Then steps at lines 14 and 15 with no assertion behind them.`
  - It lists at most five lines, then `, and N more`. It fires for a Then part
    whose outcome is `passed` and whose `asserted` is missing or 0. A failed
    or skipped Then already has its own sentence or outcome.
- **Lost edge.** This appears only when a base test of the accepted entry
  is a `.feature` scenario. Entries with only Playwright tests stay unchanged.
  This is added to the provenance tail of an unpinned, still-pinned deleted
  or intent-change entry:
  - ` · no longer pinned from Event · still pinned from UI`
  - ` · no longer pinned from Event`, when no head test of the entry is proof.
  - Lost means the edges of the base test that the head tests of the same
    catalogue entry no longer prove. Kept means the edges of the head tests
    for which `proofVerifies` gives `proof`.

### Tags

Gherkin tags pass down from the Feature to its Rules and scenarios, and
BehaviorProof reads them that way, with two exceptions: `@key:` is read only
from the scenario's own tags, and tags on an Examples block are ignored,
because an outline is one test. Four tags have a meaning:

| Tag        | Where it counts   | Meaning                                                             |
| ---------- | ----------------- | ------------------------------------------------------------------- |
| `@key:<k>` | the scenario only | the behaviour's key (below)                                         |
| `@events`  | inherited         | the scenario's proof is labelled with the **Event** edge            |
| `@http`    | inherited         | the scenario's proof is labelled with the **API** edge              |
| `@cdc`     | inherited         | the scenario is input to the behaviour assessment only, never proof |

- **Deferred static rule: only a scenario with an edge tag can be proof.** Each proof is labelled
  with its edge (glossary, **Edge**), and capture cannot see whether a step
  definition reads a bus or an HTTP response, so the tag says it. A scenario
  with both edge tags carries both labels. A scenario with neither is still
  captured and still needs results, but it is not proof by the static rule,
  and the record says it has no edge tag rather than guess one. An edge tag
  makes a scenario a proof candidate only: its results still decide.
- **There is no `@journey` tag.** One behaviour proven from more than one
  edge, or by more than one test, is one key on several tests (below). A
  `@journey` tag means nothing.
- **`@cdc` wins over every other tag.** A database change counts only through
  the event it emits, so a `@cdc` scenario stays an assessment, never proof.
  Capture lists it apart from the test facts,
  so it never needs results, never makes a pull request wait, never takes a
  key and never enters a proof section. A results row for it matches no
  captured test and is listed as unmatched. The behaviour assessment
  may read it. An accepted scenario that gains `@cdc` leaves its
  entry's test IDs, so the entry loses that proof and the existing rules
  decide whether it hard-fails.

### The key

A scenario's key comes from the first of these that exists:

1. **The catalogue entry whose test IDs include the scenario's test ID**
   (ADR 0004). Identity is code-owned, so a tag never renames an accepted
   entry. When the scenario's `@key:` tag names another key, the entry keeps
   its key and the record says the tag disagrees. A rename goes through the
   normal accept step.
2. **The scenario's `@key:` tag.** Its value follows the key rule the spec
   reader already uses (`src/spec.ts`), so a scenario can carry any key a
   spec entry can. A scenario and a browser test, or a spec entry, with the
   same key are one behaviour: two scenarios that share a key are one entry
   with two test IDs. A tag naming an accepted key whose entry does not list
   the scenario adds its test ID to that entry in the proposed catalogue,
   which the pull request's approval covers. A tag whose value breaks the
   rule, or a second `@key:` tag on one scenario, counts as no tag, and the
   record says so. Keys compare exactly, case included, as the spec
   comparison compares them.
3. **A proposed key.** The scenario's title in lower-case words joined by
   hyphens: ASCII letters and digits are kept, every other run of characters
   becomes one hyphen, and the result is cut at the last hyphen at or
   before 60 characters, or at 60 characters when there is none. "Pays by card" proposes `pays-by-card`. When that is empty, or
   equals a key that already exists anywhere in the head (an accepted key, a
   spec key, a tag or another scenario's proposed key), the proposal is the
   statement key any behaviour without an entry gets today (`bp-` and 8 hex
   characters, `statementKey` in `src/policy.ts`; short enough that a secret
   scanner never reads a catalogue key as an API key). So a proposed key never
   joins a behaviour by accident: joining on a key needs a tag. The record
   offers the tag that would keep the proposed key. A proposed key enters
   the catalogue only through the normal approval (ADR 0009, ADR 0010).

### Proposed wording

A scenario's text is its proposed wording (glossary): it reads better than
derived wording, but it is not trusted until it is accepted. Accepted wording
always wins, then proposed wording, then derived wording. An agent's wording
never replaces a scenario's proposed wording or key, as it never
replaces a PR-declared behaviour's: both are the author's own words. The
catalogue entry shape does not change:

- `feature` is the Feature's name.
- `given` is the Background's and the scenario's Given steps, joined in order
  with "and". `when` is the When steps, joined the same way.
- `then` has one item per Then step.
- `And`, `But` and `*` take the keyword of the step before them. A first step
  that is one of them counts as a Given.
- Data tables and doc strings stay in the test source, not the wording.
  Outline placeholders stay as written, such as `<amount>`.

Every field of a catalogue entry needs text. So a scenario with no Given,
When or Then step, or in a Feature with no name, has no proposed wording,
and derived wording stands in. Accepting a scenario's wording uses the
normal approval and copies the text as written (ADR 0009). When a spec entry
and a scenario with the same key word it differently, the record says so and
picks no winner.

### Unbuilt scenarios: wanted but not proven yet

An unbuilt scenario is one whose results say a step is undefined or pending.
Capture cannot see this, because it never reads step definitions, so the
results say it. The results file gains one outcome, `unbuilt`, beside
`passed`, `failed`, `timed-out` and `did-not-run`. `schemaVersion` stays `1`,
and the Cucumber results adapter is its first writer. The collapse order becomes `timed-out`, `failed`, `unbuilt`,
`passed`, `did-not-run`, so an outline with any unbuilt row is unbuilt unless
a row failed.

An unbuilt scenario is intent, not proof. It
takes proof away as `did-not-run` does, so the rules in "Not proven yet"
decide everything but where it renders:

- It is never proof, and it has no failure or timeout sentence, so it adds
  no gap of its own.
- Other gate rules, including intent declarations, still apply.
- One the pull request adds or changes is not pinned and adds no hard
  failure, whether or not it is an accepted entry. It
  renders under `### 📋 Behaviours stated but not proven — N` with the spec
  entries, not under **New behaviours not pinned**, and once per key when a
  spec entry shares it. That amends the section heading rule. Spec coverage still
  counts spec entries only.
- On an accepted entry the pull request does not touch, a scenario that
  becomes unbuilt has lost its proof, so the existing reason applies:
  `Accepted catalogue behaviour <key> no longer has complete E2E proof.`
- Unbuilt is a readable result, so it never makes a pull request wait.
- The proposed catalogue never adds an unbuilt scenario. It joins once its
  results pass.

The change that lands the outcome adds **Unbuilt scenario** to the glossary,
widens **Stated**, **Unproven** and **Test results** to cover it.
Segment 10 does not count unbuilt outcomes unless the test is statically skipped.
Segment 11 counts added unbuilt scenarios as not pinned; they render with stated intent. Spec coverage still counts only spec entries.

### The Cucumber adapter acceptance check

The Cucumber adapter is done when a real pull request in this repository passes this
check.
The live results lookup has so far run only against fixtures built
from this repository's real `upload-artifact` v4 layout, because this
repository emits no results. So:

- This repository gains a Cucumber suite and a test workflow that runs it on
  every pull request and uploads the results artifact. Its own report
  workflow sets `test-workflow` and `results-artifact`.
- A real pull request's report finds, downloads and joins its own results,
  end to end, with no fixture in between.
- The same pull request carries one deliberately red scenario, whose Then
  step fails. Its record shows the scenario not pinned, with
  `Test "<title>" (<path>) failed: "<message>".` as a gap.

### The Cucumber adapter work

1. This section. Docs only.
2. Capture reads `.feature` files into test facts with `needsResults`, the
   tags and the unparsed reasons above. Listing `@cdc` scenarios apart needs
   a new field in the capture schema. The **Production code** rule and its
   glossary entry change with it, and so does the `AGENTS.md` rule that
   kept the package framework-specific until a second real adapter existed.
   Issue #439 retired that restriction (Ben, 3 November 2026).
3. Keys and wording: the `@key:` tag, the proposed key, proposed wording,
   and the notes when a tag disagrees or breaks the rule.
4. Done. The results adapter: a command the consumer's test workflow runs on
   Cucumber's own report output to write the results file, with the same
   test IDs. The `unbuilt` outcome, its rendering and its glossary entries
   ship here.
5. Done. Edge labels and what the run checked: the one-line entry, such as
   `Event · features/payment.feature:12 · ran · 3 fields asserted`, and the
   gap for a Then step with no assertion behind it. These use results with
   one row part per step. The
   lost-edge line, such as "no longer pinned from Event · still pinned from
   UI", lands here too.
6. The acceptance check above, on this repository. That work decides what
   the suite here exercises, since this repository has no backend service,
   and how the red scenario stays out of `main`'s suite, so `main` stays
   green.

## Script adapter (ADR 0019)

The capture role also includes `script-tests`, `script-functions`,
`script-assertions`, `script-companions`, `script-source`, `capture-script` and `capture-modules`.
The policy role also includes `suite-summary`.
The report role includes `script-record` and `report-source`; the base role
includes `fact-proof` and `script-wording`. The lint role table is authoritative.

A script run is the action for P2. A guard-only or exported-root fact remains
captured, with its outcomes, but `guardOutcomesOnly` prevents it from proving
a behaviour. Preconditions and literal conditions supply no outcomes. A local
boolean check must enforce or record its boolean; logging is insufficient.

`outcomeChecks` compares the normalised conditions, expected values and
assertion methods behind outcome names. Changes under a shared title break
P8. A cut source or list retains a digest. The local function walk stops at
64 bodies of depth and emits an unread reason. Scope indexes bound lookups.
Companions require launcher arguments inside configured globs or beside the
script. A package command may name a sibling preload with `--preload`,
`--require` or `--import` before the selected script entry. Exported roots expose behaviour without proving that anyone calls it.

Script wording and folded details are an explicit exception to adapters
changing only capture. They describe one file run and its checks, link to
that file, and show changed condition sources. Details share the ten-entry
source budget, keep at most 3,200 characters per entry plus a closing note,
and remain whole when paginated. Full facts stay in `report.json`. Digest
markers never appear as added or removed outcomes; the record points to the
file diff when the folded remainder changes. Playwright and Cucumber wording
and facts keep their existing format.

### Script code edits and support scope (round 4)

`code-changed` is a script verdict for changed non-comment code whose compared
facts did not change. It counts as needing a look and says preservation is not
proven. It does not claim a P8 breach. Only comments and whitespace keep the
script label tidied. Capture supplies `scriptCodeChanged` and a bounded
`scriptDiff` on the test change; policy and report never open test source.
The diff comes from the same bare refs and keeps at most 40 lines and 6,000
characters. `scriptsConfigured` travels only for configured script suites,
so empty suites use neutral E2E wording without changing other adapters.

Support is limited to reached modules inside the script's directory tree or
globs, or modules supplying captured evidence. Other imports stay production
code. An unchanged script produces a change record only when compared facts
differ, excluding the source hash. Check conditions compare by outcome name
without order, with comments, quote style and redundant parentheses removed.

### Script import reach and statement selection

Script facts carry bounded, validated `productionModules` and `preconditions`.
The former records four static import hops with the shared per-ref source
cache. The latter stays in the contract but yields to other outcomes in the
short statement. Assertion failure messages supply source conditions instead
of inverted outcomes. A bounded failure-message key keeps changed checks
paired. Renamed scripts compare relative string targets at their own paths.

Without a reach map, changed production files group unchanged reaching scripts
in one bullet per file, with five behaviour names and folded test provenance.
Folded **Change counts** says `1 file changed under 31 script tests` for that case. Their
checks did not change, so the change is not proven either way. Comment-only
files say `comments only, behaviour unchanged`. A file without either link
uses the unmapped code wording of summary segment 9.

A script test the PR adds or changes reaches a file only through its
`importedModules`: the files it loads with `import`, `export … from`,
`require()` or a literal `import()`. Only Node's `require` counts, as
TypeScript's binder resolves the name: the global one, or a constant made by
`createRequire` from `module` or `node:module` at `import.meta.url` or
`__filename`, under any name. A call inside a function or class may never
run, and a script that may change `createRequire` trusts no loader, so both
stay unknown reach. Only `.`, `..`, `./…` and `../…` are relative; `.hidden` is a package
name. A specifier that ends in a slash, `.` or `..` resolves only as a
folder. A `require`-style call
resolves in Node's order (exact
file, `.js`, `.json`, `.node`, then index files; never a `.ts` fallback).
Any other loader stays unknown reach; type-only forms and a relative path
above the repository root do not. A path it only names is no evidence.
The bullet marks such a test `(added in this PR)` or `(changed in this PR)`
and points to its entry above. A capture from an older build has no
`importedModules`, so its added and changed scripts reach nothing, as before.

When the words of one test match several declarations, each declaration takes
the test it matches best, and each test shows one declaration. A declaration
with no test of its own shares the test it matches best.

A declaration whose Then has a negative word (such as not, never, hidden,
disabled or won't) is proven only by its accepted catalogue entry, never by
matching words: word overlap cannot tell it from a test of the opposite
outcome (#610). Matching words also never prove a positive Then when the
test's assertions about what it names, or with none, any of its assertions,
are of the opposite Playwright state, such as "is hidden", "is disabled" or
"has 0 items" (#655). Role words such as button or link never count toward a
match, and a control the Then names must be named by the test too (#648).
The PR's own "Proof:" note is not part of the outcome and adds no words
(#654). Among
the tests that match a declaration, one that verifies it, its results
included, ranks first, and each declaration that can gets a verifying test
before any takes a skipped or failed one (#613).

When a test's words match a negative outcome that has no proof, the caution
names that test and the catalogue action. The record names the test whose
words match; it does not read whether that test agrees with the declaration.
Policy cannot tell an absence assertion from English, so the line says only
that the words match and what an accepted entry needs ("If this test checks
it"). The test is the one main's own match would give the declaration with
the negative gate lifted, for display only: the same score, #648's control
check, and #613's ranking and one-to-one assignment. #655's opposite-state
check is not run here: it reads a positive outcome's state, and on a
negative one it refuses a test that asserts the absence. A declaration the
catalogue links, or whose matching test is skipped or failed, names none and
keeps the plain line. The action asks for an entry with the declaration's
wording that links the test. The whole emitted Markdown line, "> " and
escaping included, is at most 400 characters: the budget is computed once,
the test's title is cut first, at a word, and then its path, so the action
is always whole. Policy matches for display once, and only when a negative
declaration has no proof; that saves work and changes no output.
Naming a test is display only; no count, verdict or failure reads it.

Within each source priority, files take turns in first-seen order. Each file gives its lowest-graded entries first, then line order. Each record section says how many source blocks it holds back. All blocks remain in `report.json`.

## History

`history --key <key>` reads accepted changes from local git only. This follows the decision to use git as the source. It uses no API, token or hidden comment marker. The section a posted record showed is not available. The command reads at most 1,000 catalogue commits, warns for shallow clones and names unreadable snapshots. It compares readable snapshots across unreadable ones.

### Comment pagination

Each comment page keeps the same SHA, digest and failure or waiting controls.
Pages break where they always have: the body budget is the comment limit less
250 characters. When a break falls inside a shown source's code fence or a
fold, the page closes them and the next page reopens them, so source text
never renders outside its fence and approval controls stay outside it.
Fences and folds are read from the original lines, across blank lines, so
text a cut moves to the start of a line never opens one; outside a fence such
a cut piece that would open a fence (three backticks or tildes at up to three
spaces of indent) is escaped. Long
source lines still split at the limit, never inside a visible character such as an emoji, and a
continuation inside a fence carries the fence's indent so it renders exactly. Only when a
page with its controls, banner and reopened context would exceed the limit
are the pages laid out again with that much more reserved.
If the reserve would leave no room, or would cut a line that opens or closes a
fence or fold, the pages are main's: main's breaks, nothing reopened, with
more reserved only when the controls and banner outgrow main's reserve.
Inside a fence, a cut never starts a piece that would close the fence once
reopened. A single character wider than a page is cut between code points.
Pagination changes presentation only, never the report JSON or its digest.

### Compact non-behaviour records

Ben approved on 6 Dec 2026. The short record opens with the case sentence
under “The one-line record” and can add one line naming grouped changes.

Capture counts both paths of a rename. It counts ignored paths separately
and treats committed configuration, catalogue and spec files as in scope.
The compact record requires every changed path to belong to CI, docs or
BehaviorProof setup. A rename, an ignored path, an app-code change or a
file read as an E2E test at either ref rules it out. A workflow deletion
keeps the full record's deletion label. The compact comment lists ten
paths per group and names how many more are in `report.json`.

`record-metadata.ts` copies the file counts, groups and the parsed none
declaration after policy decides the record's status. The short record uses
the full record's caution and PR gap checks. Cucumber key warnings count
as PR gaps. A configured E2E file without a test-change entry is named in
the full record. A coverage note, changed test, spec change, unread changed
entry, missing accepted proof or catalogue removal keeps the full record.
A suite with no readable tests and unread entries also keeps its full
warning.

When the PR says "Behaviour change: none", the short record agrees with it
only when the report has no `testScopeChanged`. With it, every short record
says why it can't agree: the no-change record on its first line, and the
one-line record on its second line, whether or not app code changed. The
one-line record is also what a no-change PR gets when it changes a file of
another kind. Capture sets
`narrowedTestScope` when the head config reads fewer tests than the base
config: it switches off Cucumber, unittest or XCUITest, drops a Playwright
import name or a script glob, or adds an ignore prefix. Policy copies that fact
into the report as `testScopeNarrowed`. With it, the record says “The setup
change narrows which tests BehaviorProof reads, so the record can't confirm
the PR's "Behaviour change: none".” Without it, for example in a report built
from an older capture without `changedE2EFile`, the record says only “The
evidence can't confirm the PR's "Behaviour change: none".” (#619). The record
cannot always see which tests left. Capture lists the base's test files with
the head config's adapter switches and ignore prefixes, so a switched-off
adapter's tests are not read at either ref. It reads the base's Playwright
files with the base's import names, and it records base files the head config
newly hides as `newlyIgnored`.

All current new-scenario and catalogue review triggers remain. When blocking
mode requires approval, its existing **Approve catalogue changes** control
stays outside the short record's prose. The short record carries the box
only when its line names the catalogue change that needs approval; review
required by gaps or unread entries in tests the PR does not change keeps the
full record, whose details say why (#617). Only the gaps that ask for
sign-off count: the deterministic build's, which the report's `signOffGaps`
counts, never an assessment's. A shorter display grants no approval.
Older capture inputs without the total changed-file count keep the older
record rules. New fields need a compatible capture/report reader pair; an
older strict reader can refuse a newer artifact. Approval digests include the
new report metadata and do not reuse an approval for a different digest.


When the only hard-failure reasons ask for acceptance of already proven
whole-suite wording, compact display uses the existing `isAcceptanceReason`
and `acceptanceCount` presentation rule. The second line ends with the same
sentence as the full record: that the record failed, the tests, and what
clears it. Its last words name the step itself, "commit the catalogue this run
generated", because the short record has no details to point to. The JSON hard-failure and review flags, hidden marker and
commit status stay unchanged. A hard failure still offers no approval box.
Any missing accepted proof, removal or other failure keeps the full record.

### Plain explanation when app-code links are absent

When a full record has changed app files with unknown test coverage, it says:
“BehaviorProof can't yet link app code to the tests that cover it in this
repository.” One link follows the sentence and opens the reach map setup
guide in the README. The line groups app files with unknown test coverage
under **Code changed under these behaviours**. The heading has no count when
there are no accepted behaviours to list. An unmapped file with complete
line coverage is not in the setup group. Without a reach map it reads
"Coverage names a test that runs changed lines in this file", and with one,
"BehaviorProof's settings link no accepted behaviour to this file", so the setup sentence and
its link appear once and only for files no evidence links. Other files keep their own setup
decision. Workflow paths from older captures stay out of the setup group.
Ben approved the setup link on 6 Dec 2026.
