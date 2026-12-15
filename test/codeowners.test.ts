import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { privateWorkflows } from "./workflow-files.js";

const maintainer = "@BenSheridanEdwards";

// The paths where one bad change could run code with a write token, ship code
// to consumers, loosen a gate or change what the repository publishes.
const sensitive = [
  ".github/CODEOWNERS",
  ".github/workflows/ci.yml",
  ".github/workflows/behaviorproof-report.yml",
  ".github/workflows/public-ci.yml",
  ".github/workflows/public-release.yml",
  ".github/actionlint.yaml",
  ".github/ISSUE_TEMPLATE/behaviour.yml",
  "action.yml",
  "capture/action.yml",
  "dist/index.js",
  "bin/behaviorproof.mjs",
  "playwright.tsconfig.json",
  "example/behaviorproof-report.yml",
  ".husky/pre-push",
  "scripts/validate-pr-body.ts",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ".oxlintrc.json",
  ".oxlintrc.advisory.json",
  "eslint.config.js",
  "eslint.declarative.config.js",
  "biome.json",
  "commitlint.config.ts",
  "tsconfig.json",
  "tsconfig.test.json",
  "tsconfig.fixture.json",
  "vitest.config.ts",
  "playwright.config.ts",
  "playwright.coverage.config.ts",
  ".behaviorproof/config.json",
  "test/workflow.test.ts",
  "test/codeowners.test.ts",
  "tools/oxlint/anti-slop/index.ts",
  "LICENSE",
];

type Rule = { pattern: string; owners: string[] };

function rules(): Rule[] {
  return readFileSync(".github/CODEOWNERS", "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const [pattern = "", ...owners] = line.split(/\s+/);

      return { pattern, owners };
    });
}

// The subset of CODEOWNERS patterns this file allows: a path from the root,
// either a file or a folder ending in a slash. The pattern test rejects every
// other form on purpose, so this matcher never has to copy GitHub's globs.
function covers(pattern: string, file: string): boolean {
  const rooted = pattern.replace(/^\//, "");

  return rooted.endsWith("/") ? file.startsWith(rooted) : file === rooted;
}

const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" })
  .trim()
  .split("\n");

test("the maintainer owns every security-sensitive path", () => {
  const owned = rules();

  for (const file of sensitive) {
    // GitHub applies the last matching pattern.
    const rule = owned.filter(({ pattern }) => covers(pattern, file)).at(-1);

    assert.ok(rule, `${file} has no code owner`);
    assert.deepEqual(rule.owners, [maintainer], file);
  }
});

// The public repository is exported with `git archive`, which leaves out
// every path .gitattributes marks export-ignore. One CODEOWNERS file serves
// both copies, so in the public copy a pattern may name such a path. In the
// private repository, which has its own workflows, every pattern must match a
// file.
const publicCopy = privateWorkflows().length === 0;

function leftOutOfExport(pattern: string): boolean {
  const output = execFileSync(
    "git",
    ["check-attr", "export-ignore", "--", pattern.replace(/^\/|\/$/g, "")],
    { encoding: "utf8" },
  );

  return /: export-ignore: set$/m.test(output);
}

test("every CODEOWNERS pattern is rooted, owned by the maintainer alone and names a path the repository has", () => {
  for (const { pattern, owners } of rules()) {
    assert.match(pattern, /^\/[^*?[\]!]+$/, `${pattern} is not a rooted path`);
    assert.deepEqual(owners, [maintainer], pattern);
    const present = tracked.some((file) => covers(pattern, file));
    assert.ok(
      present || (publicCopy && leftOutOfExport(pattern)),
      `${pattern} matches no tracked file`,
    );
  }
});

test("the export-ignore exception names only paths the public export leaves out", () => {
  assert.equal(leftOutOfExport("/.github/actionlint.yaml"), true);
  assert.equal(leftOutOfExport("/.github/workflows/public-ci.yml"), false);
  assert.equal(leftOutOfExport("/action.yml"), false);
});
