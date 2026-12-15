---
status: accepted
date: 2026-12-10
---
<!-- behaviorproof-local -->

# Ship the Playwright recorder

## Context

ADR 0011 built the coverage reader, but the package shipped no recorder. Only
the fixture recorded its run, so in every real repository the record could not
say which tests run changed app code. On 10 December 2026 Ben Sheridan-Edwards
decided the simplest case must work out of the box: someone changes a bit of
React or TypeScript code, a Playwright test runs it, and the record names that
test. This reverses decision 4 of the code-to-test linking design, which kept
the recorder fixture-local.

## Decision

The package ships a browser recorder at `behaviorproof/playwright`. It
re-exports Playwright's `test` and `expect`, and wraps the `page` fixture to
record each Chromium test's page through `page.coverage`. A test that does not
use `page` gets no browser from the recorder. Any other page the worker's
browsers open, and any browser a test launches itself, makes the recording
incomplete. A user takes `test`
from it, or adds one line to `playwright.config.ts` that maps
`@playwright/test` to it through the shipped `playwright.tsconfig.json`, so
test files need no edit. `behaviorproof coverage` turns the recording into
the evidence file the contract defines, reading each script's source map so
TypeScript and JSX built by Vite map back to repository lines. `report
--coverage` also reads that file or the recording folder for a local record.

The recorder records no server code, no other browser and no page a test opens
itself; the evidence file says so by clearing `complete`. A script that maps to
a path outside the head tree clears `complete` too, because the trusted reader
refuses a complete file that lists any omission. The trust and policy rules of
ADR 0011 do not change: coverage is advisory, read as data, and sets no status,
gap or approval state.

The recorder is a guest in the user's test run, so two rules bind it:

- **The recorder never changes a test's result.** Whatever fails inside it, a
  file it cannot write, a CDP session the browser refuses, coverage that
  cannot start or stop, a map it cannot fetch, a busy page that does not
  answer, the test runs once and keeps its own result and its own error.
  After the test body the recorder waits at most two seconds in all; what
  it could not collect by then is lost, and the recording says so.
  Playwright tears a test's fixtures down in a time slot of its own,
  starting from zero, as long as the longer of the test's and the project's
  timeouts (`afterHooksSlot` in `worker/workerProcessEntry.js`, checked in
  1.62.1, the oldest version this package is built and tested with, and
  1.66). So a test that ends close to its timeout keeps its recording. The
  recorder takes at most half of that slot, which matters only when a
  timeout is under four seconds. One known limit: `afterEach` hooks run
  first in the same slot, so a test with a short timeout, slow `afterEach`
  hooks and a page still busy at its end can still time out in teardown.
  Measured: with a 4-second timeout, an `afterEach` hook that takes 2.5
  seconds and a busy page, the test times out where it passes without the
  recorder. The recorder before this rule did the same. Each fault makes the recording
  incomplete: the dump says `browserIncomplete`, or the reader finds a dump
  that never finished or a worker whose done file still says incomplete. A
  test's dump and each worker's done file are written first in that
  incomplete form and replaced whole at the end, so a failed last write never
  reads as complete. Each dump and done file names its worker process.
  Within one `playwright test` run, Playwright numbers the worker processes
  from 0 with no gaps, a worker restarted after a failed test taking the
  next number, so a missing number below the highest one is a worker that
  wrote nothing, and the recording reads incomplete. UI mode and the test
  server the VS Code extension uses keep counting across runs and keep the
  output folder, so there a folder cleared between runs can read
  incomplete; that comes from reading Playwright's code and was not run. The recorder warns once per worker process.
  Playwright starts a new worker process after each failed test, so a run
  with failures can print one warning for each.
- **The recorder stores only scripts from the test's own origin.** When the
  test has a `baseURL`, a script the reader would skip because it is not a
  file and not from that origin keeps only its URL, and a source map is
  fetched only from that origin. The rule is the reader's own, so a record
  reads exactly as before, and the user's run makes no request to another
  host for us. The one exception: a script from the test's origin whose map
  is on another host now has no map, so the recording reads incomplete as
  `no-source-map`, never complete. A test with no `baseURL` keeps every
  script, as before.

Capture reads `behaviorproof/playwright` whatever `playwrightImports` lists,
so the recorder's import is never part of a config's scope, and adding the
config `setup` writes never narrows what capture reads.

The package gains an `exports` map for `behaviorproof/playwright`. It keeps
`./dist/*`, so existing deep imports still resolve. The recorder imports
`@playwright/test` from the consumer's own install; it is not a dependency,
because the two runtime dependencies rule stays.

This repository proves the case in CI with a small React and TypeScript
sample, `sample/react-checkout`, built by Vite. It adds four dev dependencies,
all MIT licensed: `react` and `react-dom` for the component, `vite` to build
and serve it (the version vitest already uses), and `@vitejs/plugin-react`
for its JSX transform, as a real Vite app has.

## Consequences

Under Vite's dev server every recording is incomplete: Vite serves its own
client and React refresh modules, and an inline script in the page, none of
which map to a repository file. "Run by tests" still names tests. "No test
runs it" and "Run only in setup" never appear for such a run until the
contract treats those tool modules as outside product scope, like
`node_modules`. That is a separate decision.

Recording slows a run and writes into Playwright's output folder. One case
stays open: if the highest-numbered worker process of a run can write
nothing at all, from its first write, no file shows it existed, and the
recording can read complete without its tests. What the user sees then is
one warning line in that worker's test output, `BehaviorProof recorder:
… The coverage recording is marked incomplete`, while the record says the
recording is complete. The fixture
keeps its own server recorder; its browser evidence now comes from the same
builder.
