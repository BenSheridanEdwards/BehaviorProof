---
status: accepted
date: 2026-11-05
---
<!-- behaviorproof-local -->

# Removed production literals need a look

## Context

Without a reach map, a production edit could leave an E2E assertion quoting
text that the product no longer holds. The record gave no warning. A literal
match can reveal that disagreement, but cannot prove a test fails.

## Decision

Capture records removed string literals from the same changed production paths
as `codeChanges`. Each carries its base path and line. It leaves out a literal
that still appears in any tracked head production text file. It never executes code.
For multiline strings, optional `removedLines` maps checked fragments to their
first removed source line inside the string, with at most 100 fragments.
An empty map still marks a multiline string. When no exact removed line holds
the checked text, the finding names "the string starting at" the base location
and sets `removedFrom.stringStart` to `true`. Single-line strings and older
capture facts keep their existing location wording.
For a large removed literal, capture also records any asserted fragments that
remain in head production text as `retainedFragments`. Policy skips
those fragments. This prevents a split HTML string from warning about text
that still exists. Each removed literal holds at most 100 retained fragments;
more than that drops the literal's hint.
Swift and Python use their existing scanners. Other files use TypeScript's
parsed string nodes, so comments and regular expressions do not become strings.

The optional `removedLiterals` list keeps at most 32 distinct values per file
and 256 per PR, in path and source order. Values have 6 to 4,096 characters and
are not whitespace-only. The read stays within the existing source and file
caps, with an 8 MiB text budget and a complete diff of at most 1 MiB per file.
The search shares one tracked file listing per ref with native helper lookup.
It reads head files in batches. Every tracked text file outside test and
E2E-support paths counts, whatever its extension, subject to the existing
config, ignore and documentation exclusions. Imported production modules
still count. Files containing a NUL byte are binary and are skipped. An incomplete listing, too many source paths, or an
unread head source file prevents all hints, because capture cannot rule out
a move into that file. Hints may be incomplete; their absence proves nothing.

Policy compares quoted literals in captured head expectations. It does not
guess polarity from English. The current facts keep assertion names as a set,
without links to individual outcomes, so they cannot justify a polarity skip.
The finding says the test checks for text the PR removed from the named file.
This holds for both positive and negative assertions.
It keeps the first match per test as an optional `literalFindings` entry in
`report.json`. The record shows it in Caution and counts the test as needing
a look. A test already counted as changed or under changed code counts once.
When a matched literal occurs once in the captured test source, capture records
its line in `literalLines`; otherwise the finding names the test's declaration.

These deterministic findings set `reviewRequired`. They never set
`hardFailure`, change a mapping, or create a score deduction. Advisory stays
green; blocking waits for sign-off. The status names the finding. Model output
cannot add or remove it. The report digest includes the finding, so a changed
finding needs a fresh approval under ADR 0003.

New reports carry `code.reachUnknown`, true when the head has no non-empty
reach map and false otherwise. `code.unmapped` keeps its shape: paths with no
accepted reach-map link, excluding binary and evidence assets. With no map,
their reach is unknown. With a map, the record says no accepted behaviour is
mapped to them and keeps the summary's "reaches no known behaviour" wording. Saved report JSON without this field keeps its archived wording;
reports rebuilt from old capture artifacts get the new wording.

Note, 8 Dec 2026 (#461, #684): new reports with a reach map use plainer
words. The file line reads "BehaviorProof's settings link no accepted
behaviour to this file" ("to these files" for more than one), with ",
though coverage names a test that runs changed lines in it" when one does.
The summary
reads "1 changed file with no known behaviour" or "N changed files with no
known behaviour". Saved report JSON without `code.reachUnknown` keeps its
archived wording unchanged.

## Consequences

A production-only edit can now require review without becoming a hard failure.
The hint has no knowledge of execution, indirect string construction, external
helpers the adapter cannot read. It names a text check, never a possible
failure. A quiet result does not prove agreement.
