<!--
Title: Conventional Commits, `type(scope): summary`. No agent prefixes.
Keep these eight `##` headings, in this order. Reviewers and review agents look for them by name.
BehaviorProof also reads an optional `## E2E support changes` section; add it after Behaviour changes when the PR changes a Playwright support file.
Write for a reviewer who has five minutes. Prefer behaviour and named symbols over line numbers.
-->

## Why

<!--
One sentence naming which North Star this moves and how.
This repo: BehaviorProof's North Star (confidence layer: did this PR change what the product does, and do tests and code still agree?).
Link the issue as `Closes #N` or `part of #N` when there is one.
-->

-

## What changed

<!-- Tight diff summary at product-behaviour level, not a changelog. -->

-

## Reviewer view

<!--
Before opening a PR, choose the smallest view that removes review ambiguity.
The `show-me` skill helps, where an agent has it.

Substantive PRs include one smallest source-verified view that removes review
ambiguity. Allowed shapes: pseudocode, call tree, component tree, file tree,
Mermaid, shape-matched diff, or a one-off HTML artifact under `.show-me/<task>/`
only when those aren't enough.

Trivial PRs write `Not needed:` and a short reason.

A view explains shape. It must not replace tests, screenshots, reports, or the
Proof Law. Name the source files, symbols, states, or commands that verify the
view.
-->

-

## Proof

<!--
Behavioural tests that went red then green (name the test and the before/after
result). Include a Proof Law line stating what would falsify this PR.
Embed screenshots for every visible state the change affects, or write
`Not applicable` with the technical reason when there is no rendered surface.
-->

- Tests:
- Proof Law (what would falsify this PR):
- Screenshots:

## Behaviour changes

<!--
One line per intentional change: Given ..., when ..., then ...
Write `None` when existing behaviour is preserved. A reason may follow a full stop or dash: `None. Docs only.`
-->

- Behaviour change:

## Not asked for

<!--
Anything in the diff the issue did not ask for, or work deliberately left out.
Write `None` when the diff only does what was asked.
-->

- Extra change:

## Review guide

<!-- Where to start reading and why. Riskiest change first. -->

- Start here:

## Verification summary

<!-- Every claim pairs a command with its result.
The head commit is the SHA the whole body was last checked against.
After a push that moves it, update the line.
PRD conflict is None, or docs/prd/*.md paths this change conflicts with or replaces. Each must change in this PR.
-->

- Commands run:
- Results:
- Head commit:
- PRD conflict:
- Unrelated failures:
- Known risks or skipped checks:
