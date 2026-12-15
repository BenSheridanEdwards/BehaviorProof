import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { tempDir } from "./temp-dir.js";

// A repository root with its own copy of the script, as the public export
// (no .private-names) or the private repository (with .private-names) has it.
function copy(t: TestContext, privateRepository: boolean): string {
  const root = tempDir(t, "behaviorproof-workshop-only-");
  mkdirSync(path.join(root, "scripts"));
  copyFileSync(
    "scripts/workshop-only.ts",
    path.join(root, "scripts/workshop-only.ts"),
  );

  if (privateRepository) writeFileSync(path.join(root, ".private-names"), "");

  return root;
}

// Runs the copy from another folder, as `cd scripts && node workshop-only.ts`
// would, so the result cannot depend on the current folder.
function run(root: string, lifecycle: string, ...args: string[]) {
  return spawnSync("node", ["workshop-only.ts", ...args], {
    cwd: path.join(root, "scripts"),
    encoding: "utf8",
    env: { ...process.env, npm_lifecycle_event: lifecycle },
  });
}

test("in the public copy, a missing private script is named in one line, nothing runs, and it exits 0", (t) => {
  const result = run(
    copy(t, false),
    "gates:inventory",
    "scripts/check-gates.ts",
    "--write",
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(
    result.stdout,
    "gates:inventory: this belongs to the private repository's CI, and this copy does not have it. Nothing was run.\n",
  );
});

test("in the private repository, a missing script fails, from any folder", (t) => {
  const result = run(
    copy(t, true),
    "gates:check",
    "scripts/check-gates.ts",
    "--check",
  );

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(
    result.stderr,
    /^gates:check: scripts\/check-gates\.ts is missing from the private repository\./,
  );
});

test("where the script exists, it runs it from the repository root with the arguments and keeps its exit code", (t) => {
  const root = copy(t, true);
  writeFileSync(
    path.join(root, "scripts/check.mjs"),
    'console.log(process.cwd(), process.argv.slice(2).join(" ")); process.exitCode = 3;\n',
  );

  const result = run(
    root,
    "gates:check",
    "scripts/check.mjs",
    "--check",
    "two",
  );

  assert.equal(result.status, 3);
  assert.equal(
    result.stdout.replace(/^\/private\//, "/"),
    `${root.replace(/^\/private\//, "/")} --check two\n`,
  );
});

test("it refuses to run with no script named", (t) => {
  const result = run(copy(t, false), "gates:check");

  assert.equal(result.status, 1);
  assert.match(result.stderr, /name the script to run/);
});

test("gates:check and gates:inventory run the Required gates contract through it", () => {
  // SAFETY: the committed package manifest defines scripts as command strings.
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as {
    scripts: Record<string, string>;
  };

  assert.equal(
    scripts["gates:check"],
    "node scripts/workshop-only.ts scripts/check-gates.ts --check",
  );
  assert.equal(
    scripts["gates:inventory"],
    "node scripts/workshop-only.ts scripts/check-gates.ts --write",
  );
});
