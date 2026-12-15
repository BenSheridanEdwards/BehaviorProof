---
status: accepted
---
<!-- behaviorproof-local -->

# Test results are not capture

Backend behaviours are proven by Cucumber scenarios that run against real services in the consumer's own CI. BehaviorProof cannot read that proof from source alone. The text of a Then step says nothing about what its step definition asserts, and tags and runner configuration decide whether a scenario runs at all. So a backend scenario has two inputs. Capture stays static and reads the scenario source, as it reads Playwright source. The consumer's CI runs the suite and emits test results for the commit, and BehaviorProof reads those results beside capture, never as part of it. BehaviorProof never runs the suite itself, and the trusted workflow still never checks out or runs pull-request code (ADR 0001). Browser tests do not change: they are read from the code, and nothing is run.

Each scenario entry shows what the run checked in one line, such as "Event · features/payment.feature:12 · ran · 3 fields asserted". A scenario that did not run cannot be pinned and is not proof. A timeout is a hard failure, written as a sentence. A Then step with no assertion behind it is a gap. Missing results never delay or refuse a report: the entry says "No test results for this commit yet", and the report updates itself when results arrive. There is no replay. The evidence is what the results for that commit contain, and nothing else.

Considered: (a) running the suite on the trusted runner, rejected because it would execute pull-request code beside the write token; (b) static capture of feature files and step definitions alone, rejected because a scenario whose steps assert nothing would count as proven, and because step definitions are usually in another language; (c) a separate product for backend tests, rejected because one behaviour can be proven from more than one edge and must appear once.

Amended before the results reader was built: A pull request's test results come from its own CI run for its head commit. That run executes pull-request code, so its results are untrusted input, like the PR description. The trusted workflow reads them as data and never runs them. It reads one named artifact from one named workflow. Both names are inputs of the trusted report workflow on the default branch, never the head config. The run must be a `pull_request` run in this repository for the pull request's head SHA. The latest completed attempt wins. The artifact passes a `.strict()` zod schema and a size limit, and it must name the same commit. Anything else is unreadable, and unreadable results count as no results. `report.json` records the run, the attempt, and a SHA-256 of the artifact, so the report digest covers the results it read. Results from the default branch never touch a pull request's status; they feed only **Stale** in the snapshot.

Results can hold a pull request. They never make one green on their own. A passing result only lets a test count as proof, and every scenario a pull request adds or changes already needs approval in blocking mode (ADR 0009). So a passing result moves the status from waiting for test results to waiting for approval, never to green. A pull request can still forge results that hide a failure. The team's own CI check and the Stale snapshot from `main` defend against that, not this gate.

"No test results for this commit yet" and "did not run" are different. No results means not proven yet: the report posts at once, the status is pending in blocking mode, and no approval box renders until results arrive. Results that show a test did not run, or that have no row for it, mean the test is not proof. Then the existing rules apply. An accepted behaviour proved only by tests that did not run, or with no passing proof, is a hard failure. A new scenario that did not run is not pinned. A timeout is a hard failure, written as a sentence. A Then step with no assertion behind it is a gap. A result row that matches no captured test is ignored and listed in `report.json`. Results never add a test or a behaviour. A test passes when it ran and no row failed or timed out after retries.

A result row joins a captured test only by its test ID, which the adapter computes from the same path, suite titles, and title that capture hashes. A line number is provenance, never identity. Whether a test needs results is a property of the adapter that captured it, never of config. Browser tests never need results.

The summary line gains one mode tail, `blocking: waiting for test results`, after `blocking: cannot be approved until repaired` and before `blocking: waiting for approval`. Segment 10 also counts added or changed tests whose results show they did not run. When results arrive, the report re-renders, its digest changes, and any earlier approval reopens (ADR 0003). The report workflow also runs when the named test workflow completes, whatever its conclusion. Each run looks up the results for the head commit itself, so the order in which capture and tests finish does not matter. The cost is an `actions: read` permission and a dependency on Actions artifact storage for results, though not for capture.

These defaults stand until a later decision changes them. First, only a pull request that adds or changes a scenario waits for test results. Once results exist for the head commit, a timeout or proof that did not run on any accepted entry still hard-fails, whichever pull request it is. Second, when a pull request changes the workflow that produced its own results, which is when the run's `workflow_run.path` is one of the pull request's changed files, `reviewRequired` is set and the record says so. Third, the results reader is built and tested alone, against a synthetic results file. The Cucumber adapter, which emits and needs results, is separate adapter work; capture of `.feature` files has shipped, and its results adapter is still planned. Each entry whose proof uses a pull request's own results carries one source sentence, exactly: "Test results are from this pull request's own CI run."

Considered: (d) letting a pull request's own results clear the gate alone, rejected because the pull request controls the workflow that writes them; (e) reading only default-branch results, rejected because a new scenario could never be proven in the pull request that adds it, and each pull request stands on its own; (f) holding the report until results arrive, rejected by this ADR's rule that missing results never delay a report.

Amended for #501, decisions 1 to 3: Each results row may carry an optional
`steps` array for Background and scenario steps. Parts share the row's test
ID; outcome collapse stays unchanged. A step definition reports distinct
asserted field names with
`this.attach(JSON.stringify(["amount","currency","status"]), "application/vnd.behaviorproof.asserted+json")`.
The adapter counts distinct names per step. BehaviorProof never reads step
definitions or counts data-table rows as assertions. A passed Then part with
no asserted fields gives a gap, never a loss of proof. A passed scenario
remains proof; changing that needs a later decision.
