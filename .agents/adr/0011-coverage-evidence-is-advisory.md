---
status: accepted
---
<!-- behaviorproof-local -->

# Coverage evidence is advisory, read as data

The pull request's own CI test run records which lines each test ran and uploads this coverage evidence beside its test results. The trusted report workflow intersects it with the changed lines, so the record can name the tests that run them and the lines no test runs. The reach map stays the fallback wherever coverage is unavailable or incomplete. Design: `docs/design/code-to-test-linking.md`; rules: `docs/design/code-to-test-linking-contract.md`.

Why: the reach map is coarse (in dogfood state 14, in `docs/STATES.md`, one layout file reaches all 8 behaviours), and only a run shows what a test ran.

Cost: trust. The pull request controls the recorder and can forge the file, so coverage evidence is untrusted exactly as test results are under ADR 0007: found by the same lookup, read as data, never run (ADR 0001), and read by no gate. It sets no `reviewRequired`, hard failure, gap or status, and a missing or refused file never delays the report.

Decided later: coverage evidence is a separate file with its own artifact hash. The ADR 0003 approval digest covers all of `report.json`, so none of the coverage enters `report.json`. `report.json` and its digest stay unchanged, and coverage that arrives, is replaced, is refused or is removed never reopens an approval. No gate reads coverage. Coverage tests are capped at 20,000, matching capture's cap, and rows are filtered against captured test IDs before the cap.

Considered: recording on the trusted runner (runs pull-request code beside the write token); letting coverage clear or fail a gate (ADR 0007's reason); a finer hand-written reach map (nobody keeps it true); static import graphs alone (they show what could run, not what ran); hashing `report.json` without its coverage part (approval would bind part of the report, not all of it).

Limits: running a line is not checking it. Only executable code counts; comments and lines the recorder cannot classify get no claim. A server line belongs to a test only when the server served that test alone. Only each page's main browser session is recorded. Showing coverage can turn a one-line record into a full one. This amends ADR 0006.
