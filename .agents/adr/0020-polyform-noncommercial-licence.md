---
status: superseded
superseded-by: 0022
date: 2026-11-13
---
<!-- behaviorproof-local -->

# Licence BehaviorProof under PolyForm Noncommercial 1.0.0

> [ADR 0022](0022-apache-2-licence.md) supersedes this decision. The text below describes the previous terms.

## Context

BehaviorProof used MIT through v0.4.0 (`eedd2ef`), as README.md's Licence
section and CHANGELOG.md record.
The licensing epic says the work should be sold commercially rather than
given away under MIT. This decision changes nothing about what the product checks.

## Decision

Record the terms already in force from `f70a08c` (README.md's Licence section). CHANGELOG.md lists the change under 0.5.0, which was never tagged; 0.6.0 is the first tagged release with these terms.

- LICENSE contains PolyForm Noncommercial License 1.0.0.
- Its notice is `Required Notice: Copyright 2026 Ben Sheridan-Edwards`.
- The package.json license field is `PolyForm-Noncommercial-1.0.0`.
- Commercial use needs a separate licence from Ben Sheridan-Edwards.
  README.md's Licence section gives his GitHub handle, @BenSheridanEdwards,
  and an email address.
- BehaviorProof is source-available. It is not an OSI-approved open-source licence.
- Commits before `f70a08c`, including v0.4.0, stay MIT for anyone who has them
  (README.md's Licence section).
- Contributions use the terms in CONTRIBUTING.md. Each DCO sign-off also
  grants Ben the inbound licence stated there.
- test/licence.test.ts checks LICENSE, package.json, README.md and the
  contributor terms. It also checks the licence title and Required Notice.

## Consequences

A for-profit company running the GitHub Action in its CI needs a commercial
licence (README.md's Licence section). This narrows adoption without talking
to Ben. **Ben to confirm:** it is the main cost.

**Ben to confirm:** some companies' policies block a licence that is not an OSI-approved open-source licence.
Outside contributors must accept the CONTRIBUTING.md terms.

### Alternatives considered

The licensing epic lists these alternatives. **Ben to confirm:** the reasons
below are the agent's draft, not reasons recorded in the tree.

- **Stay on MIT.** It gives the commercial value away.
- **PolyForm Shield.** It allows commercial use that does not compete,
  which covers most CI use.
- **PolyForm Small Business.** Small companies are much of the market
  for a PR-check Action.
- **BSL 1.1.** It needs a change date and an additional-use grant to maintain.
  It converts to an OSI-approved licence on a schedule.
- **Dual licence (for example AGPL or GPL plus commercial).** Copyleft barely binds an Action run in CI
  without redistribution, so it would not separate commercial users.

### Questions for Ben to confirm

The tree answers the licensing epic's questions as follows:

- The terms apply from commit `f70a08c` (README.md). The first tagged release with them is 0.6.0 (CHANGELOG.md); 0.5.0 was never tagged.
- The licensor is Ben Sheridan-Edwards as a person (LICENSE's Required Notice).
- The contact is the GitHub handle and email in README.md.
- Company CI use is commercial (README.md's Licence section).
