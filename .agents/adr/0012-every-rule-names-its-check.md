---
status: accepted
---
<!-- behaviorproof-local -->

# Every rule names its check, and the routes around a check are closed

Written rules inform an agent; checks decide what lands. So each rule in `AGENTS.md` and `.agents/CONVENTIONS.md` ends with the npm script or file that fails when it breaks, or says `Checked in review.` for a judgement call, or `Not enforced yet.` for a target. `npm run rules:check` fails a rule that does neither, or that names a check which does not exist. The compiler is the first check, so `npm run typecheck` now covers `test/`, `scripts/` and `fixture/e2e/` as well as `src/`. A check is only finished when the routes around it are closed too: lint runs with `noInlineConfig` and no warnings allowed, so an inline `eslint-disable` comment fails, `any` is an error, and `@ts-ignore` fails while `@ts-expect-error` needs its reason. This adopts the first principles of AgenticRepoTemplate, "lint beats instructions" and "the compiler is a gate". Considered: extending `npm run agents:check`, rejected because that script ships to consumers in the agent kit, and a consumer's rules need not follow this repository's labels.
