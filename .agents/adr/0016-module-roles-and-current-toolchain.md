---
status: accepted
date: 2026-10-28
---
<!-- behaviorproof-local -->

# Module roles and the current toolchain

## Context

The lint rules enforce module roles, but the earlier toolchain decision mixes
installed tools with work still to do. This record states what the repository
enforces today.

## Decision

`eslint.config.js` assigns every TypeScript module in `src/` one role.
The table below lists every role and the roles it may import by value.
Module names are relative to `src/`, without the `.ts` extension.

| Role | Modules | May import |
| --- | --- | --- |
| entry | `cli`, `index` | All roles, including entry |
| kit | `agent-kit/check-agents-source`, `agent-kit/init-agents`, `agent-kit/skeletons` | kit |
| model | `openai-reviewer` | base |
| report | `report`, `report-caution`, `github-report`, `inventory`, `compare` | report, policy, evidence, base |
| policy | `policy`, `failure-reasons`, `deterministic-reviewer`, `contract`, `reach` | policy, base |
| evidence | `coverage` | base |
| capture | `capture`, `capture-paths`, `extract`, `gherkin`, `unittest`, `unittest-scan` | capture, base |
| config | `runtime-config` | base |
| lookup | `run-artifact` | base |
| base | `types`, `english`, `diff`, `caps`, `artifact`, `results`, `pr-body`, `spec`, `markdown` | base |

Type-only imports between roles cross freely. Only entry imports model,
config or lookup by value. Only `cli`, `runtime-config`, `capture` and
`agent-kit/init-agents` may import `fs`, `fs/promises`, `child_process`, `net`,
`http` or `https`, with or without the `node:` prefix. Other built-ins are
outside this I/O list. Only `openai-reviewer` may use the global `fetch`.
A module missing from the roles table stops lint from starting.
`test/import-boundaries.test.ts` proves the role walls, type-only crossing,
I/O and fetch limits, and refusal to lint an unassigned module.

Oxlint is the main linter, with the vendored anti-slop plugin under
`tools/oxlint/anti-slop/`. Oxlint and `@oxlint/plugins` are pinned to 1.89.0.
ESLint keeps the role walls, remaining typescript-eslint rules and inline
comment guard. `eslint-plugin-oxlint` disables the shared rules in ESLint.
The separate advisory Oxlint config runs in neither hooks nor CI.
Biome formats; Vitest runs the unit suite and Playwright runs fixture E2E tests.
`package.json` pins pnpm 11.3.0; CI and the composite actions install exactly
that version.
Installs in CI and composite actions keep `--ignore-scripts`.

TypeScript 6.0.3 builds `dist/` and runs every typecheck. The compiler keeps
`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
`noImplicitOverride` and `verbatimModuleSyntax`. `erasableSyntaxOnly` is absent.
The TypeScript 7 typecheck is absent too: no native compiler alias or command
is installed. Both are still to do, not completed parts of this decision.
`package.json`, `tsconfig*.json`, `.oxlintrc*.json`, `biome.json`, `.husky/` and
the CI workflows define what runs. Rule exceptions stay in config
with their reason (ADR 0012). Hooks mirror CI (ADR 0013).

## Consequences

This supersedes ADRs 0014 and 0015. Their bodies remain as historical records.
The role table must change whenever a module is added. ESLint remains a gate
beside Oxlint, and the pending compiler work needs a later change.

Considered: dependency-cruiser adds a dependency for walls ESLint enforces.
ESLint alone cannot run the anti-slop rules and slows the commit loop.
Oxlint alone cannot express the role walls or the remaining typescript-eslint
rules.
Building with TypeScript 7 is deferred while it is new, keeping the current
build output stable until that work is reviewed.
