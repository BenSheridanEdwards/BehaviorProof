<!-- behaviorproof-local -->

# Definition of Done

A change is done when:

- `pnpm run check` passes: build, typecheck over `src/`, `test/`, `scripts/` and `fixture/e2e/`, lint with no warnings, `lint:anti-slop`, format check, and tests.
- `pnpm run slop:vendor:check` proves the vendored anti-slop files match their manifest.
- `pnpm run dist:check` proves the committed `dist/` matches `src/`.
- `pnpm run demo:check` proves the committed sample report is current.
- `pnpm run inventory:check` proves the committed fixture inventory is current.
- `pnpm run compare:check` proves the committed fixture spec comparison is current.
- `pnpm run agents:check` proves `AGENTS.md` is within budget and every path it names exists.
- `pnpm run rules:check` proves every rule in `AGENTS.md` and `.agents/CONVENTIONS.md` names its check, or says it is checked in review or not enforced yet.
- `pnpm run prd:check` proves every promise in a PRD under docs/prd names a test that exists.
- `pnpm run pack:check` shows the expected action, CLI, compiled code, examples, README, and licence.
- The git hooks ran and passed. `.husky/pre-commit` checks the branch is up to date with main, then runs typecheck, lint, `lint:anti-slop`, format check, `rules:check`, `prd:check` and `agents:check`. `.husky/pre-push` first checks each pushed branch is the checkout and up to date with main, then runs every check above, in the order the CI `verify` job runs them. A skipped hook is a skipped check.
- CI `verify` also runs gitleaks and actionlint. The fixture runs pass: `pnpm exec playwright test`, then `pnpm run fixture:coverage`, then `pnpm run fixture:coverage:check`, then the React sample, `pnpm run sample:e2e`.
- For a pull request into main, the pull-request contract passes all four checks: up-to-date, signoff, changelog and dependency ADRs. Run them with `PR_BASE_SHA=$(git rev-parse origin/main) pnpm exec tsx scripts/check-pr-contract.ts`.
- Report or workflow changes include a current screenshot under `docs/proof/`.
- Security-sensitive workflow changes preserve the read-token capture and write-token report split.
- Model assessments are reconciled against the committed catalogue, real evidence IDs, explicit PR declarations, and every changed E2E path before CI status is calculated.
- New words are in `.agents/CONTEXT.md`. Hard-to-reverse decisions have an ADR in `.agents/adr/`.
- Any skipped verification is named with its reason and risk.
- The PR body follows `.github/PULL_REQUEST_TEMPLATE.md`, includes inline proof, and is not a draft.
- Before opening, choose the smallest view that removes review ambiguity (the `show-me` skill helps, where you have it) and put it, or `Not needed:` and a reason, under Reviewer view.
