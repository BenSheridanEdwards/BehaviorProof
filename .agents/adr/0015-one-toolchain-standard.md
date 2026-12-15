---
status: superseded
superseded-by: 0016
date: 2026-10-28
---
<!-- behaviorproof-local -->

# One toolchain: Oxlint, Biome, Vitest, pnpm and TypeScript 7

> Retired: superseded by [ADR 0016](0016-module-roles-and-current-toolchain.md). The body below is kept as the record of the original decision.

The maintainer's TypeScript repositories share one toolchain standard, so an agent that moves between them meets the same commands and the same rules. This ADR records the target for this repository and the order in which later pull requests bring it.

Under this standard, Oxlint is the main linter. It runs the vendored dmmulroy/anti-slop plugin from `tools/oxlint/anti-slop/`, and `oxlint` and `@oxlint/plugins` are pinned to exactly 1.89.0. ESLint stays only for what Oxlint cannot cover: the module-role import walls of ADR 0014 and the typed typescript-eslint rules. `eslint-plugin-oxlint` turns off in ESLint each rule that Oxlint already runs, so no rule runs twice.

Biome formats, and Prettier goes. Vitest runs the unit suite in `test/`, and Playwright keeps the fixture end-to-end suite. pnpm replaces npm in CI, the git hooks and the composite actions. Each composite action installs pnpm in its own step, so a consumer needs no pnpm of its own.

TypeScript 6.0 builds `dist/` and stays the one runtime dependency besides zod. The compiler runs strict, with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `verbatimModuleSyntax` and `erasableSyntaxOnly`.

TypeScript 7 typechecks. It installs as the alias `"@typescript/native": "npm:typescript@7.0.2"` and runs by path, `node node_modules/@typescript/native/bin/tsc`, because both packages ship a `tsc` command. Every tool is pinned to an exact version.

The standard lands one change per pull request, each at most 400 lines with lockfiles not counted. The order is: the three new compiler flags, TypeScript 6, TypeScript 7 for the typecheck, pnpm, Biome, Vitest, Oxlint as a gate with anti-slop, then Oxlint as the main linter. A pull request that adds a package waits until an automated security check clears that exact version. Until a step lands, `package.json`, `.github/workflows/ci.yml`, `.husky/` and `.agents/CONVENTIONS.md` describe what runs today. Each step updates them, and the tests that pin them, in the same pull request.

The earlier decisions stand. A rule exception lives in config with its reason, never inline, in the Oxlint config as in `eslint.config.js` (ADR 0012). The git hooks still mirror CI (ADR 0013); the pnpm step changes the install line that ADR 0013 names, and installs keep `--ignore-scripts`. ESLint keeps the role walls (ADR 0014).

Considered: ESLint alone, rejected because it cannot run the anti-slop rules and it is the slowest gate in the commit loop.

Considered: Oxlint alone, rejected because it cannot express the generated role-wall patterns or the typed rules, so ADR 0014 would lose its check.

Considered: building `dist/` with TypeScript 7 too, rejected for now so `dist/` stays byte-identical while TypeScript 7 is new. The cost is two TypeScript versions in the dev tree.

Considered: Bun, rejected because the standard keeps Bun for one other repository only.
