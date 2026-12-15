# Code-to-test linking

Status: built and shipped. The package ships a browser recorder,
`behaviorproof/playwright`, and the `coverage` command (ADR 0023). The
fixture records its own suite in CI, and a React sample records its run with
the shipped recorder. Not yet turned on in this repository's report workflow.
Decisions: ADR 0011 (`.agents/adr/0011-coverage-evidence-is-advisory.md`),
ADR 0023 (`.agents/adr/0023-ship-the-playwright-recorder.md`) and ADR 0024
(`.agents/adr/0024-dev-tool-scripts-are-out-of-scope.md`). Exact contract:
[Contract notes](code-to-test-linking-contract.md).

## The problem

**Code changed under these behaviours** links changed code to behaviours
through the reach map (`src/reach.ts`), a coarse hand-written list of path
prefixes. In dogfood 14
(`docs/proof/dogfood/14-code-changed-under-behaviours.md`), one change to
`fixture/app/layout.mjs` says "8 need a look". The record cannot say which
tests run the changed lines, or that none do.

## The approach

The pull request's own CI test run records which lines each test ran:
browser code through Playwright's `page.coverage` (Chromium only), server
code through Node's built-in coverage. The shipped recorder records browser
code only; the fixture's own recorder also records its server. A source map, which links built code
back to the file it came from, maps both to repository lines. The run uploads
one coverage file beside its test results (ADR 0007). The trusted report
workflow intersects the changed lines with each test's lines.

## What it can and cannot claim

The recorder first sorts each source line into executable code or not.
Comments, blank lines and other non-executable text are never executable. A
line it cannot sort is unavailable. Each changed line then gets one outcome:

- **Run by tests.** Executable code on that line ran during a test. Running a
  line is not checking it.
- **Run only in setup.** It ran outside every test, such as at server start,
  and the recording is complete. No test can be named.
- **No test runs it.** The line is executable and the whole recording is
  complete: every expected project and shard reported, every page was
  collected, nothing was cut, and the file loaded and mapped.
- **Unavailable.** Everything else, including comments. The reach map stands
  in, labelled. A setup line in an incomplete recording reads "Observed in
  setup; per-test execution is unavailable".

A dev server's own scripts, Vite's client, the React plugin's refresh
runtime and its inline preamble, are outside product scope only when proved
against the installed tools (ADR 0024); so Vite's dev server with the React
plugin can give a complete recording. Only each page's main session is
recorded; any worker or out-of-process frame
that can run product code makes the recording incomplete. A server line
belongs to a test only when that test alone used the server between two
acknowledged cuts. Deleted lines keep the reach map. "No test runs it" means
no test that ran here, in its final attempt. The contract holds the exact
rules.

## Trust

The pull request controls the recorder, so the file is untrusted, as test
results are under ADR 0007. The trusted workflow finds it the same way, reads
it as data, and never runs it. No gate reads it: it sets no
`reviewRequired`, hard failure, gap or status. A missing or refused file
changes only the coverage lines; the report and status still post.

**Approval stays bound to all of `report.json` (ADR 0003).** `action.yml`
hashes all of `report.json`, and an approval holds only while that hash
holds. So coverage stays in its own evidence file, with its own artifact
hash, and none of it enters `report.json`. `report.json` and its approval
digest stay unchanged. Coverage that arrives, is replaced, is refused or is
removed never reopens an approval, so forged coverage cannot send an approved
pull request back to pending (decision 1).

## On the record

No new section, summary segment or status effect: the commit status text
keeps the reach map's count (see the contract). Invented example:

```markdown
- **Given** the user is signed in, **when** the user opens the sessions page, **then** the list of sessions is visible.
  1 test runs the lines you changed: `fixture/app/sessions.mjs:12-18`
- **Given** a session link is malformed, **when** the user opens it, **then** an error page is shown.
  Reach map fallback, not coverage: `fixture/app/layout.mjs`
- No test runs these changed lines: `fixture/app/sessions.mjs:30-31`
- Run only in setup, so no test is named: `fixture/app/layout.mjs:4-9`
- No line coverage for: `fixture/server.mjs`

Coverage is advisory and from this pull request's own CI run. Running a line is not checking it.
```

## Cost, adapters and rollout

Recording slows the test run. On the fixture, the one-worker recording run
took 1.72 times the normal run's median time. The
file is keyed by test ID and repository path, so the record stays
adapter-neutral; Cucumber and NativeProof adapters would need their own
recorders or keep the reach map.

The build goes in this order.

1. This design and ADR 0011.
2. The fixture records its own suite in CI, and the cost is measured.
3. The trusted reader and record lines, proven on the fixture.
4. A real Playwright suite, which the maintainer names.
5. Later, not designed here: a plain-English before and after for each
   changed test, then a test history from merged records.

## Decisions

The maintainer approved these. Supporting detail for each is in the
contract's "Decisions" section.

1. **Approval and the digest (ADR 0003).** Coverage goes in a separate
   evidence file with its own artifact hash. `report.json` and its ADR 0003
   approval digest stay unchanged. Not chosen: hashing `report.json` without
   its coverage part, because approval would then bind part of the report,
   not all of it.
2. **The real suite.** Prove it on the fixture first. A real Playwright suite
   that the maintainer names comes next.
3. **The fixture's shape.** Pages render per request and inline browser
   scripts move into files. All behaviours and the committed inventory and
   compare outputs stay unchanged. This is done.
4. **Who ships the recorder.** First decided: the recorder stays
   fixture-local. Reversed on 10 December 2026 (ADR 0023): the package ships
   the browser recorder, so a Playwright suite over a React or TypeScript app
   links its code to its tests with one config line. Server recording stays
   fixture-local.
5. **A tracking issue.** One issue tracks the build, opened before the first
   build slice.
6. **Single-worker server isolation.** One Playwright worker for the
   fixture's recording run only, with its timing published in its pull
   request. It decides nothing about faster CI.
7. **The coverage test cap.** Coverage tests are capped at 20,000, matching
   capture's cap, not the results file's 100,000. The trusted reader filters
   rows against captured test IDs before it applies the cap.
