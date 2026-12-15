<!-- behaviorproof-local -->

# North star

BehaviorProof is a confidence layer. It answers one question on every pull
request, in plain English:

> Did this pull request change what the product does, and do the tests and
> the code still agree about it?

Three sources, one record. The code is what ships. The tests are the proof.
The intent, a spec or a PRD when a team has one, is what the product is meant
to do. BehaviorProof reads all three, shows where they disagree, and shows
how that changes over time, with the most deterministic evidence available
and no more confidence than the evidence supports.

It is one product. User-facing browser tests stay the core. Backend services
come in as a second kind of test, through Cucumber, with the Then observed at
a published edge: an emitted event or an API response. ADR 0007 says how
their evidence is read.

## When a team comes back

Start with a team that already reviews pull requests. The decision worth
paying for is whether to accept a change that also edits the test defining
success. Keep the deterministic record useful on its own.

1. Replay an existing example where a checkout promise disappears while the
   edited suite stays green. Pair it with an intentional change and a missing
   result. Save the three records. Distinguish reading tests from running them.
2. From authorised review history, count teams that used a record on a
   second pull request within 14 days. Record the dates, denominator, missed
   changes and false alarms privately. A posted comment alone proves delivery.
   Look for a reviewer decision that cites it.
3. If reviewers miss the lost promise, fix the first misleading line and
   replay the cases. If they rely on the record across repositories, test
   demand for paid rollout and ongoing support with an existing team.

Each week the project agent records one decision and the next test. Start
with current and former users who consented to follow-up. Keep any offer
a draft until authorised. Stop expanding the offer if teams do not return.
Count only contracted recurring support towards renewal revenue. Keep the
record independent of payment, hosted services and model access.

## The record is the product

Everything else, capture, the deterministic gate, policy, scores, workflows,
approvals, is machinery that makes the record trustworthy. Machinery must
never crowd the record out of the reading experience.

## The record, in reading order

The record opens with one answer sentence: whether this PR changed what the
product does, and how many of the behaviours it declares have E2E proof. The
opening sentence ends with whether the PR is advisory or blocking and what
blocking waits for.
The counts that matter, in a fixed order, sit in the folded details. Then:

1. **New behaviours proven by E2E.** Each added test appears as the behaviour it
   now pins, stated as Given/When/Then English a product owner could
   read aloud.
2. **Behaviour intent changes.** Each modified test shows the change itself,
   **Was → Now**, not only a classification of it. An undeclared change must
   be visible as one, next to whether the PR declared it. A test that was
   only renamed, or tidied without moving any captured step or outcome,
   carries a quiet label instead of a warning. When the code under the
   behaviour also changed, the entry says so in one line.
3. **Code changed under these behaviours.** Each accepted behaviour whose
   production code changed while its test did not: the product moved and the
   proof did not. The last line names changed production code with no known
   reach: no reach map is configured, or no accepted behaviour is mapped to
   it. Where the evidence (a reach map, coverage, or a test that imports the
   file) cannot tell which tests cover changed app code, the line says
   "BehaviorProof can't yet link app code to the tests that cover it in this
   repository" and gives one link to how to set that up. An unknown is shown,
   never hidden.
4. **Behaviours no longer pinned.** Each deleted test appears as the behaviour
   the suite no longer pins.

Sections appear only when their input exists. For example, **New behaviours
not pinned** follows **New behaviours proven by E2E** when added tests do not
prove a behaviour, and changed **Test helpers** or reach maps get their own
sections. A repository with a spec gains **Behaviours stated but not
proven**. When capture cannot read tests, the folded details gain **Unread
test entries**, with each location and reason. The planned behaviour assessment (JEV)
will add one fenced line under each entry, after the proof, marked
"Assessment, not proof" when switched on
(ADR 0006, ADR 0008).

A pull request with nothing behavioural in it gets a record of one line,
which says which case applies: "No production code or E2E changes." or
"Production code changed; no E2E proof changed." followed by the changed
files. At most one more line may name what else changed, by kind (CI, docs,
BehaviorProof setup), and say whether the PR's "Behaviour change: none"
agrees with the diff. When the evidence cannot tell which tests cover the
changed app code, that line says so with the sentence and setup link from
**Code changed under these behaviours**. The one line wins: spec
sections render only when the PR has behavioural content or changes the
spec. No comment only ever means BehaviorProof did not run. The record is
not promised to stay the same for a repository without a spec; ADR 0006 says
how it changed.

Mappings, gap counts, and agent actions stay available but demoted:
collapsed below the record, feeding the gate and agents rather than the
reader. Percent test scores (behaviour orientation, test readability and
mapping completeness) stay out of the comment; all three stay in
`report.json`, and the inventory keeps its readability and behaviour
orientation scores.

## The catalogue is the versioned spec

The catalogue holds every behaviour the suite proves, in accepted wording,
with the tests that prove it. A PR that changes a proven behaviour must
declare it, and accepting the regenerated catalogue is the version bump. The
merged records form the changelog of product behaviour. Intention changes by
pull request, like code.

## Principles

- **English first, evidence second, scores last.** Every entry leads with the
  behaviour statement. File, line, and test title follow as provenance.
- **Never fake fluency.** When no accepted catalogue wording exists, show the
  mechanical facts and say the wording is unaccepted. A stilted true sentence
  beats a fluent guess.
- **Proof and assessment are different words.** A captured test is proof. A
  model's reading of the code is an assessment. The record never lets a reader
  mistake one for the other, and an assessment never sets a status.
- **The archive is a changelog.** Entries must make sense read months later,
  out of context.
- **Adapters change capture, never the record, except for scripts (ADR 0019).**
  A script is one file run, so its record uses a fresh run as the Given,
  names changed check sources, and folds its bounded step and outcome lists.
  This display exception reads facts only. Playwright is the first
  adapter. Cucumber, for backend services, is the second: capture reads
  `.feature` files when `.behaviorproof/config.json` sets
  `"cucumber": true`; its results adapter has shipped. NativeProof, for
  native E2E suites, starts with the third adapter: Python `unittest` capture
  when the config sets `"unittest": true`. Swift XCUITest is the fourth adapter, enabled by `"xcuitest": true`. Broader NativeProof support is planned.
  Joining proofs from more than one kind of test on the behaviour's key, each labelled by its edge, is
  planned.

## A repository an agent can work in

BehaviorProof is also the example of its own advice. Every rule an agent
needs to work here safely is written down, versioned with the code, and
changed only by pull request: the vision in this file, the words in
`CONTEXT.md`, the shape in `ARCHITECTURE.md`, the approved patterns in
`CONVENTIONS.md`, the reasons in `.agents/adr/`, and the exit criteria in
`DEFINITION_OF_DONE.md`. What works here becomes the kit other repositories
adopt.

Written rules inform an agent. Checks decide what lands. Each rule names the
check that fails when it breaks, or says it is checked in review, or says it
is a target that nothing enforces yet. When an agent gets a rule wrong twice,
the rule becomes a check, and the routes around the check, such as an inline
disable comment, are closed too (ADR 0012).

## The test of any change

Can a reviewer answer _"what does this PR change about product behaviour?"_
in one skim of the PR comment, without opening `report.json`? If a change to
the report, policy, or workflows makes that harder, it is wrong, however much
it improves the machinery.
