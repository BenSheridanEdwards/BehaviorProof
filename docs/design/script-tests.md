---
status: accepted
date: 2026-11-03
---
<!-- behaviorproof-local -->

# Read explicitly selected E2E scripts as one test per file

## Context

Some desktop apps have E2E scripts with page actions, `node:assert` calls,
local check helpers and launchers that name a companion entry. They have no `test()`
blocks or common import marker. Reading every TypeScript file as a test
would treat production code as proof. ADR 0007 separates static capture from
results; scripts expose their assertions directly, as browser tests do.

## Decision

The optional `scripts` config field lists repository-relative path globs.
It defaults to `[]`. `*` matches within a segment and `**` crosses segments and must be a whole segment.
The head config governs both refs. Absolute paths and parent traversal are
refused. Ignore prefixes still apply. Selected files are E2E files and
candidate test files, never production code.

`src/script-tests.ts` owns the adapter. One script is one test. Its ID is
`stableTestId(path, [], "")`, retaining the `<path>::<12 hex>` format and
existing ID suffix budget. A comment title edit keeps the ID; a file rename
changes it. A title comment must be a file header: before the first statement, or a
free-standing block after imports with a blank line before the next statement.
Comments attached to later declarations never supply a title. Mechanism,
command, lint and license sentences are skipped. The next behaviour sentence
wins; otherwise the file name supplies the words.

A narrow entry point in `extract.ts` shares the browser body reader, helper
following, locator assertions and grading. Script-only callbacks read plain
`node:assert` values as outcomes. A literal message wins; otherwise the
outcome quotes a short source phrase. Bounded phrases retain a digest when
cut, so later differences cannot disappear. The Playwright entry point has
none of these callbacks and keeps its existing output. Parsing and source
formatting move to `extract-source`; grading moves to `extract-grade`.
Capture's unchanged display cuts and line counting move to `capture-text`.
These modules join the capture role and keep the existing lint limits.

A local named callback check supplies a titled step, and its body is read.
`check("name", boolean, detail?)` supplies an outcome phrased by its name.
For `check(condition, "failure message")`, the condition supplies the outcome;
the failure message never claims success. Template names keep their literal
text, or their source text when they contain substitutions.

Capture follows every local function reached from the top level, by call or
callback reference, regardless of its arguments. This includes const arrows
and nested functions. A called loop variable can resolve a local scenario
array. Electron callbacks serialised into `executeJavaScript` or `evaluate`
contribute their bodies too. Type names, property keys and an alias that is
never called supply no proof. `script-functions.ts` owns this local reading. A cycle guard reads each local body once. Nested bindings
and parameters take precedence over outer names. Unreachable functions supply
no proof. A file with nothing reachable from its top level that exports
functions is a scenario module: another script calls it, so its exported
functions are the roots. A browser smoke test that another script imports
is read this way.

Running a script is its product action for P2. A script fact proves a
behaviour only with an asserted outcome. Guards-only and exported-root facts
set `guardOutcomesOnly: true`; their outcomes stay visible without proof.
Environment, command-line, platform and timeout checks, and literal
conditions, supply no outcomes. A local boolean check, under any function name, must throw, assert or
record the boolean. A condition followed by a string uses the condition as
its outcome; a name followed by a condition keeps the name. Logging alone is insufficient. A comment sentence over 100 characters explains the script
rather than naming a behaviour, so the file name is the title instead.

Direct `if (...) throw` failure guards are also script assertions. On a path
that continues, their condition is false. A negation or unequal comparison
can be stated positively. Error messages describe failure and never become
successful outcomes. This extends the initial design because real smoke
scripts use failure guards instead of assertion imports.

A literal source path or `join(...)` in a launcher or build argument is read
one hop through capture's same-ref resolver, only inside configured script
globs or in the script's directory. A package launcher can name a sibling
preload before the selected script. Bare string declarations never select
companions. Local run wrappers count as launchers. Existing
module, byte and source-read caps apply. Companion step provenance names
its path in `stepHelpers`. A companion syntax error leaves the script unread.
The source hash covers the script, companions and support modules. A reached
module is support only when it sits in the script's directory tree, matches a
script glob, or supplies a captured step or outcome. Other imported modules
remain production code. After both refs are read, an unchanged script gets a
change record only when its compared facts differ, excluding the source hash.
A shared helper edit that leaves those facts unchanged lists only the support
file. Losing an assertion in an outside helper still changes its users' facts.

A script with no step or outcome is unread with the reason
`script test reads no steps or outcomes`. A script with more than 100 steps
or outcomes keeps the first 99 entries and a final
`…and N more (sha256 <12 hex>)` entry. The digest covers the full ordered list,
so a later edit remains visible in the contract. Counts and helper provenance
stay aligned with the retained steps. Other capture caps retain their rules.

Script facts set `kind: "script"`. They omit whole-file `source` and keep
`preferredOutcomes` for human assertion messages, named checks and page
outcomes. The record derives "Given a fresh run, when <title> runs, then …",
with at most three outcomes of about 100 characters each and a remaining
count. Facts and `report.json` keep the captured lists. Folded details share the
source budget and keep at most 3,200 characters per script plus a closing
note. Pagination keeps each folded script block whole. A
changed script shows only the added and removed outcomes and steps, five per
list, plus a remaining count. With no list change, it describes condition, matcher, count, order or rename
changes truthfully. A change beyond the first 99 points to the file diff;
digest entries never read as added or removed outcomes. Step
order and count changes are named separately. The file link replaces the
unrelated whole-file source preview. Accepted catalogue wording still wins.
Human outcomes remain eligible for the short statement when their list entry
is in the digested remainder. A repository adopting scripts commits a real
accepted baseline from `report` and `accept`; an empty catalogue stays a
missing one. Playwright facts and records keep their existing format.

Script facts do not set `needsResults`. They are static readings of actions
and assertions, under the same evidence rule as Playwright, not a claim that
a script ran or passed. No runner or results adapter ships in this change.

## Consequences

A repository chooses its script scope. The adapter cannot infer every
arbitrary helper or report result. Such scripts may stay unread. A script
with several independent checks remains one large contract; the inventory
makes missing actions and outcomes visible. Consumer scripts need no
rewrites. Policy and report keep reading facts and never test source.

Considered: synthetic `test()` wrappers would require consumer changes and
invent test titles. Reading every function declaration would count unused
code as proof. Executing scripts would break the read-token capture boundary.

## Review corrections (ADR 0019)

`outcomeChecks` is a validated script-only list of names and normalised source.
Each source includes the assertion method, actual condition and expected
value without the human message. Each string is bounded to 512 characters
with a digest when cut. The first 99 checks and a digest of the full ordered
list survive a larger list. Contract comparison reads it and marks a changed
condition under an unchanged title as changed and breaking. Checks compare by
outcome name without order. TypeScript prints condition source with comments
removed, one quote style and redundant parentheses removed. Required grouping
stays intact. The record quotes
before and after source beside the name.

Configured Playwright imports win over script globs. Non-source files never
become unread script entries. Removed globs name files leaving the record as
`newlyIgnored`, even if the PR also empties or deletes them. A script walk
past 64 local bodies of depth becomes an unread entry. Binding indexes,
bounded sentence matching, linear comment reads and one tracked-file lookup
listing prevent repeated calls or source literals from multiplying work.

## Round 4 review corrections

A non-comment edit to a script never reads `tidied`. Capture uses the existing
comment-only printer against the same bare refs. When code changes and the
compared steps and outcomes stay the same, the record labels it **code
changed**, says that preservation is not proven, and counts it as needing a
look under Behaviour intent changes. It makes no P8 claim about unread code.
Only comment and whitespace edits keep `tidied`. Capture carries a unified
file diff, bounded to 40 lines and 6,000 characters. It keeps the changed hunk
even beyond line 80; the record folds it beside the captured facts. Report
never opens the script or the worktree. These fields are script-only, so
Playwright and Cucumber output stays unchanged.

Static capture does not try to prove every exit path, catch, predicate helper
or branch. The code-change label exposes that limit without claiming that a
weakened script preserved its proof.

Without script globs, import lookup keeps the literal candidate `ls-tree`
query. With script globs, one tracked-path listing bounds repeated lookups.
The listing obeys the byte cap and records an explicit module refusal when
cut. A large tree cannot crash capture with `ENOBUFS` or silently claim a
complete read. Capture and report share config validation; capture writes the
refusal and exits 2 for an invalid script config. An empty configured script suite
says "no E2E tests were captured".

`suite-summary` holds the existing suite grading. `capture-modules` holds
pure module path selection; capture supplies its bounded Git queries. Their
module roles preserve the disk and process boundary.

## Audit corrections: assertion wording, setup, import reach and moves

A `node:assert` message is a failure message when it contains not, no, n't,
never, none, without, missing, failed, cannot, unable, "is unavailable", or
expected. Such an outcome uses the source condition. A successful message
keeps its wording. A named-first check keeps its name. Failure messages stay
only as bounded matching data in `outcomeChecks.failureMessage`, so a changed
assertion still has a "Check changed" line labelled by its old condition.
Text used in a sentence loses its final full stop before punctuation is added.

`preconditions` names setup outcomes: imperative or requirement messages,
unmessaged bare identifier truthiness checks, and outcomes read outside the
script itself. They remain in expectations and the contract. The short
statement selects up to three other outcomes and falls back to preconditions
only when none exist. Old generated catalogue sentences containing those
guards or failure messages use the corrected captured statement for display.
Authored wording stays accepted.

`productionModules` is a script-only list of repository paths reached through
static relative imports, to depth four. Type-only imports do not count. It holds at most 1,000 paths, each at
most 4,096 characters. It excludes support sources and is display evidence,
not part of the compared test contract. Capture shares its existing per-ref
module and source caches, byte caps and refusal reporting. Absolute paths and
parent traversal are refused by the artifact schema.

Without a configured reach map, the report groups unchanged reaching scripts
by changed production file. Each file gets one bullet, five behaviour names,
a remaining count and a folded test list. Their checks did not change, so the
change is not proven either way. The headline counts files once. Comment-only
files say "comments only, behaviour unchanged". Configured reach maps keep
their existing path and wording. Unmapped files use the shared wording in
`.agents/ARCHITECTURE.md`.

`importedModules` is the script-only list of production paths a script test
loads through `import`, `export … from`, `require()` or `import()` with a
literal specifier, to depth four. A path the script only names, such as an
argument to `git diff`, stays out, so the list holds only real imports.
A `require` call counts only when TypeScript's binder finds no local
declaration of that name. A call to a local constant counts only when
`createRequire` from `module` or `node:module` made it, under any import
alias, a namespace import or a destructured `require("module")`, and its one
argument is `import.meta.url` or the global `__filename`. Any other loader or
anchor, such as `new URL("../other/entry.js", import.meta.url)`, stays
unknown reach. The loader is found by its binding, whatever its name. A
`require`, loader or `import()` call counts only when it runs as the script
loads: one inside any function, callback or class links nothing. When the
script writes to a `createRequire` property, or uses Node's module object
any way but `m.createRequire(...)`, no loader in it counts. Only `.`, `..`,
`./…` and `../…` are relative; `.hidden` is a package name. `./dir/`, `.`
and `..` resolve only as folders. A `require`-style
call links the file Node would load: the exact file, then `.js`, `.json` and
`.node`, then the folder's index files. A folder with a `package.json` links
nothing, and a `.ts` file links only when named in full. A file capture
locates but cannot read, such as an empty one, still counts; only its own
imports go unread.
Type-only imports and exports, and relative paths that climb above the
repository root, do not count. It
has the same bounds and path rules as `productionModules`. Without a reach
map, a script test the PR adds or changes links the changed files it
imports: the bullet names it with "(added in this PR)" or "(changed in this
PR)" and points to its entry above. A capture from an older build has no
`importedModules` and keeps its earlier record.

For renamed scripts, the comment-only printer first resolves every relative
string literal against that side's directory. Equivalent repository paths
keep the move quiet. Any remaining code change still reads "code changed".

