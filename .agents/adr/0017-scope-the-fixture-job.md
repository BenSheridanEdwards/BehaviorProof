---
status: accepted
date: 2026-11-02
---
<!-- behaviorproof-local -->

# Scope the fixture job

## Context

Fixture inputs do not change on many pull requests. The maintainers' private
CI spends time running the same proof again. This decision is about that CI.
The public repository's `public-ci.yml` runs fixture on every run.

## Decision

A tested diff script selects fixture inputs. A short job runs it.
The aggregate job accepts a skip only after successful detection reports false.
Unknown diffs and non-PR events run fixture. No event uses path filters.

## Consequences

Each run adds a short job and its queue. Missing inputs risk a missed
fixture regression. Runs on main still run the full suite.
