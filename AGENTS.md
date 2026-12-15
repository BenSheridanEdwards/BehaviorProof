<!-- behaviorproof-kit -->

# BehaviorProof agent guidance

Before writing or reviewing code, read [`.agents/CODING_STANDARDS.md`](.agents/CODING_STANDARDS.md). Apply it alongside the existing repository-specific rules; preserve stricter local requirements. These are engineering standards, not a substitute for the product specification.

BehaviorProof attaches one record to every pull request: which user-observable behaviours the PR pins, changes, or unpins, as proven by its end-to-end tests. This file is the entry point for every agent and every human. Tool-specific files, such as a local `CLAUDE.md`, defer here, add only that tool's setup, and stay out of the public tree.

## Rules

- Where the repository has a tasks.md, write each piece of work there as a task before starting it; move it between sections as it progresses; link the thread and PR. The maintainers' private repository has one; the public export leaves it out. Feature PRs leave tasks.md alone; the tasks PR records their lines on main. Checked in review.
- Write in plain English. Short sentences, simple words, active voice. This applies to everything committed: docs, comments, commit messages, PR bodies, and the record itself. Checked in review.
- Treat model output as an untrusted assessment, never as CI policy. Enforced by `test/policy.test.ts` and `test/openai-reviewer.test.ts`.
- Keep capture deterministic and safe to run against pull-request code with a read-only token. Enforced by `test/workflow.test.ts` and `test/dogfood.test.ts`.
- Never execute pull-request code in the privileged report workflow. Enforced by `test/workflow.test.ts`.
- Bind approvals to the exact reviewed commit SHA and require repository write access. Enforced by `test/workflow.test.ts` and `test/github-e2e.test.ts`.
- A green result must never hide an analysis failure or a missing accepted behaviour. Enforced by `test/policy.test.ts`.
- Never switch off a git hook with `--no-verify`, `git commit -n`, `HUSKY=0`, or a write to `core.hooksPath`. Fix what it reports. Enforced by `test/block-gate-bypass.test.ts` and `scripts/block-gate-bypass.sh` (run by an agent's pre-command hook).
- Tests verify public interfaces and observable outcomes, not private helpers. Checked in review.
- Keep each test framework in its own adapter: Playwright `src/extract.ts`, Cucumber `src/gherkin.ts`, Python unittest `src/unittest.ts`, Swift XCUITest `src/xcuitest.ts`, scripts `src/script-tests.ts`. Policy and report read only captured facts, never a test file. Checked in review.

## Read before you act

| Before you...                                           | Read                                                                                                                                        |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| change anything                                         | [`.agents/NORTH_STAR.md`](.agents/NORTH_STAR.md)                                                                                            |
| name a type, field, section, or concept                 | [`.agents/CONTEXT.md`](.agents/CONTEXT.md)                                                                                                  |
| write code, a test, a commit, or a PR body              | [`.agents/CONVENTIONS.md`](.agents/CONVENTIONS.md)                                                                                          |
| change capture, policy, report, a workflow, or approval | [`.agents/ARCHITECTURE.md`](.agents/ARCHITECTURE.md) and [`.agents/adr/`](.agents/adr/)                                                     |
| change a score deduction or the contract check          | [`docs/PRINCIPLES.md`](docs/PRINCIPLES.md)                                                                                                  |
| write an E2E test or judge one                          | [`.agents/examples/`](.agents/examples/)                                                                                                    |
| open or update a PR                                     | [`.agents/DEFINITION_OF_DONE.md`](.agents/DEFINITION_OF_DONE.md) and [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md) |
| make a decision that is hard to reverse                 | [`.agents/adr/`](.agents/adr/), then add one                                                                                                |
| state or change what a feature promises                 | [`docs/prd/`](docs/prd/)                                                                                                                    |
| plan work with an agent, or think out loud on a branch  | `.scratch/`, which git ignores                                                                                                              |

Commands live in `package.json`. `pnpm run check` runs build, typecheck, lint, `lint:anti-slop`, format check, and tests. `pnpm run agents:check` verifies this file and every path it names. `pnpm run rules:check` verifies every rule names its check.

## Agent skills

### Issue tracker

GitHub Issues in this repository. See [`.agents/issue-tracker.md`](.agents/issue-tracker.md).

### Domain docs

Single context. The glossary is [`.agents/CONTEXT.md`](.agents/CONTEXT.md) and decisions live in [`.agents/adr/`](.agents/adr/). See [`.agents/domain.md`](.agents/domain.md).

## Code intelligence

GitNexus can index this repository. Run `npx gitnexus@1.6.12 analyze` on a fresh clone; git ignores its index in `.gitnexus/`. Before you change a function that other code calls, check its callers with the GitNexus `impact` tool.

## Quality gates

Git hooks run the same checks as CI: the fast ones on commit, the full CI `verify` job on push. Fix what a hook reports; never switch it off. See [docs/quality-gates.md](docs/quality-gates.md) and ADR 0013.
