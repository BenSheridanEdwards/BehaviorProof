# Changelog

Issue and pull request numbers such as #60 refer to BehaviorProof's private development history, not to this repository's issues, so they are plain text.

## Unreleased

- Install the CLI from the public source archive by commit and keep the example workflows pinned.

## 0.9.0 — 2026-12-15

Release commit `7786906e4c5367cf2b7e901c8f13d1200ac29ca1` in the public repository. The `v0.9.0` tag points at `8deb058efb13b802f93b38ad8874c7d5c0146862`; see [`docs/RELEASING.md`](docs/RELEASING.md).

0.9.0 is BehaviorProof's first public source release. The README shows how to install it from GitHub.

It attaches one record to every pull request: the user-observable behaviours its end-to-end tests newly pin, change or unpin, in plain English. It reads Playwright, Cucumber, Python unittest, Swift XCUITest and script-style tests, runs from the `behaviorproof` CLI or the GitHub Action, and starts in advisory mode, which never fails a pull request. The package ships a Playwright recorder, so the record can also name the tests that run the code a pull request changes. To try it, read "Try it in a minute" in the README. BehaviorProof is under the Apache License 2.0.

Earlier versions were developed in a private repository. Their notes below are kept as history. The changes since 0.8.0 are:

- A declared change that its test proves now reads as good news. A sentence that ends in a quoted text ending in its own full stop, exclamation mark or question mark gets no second full stop after the quote. Under a "no longer proves" line and a "now proves" line, the record no longer adds "The test now proves something different.", which only repeated them. **Behaviour intent changes** carries 🔁 instead of ⚠️ when the pull request description was read and every change under it is declared and its own test proves the change. A change that is not declared, or whose test is skipped, may not run, did not run, failed, timed out or has no results yet, or whose outcomes cannot be compared, keeps the warning sign. Behaviour ids stay as they were.
- When a record says a behaviour changed or counts a behaviour as proven, and that proof comes from reading a test rather than from a result of running it, a line under its first line now says so: "Proof is read from the test code. BehaviorProof did not run the tests: check that your own test run passes." BehaviorProof never runs your tests, and a Playwright test that fails in your own run gets the same record as one that passes; until now nothing in the record said so (#724).
- A first run in your own repository now reads right. `capture` needs no `--base`: it compares with the remote's recorded default branch, then `origin/main`, `origin/master`, `main` or `master`, and prints one line naming the base it chose. An explicit `--base` always wins and prints nothing extra. A base Git cannot find gets one plain message that names it, says what a base is and gives `--base origin/main` as an example, in place of Git's own output; the exit code is still `2`. A folder that is not a Git repository, or a `--cwd` that does not exist, is named as such first. When tracked files have edits that are not committed, `capture` prints one note in the terminal saying how many, that BehaviorProof compares commits, and that committing them and running again includes them; `capture.json` does not change. When no pull request description is given at all (no `--pr-body-file` and no `PR_BODY`), the record calls nothing undeclared: no caution about the description, no **undeclared** badge and no hard failure for a missing declaration. It opens "**Behaviour changed.**" and says in one line that no description was given and how to give one. Capture marks such a run `noDescription`. That is only for a run on your own machine: in CI (`CI` or `GITHUB_ACTIONS` set to anything but empty, `false` or `0`), or with `--pr-body-file` given at all, even empty, a run with no description is an empty description, as before. An empty description that was given is still held to its declarations exactly as before, and every workflow BehaviorProof ships or installs gives one. When a recording exists but is incomplete, the record, full or short, says so, names why in plain words where the recording says, and, where a second run can complete it, says to run the Playwright tests again, in place of the advice to link app code; a repository with no recording keeps that advice. Records of a run with a description, and of a complete recording, do not change. In a run with no description, `report.json` gains `declarationProof.noDescription`, so its digest changes.
- `report --enforcement blocking` now reads a capture made with no pull request description exactly as one made with an empty description, so a CI system that sets neither `CI` nor `GITHUB_ACTIONS`, or a local capture reported in blocking mode, gets the strict record and never the softer local one; advisory mode reads as before. `capture --cwd` pointing at a file now says the path is a file, not a folder, in place of "Git is not installed"; that message now appears only when git itself cannot be found, and any other reason git cannot start is the system's own message with the folder named.
- The Playwright recorder no longer changes a test's result, except in one known case that is the same as before: a short timeout, slow `afterEach` hooks and a page still busy at the end can still time a test out in teardown. Before, a recording file it could not write, a CDP session the browser refused, or a done file it could not write failed the user's test or run, or added our error beside the user's own. Now each fault marks the recording incomplete and the recorder warns once per worker process. A page still busy when a test ends no longer times the test out: the recorder waits at most two seconds, in Playwright's own teardown time, then marks the recording incomplete. A test that ends close to its timeout keeps its recording. Each recording file now names its worker process, so a worker that could write nothing, or could not write its done file, makes the recording incomplete instead of complete; `coverage` names the missing worker. The last worker process to start writing nothing at all is still not caught. With a `baseURL`, the recorder also stores scripts from other origins by URL only and fetches source maps only from the test's origin, so dumps are smaller and the user's run makes no requests to third-party hosts for us. Records do not change, with one exception: a script from the test's origin whose source map is on another host now reads as having no usable source map, so its recording is incomplete (ADR 0023).
- The check now agrees with the record's **undeclared** badge. One rule decides whether a changed test is declared, and both read it (ADR 0025). A test the badge calls undeclared is named in the caution, is a hard failure in blocking mode and needs sign-off in advisory mode; blocking mode then offers no "Approve catalogue changes" box. Another changed test outmatches a changed test only by saying every word of the sentence it says and more, including a word of the sentence's When or Then. So a twin that only adds "checkout" from the sentence's Given no longer makes its sibling undeclared, and an untouched test never competes. A reviewer's intent review no longer moves the badge. `report.json` gains the undeclared-change reason for such a test, so its approval digest changes.

- The public repository checks every pull request on GitHub's hosted runners with the same checks a contributor runs (`public-ci.yml`), and a pushed `vX.Y.Z` tag that matches `package.json` publishes the npm package with provenance (`public-release.yml`). The private repository's own workflows stay out of the public copy.
- Under Vite's dev server with `@vitejs/plugin-react`, a recorded Playwright run is now complete, so the record can say "No test runs these changed lines". `behaviorproof coverage` proves Vite's client (`/@vite/client`), the React plugin's refresh runtime (`/@react-refresh`) and its inline preamble against the installed `vite` and `@vitejs/plugin-react`, token by token, and leaves them out like `node_modules`. Anything it cannot prove still makes the recording incomplete. In a complete recording, a changed blank line or comment no longer shows under "No line coverage for", and a line whose source-map entry sits on its indentation, such as Vite's `return;`, now gets its outcome. A file a complete recording accounts for no longer gets "Coverage names a test that runs changed lines in this file… can't tell which other behaviours it reaches" or "BehaviorProof can't yet link app code to the tests that cover it" (ADR 0024).
- BehaviorProof's home is now `BenSheridanEdwards/BehaviorProof`, and the package installs from npm as `behaviorproof`. The record's "How to link app code to its tests" link, the package's `repository`, `homepage` and `bugs`, the example workflows' `uses:` lines and the README point there. The README's "Try it in a minute", CLI and setup sections use `npm install --save-dev behaviorproof` and `npx behaviorproof`, with no clone. The package author has no email address. Security and conduct reports go through GitHub's private vulnerability reporting, or an issue that asks the maintainer for a private channel when that form does not open. Issue and pull request numbers from the private development history are plain text, not links. Only the record's Markdown changes: `report.json` and approval digests do not.

- A changed or new test reads "declared" only when a declaration reaches it. A declaration reaches a test the gate's own match takes as a candidate for it, unless another changed test says every one of the declaration's words this test says, and more. Then the declaration is about that other test. When a pull request changes the card and PayPal tests and declares only "pays by paypal", the card test reads **undeclared** and ends with "…and the pull request does not say so." Before, a looser word match called it declared. One sentence that covers both, such as "pays by card or by paypal" or "pays", still declares both. `report.json` `changeRecords[].declared` changes for such a test, so the approval digest changes too. Gaps, hard failures, sign-off and status do not change.

- A declared change to what an existing test checks now reads as plain Was and Now. The Now line is the sentence the pull request declared, as for a new test: accepted wording that fits the changed test still wins, and the captured sentence is the fallback. The record no longer prints "Breaks P8 (one title, one contract)". A declared change says only "The test now proves something different." (or "less"). An undeclared one says "The test proves something different under the same title, and the pull request does not say so." The verdict, `breaksContract`, gaps, policy and status do not change. Because a declared change's `changeRecords[].now` in `report.json` changes, its approval digest changes too.
- The package now ships a Playwright recorder, so the record can name the tests that run the code a pull request changes. Add one line to `playwright.config.ts` (`tsconfig: "./node_modules/behaviorproof/playwright.tsconfig.json"`), or take `test` and `expect` from `behaviorproof/playwright`, and run your tests. Each Chromium test's browser code is recorded and mapped through source maps, so TypeScript and JSX built by Vite map back to `src/*.tsx`. The new `behaviorproof coverage` command writes the evidence file for CI, and `report --coverage test-results/behaviorproof-coverage` gives a record on your own machine. An accepted behaviour whose code changed now reads "1 test runs the lines you changed: `src/Checkout.tsx:9`" instead of "BehaviorProof can't yet link app code to the tests that cover it in this repository". The example report workflow reads the `behaviorproof-coverage` artifact from your `Tests` workflow. Server code is not recorded, and under Vite's dev server every recording is incomplete, so the record names tests but never says no test runs a line. Coverage stays advisory and never changes the status (ADR 0011, ADR 0023).

- Four new end-to-end tests of BehaviorProof pin the record's four promises through the public capture and report commands: an added test reads as a new Given/When/Then behaviour with its file and title, a changed test shows what it checked before and checks now and whether the PR declared it, an accepted behaviour whose code moved under an unchanged test is listed under code changed, and a deleted test's behaviour is listed as no longer pinned. The record itself does not change.

- Use the record headings’ wording for new behaviour counts, and list changed test helpers without repeating the heading. A change to the reach map now appears under **Links between app code and behaviours changed**, in the record, the README and the read-a-record skill. The comment-only count names each file by its kind, as in “only comments or whitespace changed in 1 app file and 1 script”. Failed records describe missing links and proof in plain words. A saved reason that names a declared behaviour only by its ID now names it by its statement when the report holds it, and keeps the ID otherwise. Where coverage names no test for some changed lines, the record lists those lines and says the link comes from BehaviorProof's settings; it never says a whole file had no test run when a named test ran some of it. Without a reach map, a file whose every changed line coverage accounts for is not given the setup sentence: the record says coverage names a test that runs changed lines in it, so the setup sentence and its link appear once. With a reach map, a file the map leaves out reads “BehaviorProof's settings link no accepted behaviour to this file”, and adds that coverage names a test that runs changed lines in it when one does. A saved `report.json` without `code.reachUnknown` still renders its archived “reaches no known behaviour” count and line (ADR 0018). `report.json`, capture and approval digests do not change.

- The record's "missing from the catalogue" sentence now names each missing test once, by the test ID the gate captured, and never shows two different tests under the same label (#668). Before, it looked each test up in the assessment, so an assessment that grouped the tests differently could drop a name or show a made-up short test ID. A line number could also repeat another file's name, such as `a.spec.ts:2`. Labels are now compared as a reader sees them, and all are decided together. The record also shows a title with a character reference as the test wrote it: `A &amp; B` now reads "A &amp; B", where GitHub used to show "A & B", the same as a test titled `A & B`. This applies wherever the record shows titles and other prose, such as the caution's list of undeclared tests; a bare `&` and code are unchanged. Each `uncatalogued` entry in `report.json` gains a `testId` field. A `report.json` saved before it still renders: it names tests by path, line and title. Because `report.json` changed, the approval digest changes too: after upgrading, an approval on an open pull request in blocking mode may need to be given again.
- When a declaration whose outcome has a negative word, such as "never connects" or "is not visible", has no E2E proof and a test matches its words, the caution now names that test and the catalogue action: `Test "…" (path:line) matches its words. BehaviorProof counts a negative outcome as proven only by an accepted catalogue entry. If this test checks it, accept a catalogue entry with this behaviour's wording that links this test.` Before, it said only that a negative outcome needs its accepted catalogue entry, and named no test. The record names the test whose words match; it does not read whether that test agrees with the declaration, so the named test may assert the opposite. The test is the one main's own word match would choose if the outcome were not negative: the same 55% score, the same check that a named control is the one the test asserts, and the same ranking of tests that verify first. A skipped or failed test, or a declaration the catalogue already links, gets the previous line. The whole line, as written in the record, is at most 400 characters: the test's title and then its path are shortened, never the action. Nothing about proof changes: every count, verdict and failure is the same as before. `report.json`'s `cautionDetails` has a new optional `matchAt` field, which puts the sentence on its own line; it is there only when the line names a test, and no gate reads it.
- The caution puts each reason under a heading that says what was found: "This record is incomplete", "BehaviorProof couldn't match these changes to the PR description", "BehaviorProof found no E2E test that proves this declared behaviour", "BehaviorProof couldn't verify this catalogue entry's E2E proof", or "This record needs attention". Before, every caution read "This record is incomplete or inconsistent". A reason moves under "This record is incomplete" exactly when evidence BehaviorProof could not read could change it, decided from what that reason depends on. `report.json` has a new `cautionDetails` field that says what each reason found; it is there only when the caution has a reason, and no gate reads it.
- A record that fails only because tested behaviours are missing from the catalogue now says so. Before, the short record said only "Accept 2 new wordings after merge", and in advisory mode the commit status stays green, so nothing told a reader the record had failed. The short record's second line and the full record's line before the details now say "This record failed because 2 tested behaviours are missing from this PR's catalogue", name up to three of the tests that prove them by title and path, and say what clears it: accept their wordings, in this PR when the PR changes the catalogue file, by committing the catalogue the run generated. Each test is named once, by its captured test ID; two different tests never share a label, so a label they would share gains the line, and then the short test ID. They no longer say "after merge", because nothing accepts wording after a merge. When the caution lists other failures, the line says "also failed" and "To clear the catalogue failure". When the record fails and why it fails are unchanged.
- One rule now decides whether a deleted test's behaviour lost its proof (#620, #678). It lost it only when the test could prove at base and no head test proves the same evidence now: the same test under a retitle, another test its accepted entries name, or an unchanged test with the same test body, actions and outcomes (the same source hash, which leaves out the title). A head test that needs results proves only once they passed, as the catalogue check already ruled, and a shared title alone vouches for nothing. The review's gap, the "Behaviour changed" opening, the catalogue check and the record's sections follow the same rule, so a record never says "Still pinned" beside the catalogue's hard failure; a lost entry names a head test that would prove it once its results pass ("still waits for results"). Before, a same-title test that was skipped, failed or did not run hid the loss, a same-title test that checked something else called the behaviour still pinned, and the section listed every deleted test even when another test still proved its behaviour. A deleted test whose behaviour another head test proves now appears under "Deleted tests whose behaviour is still pinned", naming that test. A deleted test that could not prove at base appears under the new "Deleted tests that proved nothing" section, counted as summary segment 16, with no gap; its line says what evidence it lacked (skipped, an unread skip state, only failure guards, uncalled exports, no action as the user, no checked result) without guessing why. A deleted test that needs results counts as lost, because results describe only the head commit; the opening now says "Behaviour changed" for it too. A deleted test in two or more accepted entries reads once per entry, each decided with its own proof and keeping its own wording, so one entry can be lost while another is still pinned. A deleted script's link in these sections names the base commit capture read, or no commit when the report has no `--repository`, `--base` and `--head`. Head tests are indexed by proof signature once per capture, so judging deletions stays linear in the suite. `report.json` change records gain the optional `provedNothing` field, naming the missing evidence, `waitsFor`, naming that waiting test, and `acceptedEntries`, one per entry.

## 0.8.0 — 2026-12-08

Release commit `b57eceda1669265ec8507e5cbf59e81a9946f744`. Tags `v0.8.0` and `v0.8` point at it; see [`docs/RELEASING.md`](docs/RELEASING.md).

The record now opens with its answer: do the E2E tests prove what the pull
request says changed, and how many of those behaviours they prove. A pull
request with nothing behavioural in it gets a one-line record that says
whether its "Behaviour change: none" holds. When BehaviorProof could not read
some evidence, the record says so and makes no claim that depends on it.
A declaration is no longer proven by a test of the opposite outcome or of a
different control, and a test that may not run no longer counts as proof.
Cucumber scenarios can now be proven: the new `results --cucumber` command
turns a Cucumber JSON report into a results file, and a scenario counts as
proof only when its results show it passed. The new `setup` command writes a
starting config, catalogue, workflows and agent guide. `history --key` lists
the accepted changes to one behaviour. An optional cited assessment can use
OpenAI or Anthropic; it never changes proof or approval. BehaviorProof is now
under the Apache License 2.0.

`report.json` has a new `signOffGaps` field: how many of its gaps ask for
sign-off. It is there only when at least one does, and no gate reads it.
`report.json` also stores a "Behaviour change: none" declaration in
`declarationProof.none`. The approval digest is a hash of `report.json`, so
these fields change it. An approval on an open blocking-mode pull request may
need to be given once more after upgrading.
Two other changes can need action when you upgrade. A report that runs under a
custom token needs the new `report-bot-login` input; when that token posts
under another login, such as a GitHub App, also set `reportBotLogin` in the
approve workflow to the same login. An accepted behaviour proved only by tests
that `test.only` leaves out now fails blocking mode.

- A positive declaration is no longer proven by matching words with a test that asserts the opposite state, such as "Checkout is visible" against a test that Checkout is hidden (#655), or with a test of a different control that shares only a role word, such as "the Save button" against a Cancel button test (#648). Matching no longer counts the words of the PR's "Proof:" note (#654). The record says why, and the accepted catalogue entry still proves the declaration.
- A test that may not run at either revision, because capture cannot tell whether a suite's skip call applies, no longer reads as proving more or less when its checks change, and losing one of two identical assertions no longer breaks P8. The record says the test may not run, so its changed checks prove nothing (#653). The deterministic review's rationale in `report.json` now matches the verdict for a test whose results say it did not run. Each intent review the deterministic reviewer writes now carries `source: "deterministic"` in `report.json`.
- Link changed app code to a script test the pull request adds or changes when that test imports the file, through `import`, `export … from`, `require()` or a literal `import()`. The record names the test instead of saying BehaviorProof can't yet link app code. A file the script only names, a type-only import, a local function named `require`, a loader other than Node's `createRequire` at the script's own location, a load inside a function that may never run, a dot-named package such as `.hidden`, or a path outside the repository leaves the file unlinked. `require("./dir/")` links the folder's index file, never `dir.js`. An extensionless `require` links the file Node would load, not a TypeScript file beside it. Captures from older builds keep their earlier record (#615).
- List an unread test that a PR adds or edits, such as one with a dynamic or empty title, under **Unread test entries** with its location and reason. It no longer counts as a gap in tests the PR does not change, and its spec file is no longer called a test helper (#641).
- Read Playwright `test.skip()` and `test.fixme()` calls in a describe body or at the top of a file, wherever they sit among the tests. A call with no argument, or a `true` capture can read, marks every test there as not running. A call capture cannot decide, such as one under a condition, after a possible early return or in a comma expression, marks the tests "may not run" with the reason, and they no longer count as proof. Test IDs do not change (#603).
- A test that does not run at either revision no longer reads as proving more or less when its checks change. The record shows the change, says the test still does not run so the changed checks prove nothing, and does not breach P8. A test that does not run at head, by a skip in its code or because its results say it did not run, no longer lists "now proves" or "no longer proves" lines. When its results say it did not run, its verdict reads `changed` in the record and in `report.json`, and the record says its changed checks prove nothing instead of saying it proves more or less (#606).
- When a test adds an outcome and an assertion loses written calls under the same title, the record shows the before and after counts and no longer says only that the test proves more. The verdict stays widened (#626, #606).
- A capture from an older build that lists a changed workflow or other `.github/` file as production code now reads it as a `.github/` change, so the record no longer calls it production code or code under a behaviour (#607). The change counts no longer say a file reaches no known behaviour when coverage names the test that runs it (#608).
- Compare a script's checks by count. Adding or removing a copy of the same check now reads as widened or narrowed with a count line, not as changed conditions, and a check that is not an outcome, such as `assert.ok(true, "setup ready")` or `assert.ok(process.env.TOKEN)`, never counts or reads as the check another one replaced. A renamed script says its file moved only when nothing it proves changed (#606).
- List a Playwright test or describe with an empty title as unread, so one empty title no longer stops the record. Tests inside an empty describe keep the outer suite and their IDs. Capture never writes an empty test title or suite name.
- A short record no longer agrees with "Behaviour change: none" when the setup change narrows which tests BehaviorProof reads, such as switching Cucumber off, including when app code changed only in comments. It says the record can't confirm it, and names the narrowed setup only when capture recorded it (#619).
- A declaration whose Then has a negative word, such as "Checkout is not visible", "the Save button is disabled" or "Checkout won't appear", is no longer proven by matching words with a test, which could not tell it from a test of the opposite outcome. Only its accepted catalogue entry proves it, and the record says so (#610). When several tests match declarations, each declaration that can gets a test that verifies it by the gate's proof rule, test results included, before any takes a skipped or failed one (#613).
- When BehaviorProof could not read some evidence, the record no longer makes claims that depend on it: no deleted tests, missing proof or proof count when head tests were left out; an accepted test whose title capture could not read is not called gone; no spec comparison or spec coverage when the head tests, head catalogue or a catalogued test could not be read; "no E2E proof BehaviorProof could read" and no proof count beside a changed test it could not read; no **undeclared** badge when the PR description was too long to read; and no count of missing, removed or added entries for a catalogue it could not read at either ref (#605).
- A deleted test whose accepted entry another test still proves goes under **Deleted tests whose behaviour is still pinned**, and its stale catalogue ID is a sign-off gap, not a hard failure. A test file renamed in the same PR that makes a title unreadable is not called gone. A declaration a readable test only partly proves, beside a changed test BehaviorProof could not read, says what the readable test checks and that the unread test may check more, including when the unread test is a second test in the same file whose title became dynamic. `report.json` gives no `declared` or `proven` count beside `descriptionUnread` (#605).
- Read domains such as `example.com` and product names such as `Node.js` in test titles as prose again; member access such as `order.total` still loses readability points. Give a Playwright read on a `page` property, such as `basketPage.page.url()`, product credit again. Grade a wrapped literal method key, such as `p[("getByRole")]`, like the plain one (#630).
- Keep quoted report controls from blocking approval, keep test folds together across comment pages, and preserve web address casing in Assessment quotes.
- Keep backticked links and HTML inert in optional Assessment quotes.
- When one assertion loses calls and another gains them under the same title, the record shows both counts, so a reader can see why the test reads as changed rather than narrowed.
- Exercise grading through the public capture and report commands in disposable Git repositories. Capture those executable product tests and accept their two catalogue entries.

- Keep scoped semantic locators in product grades and accept punctuation and accented letters in prose titles.
- Flag a loss of repeated assertion calls when the existing contract comparison would otherwise say the test was tidied. Show the before and after counts in the record.
- Exercise full-record first answers and proof counts through the public capture and report commands over real committed source files.

- Lead full records with the evidence answer and declared E2E proof counts. A test link alone does not establish a changed outcome. Proof at head alone is attributed to the PR declaration. A changed outcome needs evidence from both refs. Incomplete evidence limits when the record can agree with a declaration of none. The report JSON stores an explicit no-change declaration in `declarationProof.none` so the approval digest covers it.
- Keep shown test source balanced across comment pages, with approval controls outside code. Pages still break where they did; a break inside a code fence or fold now closes it and reopens it on the next page.
- Avoid unread-title entries for Playwright annotations and unnamed groups while preserving test IDs and skip status.
- Exercise compact records and unchanged approval protections through the public capture and report commands over disposable Git repositories.

- List changed CI, docs and BehaviorProof setup files in the short record. Show catalogue counts and when to accept missing wording, and confirm a none declaration when the captured changes support it. Keep full records for changed proof and capture failures.
- Explain unlinked app code in plain English and link to reach map setup, in the one-line record too (#614).
- The code-only one-line record names other CI, docs and setup files and says how far the evidence supports "Behaviour change: none".
- In blocking mode, a short record that would ask for approval without naming why keeps the full record (#617).
- Use plain record headings for proven E2E behaviours and test helpers. Keep behaviour orientation, test readability, and mapping completeness scores out of the comment. Give readability advice when changed tests only lose readability points.
- Relicense BehaviorProof under the Apache License 2.0.

- Setup offers an optional behaviour assessment and explains the provider and data sent.

- Pass the chosen assessment provider and key through the action environment. Leave the model empty to use the provider default.

- Show optional cited assessments after the proof, with the chosen provider and model.
- Show code spans in test titles, reasons and gaps without escape backslashes (#551).
- Say how many gaps and unread spec entries the record hides past twelve (#550).

- Say why the optional claim check did not run when refs, description or diff bounds prevent it. Merge duplicate findings and keep at most 50.

- Read Anthropic keys from the gitignored local file and treat an empty provider as unset.

- Write optional cited PR claim findings beside the report without changing proof or approval.
- Let teams choose OpenAI or Anthropic for the optional assessment.

- Remove leftover unused helpers from the OpenAI reviewer after the model-call extraction.

- Keep model calls in one module and redact keys from failed calls.

- Validate claim findings against head lines and the PR description.

- Document the optional, cited and advisory claim check in ADR 0021.

- Setup and init refuse a file at .agents or .claude without writing the kit.

- Setup and init refuse file skills paths. Init also refuses linked kit paths.

- Setup installs four agent skills once, in the host's skills folder, and names it in the agent-guide pointer.

- Setup finds Cucumber scenarios and turns on the Cucumber setting in a new config.

- Show which edges an accepted behaviour has lost and which still prove it (#501).

- Show each scenario’s edge and what its run checked. Flag passed Then steps with no asserted fields.

- Capture inherited @events and @http tags as scenario edges (#501).

- Write Cucumber step parts and distinct asserted field counts from JSON reports.

- Read optional step parts on results rows and keep the first winning row's parts (#501).

- Pin the planned step-parts contract, edge labels and lost-edge wording (#501).

- Keep internal words and per-entry reading scores out of the visible record.

- Quote the PR’s stated proof when a declared behaviour has no E2E proof.
- Keep behaviour IDs out of visible record reasons.
- Count async unittest hooks, framework overrides, chained assignments, call initialisers and module decorators when support changes under an unchanged test.

- Scope Swift shared code only in flat functions and tests. Any nested block or closure, or common dispatch tokens such as `self`, `value` and `perform`, keep whole-file counting. New ordinary named units, including head-added shadows, never count alone. Unused constants no longer count. String and runtime lookups beyond recognised forms stay uncounted.
- Show catalogue acceptance as a quiet next step, with timing that follows advisory or blocking mode.
- Count accepted behaviours added, changed and removed in full records and report JSON.
- Group app files by folder when reach is unknown, and name every deleted app file.

- Count app files apart from unit tests, build config and scripts in full records without a reach map.
- Say in plain words what a test never does when its proof is missing.

- History warns when a clone is shallow or the 1,000-commit cap applies, and names unreadable catalogue commits (#77).
- Treat undefined and pending Cucumber steps as unbuilt unless a step failed.
- Add `history --key` to list accepted changes from local git history (#77).
- Read unbuilt scenario results as stated intent without proof. Show changed unbuilt scenarios with stated behaviours and keep lost-proof failures for untouched accepted scenarios. Keep intent changes visible. Keep omitted records visible.
- Retain unittest lifecycle, f-string and test-default dependencies. Count the whole file when tests or support references cannot be read.
- Hash unittest test IDs once per class and file to speed up capture.

- Scope unittest class helpers and attributes to the surviving tests that use them.

- Ignore new module helpers used only by new tests in simple unittest files. Keep whole-file counting when references are uncertain.
- Join Cucumber outline rows under one test ID and count background and hook failures (#481).
- `results` writes the results file from a Cucumber JSON report for an explicit commit. It joins plain scenarios to captured test IDs (#481).
- Setup installs the agent kit and adds a BehaviorProof pointer to the entry file. (#51)

- `setup` writes the first catalogue for a human to review and accept by committing it (#51).

- When more than ten entries have test source, the record shares the ten source blocks across files, lowest grades first, and says under each section how many entries hold theirs back.

- Warn about unread tests only when the pull request changes them. Keep other unread tests on the Whole suite line. Name unread node:assert checks as BehaviorProof’s limit.
- `setup` writes a missing config with the suite’s Playwright imports and names files that yield no tests (#51). Inventory now flags `@playwright/experimental-ct-react` imports; ct-vue, ct-svelte and ct-solid imports are still not detected.

- `setup` installs the four shipped workflows and keeps existing edits (#51).

- Capture reads node:assert checks on a page's title and URL, on a locator read with a literal fallback such as `?? ''`, and on a `const` that holds an awaited locator read. Checks on other values stay unread.
- The record lists only this pull request’s gaps. Gaps in untouched tests are counted on the Whole suite line and stay in `report.json`. Action gaps appears only for this PR’s gaps. Records with no changed tests omit Changed tests: 0.
- Python unittest reads skip and expectedFailure decorators through module aliases and imported names. Aliased skipped tests get a new source hash. Aliased TestCase bases no longer get an unresolved-base note.
- `report` no longer stops with exit 2 when `.behaviorproof/config.json` in its working folder is not valid. It uses the default assessment settings and the record says why (#444).
- `inventory.md`, the spec comparison and the record list files and keys in the same order on every machine (by character code, upper case first). A committed inventory with mixed-case paths may reorder once after upgrading.
- Updates zod to 4.6.6 or later for GHSA-mrhx-c7xc-m3w5.

- Capture treats Playwright tests left out by `test.only` or `describe.only` as not running. An accepted behaviour proved only by those tests is a hard failure, which can turn blocking mode red after upgrading.

- The record’s accept hint now says to commit the report’s `catalogue.json` as `.behaviorproof/catalogue.json`, which works without a BehaviorProof clone. The README then said the package was not yet on npm.

- `compare` shows no spec coverage percentage when the repository states no behaviours. Before, it said 100%.
- Fix: match each PR declaration to its own test when test wording overlaps.

- `behaviorproof --help` and `<command> --help` print usage and exit 0, and `--version` prints the version. An empty `--out`, `--capture` or `--report` now stops with exit 2 before any work. Before, an empty `accept --report` read `catalogue.json` from the current folder.
- The packed `package.json` no longer carries the `prepare` script, so installing the package shows no install-script warning.

- The capture and report actions pass inputs through environment variables. Quotes no longer break capture, and shell syntax in inputs no longer runs.

- Fix script options when upgrading: unknown, repeated and missing-value CLI options now stop with exit 2. The CLI reads `--flag=value`, so `report --enforcement=blocking` now blocks.
- If your report runs under a custom token, set `report-bot-login` to its login when you upgrade. The report action edits and deletes only its own record comments. Comments by anyone else that quote the record marker are left alone. The new `report-bot-login` input names the login a custom token posts as.

- Fix async unittest methods on plain TestCase being counted as running proof.

- Capture reads the base suite and config at the merge base, where the diff starts. A pull request is no longer blamed for tests that main added or changed after it forked. Unrelated refs and shallow clones without the merge base stop capture with a sentence that says why.
- The example workflows and the README install step now pin release 0.7.0, commit `a7b7177`.

## 0.7.0 — 2026-11-10

Release commit `a7b717728845544065bea7005c19b271ad9d692f`. Tags `v0.7.0` and `v0.7` point at it; see [`docs/RELEASING.md`](docs/RELEASING.md).

Capture now reads three more kinds of E2E test, each off by default: Python
unittest suites (`"unittest": true`), Swift XCUITest suites
(`"xcuitest": true`) and script-style tests named by `scripts` path globs.
The record is easier to skim: one line for a missing catalogue, no headline
count for comment-only edits or `.github/` files, `Behaviour change: none`
read as a declaration, and a Playwright When that names what the user did.
Behaviour keys, BP IDs and action inputs are unchanged since 0.6.0. The
report digest changes, so an approval on an open blocking-mode PR may need to
be given once more after upgrading.

- Keep catalogue reasons short in the record's caution. With no catalogue
  entries, say so once with a count of tested behaviours, not once per test,
  and say when the pull request removed the catalogue or it could not be read.
  With a catalogue, list up to three missing behaviours and fold more into one
  line. Tell two tests with one shown title apart by path, suite or line, and
  put these reasons after the pull request's own findings. `report.json` lists
  each one with its ID under `uncatalogued`.
- Read `Behaviour change: none in SampleApp.`, `No behaviour change` and
  `Nothing changes` as a statement that nothing changes, not as an unread line.
  A scope after `in` must end the line. When such a PR has an undeclared test
  change, the record says the PR description says no behaviour changes.
- Stop counting comment-only code files as code changed. The summary line
  counts them on their own, no reach line names them, and the commit status no
  longer says code changed when only comments changed. HTML comment edits now
  count as comment-only, unless a browser, server or template engine reads
  the comment. Files under `.github/` are no longer production code; the
  record names them on one line instead.
- The record and the inventory now show a derived Playwright When as what the
  user did, such as `the user fills the "Email" field and clicks the "Sign in"
  button`, instead of the test title. This is display only: report.json, keys,
  IDs, the proposed catalogue and declaration matching keep the title wording.
- Fix script outcomes that repeated assertion failure messages. Show their
  conditions, prefer real checks over setup guards, and avoid doubled stops.
- Name changed production files reached by unchanged scripts. Keep comment
  edits quiet and say when behaviour reach is unknown without a reach map.
- Keep moved scripts quiet when only relative paths change to the same targets.
- Warn about removed text that a script helper checks. Keep script reach
  under coverage, and never say only comments changed beside a real edit.
  A root script no longer makes imported production files support, and a
  changed E2E helper that a script imports stays in the record.

- Script edits with unchanged captured facts now read **code changed**, need a look, and show a folded diff from the captured refs. Only comments and whitespace remain tidied. Local throw and boolean reporters use any function name. Check comparison ignores assertion order, formatting, quote style and redundant parentheses. Production imports stay production unless they supply captured evidence; helper source-only edits no longer flood the record with script entries. Import listings obey the byte cap, capture exits 2 for invalid script globs, and empty script suites use adapter-neutral wording.

- Script records now compare named conditions, expected values and assertion methods. Companion and helper changes reach the record. Guards-only and exported-root scripts remain visible without proof; literal and runtime prerequisites and logging checks supply no outcomes. Launcher paths, binding scopes and depth limits bound what capture reads. Playwright imports win over script globs, dropped globs name files leaving proof, and folded script details share the source budget.

- Capture can read script-style E2E tests selected by `scripts` path globs. Each file keeps an ID based on its path and reads page actions, named checks, `node:assert` outcomes, direct failure guards and companion entries without executing code. Named boolean checks are outcomes. Local calls and callback references contribute proof; unreachable bodies do not. Large lists retain a digest instead of dropping the script. Script records show short outcomes and changes, with full captured lists folded below. Unread scripts have explicit reasons. The setting is off by default; existing Playwright facts stay unchanged.

- Warn when an E2E assertion still quotes text removed from production code.
  Show unknown reach when no reach map is configured. Recognise Swift comment
  edits, describe unchanged test-file moves, and phrase Python truth assertions
  as empty or non-empty values only for named product reads with subscripts.
  Literal findings say what text a test checks, without guessing its polarity
  or whether it may fail. Search all tracked production text in batches,
  including assets and imported production modules. Use moved-test wording
  only for identical blobs when every other change is an identical move or
  documentation. Give unmapped code its own heading. Name the first removed
  line holding checked text inside multiline strings, or say where the string
  starts when no exact line is known. Limit unchanged-test move wording to
  renames within the same folder.

- Match Swift helper overloads without guessing. Respect custom waits, keep
  unknown waits unread, preserve split control statements and saved element
  states, ignore known protocol conformances, and bound chained statements (#439).

- Read Swift extension and nested tests without losing their identities. Count
  XCTest expectation waits as outcomes and discarded element waits as steps.
  Follow same-file extension and struct helpers, keep unread calls honest,
  preserve continued statements and saved reads, and bound large inputs (#439).

- Keep declared Swift test IDs when a class or a read budget leaves tests
  unread. Preserve real deletion failures, distinguish ordinary fields from
  asserting callbacks, and recognise local helpers from tracked test files.
  Bound Swift capture text and describe unread actions and outcomes without
  claiming they are absent (#439).

- Describe unread Python actions and outcomes without claiming they are absent.
  Name edited unread test files in commit statuses. Resolve local Python helper
  imports across packages with one file listing per ref, keep callback and page
  object outcomes unread, and bound long names before writing the capture.
  Preserve names when they have no spoken wording (#439).

- Keep unread Python class IDs across later pull requests. Distinguish ordinary
  TestCase attributes from asserting callbacks, and mark local imported helpers
  as unread when no assertion can be read (#439).

- Keep Swift throwing assertions, failed paths, skips, waits and saved reads
  faithful to what the test proves. Show significant whitespace, name unread
  assertions, scope unread entries, retain earlier proof at file bounds and
  record shared test code changes without comment or import noise (#439).

- Limit unread Python entries to their file, class or named tests, so unread
  neighbours cannot hide deleted proof. Show significant whitespace in Python
  literals, describe indirect assertions as unread outcomes, and restore the
  words in named assertion helpers (#439).

- Keep unread Python tests out of removal claims and missing-test failures.
  Expire saved reads after any intervening non-assertion, retain negated wait
  checks, read mock assertions and more helper calls, and keep inline context
  steps. Ignore docstrings and imports in Python hashes, avoid duplicate
  support records for added tests, and make test-file shell edits advisory.
  Use the same Python statement limit in records and inventories (#439).

- Keep Python expected-exception bodies as steps and describe failure checks
  as failures the test never reaches. Keep conditional skips and exit paths
  possible, expire saved reads and mutated setup dictionaries, and retain
  calls around lambdas. Name conditional declarations and unresolved inherited
  tests. Record Python support edits beside test edits, handle driver names
  such as `constructor`, and bound all helper expansion per file (#439).
- Keep Swift guards, branches and helper arguments honest about possible
  outcomes. Ignore uncalled closures and methods XCTest does not run. Report
  unresolved bases and deep helper proof, hash deep helper edits, and bound
  hostile files. Show native outcomes in 800-character record statements
  without routine launch noise (#439).

- Keep Python conditions undecided unless literal helper arguments prove them.
  Remove dead steps, label possible setup and outcomes, follow deep helper
  edits in the source hash, and bound each file without aborting capture.
  Read parenthesised contexts, literal loops, bare assertions and inherited
  helper calls. Name colliding tests and refuse duplicate catalogue keys.
  Keep status wording honest when only the catalogue changed (#439).

- Decide literal-bound Python branches and include their settings in setup.
  Keep loop checks certain, clarify conditional negatives, and show up to 800
  characters in Python record statements. Keep browser and Cucumber records
  unchanged (#439).
- Read Swift XCUITest suites when `"xcuitest": true`. Capture launch settings,
  control actions, assertions and bounded same-file helpers as text. Keep
  skipped and unread tests visible in the existing record (#439).

- Keep conditional Python actions and outcomes conditional. Bind helper values,
  cache shared helpers within a fixed per-test read bound, read `test*.py`, and
  identify formatting-only edits without claiming unknown preservation (#439).
- Say when code changed with no E2E proof change in commit statuses. Keep the
  gate verdict and approval rules unchanged (#439).

- Propose catalogue keys as `bp-` and 8 hex characters instead of 16, so secret scanners such as gitleaks no longer read every catalogue entry as an API key. Accepted keys keep their value (#439).

- Keep Python module edits in the support record and hash class setup and teardown into tests. Read inherited and async test prefixes, assigned and nested helpers, lifecycle skips, and context setup without false unread entries. Bound helper expansion per test and index class lookups. Improve native value wording, string escapes and source truncation. Keep underscores inside record and inventory code spans (#439).

- Capture Python tests and helpers inherited from local base classes. Keep native outcome text readable, shorten setup dictionaries, use app wording and Python source fences, and accept a config with only `"unittest": true` (#439).

- Read Python `unittest` E2E suites when the config sets `"unittest": true`. Capture reads driver actions, assertions and same-file helpers without running Python (#439).

- `docs/RELEASING.md` now lists tagging as the third release step and explains when the `release-tag` workflow is refused. The `v0.6.0` and `v0.6` tags now exist, at commit `04fd233`. 0.5.0 stays untagged.

- The one-line record now says "Only comments or whitespace changed in production code; no E2E proof changed." when every changed production file is a modified TypeScript or JavaScript file whose parsed code prints the same with comments removed (#377). The file list stays the same. Unsupported files and unreadable or invalid code keep the existing wording. `report.json` and its approval digest stay unchanged.

- The example workflows and the README install step now pin release 0.6.0, commit `04fd233`.

- Quoted Behaviour changes lines, quoted declarations and other long record text shortened to a cap now end on a whole word before the `…` when a space falls within 20 characters of the cut, instead of mid-word (#384). Cuts inside a code span still close the span, and a long word with no nearby space is still cut at the cap.

- A moved file under a behaviour now names where it went in the "Code under this behaviour also changed" and "The product moved and the test did not" lists too, not only on the no-known-behaviour line (#383). Those lists label moves only; added and deleted files there keep bare paths. When capture lists a path twice, the entry that names the move wins.

## 0.6.0 — 2026-11-01

Release commit `04fd2339c9e3e4941d1c15cecfa9276044bb84ac`. Tags `v0.6.0` and `v0.6` are created by the `release-tag` workflow; the commands are in [`docs/RELEASING.md`](docs/RELEASING.md).

- Pull requests now require each non-merge commit to carry a sign-off that matches its author, unless a bot opened the pull request (#396).

- Changes to `test/block-gate-bypass.test.ts` now need gate sign-off (#393).

- `pnpm install --prod` no longer fails on the husky prepare step.

- The one-line record now shows where a production file moved, as the full record does (#392).

- The README Licence section now lists every personal use and noncommercial organisation the PolyForm Noncommercial licence names. It also says what the licence means for forks, hosted services, passing it on, breaking the terms, fair use and the BehaviorProof name, and that commits before `f70a08c`, including release v0.4.0 (`eedd2ef`), stay under the MIT License. package.json names Ben Sheridan-Edwards as author. CONTRIBUTING.md now says the contributor licence is granted by signing off, that the contributor confirms the right to grant it, and that commits without a sign-off are not accepted.

- The maintainer now owns both advisory lint configs in CODEOWNERS, like their siblings (#385).

- When a declaration has no E2E proof and a changed test is undeclared, the caution now says the declaration may not have matched and how to fix it (#409).

- Adding only assertions that capture cannot describe now reads as `widened`, without a P8 breach, when no captured outcome changes. A matcher swap beside another call with the same name still breaks P8. Removed assertions and unreadable state options keep their existing checks (#408).

- Behaviour changes lines such as `None -` (a hyphen at the end) and `None -- docs only` (a double hyphen) now read as no behaviour change, like `None - docs only` already did (#386). They add no unread declaration gap. `None-labelled`, `None -x` and `None ---` stay unread.

- Declared-behaviour quotes in the caution list and the gap list keep code spans without escape backslashes, so `<new path>` no longer shows as `\<new path\>` (#389). Text outside code spans is still escaped.

## 0.5.0 — 2026-10-30

Never tagged. Its changes ship in 0.6.0.

- The README Licence section now says commercial use, including a for-profit company running the Action in its CI, needs a commercial licence, and gives an email address for commercial licence requests alongside GitHub.

- The record now gives `node bin/behaviorproof.mjs accept --report behaviorproof-report --cwd path/to/your-repo`, the local command documented in the README. The `--cwd` names the repository whose catalogue is written. BehaviorProof is not on npm.

- New SECURITY.md says how to report a vulnerability privately. New CONTRIBUTING.md explains the source-available licence, sets the contributor terms (contributors keep their copyright and grant Ben Sheridan-Edwards a licence to license their work under any terms, including commercially, and accept by signing off each commit), and links the repository checks.

- The README Licence section now calls BehaviorProof source-available, says noncommercial use is free, and says how to ask Ben Sheridan-Edwards for a commercial licence. It also names the MIT exceptions and the Required Notice line. A repository test checks the licence metadata and wording.

- Behaviour changes lines can say `None` or put a reason after `None` and sentence punctuation or a spaced dash (#373). They add no unread declaration gap. Qualified prose such as `None for CLI users; API requests now return 429.` stays unread. A Given/When/Then declaration is still read when its label starts with `None`.

- The record bounds each unread Behaviour changes quote to 200 characters, so all five quoted lines fit without a cut mid-quote. Code spans keep their brackets and pipes without escape backslashes; stray backticks are shown as apostrophes, so they cannot join separate quotes. Reviewer gaps keep their 400-character cap, and unread declaration gaps have a 1,200-character cap. Declared-behaviour hard-failure quotes also keep shortened code spans closed (#374).

- Unmapped files in the record now name additions, deletions and moves (#375). A file moved out of production code names its destination; a file moved into production code names its old path. Modified files keep bare paths. Capture keeps the move details outside `report.json` and its approval digest, so `report.json` stays unchanged.

- The one-line record for production-code-only changes now names the changed files, with the same ten-file cap as the full record (#376). The original sentence stays unchanged. Scripts that match the whole line must allow the file list after it.

- This repository's record now ignores its root lint, format and Vitest configs. TypeScript and Playwright config changes stay visible as production code and E2E support changes, respectively. Files under `scripts/` stay ignored.

- The README clone line, the example workflows and the docs now point at the repository's then owner, the organisation that held it at the time. The example workflows keep the same pinned commit, `eedd2ef`; only the owner in `uses:` changed.

- Fixed repeated page setup helper names in capture. Each helper appears once, in first-call order, so the record names it once in the Given.

- Licence changed from MIT to PolyForm Noncommercial 1.0.0. Releases v0.4.0 and earlier remain under the MIT License.

- Cucumber scenarios now propose their own text as wording. Accepted wording and PR declarations keep their words. A spec entry worded differently gets a note that picks no winner.

- Untagged Cucumber scenarios now propose keys from their titles. A proposal that clashes keeps the statement key. The record offers a stable key tag for added or changed scenarios without asking for sign-off.

- Scenarios that share a valid `@key:` tag now form one behaviour. Tags can add proof to an accepted key; accepted entries keep their keys. The record notes ignored or conflicting tags without asking for sign-off.

- Capture now reads a Cucumber scenario's own `@key:` tag into optional test fact fields `keyTag` and `keyTagIgnored`. A Feature or Rule `@key:` is ignored. `schemaVersion` stays 1. Nothing reads the fields yet, so the record is unchanged.

- BehaviorProof now ships with TypeScript 6.0.3, pinned exactly, instead of 5.9.3. Capture parses tests with it, so installs and the composite actions pull in TypeScript 6. The record stays the same.

- `agents:check` from `init --agents` now also checks `pnpm run` script names in `DEFINITION_OF_DONE.md`, as well as `npm run`.

- BehaviorProof now uses pnpm 11.3.0. The composite actions install it themselves under `$RUNNER_TEMP` and leave your `PATH` alone, so you need no pnpm. Your runner needs Node 22.13 or later (was 20). Running from a clone needs pnpm 11.3.0.

- The inventory now prints each test's source once, under its file (#291). **Needs attention** and **Does not run** keep their grades and deductions but no longer repeat the source. Before, a flagged or skipped test printed it twice, so a suite where every test was flagged doubled in size. Grades, counts and `report.json` are unchanged.

- Capture reads test and spec files in two batched Git calls per kind and ref instead of one `git show` per file (#297). Blob reads split into groups at 64 MiB. This cuts Git process overhead as suites grow. The record stays the same.

- The record no longer lists binary and evidence assets as reaching no known behaviour (#295). Images, fonts, media, archives, Playwright snapshot baselines and non-source files under an `evidence/` folder drop off that line and its summary count. They stay in `report.json` under `code.changes` and `code.reach`, and an asset under a reach prefix still reaches its behaviours. Workflow and hook files are still listed.

- When capture cannot describe a test's outcome, the compressed sentence now quotes the test title: `When “TITLE”, capture cannot describe an asserted outcome.` A "then" inside the title no longer reads as the outcome (#293). Stored statements, behaviour IDs and `report.json` stay unchanged. Scripts that match the unquoted sentence must accept the quotes.

- Capture now reads test files that load a configured Playwright module with a dynamic `import()` of a literal specifier, such as `const { chromium } = await import("playwright")` inside a test (#289). Tests that use the names it binds count as browser tests. Plain tests in the same file stay out (#243). Production code with a dynamic import stays production code, and the unconfigured-import hint still reads static imports only. Newly read tests need catalogue acceptance.

- Added and removed steps in the record now name the innermost helper they came from (#235). Helper names are display-only and never enter identity, hashing or contract comparisons. Role locators with a regex `name` now show the pattern and flags instead of only the role, including in assertions and waits.

- Each missing proof now gives one gap, not two (#244). An assessment's gap follows its behaviour when policy gives the behaviour a catalogue or `bp-` key, so its `behaviourKey` matches an entry in `report.behaviours`. The derived "BP-… has no complete E2E proof" line no longer repeats a behaviour the assessment already names. Gap counts that doubled fall to one per behaviour. Scripts that join gaps to behaviours by the assessment's original keys must use the report keys.

- Capture leaves plain tests out of mixed browser and unit-test files, so E2E counts and grades cover only tests that use browser actions, locators or configured browser imports, directly or through helpers. Playwright runner tests, including API-only tests, stay unchanged (#243).

- Capture marks a helper's action inside a condition as one the test may perform (`may click …`), instead of a step it always takes (#242). Steps in the test body, outcomes and scores stay unchanged. Scripts that match step text must accept the `may <verb>` form.

- Capture follows relative helper imports under another name and default imports, so their navigation and clicks count toward the test's actions instead of causing a false P2 deduction (#241).

- Standalone inventory and compare now count test files that import an unconfigured Playwright library and name the library to add to `playwrightImports` in `.behaviorproof/config.json` (#240). The hint also appears beside captured tests. Unread counts, the PR record and its inventory stay unchanged.

- A test's gap now says what is missing: a captured user action, a captured outcome, or both, and says when the outcome is unread because the test asserts with node:assert (#239). Scripts that match "has no user action or no observable assertion" must accept the three new forms.

- The caution now quotes the declared sentence when it lacks complete E2E proof (#238). Sentences longer than 200 characters are shortened with `…`. The line says whether proof is partial, missing or contradictory, then gives the behaviour ID as provenance, followed by the agent's ID when it differs. Scripts that match `Declared behaviour <id> has no complete E2E proof.` must accept the new form: `Declared behaviour “<statement>” has only partial / no / contradictory E2E proof — <id>.`

- Capture reads loop titles from literal object rows, object and tuple destructuring, and boolean arrays (#237). It also reads `??`, `JSON.stringify` of primitive values, and named local imports of exported `const` arrays. Each row keeps its fields together across suite and test titles. Primitive bindings still supply captured steps when the body does not shadow or write them. Capture never runs the imported module. Unknown expressions, writes and escapes it can see, and expansions over 50 rows stay unread. Newly read tests need catalogue acceptance; existing test IDs still come from their path, suite and title.

- A directory named `e2e` no longer makes every file test support (#236). A support file there must be reached by the bounded static import reader from a test or configured fixtures module, or be code beside a file that imports a configured Playwright module. Unimported stylesheets and data are no longer support. The record counts changed tests apart from support files and omits the changed-test count and mapping percentage when no tests were captured. Deleted tests keep their count, but an empty head suite shows no mapping percentage.

- Derived wording now keeps a Given for computed navigation URLs and direct page setup helpers before the first step (#234). It names the last literal inside the URL expression or its variable, and the setup helpers capture read. Computed navigation keeps its scores but changes its step text and fingerprint. Literal navigation and unreadable URLs keep their existing wording.

- A change to a helper in a test's own file now marks the tests that call it as changed, and the record says the helper moved, instead of listing the file as support code (#233).

- A short label before `Given` in a Behaviour changes line, such as `Behaviour change:` or `**Change:**`, is now ignored, and the rest is read as before (#232). Any other line under that heading that is not Given/When/Then is now listed as the first gap in the record, quoted. It does not change sign-off or the status. Lines inside HTML comments are not listed. A body whose lines all parse gives the same record.

- A test whose body changed with no outcome capture can read on either side, while its captured steps stayed the same, now reads **changed** instead of **tidied** (#231). It is **undeclared** unless the PR declares it, and is a hard failure when undeclared. `report.json` marks this case with `contract.outcomesUnreadable`. Records with a readable outcome are unchanged.

- Capture now reads `node:assert` on an awaited Playwright locator value and `locator.waitFor()` as asserted outcomes, with the same wording and assertion names as the matching `expect` matcher (#230). This settles what #179 left open for Playwright values. Locator reads include counts, text, values, attributes and boolean state. A wait reads as visible by default, present for `attached`, hidden for `hidden`, and not present for `detached`; an unreadable state stays an unphrased outcome. Locator chains and local `const` aliases count. Literals, API responses, `evaluate`, `allTextContents`, comparisons, values stored before the assertion, `rejects`/`throws`, `.call`/`.apply`, and assertion names imported only by a helper stay unread. On a `node:test` + `playwright` suite, tests with these readable outcomes lose their P3/P7 deductions and their fingerprints (`sourceHash`) change once. Capture uses the new reader on both refs, so the first record after upgrading compares like with like. Suites using only `expect` keep the same output.

- Changed test files outside E2E directories that statically import an unconfigured Playwright library now appear as unread, with the import to add to `playwrightImports` (#229). Before, they vanished from the record. The same files inside E2E directories get the specific reason too. In blocking mode, undeclared files now cause a hard failure under the existing unread-test rule. Declare their paths under "E2E support changes" to wait for approval, or configure the library so capture can read their tests. Deleted files and dynamic imports stay unchanged.

- An approval now survives any number of report re-runs on the same head and report. Before, the second re-run reopened it. On a re-run, the status now reads `Approved by @user · report:<digest>`, not `Behaviour changes approved`. A branch-protection script that matches the old text exactly must accept the approval form.

- Read opt-in coverage evidence and name tests that run changed lines, unrun lines, setup and reach map fallbacks on the record. Coverage stays outside `report.json`, its approval digest and the status. Upgrading: nothing changes unless both `coverage-workflow` and `coverage-artifact` are set (#214 slice 4).

- `toBeChecked({ indeterminate: true })` now reads "is partly checked" (#186). Playwright asserts the mixed state there, not the checked state, but capture read "is checked". So a test that changed `toBeChecked()` to `toBeChecked({ indeterminate: true })` kept its wording, and the record called it **tidied**. Now it reads changed. Playwright refuses `checked` beside it, so capture does not read `checked` there. `indeterminate: false` changes nothing. An `indeterminate` value that is not a literal `true` or `false` gives the outcome no phrase, and the test lists it in `unphrasedOutcomes`, as #174 does for `checked`. So deleting that assertion still breaks the contract.

- With the agent on, an OpenAI response of an unexpected shape now fails with "OpenAI response contained no structured output text." Before, it could fail with a JavaScript type error that named no cause. A well-formed response reads as before.

- In the inventory, the entry of any test that does not run shows no readability or orientation grade, no principle mark and no deductions (#192). Before, a skipped test still read `readability 100 · orientation 100 · ✓ all principles`. A suite with no skipped test reads as before. `report.json` is unchanged.

- With no E2E tests captured, the record's **Whole suite** line now says `no Playwright E2E tests were captured`, as issue #192 and the inventory say (#192). Before, it said `no E2E tests were captured`.

- Capture can read Gherkin `.feature` files (#181, #84 step 4, slice 2). It is off until a results adapter ships: set `"cucumber": true` in `.behaviorproof/config.json` to turn it on. Each scenario becomes one test that needs results, with the Playwright form of test ID: `<path>::<12 hex>` from the path, the suite (the Feature's name, then the Rule's) and the title. A Scenario Outline is one test, so adding an Examples row changes no ID. Background steps come first, for a scenario with steps of its own, as in Cucumber. When steps are the interactions, and Then steps are the assertions. The reader is `src/gherkin.ts`, on `node:` built-ins only, and reads English keywords only. A file with another `# language:`, a scenario with no name that is not `@cdc`, a scenario whose Examples hold no rows, so Cucumber never runs it, and every scenario that shares its suite and title with a test in its file are listed as unparsed with a reason. Tags pass down from the Feature and the Rule, and Examples tags are ignored. A `@cdc` scenario is never a test: it is listed in a new optional field, `head.cdcScenarios`, so it never needs results. `schemaVersion` stays 1. A `.feature` file is now a candidate test file, so a pull request that changes one is no longer told `Production code changed; no E2E proof changed.` No results adapter exists yet (slice 4), so a scenario stays not proven yet. A file Gherkin's grammar refuses, a table whose rows hold different numbers of cells included, is listed once as unparsed, `feature file does not parse, so its scenarios cannot be read`, so a step is never silently lost. A repository with no `.feature` file gets a byte-identical artifact and record.

  **Upgrading:** nothing changes unless you set `"cucumber": true`. Without it, a changed `.feature` file is production code, as before. With it, a scenario reaches the record only when a pull request adds, changes or removes it, and the head config decides for both refs, so turning it on shows only the scenarios a pull request changes. A scenario shows as not pinned until results show it passed, and the regenerated catalogue does not add it before then. With no test results set up, it says `Test results are not set up, so this cannot be proven`, and an empty accepted catalogue is never a hard failure because of it. A file whose Background would repeat into steps more than 16 times its size is refused whole and named, and two scenarios whose test IDs would collide are both named, as the design says. See `.agents/ARCHITECTURE.md` ("What Cucumber capture decided").

- A pull request that changes only a test file that does not parse now reads `1 test file unread`, not `No E2E tests or support files changed` (#196). This held when the file's text names a configured import, such as `@playwright/test`: capture reads it as a test file (#173), and its entry did not carry `changed: true`. Now an unread entry for a test file that does not parse carries `changed: true` when the pull request adds, modifies or renames the file, whichever way capture named it. It also carries a new field, `inSuite: true`, because the suite capture names it too. So the **Whole suite** unread figure and `inventory.md` still count it, and, as before, it needs no declaration and waits for approval. An unread entry in a file the pull request does not change adds nothing. A pull request with no such file gets a byte-identical artifact and record.

- Capture reads the boolean option on Playwright state matchers (#174). `toBeVisible({ visible: false })` asserts the opposite of `toBeVisible()`, as `.not` does. The same holds for `checked` on `toBeChecked`, `enabled` on `toBeEnabled`, `editable` on `toBeEditable` and `attached` on `toBeAttached`. Before, capture ignored the option, so a test that flipped an assertion this way kept its wording and the record called it tidied. Now a literal `false` reads as "is not visible", and `.not` with a literal `false` reads as positive again. Other options, such as `timeout`, still change nothing.

  **Upgrading:** when the option is not a literal `true` or `false`, for example `{ visible: shown }`, an options variable, or a spread or computed key that could set it, capture cannot tell which way the outcome goes. Before, it read as positive. Now the outcome has no phrase, so the test can lose readability points for it. The test fact lists it under `unphrasedOutcomes` by its target, `.not` and option, for example `the "Cookies" dialog visible?`. The contract check counts it as an asserted outcome, so deleting, moving or negating such a call changes the verdict as it did before. The record's "no longer proves" and "now proves" lines show only phrases, so they do not name it. A change inside the option, such as `shown` to `!shown`, or to a value set outside the call, still reads as tidied, as before. Beside such a call, a change to the matcher names with only added outcomes reads as changed, not widened, and breaks P8. This includes an ordinary addition: adding `toBeChecked()` beside an untouched `toBeVisible({ visible: shown })` reads as changed, where it read as widened before. The record shows no reason for it. A suite with no literal `false` and no unreadable option on these matchers gets a byte-identical artifact and record.

- Capture reads a state option from an options variable when the variable is a top-level `const` object in the same file that the file does not export (#193). So with `const WAIT = { timeout: 10_000 }`, `toBeVisible(WAIT)` reads "is visible" again, as it did before #174, and with `const HIDDEN = { visible: false }`, `toBeVisible(HIDDEN)` reads "is not visible". An object with no state option reads as no option. Capture already reads loop arrays this way. An imported or exported object, a `let` or `var`, a name the file declares more than once, and a spread or computed key inside the object still leave the outcome unphrased. So does a `const` the file uses anywhere except as the options of an expect matcher, because `HIDDEN.visible = true`, `delete HIDDEN.visible`, `Object.assign(HIDDEN, …)` or a helper that receives it can change the option the matcher sees. An exported object stays unphrased because a spec that imports it can run `OPTIONS.visible = true` before a helper's matcher reads it. A suite with no such options variable gets a byte-identical artifact and record.

- The Bug and Behaviour change issue forms now require an Intent, a North-star goal and a Conflicts answer naming any PRD or ADR conflict, or `None`. Blank issues are disabled (#339).

- `pnpm run prd:check` now checks that each promise under `## Behaviours` in `docs/prd/` has a `Proved by` link to an existing test file and a literal test title declared there. CI and the commit and push hooks run the check; review still judges whether the test proves the promise (#332).

- The report action now finds the test-results and coverage runs and their artifacts through one typed lookup, which caps metadata reads, downloads only the bound artifact and returns a named reason when a read or download fails (#288, #300, #301). The record stays the same.

- `init --agents` now writes an ADR template with a status, a date, and Context, Decision and Consequences sections (#223). An existing `.agents/adr/README.md` is kept.

## 0.4.0 — 2026-10-21

Fourth internal release. The record shows the production code that changed under each behaviour, maps changed files to the behaviours they reach, and gives a pull request with nothing behavioural a single line. It catches more of what a test change does: steps written in a new order or a new number of times, and a changed test file that capture reads no tests from, which must be declared like a support file. It never grades a suite it did not read or run. Capture reads more of a real suite: specs that take their test function from a fixtures module, and each file parsed as its own kind. It bounds every read, so a test file it cannot read whole fails closed and is named instead of dropped. Approval is checked against the report run's own artifact, nobody approves their own pull request, and each edit of the Approve box decides for itself. With the semantic agent on, only the deterministic build and code facts decide the checks and sign-off. The report action can also read a test run's results for the head commit. No shipping adapter needs results yet, so they prove nothing for a Playwright test. When those results are readable, a pull request that changes the workflow that produced them still needs sign-off. Release commit `eedd2efb37bac75a6a29f12fcefdf6b4df600011`. Tags `v0.4.0` and `v0.4` are created by the `release-tag` workflow; the commands are in [`docs/RELEASING.md`](docs/RELEASING.md).

- A test file that names a configured import and ends in a syntax error at exactly the line cap is counted against the cap, instead of named at a line past it (#195). The error sits on the empty line after the last line break, one past the line count. Before, capture wrote an entry the artifact schema refused, so `report` exited 2 and the pull request got no record. #178 fixed the same edge for a file that names no configured import.

- The record and the inventory no longer grade a suite they did not read or run (#192). With no E2E tests captured, the record's **Whole suite** line said `0 tests · 100% readability · 100% behaviour orientation`; it now says `no E2E tests were captured`, with any unread count. When every captured test is skipped, both say the tests are not running, so none is graded, and the inventory no longer says `No principle is breached anywhere in the suite.` A suite with a test that runs reads as before. `report.json` is unchanged.

- A `test.step` title that reads the same as an action inside its own step is no longer counted as a second written step (#194). Any other step title still counts, so deleting an action that a title elsewhere in the test repeats still reads as a removed repeat. Before, removing a `test.step('clicks the "Pay" button', …)` wrapper around that one click read `written 2 times, now 1`, and blocking mode failed the pull request as an undeclared journey change.

- Approvals now require a verified report from this repository's report workflow. The commit status carries the report run URL. The approve workflow checks the trusted bot, run, artifact, head SHA and report digest before writing a status. It refuses the pull request author and anyone without write access. Edits that do not change the Approve box are ignored. Each edit decides for itself and is credited to its own sender, so a tick made while a writer's untick runs is never credited to that writer. After a refusal, the box and the status agree: a refused tick is reset unless an approval already stands behind the box, and a refused untick still takes the approval away. Jobs for one pull request run one at a time. Each download uses the approval run ID and attempt. A failed download refuses approval even if files remain. Fresh checks stop an older record or annotation from overwriting a newer edit. The report gate accepts approval statuses only from `github-actions[bot]`. That identity is shared by all repository workflows, so a writer's branch workflow can still forge a status. See `.agents/ARCHITECTURE.md` ("The commit status") for that existing risk and how to close it.

- **Upgrading: repin the report action in the same change as the new approve workflow.** The new approve workflow reads the report run's artifact, which it finds through the commit status `target_url` the report action sets from this release on. With an older report action, the status carries no `target_url`, so every approval is refused (fails closed) until the report action is repinned and a fresh report posts. That is why the approve workflow can still go first, as the install steps say. The approve job now also needs `actions: read`; grant no other new permission. The approve workflow trusts a status only from `github-actions[bot]`. If your report runs with a custom `github-token`, change `reportBotLogin` at the top of its verify step to that token's login.

- Capture names a changed test file that yields no tests, and says why (#178). Before, a changed file in an E2E directory that capture read no tests from was listed as `Shared Playwright support code`, with no reason. Now an added, modified or renamed file named like a test (`*.spec.*`, `*.test.*` or `*.e2e.*`) that yields no test and no unread entry at either ref gets one `unparsed` entry and no entry in `testChanges`. The record lists it under **Unread test entries** with one reason: `test file does not parse, so its tests cannot be read`, `test file imports no configured Playwright module, so capture read no tests from it`, `no test found in this test file, so capture read no tests from it`, or `test title loops over an empty list, so capture read no tests from this test file`, at the line of a `test` or `describe` call whose title loops over an empty list. An empty file gets the second reason. A spec that calls a renamed test function from `base.extend`, such as `authedTest(...)`, gets the second reason when `playwrightImports` does not list its fixtures module, and the third when it does. Capture still does not read that function as a test. A deleted one is still a deleted support file, so the record still says it was deleted and it needs declaring. A file not named like a test, such as `e2e/fixtures.ts`, is still a support file, and a test file whose tests did not change is still a support file change. The entry carries `changed: true`, and the summary line counts it in a new segment, `1 test file unread`, so a pull request that changes only such a file no longer reads `No E2E tests or support files changed`. The **Whole suite** unread figure leaves these entries out, so it still matches `inventory.md`. Like a support file, it must be declared by path under "E2E support changes" in the PR description, or it is a hard failure; such a spec can still run green in CI, so a change to it can weaken proof. Declared, its unreadable test entry is a gap, so the pull request waits for approval. The record lists changed entries first under **Unread test entries**, marks an undeclared one, and now says how many entries it hides past twelve (`…and N more in report.json`), so a long list of standing entries never hides a changed file. A file named like a test with an unread entry at either ref, such as a test with a dynamic title, keeps those entries and is still a support file change. A pull request with no such file gets a byte-identical artifact and record. See `.agents/ARCHITECTURE.md` ("Production code" and "The summary line").

- Reordering captured steps or adding or removing a repeated step now shows as a journey change when the asserted outcomes stay the same. Before, these changes could show as **tidied** and relax the check for undeclared changes. Capture keeps each phrase's original text once, in first-occurrence order. An optional parallel `stepCounts` list carries written counts only when a phrase repeats. It never enters wording or catalogue identity, and artifacts without repeats stay byte-identical. The item and text caps still measure the original phrases. Counts are counts as written: a loop body counts once, and `Promise.all` items count in written order. A count change gets one record line, such as `~ written 2 times, now 1: clicks the "Add to cart" button`. Interleaving changes with the same first-occurrence order and counts, such as A,B,A → A,A,B, still read **tidied**; this limit is an owner decision. Outcome changes keep their existing verdicts.

- An inventory with no captured Playwright E2E tests now says only that: `No Playwright E2E tests were captured at this ref.` Before, it showed `0 E2E tests across 0 files · 100% test readability · 100% behaviour orientation` and `No principle is breached anywhere in the suite.` Any unread entries are still listed with their reasons, and the summary counts them.

- The record no longer says a test's assertions pass when capture cannot describe any of its outcomes (#179). The derived Then used to read "the observable assertions in the test pass", and the inventory shortened it to "expect observable assertions to pass", even when the same entry said the test asserts nothing. It now reads "capture cannot describe an asserted outcome". A removed test gets the same Then in place of "the previously observable assertions remain proved". When a test asserts only with `node:assert`, its scores stay the same, but its P3 and P7 reasons now say that capture does not read `node:assert`, not that the test asserts nothing. This change does not decide whether `node:assert` counts as proof.

  **Upgrading:** an entry you already accepted keeps its wording and ID. If you accepted the old sentence, the record shows it in full; reword the entry to remove it. A test with no describable outcome and no accepted entry proposes a different catalogue ID, because the ID comes from the wording.

- Capture parses each file as its extension implies, and names a test file that does not parse (#173). Before, it parsed every file as TSX. So in a `.ts` file, a generic arrow such as `const pick = <T>(items: T[]): T => items[0];` read as a JSX tag, and the rest of the file was lost. The file's tests vanished. The file showed as `Shared Playwright support code`, or its accepted tests showed as deleted with `no replacement test found`. Now `.ts`, `.mts` and `.cts` parse as TypeScript, and `.tsx` as TSX. `.js`, `.mjs` and `.cjs` parse as JavaScript, and `.jsx` as JSX. Capture does not read a candidate test file with a syntax error. The file gets one `unparsed` entry at the line of its first error, `test file does not parse, so its tests cannot be read`, and no entry in `testChanges`. This holds even when the error hides the file's Playwright import, such as an unclosed comment above it, as long as the file's text names a configured import. If a pull request's files parsed without error as TSX and still do as their own kind, its artifact and record do not change. See `.agents/ARCHITECTURE.md` ("What capture cannot read whole").

- Capture now reads a spec that takes `test` or `it` from a fixtures module, without config (#172). Many suites build their fixtures with `test.extend` in a `fixtures.ts`, and each spec writes `import { test, expect } from "../fixtures"`. Before, capture read no tests from those specs unless `playwrightImports` listed every relative specifier. The specs were not production code either. So a pull request that deleted an `expect` got `No production code or E2E changes.` and a passing blocking check.

  Now a candidate test file is a test file when it takes `test` or `it`, under that name, from a relative module that imports a non-relative configured specifier, at any depth. Capture follows that one import and no further, and never a non-relative specifier. A relative configured specifier such as `"./fixtures"` names a file from the test file's directory, so it does not count inside the fixtures module. The module counts toward the imported-module cap, and the record names it when capture cannot read it whole. A unit test that imports a Playwright page helper is still a unit test. Capture never reads a unit test's other imports.

  **Upgrading:** if your specs reach Playwright this way without config, their tests appear in the record for the first time. Each asks for a catalogue entry until you accept the regenerated catalogue. A repository with no such spec gets a byte-identical artifact and record. See `.agents/ARCHITECTURE.md` ("Production code").

- With the agent on, agent output no longer asks for sign-off (#153c, ADR 0008). `reviewRequired` now reads only code facts and the deterministic build: test, catalogue and test-workflow changes, hard failures, and the deterministic behaviours, gaps and intent reviews. So in blocking mode a gap, a changed-behaviour flag or an intent review that only the agent reports no longer makes a pull request wait for approval. The agent's gaps and the notes policy writes still appear in the record's gap list, and a gap now keeps the full record instead of the one-line record. Any test change still asks for sign-off, so this only changes a pull request with no test change and no catalogue change. With `agent: none` nothing changes. See `.agents/ARCHITECTURE.md` ("What asks for sign-off").

- With the agent on, agent output no longer moves the catalogue check or the summary (#153d, ADR 0002). `Test "<title>" (<path>) has no accepted catalogue entry` and the summary's counts and mapping score now read the deterministic build, as the other hard failures already do. So an agent cannot fail the check by reading a second behaviour into a catalogued test, or pass it by calling a proven test partial. The regenerated `catalogue.json` takes its entries, keys and test IDs from the deterministic build, so accepting it always clears that failure; a new entry keeps the agent's wording when the agent shows a complete behaviour with exactly its tests. With `agent: none`, `report.json`, the record and `catalogue.json` are byte for byte what they were. See `.agents/ARCHITECTURE.md` ("The regenerated catalogue").

- The report action no longer fails when a pull request's head moves between the report workflow's lookup and its own (#134). Like the report workflow, it ends with the notice `BehaviorProof run is stale for the current pull-request head, so it posts nothing.`, posts no record and sets no status. Before, it failed with `BehaviorProof could not resolve a trusted PR number and exact head SHA.` A run without an exact head SHA, or one that is neither a `workflow_run` nor a `pull_request` event, still fails with that sentence. Its outputs are empty when the run is stale.

- When the report action reads test results from a run without its `repository-path`, `base-ref` and `head-ref` inputs, it still stops with exit 2, and the sentence now names those inputs (#134): `Results read from a run need the report action's repository-path, base-ref and head-ref inputs to tell whether the pull request changes that run's workflow.` The report command run on its own still names `--repository`, `--base` and `--head`.

- With the agent on, the agent's intent review and the claims the capture does not support no longer fail the check (#153b, ADR 0002). Whether a changed test has explicit matching intent now reads the deterministic intent review, which matches the PR's declarations to the test in code. So an agent's `prMatches: false` or `undeclared-change` no longer hard-fails a change that code matches, and its `prMatches: true` no longer passes one that code does not. An unknown head or base test ID, a key the agent uses twice, a head test, uncatalogued base test or declaration the agent leaves out, and a changed test with no intent review are no longer hard failures: policy drops the claim, reads the code in its place, and lists a gap with the new source `assessment`, after every other gap. The agent's intent review still shows on the record and in `report.json`'s `intentReviews`. A declared behaviour the agent shows under its own ID reads `Declared behaviour <code id> (agent: <agent id>) …`. With `agent: none` nothing changes. See `.agents/ARCHITECTURE.md` ("Intent and the claims the capture does not support").

- With the agent on, the agent's grouping and mapping no longer fail the check (#153a, ADR 0002, ADR 0008). Five hard failures now read the deterministic grouping only: `Head E2E test <id> was not mapped to any behaviour.`, `Accepted base E2E test <id> was omitted from the behaviour review.`, `PR-declared behaviour “…” was omitted from the assessment.`, `Declared behaviour <id> has no complete E2E proof.` and `Declared behaviour <id> is mapped to E2E evidence that does not match its wording.` Each still fails where code facts alone trigger it. So an agent can no longer turn a blocking check red by calling a proven declared behaviour `partial`, leaving a test or a declaration out, or grouping a declaration with evidence that does not match its wording. A head test the agent leaves off every behaviour is listed under the deterministic behaviour that holds it. The agent's view still renders, advisory. With `agent: none` nothing changes. See `.agents/ARCHITECTURE.md` ("The grouping the gate reads").

- The **New behaviours pinned** heading follows code-proven proof only, never the agent assessment (#152, ADR 0002, ADR 0008). Each added test is judged on its own facts: it must run, act on the product and assert the outcome, and when it needs test results, they must show it passed. An agent's gap, its `partial`, `missing` or `contradictory` mapping, or its grouping no longer moves a test between the two headings; the gap and the derived `has no complete E2E proof` gap are still listed. With `agent: none` nothing changes, so no gallery record, `report.json` or status moves.

- `1 new behaviour pinned` now means the entry has complete proof (#150). A new test that runs but asserts nothing, or never acts on the product, is headed **⭕ New behaviours not pinned** and counted in segment 11, beside the `has no complete E2E proof` gap it already had. The heading and the gaps now come from one proof judgement, `entryProof` in `src/policy.ts`, so they cannot disagree. `report.json`, digests and statuses are unchanged.

- A new test skipped in code is headed **⭕ New behaviours not pinned** and counted as `1 new behaviour not pinned` instead of `1 new behaviour pinned` (#148). This holds for `test.skip`, `test.fixme`, a skipped enclosing suite or `test.skip()` in its body, whatever its test results say. Its entry keeps its **does not run** badge, and segment 10 still counts it. Gallery state 7 is recaptured; `report.json`, digests and statuses are unchanged.

- A heading never says pinned for an entry that is not pinned (#146). A new scenario whose test results are waiting, unreadable, failed, timed out or did not run was headed **✅ New behaviours pinned** and counted as `1 new behaviour pinned`, while its own entry said it was not pinned. It now goes under a new heading, `### ⭕ New behaviours not pinned — N`, with the same entry and badges, and the summary line counts it in a new segment 11, `1 new behaviour not pinned`, rendered straight after segment 1. Segment 10 and the accept line still count every added test. The record's wording changes; `report.json`, digests and statuses do not. See `.agents/ARCHITECTURE.md` ("The section headings").

- Prove the test-results contract from synthetic inputs (#132, #113). `docs/STATES.md` gains a third kind of state, **synthetic**, made from a synthetic capture and synthetic test results through the real `report` command and the report action's shipped scripts, because no live pull request can produce them yet. States 15 to 28 carry each state's record, `report.json`, status and screenshot, frozen as goldens, plus a table of every unreadable-results reason. No product code changes.

- A pull request that changes the workflow that produced its own test results needs review (#131, #84 step 3, Q2). When results were read from a run, the report command asks Git about that run's workflow path alone between the same exact refs capture reads: `git diff --name-status --no-renames -z <base>...<head> -- :(literal)<workflowPath>`, so any change status counts, both sides of a rename count, and the head config's `ignore` never applies. A path counts only when it equals the run's workflow path exactly, so another workflow, a directory prefix, the same path in another case or a glob never triggers it. Then `reviewRequired` is true whether the results passed, failed or timed out, the record carries `> This pull request changes the workflow that produced its own test results.` after the caution, and in blocking mode with no hard failure the tail is `blocking: waiting for approval` with the approve box, so it never goes green without an approval for that exact commit and digest. Advisory mode keeps its tail, a hard failure still wins, and the commit status follows `reviewRequired` as before. The `results` block records `workflowChanged` straight after `workflowPath`. The report command gains `--repository`, `--base` and `--head`, and the report action three optional inputs, `repository-path`, `base-ref` and `head-ref`, set exactly as capture's. With results read from a run and no refs, or when Git fails, the command stops with a named sentence and sets no status. No results, unreadable results, or a results file read directly never ask Git, so a report without results is byte for byte what it was. The example report workflow carries the three inputs commented out beside `test-workflow` and `results-artifact` until the next release after 0.3.0; this repository's own report workflow sets none. See `.agents/ARCHITECTURE.md` ("When a pull request changes its own test workflow").

- **Upgrading: update `behaviorproof-approve.yml` before you configure test results.** The report action reads test results for the head commit (#130, #84 step 3). It has two new optional inputs, `test-workflow` and `results-artifact`. With both set, a new lookup step lists the workflow runs for the head commit, keeps the named workflow's runs and their attempts, lists those runs' artifacts with the named name, binds one with `src/results.ts` from that metadata alone, and downloads only that one, into a scratch directory. It never deletes an artifact. The report command gets it through `--results`. Past a cap the lookup reads nothing further and gives one of five named reasons: more than 100 workflow runs for the head commit, more than 100 attempts, more than 100 results artifacts in a run, a metadata call that failed, or a download that failed. The report gets no results and waits; a reason never quotes an API error. With either input unset, nothing changes. The example report workflow carries `test-workflow: Tests` and `results-artifact: test-results` commented out, because it still pins 0.3.0, which has neither input; uncomment them at the release repin; this repository's own report workflow sets neither. Copy the approve workflow first: an older copy would still let a hand-ticked box approve a record that waits for results. `report.json` gains a `results` block, after `waiting` and before `summary`: the join with its run, attempt, workflow path, archive SHA-256 and commit when results are readable, or `{ "readable": false, "reason": … }` when they are not. Absent without results, so a report without them is byte for byte what it was. The digest covers it, so results arriving or changing reopen approval. Not proven yet stays in `summary.missing`; the block has no count of its own. The report command's results input accepts a third form, `{ workflow, artifact, reason }`, for the lookup's own reasons, and up to 10,000 artifacts. Both report workflows and the action's context step now also find a fork's pull request through its head repository and branch when GitHub's commit lookup misses it; the run is stale only when that pull request's head differs or there is none. No shipping adapter needs results yet, so no live record or status changes. See `.agents/ARCHITECTURE.md` ("Results inputs", "The results lookup", "The `results` block", "Stale runs").

- Every test result outcome on the record (#129, #84 step 3). Once results for the head commit are readable, a timed-out or failed test that needs results gets one sentence in the folded gap list, never the caution, for example `Test "Pays by card" (features/payment.feature) timed out after 5.0s: "waiting for PaymentCompleted".` It is a gap with `"source": "results"` in `report.json`. A new or changed scenario whose results take its proof away is left not pinned and never hard-fails; an accepted entry the pull request doesn't touch still fails with the existing `no longer has complete E2E proof` reason. Each new or changed entry whose test needs results now ends its badges with `Test results are from this pull request's own CI run.`, in the place of `No test results for this commit yet`. Segment 10 also counts a new or changed test whose results show it did not run, once even when it is also skipped. A behaviour whose proof only its results took away carries `"resultsTookProof": true`, and the proposed catalogue keeps it when it is an accepted entry, so one red run never drops it; a static-check failure behaves as before. No shipping adapter needs results and the action passes no `--results` until #130, so no live record or status changes.

- A waiting report sets a pending status and cannot be approved (#128, #84 step 3). In blocking mode, a `report.json` with `"waiting": true` and no hard failure now sets the `BehaviorProof` commit status to `pending` with `Waiting for test results for this commit`, plus the summary line's ` · 1 needs a look` or ` · 2 need a look` when there is a count. A hard failure still wins with today's failure and description, and advisory mode never shows the waiting row. While a report waits, the gate ignores any earlier `Approved by @… report:<digest>` status, so it is never green, and the approve workflow refuses a record carrying `<!-- behaviorproof-waiting -->` the same way it refuses a hard failure, writing no status even for a hand-ticked box. The report action gains one output, `waiting`, beside `review-required` and `hard-failure`. Consumers should copy the new refusal line into their `behaviorproof-approve.yml`. No shipping adapter needs results yet, so no live record or status changes: a report without the waiting flag gets exactly the state and description it gets today. The rules are written down in `.agents/ARCHITECTURE.md` ("The commit status").

- Not proven yet, and the waiting record (#127, #84 step 3). For a test that needs results, `proofVerifies` now answers proof, not proof or not proven yet. The static rule still comes first, so results can take proof away but never add it. Not proven yet is never a failure, a gap or partial proof, and the proposed catalogue keeps an accepted behaviour that is only not proven yet, so accepting a report written before results arrived never drops it. Results that take proof away from a scenario the pull request adds or changes leave it not pinned, never a hard failure. An accepted entry the pull request doesn't touch fails with the existing `no longer has complete E2E proof` reason. The `report` command gains one optional `--results <file>` input. When results are configured but none are readable, and the pull request adds or changes a test that needs results, with nothing hard-failing, the report waits: `"waiting": true` in `report.json`, the tail `blocking: waiting for test results`, `No test results for this commit yet` on the entry, the folded line naming the workflow and artifact, the hidden waiting marker, no approve box, and exit 1 in blocking mode. No shipping adapter needs results, so no live record or status changes. The commit status (#128), result sentences (#129) and the live lookup (#130) come next.

- Test results join captured tests, not yet wired in (#126, #84 step 3). A captured test may carry `needsResults: true` in the capture artifact: optional, set only by the adapter that captured it, never by config, and never by the Playwright adapter. `schemaVersion` stays 1. `joinResults` in `src/results.ts` joins rows to captured tests by test ID only and collapses several rows worst-wins (timed out, failed, passed, did not run). A test that needs results and has no row did not run when results are readable, and has no results when they are not. Rows for browser tests are kept but not read by policy, and rows that match no captured test are listed as unmatched. The rules are written down in `.agents/ARCHITECTURE.md` ("Joining results to captured tests"). Nothing reads the join yet, so no record or status changes.

- A reader for test results, not yet wired in (#125, #84 step 3). `src/results.ts` binds one artifact from the named test workflow to the pull request: a completed `pull_request` run in this repository for the head SHA. The latest completed attempt wins, and its artifact must come from that attempt. It unpacks the artifact in memory, with a 10 MiB cap on the declared, downloaded and unpacked sizes, and validates the one JSON file inside with a strict schema that must name the head commit and holds at most 100,000 rows. Anything else gives no results and one of 22 reasons, never an error. The zip reader is a minimal one on `node:zlib`, so there is no new runtime dependency. The results file format and every reason are written down in `.agents/ARCHITECTURE.md` ("The results file"). Nothing in the report path calls it yet, so no record or status changes.

- The example report workflow also runs when a named test workflow completes (#124, #84 step 3). `example/behaviorproof-report.yml` lists `"Tests"` beside `"BehaviorProof capture"` in its `workflow_run` trigger: a capture run still triggers a report only when it succeeded, and a test-workflow run triggers one whatever its conclusion, both only for `pull_request` runs. It gains `actions: read` and nothing else. Nothing reads test results yet (#130), so a test-workflow run recaptures from exact refs and posts the same record. Rename `"Tests"` to your test workflow's name in the trigger and the job condition, or remove it. Report runs for one pull request now share a concurrency group keyed on head repository and branch, with no cancel-in-progress. A run whose head has moved on, including a fork run whose pull request the commit lookup no longer finds, now posts nothing, sets no status, and ends with the notice `BehaviorProof run is stale for the current pull-request head, so it posts nothing.` instead of failing. Before, it failed with `BehaviorProof capture run is stale for the current pull-request head.` or `BehaviorProof could not resolve the pull request for this capture run.` This repository's own report workflow gains the concurrency group and the quiet stale runs, but names no test workflow, since it emits no results in this step.

- Three capture follow-ups from #121 (#134). A candidate test file capture did not read at a ref, past the test-file, path, byte or line cap or refused, is now named only by its `overCaps` or `refused` entry, and gets no entry in `testChanges`. Before, it also showed as `Shared Playwright support code`, or its base tests showed as deleted. A changed file whose Git object is missing no longer crashes capture in the diff. Capture keeps the diff Git wrote before the missing object, cut with the usual marker, lists changed files with exact renames only, and names the missing objects in `refused` with the new kind `change`, one entry per ref, as a hard failure. A missing object in a file capture also reads is named by that read too. `.agents/ARCHITECTURE.md` now says that a catalogue whose entries average more than about 524 bytes passes the 10 MiB read before its 20,000-entry cap and is refused with its size; the read stays at 10 MiB. A pull request whose files all read gets a byte-identical artifact and record. See `.agents/ARCHITECTURE.md` ("What capture cannot read whole").

- A file capture cannot read whole now fails closed instead of vanishing (#121). Before, any `git show` failure read as "no such file", so a test file larger than Git's 10 MiB read was skipped without a word: its tests disappeared and the file showed as a changed support file. The read stays at 10 MiB, now named as `fileBytes` in `CAPTURE_LIMITS`; a test, spec, imported module or changed source file past it is left out, counted in `overCaps` with the new field kind `bytes`, its size and the largest file's path, and is a hard failure with its own sentence. Any other Git failure on a file the ref holds is named in `refused` with its path and Git's reason, and the catalogue and config are refused the same way when too large. Only a path the ref does not hold stays a quiet absence. `inventory` and `compare` stop with the same sentences. A pull request whose files all read gets a byte-identical artifact and record. See `.agents/ARCHITECTURE.md` ("What capture cannot read whole").

- Apply the caps capture can only check after reading (#117, part 3 of 3). Anything that feeds proof or policy is now left out whole past its cap, counted in `overCaps`, and is a hard failure with its own sentence: past 20,000 tests, unread test entries, catalogue entries, stated behaviours or unread spec entries at a ref, the record keeps the first 20,000; a test with a step, asserted outcome or assertion name over 4,096 characters, or over 100 nested suites, steps, outcomes or assertion names, is left out, and so is a stated behaviour over 4,096 characters or 100 then clauses; a test or spec file whose path is too long or which has more than 10,000,000 lines is not read; a changed file with a path over 4,096 characters is left out; a pull request description over 100,000 characters is left out. Steps and asserted outcomes are no longer cut to their first 12 without a word, so a change to a test's thirteenth asserted outcome no longer reads as kept. Only display text is cut, with a marker: a title or suite name over 4,096 characters ends `… [cut from N characters, sha256 …]`, and quoted source over 20,000 characters ends `// … N more characters`. An invalid committed catalogue or config, or a reach map past its caps, is no longer a crashed capture job: it travels in a new optional field, `refused`, and is a hard failure (an invalid config reads that ref with the default config; a reach map alone is left out). Capture's own reasons now lead the caution, so it always says why a record is incomplete. At the base, the test-file cap now counts every file capture reads, including one only the base config ignores. A ref name over 4,096 characters stops capture before it runs Git. A pull request within every cap gets a byte-identical artifact and record. See `.agents/ARCHITECTURE.md` ("What capture can only count after reading").

- Bound capture's reads across the repository (#117, part 2 of 3). Capture no longer lists every file at a ref: it lists candidate test files with Git pathspecs, spec files under `.behaviorproof/specs/`, and checks each import with one exact lookup. Each file is read at most once per ref, so a helper that 20,000 tests import is read once, not 20,000 times. Past 20,000 test files at a ref (after that ref's `ignore`), 20,000 spec files, or 20,000 imported modules, capture reads none at that ref, or stops following imports, and names the cap in `overCaps`; each is a hard failure with its own sentence. The changed-file listing and the test and spec listings are read up to 256 MiB, so a pull request or repository larger than Git's read buffer now gets a posted record that fails closed instead of stopping capture. `inventory` and `compare` stop with one sentence past a cap. The source-read sentence (#115) now names the cap it was given; the cap only travels as `unreadSourcesCap` when it is not the default 10,000. A pull request within every cap gets a byte-identical artifact and record. See `.agents/ARCHITECTURE.md` ("The capture caps", "The reads across the repository").

- Capture applies the artifact schema's caps on the changed-path lists itself (#117, part 1 of 3). Past 100,000 changed production code files, 20,000 changed spec files, or 10,000 changed E2E entries, capture keeps the first ones up to the cap and names the cut in a new optional field, `overCaps`; each cut is a hard failure with its own sentence in the caution. Before, capture wrote the whole list, the report step refused the artifact and exited without posting a record. Capture also reads at most 1 MiB of the repository diff, of which it keeps the first 200,000 characters as before, so a pull request whose diff is larger than Git's 10 MiB read buffer no longer stops capture. `unreadSources` (#115) is unchanged. A pull request within every cap gets a byte-identical artifact and record. See `.agents/ARCHITECTURE.md` ("The capture caps").

- Bound what capture reads to tell E2E support files from production code (#115). A path under an `ignore` prefix of the head config is never read now; before, the test-change reader read it and then dropped it. Capture also counts the changed TypeScript and JavaScript files outside the E2E directories before the first read. Past 10,000, the artifact schema's cap on `testChanges`, it reads none of them, records the count as the optional `unreadSources` field, and the record fails closed with a hard failure that says how many files went unread. Before, nothing limited how many files it read. A pull request within the cap gets an unchanged artifact and record. See `.agents/ARCHITECTURE.md` ("The read bound").

- State the record's status once (#110). A full record's heading is now `## 🧭 BehaviorProof` in every mode, and the summary line's tail (`advisory`, `blocking: waiting for approval`, and so on) is the one place the status appears. Before, the heading also said `advisory`, `review required`, `blocked`, or `no behaviour changes`. No workflow reads the heading. The caution block now counts undeclared support files on their own line, `**1 support file not declared in the PR description:**` with the paths, instead of among the changed tests. Policy, `report.json`, and every gate decision are unchanged. The `docs/STATES.md` gallery is recaptured to match.

- **Frozen-string change: the commit status description (#110).** When the summary line has a need-a-look count, the `BehaviorProof` commit status description now names it. A description that would say nothing changed gives way to the count: `Advisory: 1 needs a look` or `Advisory: 8 need a look` instead of `Advisory: no behaviour changes found`, and `Blocking: 1 needs a look` or `Blocking: 8 need a look` instead of `No behaviour changes require review`. Every other description ends with the same segment, for example `Behaviour changes need sign-off in the PR report · 1 needs a look`. Before, a pull request whose record listed eight behaviours under changed code still read `Advisory: no behaviour changes found`. With a zero count all seven descriptions are unchanged, `Behaviour changes approved` never carries a count, and the status state (success or failure) never changes. The description now comes from one function, `commitStatusDescription`, which the report action calls. Anything that matches the description exactly, such as a branch-protection script, must allow the suffix and the two count-only forms. The approve workflow's `Approved by @user · report:<digest>` is unchanged.

- Close three known limits of the production-code check (#106). A page helper outside the E2E directories, such as one in a shared `test-utils/` folder, that imports a configured Playwright module is now a support file, so a pull request that only touches it gets **E2E support files changed** instead of the false `Production code changed; no E2E proof changed.` Any file inside an E2E directory that is not documentation, such as a JSON data file or a data module, is a support file too, never production code and never left out. Capture now reads file names from Git with NUL separators throughout, so a test file whose name has non-ASCII or special characters is read and compared by its real name. The cases left on purpose are written down in `.agents/ARCHITECTURE.md` ("Production code").

- Dogfood the core grid (#101). This repository's `.behaviorproof/config.json` now has a `reach` map: the fixture's Live Sessions app is split into one module per page under `fixture/app/`, each mapped to the behaviours its suite proves, and the mute control is deliberately unmapped. A test pins the map. A new end-to-end dogfood test runs one realistic pull request through every row of the core grid. The `docs/STATES.md` gallery is recaptured with the summary line, the quiet labels, and both one-line records, and it marks each state as a live comment or a recapture from the pull request's exact refs.

- Open every full record with the summary line from `.agents/ARCHITECTURE.md` (#100). Twelve segments in a fixed order, each left out at zero: new behaviours pinned, new behaviours not pinned (#146), behaviours changed (with how many are undeclared), under changed code, need a look, renamed, tidied, behaviours unpinned, support files changed, test files unread (#178), files that reach no known behaviour, and tests that do not run. The line ends with `advisory`, `blocking: cannot be approved until repaired`, `blocking: waiting for approval`, or `blocking: nothing needs approval`. This replaces sentences such as "Advisory only — findings cannot fail this PR."; commit statuses, **Approve catalogue changes**, and the one-line record are unchanged.

- Add the reach map and **Code changed under these behaviours** (#98). `.behaviorproof/config.json` may set `reach`, a map from path prefixes to catalogue keys, read from the head config by one resolver (`resolveReach`). A path reaches the union of the keys of every prefix it starts with. Each accepted behaviour whose production code changed while its test did not is listed in a new section after **Behaviour intent changes**: its accepted wording, then "The product moved and the test did not" with the files, then its test. The section's last line names changed code that reaches no known behaviour. When nothing else renders, that is still the one-line record `Production code changed; no E2E proof changed.` A behaviour whose test and code both changed keeps its intent entry and gains one line, `Code under this behaviour also changed:` with the files. Keys missing from the catalogue are listed only in the folded details. A PR that changes the map gets a full record that names the change. The `report.json` `code` block now carries what each path reaches, the unmapped paths, the behaviours under changed code, unknown keys, and the map change. Reach is placed after every gate decision, so commit statuses, `reviewRequired`, and `hardFailure` are unchanged.

- Give a pull request with nothing behavioural a one-line record (#97). If no production code, E2E test, or support file changed, the record reads `No production code or E2E changes.` If production code changed but no E2E proof did, it reads `Production code changed; no E2E proof changed.` Either way the hidden markers stay, and there is no heading, details block, or checkbox. The posted comment has no page banner. The one-line record also wins over the spec sections, which now render only when the pull request has behavioural content or changes a file under `.behaviorproof/specs/`. Capture lists changed production code as the optional `codeChanges` field, read from the exact refs with no checkout. `report.json` carries it as an optional `code` block. Production code is every changed path except candidate test files, `.behaviorproof/**`, head-config `ignore` prefixes, and documentation. Commit statuses are unchanged.

- Give two contract verdicts quiet labels (#99). On the record, `retitled` reads **renamed** and `kept` reads **tidied**; `report.json` keeps the verdict names. Neither moves any captured proof, so when the PR description does not declare one it gets no **undeclared** badge, is left out of the "(N undeclared)" count and the caution block, and is no longer the "no explicit matching intent in the PR description" hard failure. Policy decides this from the contract verdict computed in code, never from a reviewer's output. `reviewRequired` stays true for every test change, so in blocking mode the record reads "review required" and still shows **Approve catalogue changes**. Journey-changed, widened, narrowed, and changed tests are flagged exactly as before, and every other hard failure is untouched. A moved support file now reads `moved`, so the record only uses "renamed" for a new title.

- Extract the agent kit (#75): mark kit vs local files under `.agents/` and the root entry files, ship kit skeletons, and add `behaviorproof init --agents` so a consumer repository gets a passing `agents:check` and an `AGENTS.md` under sixty lines. Existing `AGENTS.md` or `CLAUDE.md` is respected (never both). Relates to #51 without expanding into full setup.

- Add a config surface for the behaviour assessment in the CLI. The committed `.behaviorproof/config.json` may set `assessment.enabled` and `assessment.model`. The API key comes from `OPENAI_API_KEY` or gitignored `.behaviorproof/local.json` (`openaiApiKey`), and the committed config rejects a key. Env vars win over config, and `--agent` wins over both. An unknown `--agent` or `BEHAVIORPROOF_ASSESSMENT` value now fails instead of falling back to the deterministic review. The report action is unchanged: its `agent` and `model` inputs still decide. See `example/config.json` and `example/local.json.example`.
- Rename the approval checkbox from **Approve behaviour-map changes** to **Approve catalogue changes** (#79). The record renders the new line; the approve workflow matches both strings in this release so a record posted before the upgrade still approves. The next release drops the old string.
- Add `behaviorproof compare` (#76): ask the spec question from a terminal, on any ref, without a pull request. It reads the suite, the accepted catalogue, and every spec under `.behaviorproof/specs/`, then writes the proven behaviours, the ones stated but not proven, the ones proven but not stated, any key whose stated and proven wording have drifted, and spec coverage as its own number. The join and the rule for "proven" are the same code the record uses, so the terminal and the pull request cannot disagree; `test/compare.test.ts` asserts the two answers are equal on one repository. The command exits zero whatever it finds, because the comparison is advisory everywhere, and a repository with no spec files still gets a document that says where a spec would go.
- Dogfood the comparison: `docs/proof/fixture/compare.md` is this repository's own, regenerated by `npm run compare` and checked for freshness by `npm run compare:check` in CI.

- Add the spec layer (#53): a repository can commit what the product is meant to do as keyed Given/When/Then entries under `.behaviorproof/specs/`, and the record compares that stated intent with the behaviour the suite proves. A stated behaviour with no verified proof appears under **Behaviours stated but not proven**; an accepted behaviour no entry states appears as **proven but not stated**; the collapsed details carry spec coverage as a fourth number, never blended into the three scores. The comparison is computed after every gate decision and read by none of them, so a spec can never change a commit status, and a repository with no spec files gets a byte-identical record. A key whose stated and proven wording have drifted is written to `spec-changes.md` beside the proposed catalogue as a proposal for a person, because the spec carries narrative the tool must not rewrite. A bullet under `## Behaviours` that is not a readable entry is reported, never dropped.
- Dogfood the spec layer against the fixture: `.behaviorproof/specs/live-sessions.md` states what Live Sessions is meant to do. Six of its eight behaviours are proven, two are stated but not proven (joining a live session, the mute toggle), and two proven behaviours are not stated. The earlier `spec-coverage.md` described BehaviorProof itself, whose behaviours are proven by unit tests rather than by the Playwright suite, so it could never be proven and has been removed.

- Add the agent infrastructure kit: `AGENTS.md` as the vendor-neutral index, `CLAUDE.md` as a thin adapter, and one home under `.agents/` for the North Star, glossary (`CONTEXT.md`), conventions, architecture, Definition of Done, six decision records, and worked examples. `npm run agents:check` keeps `AGENTS.md` under sixty lines and every path it names valid, and runs in CI.
- Replace the ASD-STE100 rule with a plain-English rule.
- Add `test/github-e2e.test.ts`: the exact scripts in `action.yml` and the approve workflow run against a mocked GitHub, proving the record is posted once, the status follows the gate, approval binds to the SHA and digest, and a non-writer cannot approve.
- Add the first spec, `.behaviorproof/specs/spec-coverage.md`, which describes the spec layer (#53). Nothing reads it yet.
- Declare the GitNexus MCP server in `.mcp.json` and ignore its index.

- Add a `release-tag` workflow so the repository creates its own release tags, validating that the commit is an ancestor of the default branch. Agent sessions cannot write to `refs/tags/*` while branch pushes are allowed, so the tag is made by the repository rather than by hand. The workflow creates tags only; behaviour-map approval stays human-only.
- Add `docs/RELEASING.md`: how a release is cut here, why an agent session cannot create tags (every write route to a ref is refused, with the evidence), how to run the tagging workflow, and why the blocking-mode approval deliberately refuses non-human editors.

- Add the repository-scoped HumanLayer `show-me` skill and a PR clarity contract. Non-trivial pull requests use the smallest source-verified view that removes review ambiguity. Trivial pull requests do not need a view, and views never replace evidence or uncertainty.

- Recapture the whole state gallery on 0.3.0 (twelve states, pull requests #57–#69), so every screenshot shows the current record rather than a mixture of layouts. Two states are new: a large pull request with its test source capped, and a bot's approval refused, each with the run IDs that prove it.

- The example report workflow sets up Node 22 before capture, with the same pinned `actions/setup-node` as the example capture workflow (#180). Its capture and report actions run `npm ci` and `node`, so on a runner without Node the job failed with `npm: command not found`. GitHub-hosted runners ship Node, so they were not affected. If you copied the report workflow and run it on your own runners, add the same step.

## 0.3.0 — 2026-09-06

Third internal release. The record now shows the code behind its English, refuses to count tests that never run, and stays readable on a large pull request. Release commit `c25a98a0211cf73985ed0260415d533904de3088`. Tags are pushed by a person; the commands are in [`docs/RELEASING.md`](docs/RELEASING.md).

- Move the fifteen-state gallery out of the README into `docs/STATES.md` (#42), so the front page reaches installation without scrolling through every dogfood record. The gallery, its screenshots, and the list of defects the dogfood found are unchanged.

- Cap inline test source at ten entries per record (#41). Above that the record keeps the blocks that explain something — a grade below 70, a broken contract, a test that does not run — and says how many it held back; every block stays in `report.json` and the run artifact.

- Treat a test that does not run as proof of nothing (#40). Capture recognises Playwright modifier chains, so `test.skip`, `test.fixme`, `test.only` and `test.describe.skip` are read with the right kind and suite name instead of being dropped; a `test.skip()` call inside a body is detected too. Such tests are badged **does not run** in the record and the inventory, kept out of the suite grade averages, and cannot complete a behaviour's mapping; an accepted catalogue entry proved only by skipped tests is a hard failure; and a test that stops running is reported by the contract check as proving less, breaching P8 when its title did not change.

- Document state 15 (source blocks under entries) with its live record from #38.

- Show the whole `test` block under every record entry, collapsed beneath the English: the new test, the deleted test, or a line diff of the changed test. The inventory shows the block under every graded test. Capture keeps each test's source, dedented and capped at 80 lines, in `report.json`.
- A test that asserts nothing now loses readability points under P7 as well as orientation points under P3, because no outcome can be read from it.

- Say why in plain English: a new test without a catalogue entry is named by title and path with the fix ("accept the regenerated catalogue"); a deleted test's gap says its proof was lost and nothing replaces it; a partial test's gap says it lacks a user action or an observable assertion.

- Document the redesigned record with a live state (#33) and make it the README's lead image.

- Redesign the PR record for clarity: a one-line summary (pinned, intent changes with the undeclared count, unpinned, support files, mode) leads; each intent-change entry carries its contract verdict and declared badge on its title line; moved outcomes read as "now proves" / "no longer proves" and steps as "now does" / "no longer does", followed by one plain verdict sentence; the boilerplate about undeclared changes appears once as a footnote; the caution block groups undeclared changes into one line; the details section is a short list with a whole-suite line.
- Attach the full report (`report.json`, `inventory.md`, proposed `catalogue.json`) as the `behaviorproof-report` run artifact and link it from the record, so `npx behaviorproof accept` has something to accept. The record never depends on artifact storage.

## 0.2.0 — 2026-09-02

Second internal release, dogfooded live on this repository's fixture suite (pull requests #12–#28). Release commit `a3dc8f16efcc55fcd72a7340e15eb98b772c70e8`. Tags are pushed by a person; the commands are in [`docs/RELEASING.md`](docs/RELEASING.md).

- Prove a PR declaration through the behaviour it matched: once catalogue identity replaces the reviewer's wording, the declaration is traced to its behaviour and accepted when that behaviour's evidence deterministically matches the declaration. Evidence must match a declaration's wording on every path, so a reviewer can no longer prove a declaration with an unrelated complete test.

- Follow a retitle in policy: an accepted catalogue entry whose test ID the PR retitled is verified against the paired head test and raises a sign-off gap that names the new title, instead of a hard failure; accepting the regenerated catalogue updates the ID.
- Match a PR declaration against everything a test says in English — suite, title, steps, and asserted outcomes — so natural product wording matches without copying the catalogue text.
- Add a whole-suite line to the record's collapsed details (tests, readability, orientation, tests below 70, unread) pointing at `inventory.md`.

- Follow helpers: capture now reads local functions, relatively imported helper functions, and page-object class methods that a test calls (to a bounded depth), so a journey moved into a helper keeps its steps, outcomes, and proof. A test's change hash covers the facts read from its helpers, so a helper change that alters what a test does or proves counts as a test change, while a helper refactor that changes neither does not.
- Read parametrised tests: a template-literal title whose placeholders are `for…of` or `forEach` variables over literal arrays is expanded into one test per value instead of being reported as unread.
- Keep `test.step` titles as steps in the captured journey.
- Detect Playwright files from real import and require statements in the AST, so a unit test that quotes Playwright source inside a string is no longer captured as E2E evidence.
- Pair a deleted and an added test as one evolving test only when their titles share at least two significant words and half of the shorter title; one shared generic word such as "session" no longer invents a Was→Now.

- Document every report state in the README with live records from dogfood pull requests #12–#22, saved verbatim under `docs/proof/dogfood/` and rendered with `npm run record:render`.

- Add a **fixture simulation environment** (`fixture/server.mjs`, a tiny Live Sessions app) with a real, passing Playwright suite under `fixture/e2e`, and dogfood BehaviorProof against it in this repository's own workflows (`.github/workflows/behaviorproof-*.yml`, local action paths). CI runs the suite; `npm run inventory:check` keeps `docs/proof/fixture/inventory.md` current.
- Make the head `.behaviorproof/config.json` ignore list govern both refs: a PR that stops tracking a path no longer reports its tests as lost behaviour. Base files the head config newly hides are captured as `newlyIgnored` and surfaced as an explicit capture gap naming the files. Accepted catalogue entries that still reference a hidden test hard-fail as before.
- Map a PR declaration to its proof through the committed catalogue: when a head catalogue entry carries the same wording, its approved test IDs are the evidence and the changed test counts as declared. Title-word overlap remains the fallback for uncatalogued declarations.
- Add `scripts/render-record.ts` to render a posted PR record to HTML and PNG for documentation.
- Fix the example capture workflow reference (`capture@v0.1`; the `v1` tag does not exist).

- Add a **contract check** to every modified test: a deterministic before/after diff of captured steps and asserted outcomes with one verdict — `retitled`, `kept`, `journey-changed`, `widened`, `narrowed`, or `changed`. A narrowed or changed contract under an unchanged title is named as a breach of P8 (one title, one contract). The record lists the exact `+`/`−` outcomes; the full delta is in `report.json` under `changeRecords[].contract`, and the deterministic intent rationale quotes the verdict. The gate is unchanged: the check proves change, never preservation.
- Name the grading principles in `docs/PRINCIPLES.md` (P1–P8) and tag every readability and orientation deduction with its `principle` ID.
- Add a **suite inventory**: `behaviorproof inventory --ref <ref>` grades every captured E2E test in English with scores, accepted catalogue keys, and breached principles, listing tests below 70 first; the `report` command also writes it as `inventory.md`.
- Keep accepted catalogue wording on the Now side when the contract check proves the captured proof is unchanged, and render identical Was/Now wording once with a pointer to the contract check instead of repeating it.
- Extend the committed demo with kept and narrowed contract cases, a graded low-quality test in the inventory, and a `BEHAVIORPROOF_CHROME` override for the screenshot.

## 0.1.0 — 2026-07-31

First internal release, dogfooded end to end on a real internal project.

- Rebuild the PR comment as the north-star behaviour record (`.agents/project/NORTH_STAR.md`): three plain-English sections — new behaviours pinned, behaviour intent changes shown as **Was → Now**, and behaviours no longer pinned — with scores, gaps, and agent actions collapsed below the record.
- Derive default English from what tests actually do: capture extracts ordered step phrases and expectation phrases, so the deterministic reviewer reads as product English without a model; accepted catalogue wording still always wins.
- Add a deterministic **test readability** score (explained deductions for code-like titles, selector-only actions, undescribable assertions, and arbitrary waits); entries under 70 are flagged inline in the record.
- Record tests capture cannot read statically (dynamic titles, non-inline bodies) as explicit unread entries surfaced in the report, instead of silently dropping them.
- Stop pairing unrelated deleted+added tests as one "modified" entry; pairing now requires an identical body (retitle), overlapping titles (evolution), or a file rename, so the record never invents a Was→Now nobody wrote.
- Add `behaviorproof accept` to copy a report's proposed catalogue into `.behaviorproof/catalogue.json` in one motion.
- Add an optional `ignore` list of path prefixes to `.behaviorproof/config.json` so screenshot/video capture utilities are excluded from behaviour evidence and change tracking.
- Replace the full-suite PR dump with a compact changed-entry digest containing
  human-readable test names, Given/When/Then context, scoped scores, intent, and
  only change-related gaps; keep complete policy evidence in `report.json`.
- Render changed entries as one-row summaries, deduplicate repeated behaviour
  contexts, shorten deterministic fallback prose to When/Expect wording, and
  group related gap counts so real dogfood PRs remain scannable.
- Make enforcement advisory by default during dogfooding, with explicit
  `enforcement: blocking` opt-in for exact-SHA sign-off and failing status.
- Initial BehaviorProof capture, structured review, policy, Markdown/JSON report, and exact-SHA approval workflows.
- Count negated (`.not.`), `expect.soft`, `expect.poll`, and `toPass` assertions as observable evidence instead of falsely deducting orientation points.
- Make catalogue identity code-owned: policy matches assessed behaviours to committed entries by approved test IDs, adopts the committed key and wording, verifies each entry's proof deterministically, and synthesizes accepted behaviours the model omitted, so model drift cannot invalidate accepted behaviour.
- Allow intentional behaviour removal: deleting an entry from the committed catalogue requires write-access sign-off instead of an unapprovable hard failure; proof disappearing while the entry stays accepted still hard-fails.
- Make ambiguous changed-test intent with a matching PR declaration sign-off-able instead of an unapprovable hard failure; undeclared or mismatched intent still blocks.
- Retry the OpenAI review once on transient failures and bound it with a request timeout.
- Bind approval to the exact report content digest in addition to the head SHA.
- Run the composite actions from committed `dist/` with `npm ci --omit=dev` instead of building TypeScript in consumer CI; add `npm run dist:check`.
- Document OpenAI data egress and the ongoing adoption cost in the README.
- Make the gate deterministic by default: the model review is opt-in via `agent: required` and never runs implicitly when a key is present.
- Add Action bugs / Action improvements / Action gaps checkboxes to the report and an example workflow that turns them into write-access-gated `repository_dispatch` events for any consumer coding agent.
