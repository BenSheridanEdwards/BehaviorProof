---
status: accepted
date: 2026-11-15
---
<!-- behaviorproof-local -->

# The claim check is cited and advisory

## Context

Ben approved the PR-claims check as an optional add-on on 15 November 2026.
BehaviorProof must work fully before the factory template work resumes.
This decision fixes the design for #54; later slices build it.

## Decision

1. The check is strictly opt-in and off by default. It shares the behaviour
   assessment switch: `agent: required`, `assessment.enabled` or
   `BEHAVIORPROOF_ASSESSMENT`. There is no second switch (ADR 0008).
   While it is off, every record stays byte-identical to today.
   While it is off, no claim request is made, no PR text or diff leaves
   the runner, and no `assessment.json` is written.

2. Findings answer two fixed questions. `claim` asks whether the code does
   what a quoted sentence of the PR description says. `change` asks whether
   the description says a code change, without a quote. Answers are `yes`,
   `no` or `not sure`, with integer confidence from 0 to 100 and short
   reasons. `not sure` says what could not be seen.

3. Each finding cites 1 to 5 head-tree locations. Each path must be relative,
   without `..`, a leading slash or a backslash, and name a regular file
   blob, never a link or submodule. Lines run from 1 to the blob's line
   count. One bad citation drops the whole finding. A claim quote must occur
   in the PR body after whitespace is collapsed. Drops are counted only.
   A removal cites the nearest surviving line of that file or is dropped.

4. One HTTP call per report checks claims through a configurable provider:
   `openai` by default, or `anthropic`. One module uses raw `fetch`.
   Agent CLIs and `repository_dispatch` are outside this design.

5. Keys come only from `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`, or
   `openaiApiKey` or `anthropicApiKey` in the existing gitignored local file.
   Keys never enter arguments, logs or the record. The action uses env;
   setup never asks for a key. Errors replace key values with `[key]` before
   stderr, `assessment.json` or the record receives them.

6. Findings live in `assessment.json` beside `report.json`, never inside it.
   Every state carries `label: "Assessment, not proof"`, set by code;
   the model cannot set it. The file holds no status field.
   They cannot change the approval digest, status, `reviewRequired`, exit
   code, summary line or proposed catalogue. HTTP errors, refusals,
   unreadable output and timeouts produce `unavailable` with a reason.
   The claim check never exits 2; the existing behaviour review keeps its
   own failure rule.

7. Only `cli.ts` runs Git. It reads the bare repository with
   `git diff --no-ext-diff --no-textconv --no-color <base> <head>` and
   `git cat-file --batch` without `--filters` for line counts. Nothing is
   checked out. No PR code, hook, driver or filter runs.

8. The PR body and diff are marked untrusted data. Their instructions are
   ignored. Code validates citations and quotes before keeping a finding.

9. A closed zod schema rejects the whole response on an invalid value.
   Findings sort by question, then answer (`no`, `not sure`, `yes`), then
   first citation. Exact duplicates merge. At most 50 findings survive;
   the rest count as dropped.

10. The Assessment section follows every proof section and precedes folded
    details. Assessments always carry the label "Assessment, not proof"
    and never set a status. The AI is named. A one-line record keeps its
    exact strings; its findings appear only in `assessment.json` (ADR 0006).
    Changing that needs an ADR 0006 amendment and Ben's approval.

## Consequences

Citations establish where an assessment points, not that it is true.
The check stays separate from proof and approval. This slice adds no record
wording or runtime behaviour. The per-entry behaviour assessment stays planned.

Considered: agent CLIs in the privileged job — rejected because they put an
executing agent beside untrusted code and a provider key.

Considered: a second switch — rejected under ADR 0008, "switch it on once".

Considered: writing findings into `report.json` — rejected because it would
move the approval digest.

Considered: the vendor SDK — deferred. A new dependency needs its own ADR;
lockfile changes need a separate slice within the 400-line limit. The
privileged job installs production dependencies.
