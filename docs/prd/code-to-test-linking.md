# Link app code to the tests that run it

- **Decision:** [Code-to-test linking design](../design/code-to-test-linking.md), ADR 0011, ADR 0023 and ADR 0024

## Intent

When a pull request changes React or TypeScript code that a Playwright test
runs, the record names that test under the behaviour it proves. Setup is one
line in `playwright.config.ts` and a normal test run. Coverage stays advisory:
it never sets a status, a gap or an approval state, and an incomplete
recording never claims that no test runs a line.

## Behaviours

- **One config line records each Chromium test's browser code, mapped through source maps to the repository lines it ran.**
  - Proved by [the one config line records a test's browser code, and coverage maps it to the component lines the test ran](../../test/playwright-recorder.test.ts)

- **A recording the recorder cannot fully collect or map is marked incomplete, and still names the tests that ran.**
  - Proved by [a second navigation, or a script outside the head tree, makes the recording incomplete but still names the test](../../test/playwright-recorder.test.ts)
  - Proved by [a source map built from other text gives no lines and marks the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [a source map without the source text gives no lines and marks the recording incomplete](../../test/playwright-recorder.test.ts)

- **The recorder never changes a test's result: a fault inside it marks the recording incomplete instead.**
  - Proved by [given the recording folder cannot be created, when passing tests run, then they pass, the recorder warns once, and no recording is read as complete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given the recording folder cannot be written, when a passing test runs, then it passes and the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given the browser refuses a second CDP session, when a passing test runs, then it passes and the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given the last write fails after the test body passed, when the test ends, then it passes and its unfinished dump reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given the done file cannot be written, when the worker ends, then the run passes and the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given one of two workers cannot write its done file, when the run ends, then it passes and the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given the user's test fails and the recorder's clean-up fails too, when the test ends, then Playwright reports only the user's error](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given stopping coverage never ends, when a passing test ends, then it passes quickly and the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given detaching never ends, when a passing test ends, then it passes quickly and the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given fetching a source map never ends, when a passing test ends, then it passes quickly and the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given a healthy test ends shortly before its timeout, when coverage takes half a second, then the test passes and the recording reads complete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given a project timeout of a second and a half, when a busy page holds coverage near the end, then the test passes with only its own outcome](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given only stopping coverage fails, when a passing test ends, then the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given only detaching fails, when a passing test ends, then the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given worker 0 can write nothing from its first write, when two workers run, then the run passes and the recording reads incomplete](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given a test fails once and passes on retry, when two workers and the restarted worker all record, then the recording reads complete](../../test/playwright-recorder-safety.test.ts)

- **The recorder stores only scripts from the test's own origin and fetches maps only from it, and the record reads the same.**
  - Proved by [given a page loads a script from another origin, when the test runs, then the dump keeps only its URL, no map is fetched from that origin, and the record is byte-identical](../../test/playwright-recorder-safety.test.ts)
  - Proved by [given the test has no origin, when a page loads a script from another origin, then the recorder keeps it and its map as before](../../test/playwright-recorder-safety.test.ts)

- **The config line leaves a test that does not use a page as it was: no browser launches for it.**
  - Proved by [a request-only test in a project whose browser is not installed passes with the config line, as without it](../../test/playwright-recorder.test.ts)

- **Evidence names only the commit that was checked out for the run.**
  - Proved by [coverage refuses a checkout that is not BEHAVIORPROOF_HEAD_SHA](../../test/playwright-recorder.test.ts)

- **One local command turns a recorded run into a record that names the test running the changed line, and says the coverage is local.**
  - Proved by [report reads a local recording and names the test that runs the changed component line](../../test/playwright-recorder.test.ts)

- **Tests that import the recorder are read with no config, and adding the config setup writes narrows nothing.**
  - Proved by [capture reads a test that takes test and expect from behaviorproof/playwright, with no config](../../test/playwright-recorder.test.ts)
  - Proved by [tests that import behaviorproof/playwright are still read after setup writes its config](../../test/playwright-recorder.test.ts)
  - Proved by [adding the config setup writes narrows nothing, so the record reads exactly as main's](../../test/playwright-recorder.test.ts)

- **Setup's report workflow reads the coverage artifact with no further wiring.**
  - Proved by [the example report workflow reads coverage evidence from the Tests workflow's behaviorproof-coverage artifact](../../test/workflow.test.ts)

- **A Vite dev server's own scripts, proved against the installed tools, leave the recording complete; anything not proved exactly keeps it incomplete.**
  - Proved by [Vite's client, the React refresh runtime and the React preamble, proved against the installed tools, leave the recording complete](../../test/playwright-recorder.test.ts)
  - Proved by [an extra statement in Vite's client keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [code in place of a placeholder keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [a changed refresh runtime keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [an inline script that is not exactly the preamble keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [a wrapped call in Vite's client that imports its wrapper from an app module keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [a wrapper that is not inside import(...) keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [a wrapper inside import(...) that closes at the wrong bracket keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [an injectQuery import from an app module keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [a wrapper whose second argument is not 'import' keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [a preamble base that carries code keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [a changed string that is not an import's module keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [template text filled with a quote keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [Vite's client text at a path that only contains the namespace keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [Vite's client text from another origin is not proved and keeps the recording incomplete](../../test/playwright-recorder.test.ts)
  - Proved by [a script that names a source map is never taken as the preamble](../../test/playwright-recorder.test.ts)
  - Proved by [tools installed above the repository are not used to prove a script](../../test/playwright-recorder.test.ts)

- **A complete recording that accounts for a changed file leaves no "can't tell which other behaviours it reaches" line for it.**
  - Proved by [report reads a local recording and names the test that runs the changed component line](../../test/playwright-recorder.test.ts)
  - Proved by [a changed comment and blank line need no outcome in a complete recording](../../test/playwright-recorder.test.ts)
  - Proved by [with no reach map, complete coverage showing no test ran the file says so and needs no setup link](../../test/report.test.ts)
  - Proved by [with no reach map, an incomplete recording keeps the line that other behaviours may be reached](../../test/report.test.ts)
  - Proved by [in an incomplete recording, changed lines with no code stay unavailable](../../test/coverage.test.ts)
  - Proved by [in a complete recording, changed lines with no code need no outcome](../../test/coverage.test.ts)
  - Proved by [a map entry on a line's indentation stands for the code after it](../../test/playwright-recorder.test.ts)

- **An incomplete recording says so, says why where the recording knows, and, where a second run can complete it, says to run the tests again. Only a repository with no recording gets the advice to link app code.**
  - Proved by [an incomplete recording says so and what to do, not how to link app code](../../test/first-run.test.ts)
  - Proved by [with no recording at all, the advice to link app code stays](../../test/first-run.test.ts)
  - Proved by [the short record of an incomplete recording says so too, not how to link app code](../../test/first-run.test.ts)
  - Proved by [an incomplete recording a second run can complete says to run the tests again](../../test/first-run.test.ts)
  - Proved by [a recording too big to record in full gives its reason and no advice to run again](../../test/first-run.test.ts)
  - Proved by [recorded code that cannot be traced to this commit gives its reason and no advice to run again](../../test/first-run.test.ts)
