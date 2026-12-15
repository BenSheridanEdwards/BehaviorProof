import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

const script = path.resolve("scripts/check-rules.ts");

// The scratch repository has no node_modules, so tsx is loaded from here.
const tsx = import.meta.resolve("tsx");

// Runs the rules check in a scratch repository holding the given rules.
function rulesCheck(
  t: TestContext,
  rules: { agents: string[]; conventions: string[] },
) {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-rules-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, ".agents"));
  mkdirSync(path.join(cwd, "test"));
  writeFileSync(path.join(cwd, "test", "policy.test.ts"), "");
  writeFileSync(
    path.join(cwd, "package.json"),
    JSON.stringify({ scripts: { test: "tsx --test", lint: "eslint ." } }),
  );
  writeFileSync(
    path.join(cwd, "AGENTS.md"),
    [
      "# Guide",
      "## Rules",
      ...rules.agents,
      // A bullet in a later section is not a rule.
      "## Next",
      "- Read the map first.",
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(cwd, ".agents", "CONVENTIONS.md"),
    ["# Conventions", "", ...rules.conventions, ""].join("\n"),
  );

  const run = spawnSync(process.execPath, ["--import", tsx, script], {
    cwd,
    encoding: "utf8",
  });

  return { status: run.status, output: run.stdout + run.stderr };
}

test("rules that each name a real check, a review, or a target pass and are counted, and other bullets are not rules", (t) => {
  const run = rulesCheck(t, {
    agents: [
      "- Keep policy in code. Enforced by `test/policy.test.ts` and `npm test`.",
      "- Write plainly. Checked in review.",
    ],
    conventions: [
      "- **Lint is clean.** Enforced by `npm run lint`, then prose with `other.md`.",
      "- **Typed.** Enforced by `pnpm run lint` and `pnpm test`.",
      "- **Changelog line.** Not enforced yet.",
      "Not a rule, so not checked.",
    ],
  });

  assert.equal(run.status, 0, run.output);
  assert.match(
    run.output,
    /5 rules: 3 enforced, 1 checked in review, 1 not enforced yet\./,
  );
});

test("a rule that names no check fails, and says how to label it", (t) => {
  const run = rulesCheck(t, {
    agents: ["- Bind approvals to the exact commit."],
    conventions: [],
  });

  assert.equal(run.status, 1);
  assert.match(
    run.output,
    /AGENTS\.md: this rule names no check\. End it with "Enforced by/,
  );
});

test("a rule that names a missing script or file fails, naming it", (t) => {
  const run = rulesCheck(t, {
    agents: [],
    conventions: [
      "- **Fresh.** Enforced by `npm run gone:check`.",
      "- **Gone too.** Enforced by `pnpm run gone:check`.",
      "- **Pinned.** Enforced by `test/missing.test.ts`.",
      "- **Vague.** Enforced by the CI job.",
    ],
  });

  assert.equal(run.status, 1);
  assert.match(run.output, /npm run gone:check is not a script or a file/);
  assert.match(run.output, /pnpm run gone:check is not a script or a file/);
  assert.match(run.output, /test\/missing\.test\.ts is not a script or a file/);
  assert.match(run.output, /"Enforced by" names no check: \*\*Vague\.\*\*/);
});
