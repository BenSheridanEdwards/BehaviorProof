---
status: accepted
date: 2026-11-04
---
<!-- behaviorproof-local -->

# Read selected script tests without running them

## Context

Some repositories drive their product with scripts rather than test blocks.
A script can launch an Electron companion, call helpers, or record named
checks. A label alone hides changed conditions. Safety guards and exported
utilities alone do not prove that a behaviour is tested.

## Decision

Capture reads only configured source paths, statically and at the exact ref.
One script file is one test with path-based identity. A configured Playwright
import keeps the Playwright adapter, even within a script glob. The head
config governs both refs; removing a glob names the files that leave proof.

Running the script is its product action for P2. An asserted outcome is still
required for proof. Guards-only and exported-root facts set
`guardOutcomesOnly: true`. They remain captured and listed with their
outcomes, but are not proof. Literal conditions, environment and command-line
prerequisites, platform checks and timeout guards are not outcomes. A named
boolean check must throw, assert or record its boolean; logging alone fails
that rule. This is a static reading, never a claim that a script ran or passed.

`outcomeChecks` retains normalised check conditions and assertion methods
with their values. Fields are bounded and cuts retain digests. A change under
a shared title reads changed and breaks P8, even if the human name stays the
same. Companions must be launcher or build arguments inside script scope or
in the script's directory. A package command can explicitly preload a sibling
with `--preload`, `--require` or `--import` before the selected entry. A reached module is E2E support when it matches the script globs, sits on a
test path (an E2E folder or a test-like name), lies inside the script's own
directory tree, or supplies a captured step or outcome. A root script has no
directory tree of its own, so place alone never makes support there. Only support sources
enter the hash. Other imports remain production code. An unchanged script
gets a change record only when its compared facts differ, excluding the hash.
Removing an outside helper's assertion still changes those facts. A 64-body depth limit gives an unread
entry instead of a stack overflow.

Scripts are an explicit record exception to the adapter rule: derived wording
starts with a fresh run, check changes quote source, and folded lists replace
whole-file previews. Folded details share the source budget and stay whole on
pages. Digests are comparison data, never asserted outcomes in change lists.
Playwright and Cucumber facts and records retain their existing format.

## Consequences

No execution or new token permission is needed. Arbitrary runtime dispatch
and control flow remain outside the static read. One script with many checks
is one contract. Exported scenarios need a caller's proof. A repository must
choose its script scope and review unread entries and accepted wording.

Considered: executing scripts would cross the read-token boundary. Synthetic
test wrappers would require consumer changes. Treating every guard or named
log as proof would claim checks the script never enforces.

## Round 4 corrections

A local check can use any function name. A condition followed by a string
uses the condition as its outcome; a named-first check keeps its name.
Checks compare by outcome name without order. TypeScript prints condition
source without comments, with one quote style and redundant parentheses
removed while keeping required grouping.

A script with changed non-comment code never reads tidied. Capture uses the
existing comment-only printer at the exact refs. Unchanged facts beside a
code edit get `code-changed`, counted as needing a look, with the explicit
statement that preservation is not proven. Only comment and whitespace edits
keep tidied. Capture writes a bounded unified script diff: up to 40 lines and
6,000 characters. Report folds it without reading source. Arbitrary control
flow remains outside the static read; the label exposes that limit.

With scripts off, import lookup keeps literal candidate queries. With scripts
on, the shared path listing obeys its byte cap and refuses a cut read rather
than crashing or hiding missing evidence. Capture returns exit 2 for invalid
script config under the same validator report uses. Empty script suites use neutral
E2E wording. Playwright and Cucumber output retains its existing format.

## Audit corrections

Assertion failure messages never describe successful outcomes. Their source
conditions supply the visible wording and changed-check labels. Their bounded
messages remain matching keys only. Success messages and named-first checks
keep their wording. Sentence text drops a final full stop before punctuation.

Script preconditions remain captured and compared. Instruction or requirement
messages, unmessaged bare identifier truthiness checks and outcomes outside
the script itself yield to other outcomes in the short statement. Old generated
catalogue sentences containing these guards or failure messages use the
corrected captured statement for display. Authored wording remains accepted.

`productionModules` records at most 1,000 repository paths, each bounded to
4,096 characters, from four import hops. Existing per-ref caches read each
module once. It excludes support and never enters the contract. Without a
reach map, the report groups unchanged reaching scripts by changed production
file, counts each file once, names five behaviours and folds the reaching
tests. Unchanged checks prove the change neither way. Comment-only files stay
quiet. Configured reach-map records keep their wording. Unknown reach now
says BehaviorProof cannot tell which behaviours a file reaches (no reach
map), across all adapters.

Renamed scripts resolve every relative string literal against its own directory
before comment-only comparison. Equal targets keep a move quiet; other code
edits keep the code-changed label. No script runs during any of these reads.
