<!-- behaviorproof-kit -->
# Architecture decision records

Number them in order: `0001-short-title.md`. New ADRs use this shape.

## Format

```markdown
---
status: accepted
date: YYYY-MM-DD
---
<!-- behaviorproof-local -->

# Title

## Context

Why this decision is needed.

## Decision

What we chose.

## Consequences

The costs and alternatives considered.
```

To retire an ADR, set `status: superseded` and add `superseded-by: NNNN`.
Keep its body and link to the replacement. Older ADRs can keep their shape.
Hard-to-reverse decisions get an ADR. Soft preferences stay in conventions.

- [0017: Scope the fixture job](0017-scope-the-fixture-job.md)

- [0018: Removed production literals need a look](0018-removed-literal-findings.md)

- [0019: Read selected script tests without running them](0019-static-script-tests.md)

- [0020: Licence BehaviorProof under PolyForm Noncommercial 1.0.0](0020-polyform-noncommercial-licence.md)

- [0022: Licence BehaviorProof under Apache 2.0](0022-apache-2-licence.md)
- [0023: Ship the Playwright recorder](0023-ship-the-playwright-recorder.md)
- [0024: Dev tool scripts proved against the install are out of scope](0024-dev-tool-scripts-are-out-of-scope.md)
- [0025: One rule decides whether a test change is declared](0025-one-rule-decides-a-declared-change.md)
