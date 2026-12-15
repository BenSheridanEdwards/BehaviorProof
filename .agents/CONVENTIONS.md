<!-- behaviorproof-local -->

# Conventions

Approved patterns for this repository. Each one names the file or pull
request that shows it. A convention enters this file through a pull request
the owner reviews, and the entry records that PR. Follow these before adding a
pattern of your own.

## Writing

- **Plain English everywhere committed.** Short sentences. Simple words. Active voice. One idea per sentence. Say "the test proves" not "proof is provided by the test". Applies to docs, comments, commit messages, PR bodies, and the record. Replaces the ASD-STE100 rule, which nobody could look up. Checked in review.
- **Say what a thing is, not what it does.** Names in `CONTEXT.md` are nouns with one meaning. Use them. Do not coin a synonym. Checked in review.
- **Every deduction and every gap says why in words a product owner can read.** See `src/report.ts`. Checked in review.

## Code

- **TypeScript, strict, ESM, Node 22.13 or later.** `tsconfig.json` has `strict`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes`. Keep them on. Enforced by `pnpm run typecheck`, over `src/`, `test/`, `scripts/` and `fixture/e2e/`.
- **Two runtime dependencies: `typescript` and `zod`.** Everything else is a dev dependency. Prefer `node:` built-ins to a new package. See `package.json`. A new dependency needs an ADR in `.agents/adr/` that names it. Enforced by `pnpm run deps:check`.
- **Runtime dependencies carry a permissive licence.** MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause or 0BSD. Enforced by `pnpm run licences:check` and `test/check-licences.test.ts`.
- **Validate every external input with zod at the boundary.** Capture artifacts, catalogues, config, test results, and model output all pass through a `.strict()` schema before use. See `src/artifact.ts`, `src/results.ts` and `src/openai-reviewer.ts`. Checked in review.
- **Deterministic code decides. Models refine wording only.** Scores, policy, status, and catalogue identity are computed in code. A model may propose wording and intent classification and nothing else. See `src/policy.ts`, `src/deterministic-reviewer.ts`, ADR 0002. Enforced by `test/policy.test.ts` and `test/deterministic-reviewer.test.ts`.
- **One module, one stage.** `capture`, `extract`, `contract`, `policy`, `report`, `inventory`, `github-report` each own one step of the pipeline in `ARCHITECTURE.md`. A new step is a new module, not a longer one. Checked in review.
- **A module imports only the roles its role allows.** Capture, policy and report never import a later stage. Only the CLI and the package entry import the model reviewer, the runtime config and the run-artifact lookup, and only `cli`, `runtime-config`, `capture` and the kit's `init-agents` touch the disk or run processes. A new module joins the roles table in `eslint.config.js` before lint will run. Nothing in `src/` imports from `test/`, `scripts/`, `fixture/` or `dist/`, and no import cycle is allowed. ADR 0016. Enforced by `pnpm run lint`, `test/import-boundaries.test.ts` and `test/lint-structure.test.ts`.
- **Keep functions and files small.** In `src/`, `scripts/` and `bin/`, a function has at most complexity 15, nesting depth 4, four parameters and 120 lines, and a file at most 800 lines. Tests are exempt. A file that was over a limit when the limits arrived keeps its own limit at that day's size in `.oxlintrc.json`. Enforced by `pnpm run lint` and `test/lint-structure.test.ts`.
- **A per-file limit only comes down.** Lower it in `.oxlintrc.json` as the file is split; never raise it. Checked in review.
- **`dist/` is committed and checked.** Consumers run the composite actions from `dist/` with no build. `pnpm run dist:check` fails when `dist/` and `src/` disagree. Rebuild and commit together. Enforced by `pnpm run dist:check`.
- **Type-only imports use `import type`.** Enforced by Oxlint. See `.oxlintrc.json`. Enforced by `pnpm run lint`.
- **No `any`, and no inline exceptions to a rule.** An exception to a lint rule lives in `eslint.config.js` or `.oxlintrc.json` with its reason. An inline `eslint-disable`, `/* eslint */` or `oxlint-disable` comment fails lint, and so does `@ts-ignore`. A type suppression is `@ts-expect-error` with its reason. ADR 0012. Enforced by `pnpm run lint` and `pnpm run lint:anti-slop`.

## Tests

- **Vitest (`vitest run`, `vitest.config.ts`) with `node:assert`, one file per module, under `test/`.** Import from `../src/*.js`. See `test/contract.test.ts`. Checked in review.
- **Test public behaviour through public seams.** CLI commands through `src/cli.ts`, workflows through the committed YAML, GitHub through a fake client. Never a private helper. See `test/cli.test.ts`, `test/workflow.test.ts`, `test/github-e2e.test.ts`. Checked in review.
- **One end-to-end golden test per surface.** `test/dogfood.test.ts` builds a real git repository and asserts the English record. `test/github-e2e.test.ts` runs the shipped workflow scripts against a mocked GitHub and asserts the comment and the status. New surfaces get the same treatment. Checked in review.
- **Mock the backend, drive the surface.** A test of anything that talks to a service fakes the service and asserts what the user or reviewer sees. It never asserts a call count on its own. See `test/github-e2e.test.ts`. Checked in review.
- **Freshness is a test.** Generated files (`dist/`, the demo report, the fixture inventory) are committed and CI fails when they are stale. See `dist:check`, `demo:check`, `inventory:check`, `agents:check` in `package.json`. Enforced by `pnpm run dist:check`, `pnpm run demo:check`, `pnpm run inventory:check`, `pnpm run compare:check` and `pnpm run agents:check`.

## E2E tests

The fixture suite is the model. `docs/PRINCIPLES.md` grades every test; these
conventions say how to write one that scores well. Worked examples are in
`.agents/examples/`.

- **No helpers in an exemplary test.** Navigation, interactions, and assertions stay visible in the body. Capture follows helpers and page objects because real suites have them, and the fixture keeps one page object to exercise that path. Neither is a model to copy. Agreed in the kit review, September 2026. Checked in review.
- **Titles are present tense, no "should", with the outcome in the title.** "a guest cannot join a session and is asked to sign in". The title must read aloud and derive into Given/When/Then without help. P1 enforces the minimum. Checked in review. P1 grades the minimum in the inventory.
- **The Given lives in the test body.** Mocked responses with `page.route`, navigation, and state setup are visible in the test. A `beforeEach` is fine when every test in the file shares one starting state and the call reads as intent. A fixture that hides the state is out. Checked in review.
- **Given/When/Then as `test.step` is optional.** Blank lines separate setup, action, and assertion in a short test. Use `test.step` when a journey passes about six lines; capture reads step titles into the record. Checked in review.
- **Locator variables only for a repeated control.** Name them after the product element, PascalCase, so the line reads as a noun: `const JoinButton = page.getByRole("button", { name: "Join" })`. Abbreviated selector constants are banned. Checked in review.
- **One `when` per test.** Several `expect` lines are fine when they follow from the same action. A second action is a second test. This keeps P8, one title one contract, true. Checked in review.
- **Find elements the way a user does.** Role, label, text, accessible name. Structural selectors lose points under P5. Checked in review. P5 grades it in the inventory.
- **Wait for state, not time.** `waitForTimeout` loses points under P6. Checked in review. P6 grades it in the inventory.

## Commits and pull requests

- **Conventional prefixes, lower case, imperative.** `feat(report): ...`, `fix(policy): ...`, `docs: ...`, `test(fixture): ...`. See `git log`. Enforced by `commitlint.config.ts` and `.husky/commit-msg`.
- **The PR body follows `.github/PULL_REQUEST_TEMPLATE.md`.** Behaviour changes are declared as Given/When/Then or as `None`, optionally with a reason after a full stop or dash (`None. Docs only.`). Proof is inline. Every verification command is listed with its result, and every skipped check names its reason and risk. The section order, content, head commit, PRD conflict, title and branch are checked. Enforced by `pnpm run pr:check`. Proof format and Given/When/Then wording are checked in review.
- **A non-trivial PR body carries the smallest source-verified view that removes review ambiguity**, under the template's Reviewer view heading: pseudocode, a call tree, a file tree, a diff, or Mermaid, naming the files or commands that verify it. A trivial PR says why none is needed. The `show-me` skill helps, where an agent has it. Checked in review.
- **A merge commit is titled `Merge pull request #N: <title>`.** See `git log`. Checked in review.
- **Strings that workflows match on are frozen.** `<!-- behaviorproof-report -->`, the SHA and digest markers, and the line `**Approve catalogue changes**` are parsed by the approve workflow (which also matches the retired `**Approve behaviour-map changes**` for one release). Renaming one is a product change with its own PR and test. Enforced by `test/workflow.test.ts`.

## Issues

- **Every issue states a checkable intent.** Blank issues are off. Each form in `.github/ISSUE_TEMPLATE/` requires an Intent, the North-star goal it serves, and its Conflicts with a PRD or ADR, or `None`. `scripts/check-issue-intent.ts` reads an issue body and reports an empty field, a conflict that names no PRD or ADR that exists, or a PRD conflict that links no PRD diff. Enforced by `pnpm test`.

## Workflows and security

- **Runtime dependencies have no high advisory.** Enforced by `pnpm run audit:check`, run by the CI verify job and pre-push.
- **No secret in the tree.** gitleaks scans the tree in the CI verify job, from an image pinned by digest, and staged files in pre-commit where it is installed. Its allowlist holds only the catalogue-key and record-ID patterns. Enforced by `test/public-workflows.test.ts`, `test/workflow.test.ts` and the verify job.
- **Read-token capture, write-token report.** The pull-request workflow captures with `contents: read` and no secrets. The `workflow_run` workflow owns the model key, the comment, and the status, and never checks out PR code. ADR 0001. Enforced by `test/workflow.test.ts`.
- **Every third-party Action is pinned to a full commit SHA.** The check reads the example workflows, both composite actions, and every `.yml` file in `.github/workflows/`. Enforced by `test/workflow.test.ts`.
- **Composite actions install their own pnpm 11.3.0, run `pnpm install --prod --frozen-lockfile --ignore-scripts`, and never build.** See `action.yml`, `capture/action.yml`. Enforced by `test/workflow.test.ts`.
- **Approval is bound to the exact head SHA and the report digest, and requires write access.** ADR 0003. Enforced by `test/workflow.test.ts` and `test/github-e2e.test.ts`.
- **The maintainer owns every security-sensitive path.** `.github/CODEOWNERS` names itself, the workflows with their lint config and the issue forms, both composite actions, the shipped code in `dist/` and `bin/`, the example workflows, the gates with their configs, the tests that enforce these conventions and the repository's own BehaviorProof config, the dependency files and the licence. Enforced by `test/codeowners.test.ts`.

## Documentation and proof

- **Each PRD promise names the test that proves it.** A PRD in docs/prd/ states a feature's intent and lists each promise under `## Behaviours`, with one or more `Proved by` links to the literal title of a test in `test/*.test.ts`. Renaming that test fails the check until the PRD follows. Review still judges whether the test proves the promise. Enforced by `pnpm run prd:check`.
- **Report or workflow changes carry a screenshot under `docs/proof/`.** Every state in the README comes from a real PR in this repository, rendered with `pnpm run record:render`: the comment the workflow posted, or a recapture from the PR's exact refs labelled as one. See `docs/proof/dogfood/`. Checked in review.
- **`CHANGELOG.md` has an Unreleased section.** Every user-visible change adds a line there in the same PR. Enforced by `pnpm run changelog:check`.
- **Agent files live in `.agents/`.** `AGENTS.md` is the index and stays under sixty lines. Every pointer in it names the trigger for opening the file and links to it. It is the only agent file in the repository root: anything specific to one tool, such as a `CLAUDE.md`, stays local and out of the public tree. Enforced by `pnpm run agents:check` and `test/public-tree.test.ts`.
- **Every rule names what enforces it.** Each rule in `AGENTS.md` and each bullet in this file ends with one of three things: `Enforced by` and the package script or file that fails when the rule breaks, `Checked in review.` for a judgement call, or `Not enforced yet.` for a target. When an agent gets a rule wrong twice, write the check. ADR 0012. Enforced by `pnpm run rules:check`.
- **`.scratch/` is for thinking.** Plans, handoffs, and notes go there. Git ignores it. Nothing in it is a source of truth. Enforced by `.gitignore`.
- **Decisions that are hard to reverse get an ADR** in `.agents/adr/`, numbered in order. New ADRs have a status, a date, and Context, Decision and Consequences sections. ADRs 0001 to 0013, and superseded ADRs, keep their shape. Enforced by `pnpm run adr:check` and `test/adr-shape.test.ts`.
- **Inputs and refs reach a run or script body only through env:.** Read them as "$VAR" in bash and process.env.X in JS. Only checked head SHAs, PR numbers and gate boolean outputs may appear as expressions in bodies. Enforced by `test/workflow.test.ts`.
