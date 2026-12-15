# Code-to-test linking: contract notes

Exact rules behind [the design](code-to-test-linking.md), ADR 0011
(`.agents/adr/0011-coverage-evidence-is-advisory.md`) and ADR 0023. The
shipped browser recorder (`src/playwright.ts`), the evidence builder
(`src/recording.ts`) and the fixture's server recorder are built. The trusted
reader is built; not yet turned on in this repository's report workflow.

## File

One zip with one `.json` entry. Every object is `.strict()`. The zip, entry
and JSON limits and checks are the results file's (ADR 0007): 10,485,760
bytes declared, downloaded and unpacked, the same checks in the same order. A
refusal reason reads like the results reader's, with "coverage" for
"results".

| Field           | Rule                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `schemaVersion` | exactly `1`                                                                                                                                                  |
| `commitSha`     | 40 lowercase hex, from the checkout that ran, equal to the head SHA                                                                                          |
| `complete`      | boolean; `false` whenever any rule below says incomplete                                                                                                     |
| `executions`    | 0 to 20,000 `{ project, shard, reported }`, declared before the run from the suite's config; empty only when `complete` is `false`; strings 1 to 4,096 chars |
| `recorded`      | up to 20,000 `{ path, executable }`: files loaded and mapped; `executable` is a `lines` list                                                                 |
| `tests`         | up to 20,000 `{ testId, files }`, capture's test cap (decision 7); `testId` 1 to 4,096 characters                                                            |
| `files`         | up to 20,000 per test, `{ path, lines }`                                                                                                                     |
| `shared`        | up to 20,000 `{ path, lines }`: lines run outside every test                                                                                                 |
| `path`          | 1 to 4,096 characters, repository-relative, in the head tree                                                                                                 |
| `lines`         | up to 20,000 pairs `[start, end]`, 1-based and inclusive, whole numbers 1 to 10,000,000, `start ≤ end`                                                       |
| `omitted`       | at most one `{ reason, count, testId?, path? }` per reason; `count` a safe integer (0 to 2^53−1); the examples are the first in order                        |

`reason` is a closed set: `tests-cap`, `files-cap`, `lines-cap`,
`byte-budget`, `no-source-map`, `not-classified`, `not-in-head`,
`execution-missing`,
`browser-incomplete`, `server-unavailable`. These are not capture's
`overCaps`. They never enter capture's caps, policy gaps, `reviewRequired` or
hard-failure reasons.

## Order and duplicates

One fixed order, by UTF-16 code unit, for every list. `executions` by
`project`, then `shard`. `recorded`, `shared` and each test's `files` by
`path`. `tests` by `testId`. `lines` by `start`, merged so no two overlap or
touch. `omitted` in the reason order above. Keys are unique. The producer
merges duplicates before sorting; the reader refuses a file with a duplicate
or an entry out of order. Omission examples are picked after sorting. The
record renders in this same order.

## Completeness

`complete` is one flag for the whole file. The recorder cannot say which
paths a gap affects, so any gap clears it: an execution not `reported`, any
cap or byte-budget cut, any `browser-incomplete`, `server-unavailable`,
`no-source-map`, `not-classified` or `not-in-head`. A complete file lists no
omission, and the trusted reader refuses one that does (ADR 0024). A script
outside the repository counts as `not-in-head` unless it is outside product
scope: `node_modules`, another origin, or a dev tool's own script proved
under "Dev tool scripts". When it is `false`, the record makes no "no test runs" and no
"run only in setup" claim anywhere: both say no test ran a line. "Run by
tests" stands.

## Producer

1. Head commit. The job checks out `github.event.pull_request.head.sha`, not
   the merge commit the checkout action builds by default, checks
   `git rev-parse HEAD` equals it, and writes it. In the maintainers' private
   repository, the `fixture` job uploads the `fixture-coverage` artifact, and
   the repository's own report workflow still sets no `test-workflow`.
2. Execution key. An execution is one project in one shard. Within it, a
   run is one test ID at one repeat index (Playwright's `repeatEachIndex`).
   Keep the final retry of each run. A missing final snapshot is
   `execution-missing`.
3. Union across runs and executions by `testId`, then by `path`.
4. Merge ranges, sort, apply the entry caps, record each cut.
5. Serialise. Reserve the largest serialisation the `omitted` schema allows.
   If the rest is over budget, drop tests from the end of the order until it
   fits, and record `byte-budget`. If the file is still over budget with no
   tests, emit only `schemaVersion`, `commitSha`, `complete: false`, empty
   lists, including `executions`, and `omitted`. The reader accepts this
   form.

## Line mapping

V8, the JavaScript engine, reports ranges as UTF-16 code-unit offsets into
the script text, half-open (`start` included, `end` not), nested, the
innermost winning. An offset ran when its innermost count is above zero. A
source-map segment is one mapping entry: a position in the built script,
with or without a source line and column. Every entry bounds a span, which
runs from it to the next entry on that generated line, or to the line's end.
Source-map lines and columns are 0-based UTF-16; record lines add 1.

A mapped position does not show that a line holds code: V8's outer script
range also covers comments and whitespace. So the producer classifies text
before it marks any line. In the script V8 ran, it finds the positions that
hold executable code. In each source file, it finds the lines that hold
executable code; comments, blank lines and other non-executable text are not
executable. The build PR chooses the parser.

- A source line is `executable` when the source file's classification says it
  holds executable code and a mapping entry whose span holds executable code
  maps to it. The entry stands at the first token in its span: an entry at
  indentation stands at the code that follows it on that line (ADR 0024).
- An executable line ran when that token lies in a range whose innermost
  count is above zero. Only the innermost range covering that
  executable code decides. A comment or blank line never runs, even inside a
  positive outer range.
- A span whose entry has no source position never marks a line.
- A source line the producer cannot classify is not `executable` and never
  run, so it is unavailable and keeps the reach map. A script it cannot
  classify is dropped as `not-classified`.

A script names its map in its last `sourceMappingURL` comment: an inline
`data:` URL, or a URL the recorder fetched while the page was open. With an
origin, the recorder fetches a map only from that origin. Each map
source resolves against the map's URL, or the script's URL for an inline map,
then to a repository path through the folder the web server serves from (the
Playwright config's folder) or Vite's `/@fs/` prefix. A source under
`node_modules`, outside the repository or on another origin is outside
product scope and is skipped. A source whose `sourcesContent` differs from the
head file, or that has no `sourcesContent`, is `no-source-map`: only the text
shows the map was built from the head file. A source file is classified by the TypeScript
parser for its extension (`.ts`, `.tsx`, `.js`, `.jsx` and the module forms);
any other extension, or a syntax error, is `not-classified`. A map that names
no source the head tree holds marks no line.

A script with no map maps to itself only when its URL names a repository
file and its recorded text equals that file in the checkout; each executable
position maps to its own line. Otherwise that
path is not `recorded`. Other unmapped code is dropped as `no-source-map`. A
path not in the head tree is dropped as `not-in-head`. A wrong map gives
wrong lines, and the trusted side cannot tell.

## Dev tool scripts

A dev server's own scripts are outside product scope, like `node_modules`,
only when `coverage`, or `report --coverage` given a recording folder, proves
them against the install that the Playwright config's folder resolves, as
Node finds packages but never above the repository root (ADR 0024). The proof runs
in the consumer's test job, never on the trusted side.

- A script on the page's origin at a path ending `/@vite/client` must match a
  `.js` or `.mjs` file in the installed `vite` package's `dist/client`. One at
  a path ending `/@react-refresh` must match one in the installed
  `@vitejs/plugin-react` package's `dist`.
- Match means token by token, as the TypeScript parser reads both texts, so
  comments and whitespace do not count. Only these may differ: a `__NAME__`
  placeholder (capitals, digits and underscores) filled with a JSON value; a
  placeholder inside a template part filled with text that holds no quote,
  backtick, `$`, backslash or line break; a string after `import` or `from`,
  which Vite rewrites to a URL; a leading
  `import { injectQuery as __vite__injectQuery } from "/@vite/client";`,
  naming exactly Vite's client under the default base; and, only with that
  import, `__vite__injectQuery(<argument>, 'import')` directly inside
  `import(`, closing at that import's own `)`. One wrapper at a time. Every
  other token must be equal, a node with no text is not a token, and a text
  that does not parse never matches.
- A script with no `sourceMappingURL` must equal, character for character,
  the `preambleCode` the installed `@vitejs/plugin-react` exports, with
  `__BASE__` replaced once by a path made of letters, digits, `.`, `_`, `-`
  and `/`.

Anything else stays in scope and, with no head file, is `not-in-head`:
`/@id/` virtual modules, other plugins, other inline scripts, tools
installed above the repository root, and a tool script that a new tool
version serves in a form this proof does not yet know. `@vitejs/plugin-react-swc`
alone stays in scope; with `@vitejs/plugin-react` also installed, its refresh
runtime and preamble match that package token for token and are proved.

## Browser

Chromium only, and only each page's main session. The shipped recorder
records only the page each test gets from Playwright's `page` fixture, and
gives no browser to a test that does not use it. It tracks every page the
worker's browsers open: any page it did not record, from
`browser.newContext()`, `browser.newPage()`, `context.newPage()`, a
`beforeAll` hook or a page shared across serial tests, and any browser a test
launches itself, is a lost document for the whole worker. A project with no name is named
`default`. The executions it declares are every configured project in every
shard of the run. Other browser projects are
not recorded, so their executions are not `reported`. The recorder collects
each page's coverage before it closes. Any main-frame navigation after the
first, any page closed before collection, and any popup that ran before
recording started is a lost document: `browser-incomplete`. So is any
dedicated, shared or service worker, and any out-of-process frame, that can
run product code. Those contexts are unsupported; their code keeps the reach
map.

With an origin, a script that is neither a file nor from that origin is
stored with its URL only: no text, no counts. The reader skips such a script
either way. Without an origin, every script is stored in full.

The recorder never changes a test's result, with one known limit below. A
fault inside it marks the
recording incomplete instead: the test's dump says `browserIncomplete`, its
dump stays `finished: false` (read as `execution-missing`), or the worker's
done file stays `browserIncomplete`, which each worker writes first and
replaces only when it ends well. After the test body it waits at most two
seconds, and at most half of Playwright's fixture teardown time, and marks
the recording incomplete when that runs out. The known limit: `afterEach`
hooks run first in that teardown time, so a test with a short timeout, slow
`afterEach` hooks and a page still busy at its end can still time out in
teardown (measured with a 4-second timeout and a 2.5-second `afterEach`).
The recorder before this rule did the same. A recording folder that cannot be created holds no
recording, and `coverage` refuses it.

Each dump and done file names its Playwright worker process, `worker`,
numbered from 0 in each `playwright test` run. When every declared execution reported, a
number missing below the highest one in a shard is a worker that wrote
nothing: `execution-missing`, and `coverage` names the worker. Files that
name no worker, from older recorders, are not checked. The highest-numbered
worker writing nothing is not caught.

## Server cuts

Before and after each test the recorder asks the server to cut and waits for
the acknowledgement. The server saves and resets its counters, and answers
only when no request is in flight. Lines outside a start and end cut go to
`shared`. An unacknowledged cut is `server-unavailable` for that test. A
server with background timers cannot meet this. Counters reset only in the
unprivileged recording run.

## Trusted reader

It reads one `git diff --unified=0 --no-renames` between capture's exact refs
and three-dot range, at most 10,485,760 bytes, never the display diff capture
cuts at 200,000 characters. Head-side ranges of added and replaced lines are
the changed lines. It indexes them by path once, then walks each sorted list
once, interval against interval. It makes no Git read per row. Past the read
cap, if Git fails, or on any refusal while processing the file, every path
keeps the reach map and the report and status post as usual.

Before it intersects anything, the reader keeps only the `tests` rows whose
`testId` is a captured test ID, then caps the rows it keeps at 20,000
(decision 7). So the reader's cap never drops a row that could join.
Filtering decides only which rows can name a test. A filtered-out row's lines
still ran here, so they never support "No test runs it" or "Run only in
setup".

## Per changed line

- _Run by tests_: some test's ranges hold it.
- _Run only in setup_: `complete` is `true` and only `shared` holds it.
- _Observed in setup; per-test execution is unavailable_: `complete` is
  `false`, `shared` holds it and no test does.
- _No test runs it_: `complete` is `true`, the path is `recorded`, the line
  is executable, and nothing holds it.
- _Not code_: `complete` is `true`, the path is `recorded`, the line is not
  executable, and the head source holds no token on it, as the TypeScript
  parser reads the head file on the reader's side: a blank line or a
  comment. It cannot run, so it gets no outcome, is not listed, and keeps no
  reach map (ADR 0024). A line that holds a token but has no outcome, such as
  a type or code a map does not cover, stays unavailable.
- _Unavailable_: anything else.

## On the record

- An accepted behaviour whose test did not change and ran a changed line goes
  under **Code changed under these behaviours**, naming only those tests:
  "N tests run the lines you changed".
- A behaviour whose test changed stays under **Behaviour intent changes**, as
  `src/reach.ts` places it, with its code line from coverage.
- A test that ran changed lines but backs no accepted behaviour gets its own
  line.
- Setup-only lines get one line: "Run only in setup, so no test is named",
  with their ranges. Incomplete setup lines get "Observed in setup; per-test
  execution is unavailable". The reach map supplies the behaviour links for
  those paths, labelled "Reach map fallback, not coverage".
- Unavailable paths get one line, "No line coverage for", and reach links
  labelled as fallback.
- "No test runs these changed lines" joins the section beside unmapped code.
- A file the recording accounts for, complete and with every changed
  executable line run by a named test or run by no test, gets no setup line
  ("can't yet link app code") and no "can't tell which other behaviours it
  reaches" line. A setup-only or unavailable line keeps the reach map. An
  incomplete recording accounts for no file.
- Where coverage is used, the source sentence appears once: "Coverage is
  advisory and from this pull request's own CI run. Running a line is not
  checking it."
- Lists follow the section's `FILE_LIMIT` in `src/report.ts`. Unlike the
  other lists, the rest of a coverage list is not in `report.json`, because
  coverage never enters it (decision 1). Overflow says `…and N more in ` followed by `coverage.json` in code
  formatting. For tests with no accepted behaviour, the extra tests say
  `- …and N more tests in ` followed by `coverage.json` in code formatting and a full stop.
- Today a pull request whose only change is code that reaches no behaviour
  gets the one-line record (ADR 0006). Coverage that names a test, an unrun
  line, a setup-only line or an incomplete setup observation counts as
  behavioural content and renders the full record. This amends ADR 0006.
- The commit status stays independent of coverage. Today the record's summary
  and the status description share one count of behaviours under changed
  code (`needALook` in `src/report.ts`). With coverage, the record's count
  follows the entries it shows, but the status description keeps the reach
  map's count, so coverage never changes status text. This is a deliberate
  exception to the shared-count rule in ARCHITECTURE.

## Decisions

The maintainer approved each decision below; this section gives the detail.

1. **Digest.** ADR 0003 binds an approval to the hash of all of
   `report.json`. So coverage goes in a separate advisory evidence file with
   its own artifact hash, and none of it enters `report.json`. `report.json`
   and its approval hash stay unchanged. Coverage arriving, being replaced,
   being refused or being removed never reopens an approval, and no gate reads
   coverage. Not chosen: hashing `report.json` without its coverage part,
   because approval would then bind part of the report, not all of it.
2. **Real suite.** The fixture comes first: it is in this repository and
   already runs Playwright in CI. A real Playwright suite that the maintainer
   names follows. The first real project BehaviorProof was tried on runs its
   tests on the `node:test` runner, not Playwright Test; some drive Chromium
   through the Playwright library. A recorder for it would therefore need `node:test`
   support. Capture now reads `node:assert` on awaited Playwright locator
   values.
3. **Fixture shape.** Pages were built when their modules loaded
   (`fixture/server.mjs`, `fixture/app/`), so most lines ran only in setup,
   and inline browser scripts had no file to map to. The fixture now renders
   pages per request and moves the scripts into files. Every fixture behaviour and the
   committed inventory and compare outputs stayed the same.
4. **Recorder home.** Superseded by ADR 0023 on 10 December 2026: the
   package ships the browser recorder; server recording stays fixture-local.
   The first decision read: it stays fixture-local and does not ship in the
   package. Issue #439 retired the restriction that kept shipped recorders
   Playwright-specific until a second real adapter existed
   (Ben, 3 November 2026). Python `unittest` is that adapter.
5. **Tracking issue.** One issue tracks the build.
6. **Single worker.** `playwright.config.ts` enables full parallelism, and the
   normal run keeps it. Only the recording run uses one worker
   (`playwright.coverage.config.ts`), which gives each test the server alone
   between cuts. The recording run took 1.72 times the normal run's median. It is
   fixture-only.
7. **Test cap.** Coverage `tests` are capped at 20,000, matching capture's
   cap: at most 20,000 distinct captured test IDs can join. The trusted
   reader keeps only rows whose `testId` is a captured test ID, then applies
   the cap, so the reader's cap never drops a row that could join. The
   producer does not filter against capture. When a run has more than 20,000
   tests, the producer's own cut can still drop a joinable row. That cut is
   recorded as `tests-cap` and clears `complete`, so the record stays safe.
