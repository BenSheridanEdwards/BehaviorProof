import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { tempDir } from "./temp-dir.js";

const root = path.resolve(".");

// Runs the repository's Oxlint config, as `pnpm run lint` does, over the
// given files in a fresh folder, and returns the rule names it reports.
function lint(t: TestContext, files: Record<string, string>): string[] {
  const cwd = tempDir(t, "behaviorproof-lint-structure-");
  copyFileSync(
    path.join(root, ".oxlintrc.json"),
    path.join(cwd, ".oxlintrc.json"),
  );
  symlinkSync(path.join(root, "tools"), path.join(cwd, "tools"), "dir");

  for (const [file, source] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), source);
  }

  // SAFETY: the pinned oxlint package declares bin.oxlint as its CLI path.
  const { bin } = JSON.parse(
    readFileSync(path.join(root, "node_modules/oxlint/package.json"), "utf8"),
  ) as { bin: { oxlint: string } };

  const run = spawnSync(
    process.execPath,
    [
      path.join(root, "node_modules/oxlint", bin.oxlint),
      "-c",
      ".oxlintrc.json",
      "--deny-warnings",
      "-f",
      "unix",
      ...Object.keys(files),
    ],
    { cwd, encoding: "utf8" },
  );

  assert.ifError(run.error);

  const output = run.stdout + run.stderr;

  const rules = [...output.matchAll(/\[Error\/[\w-]+\(([\w-]+)\)\]/g)]
    .map((match) => match[1]!)
    .sort();

  // A clean run exits 0, so a config Oxlint cannot load never reads as a pass.
  assert.equal(run.status, rules.length === 0 ? 0 : 1, output);

  return rules;
}

// A function whose body branches `count` times: complexity count + 1.
function branching(count: number): string {
  const branches = Array.from(
    { length: count },
    (_, index) => `  if (value === ${index}) {\n    return ${index};\n  }\n`,
  ).join("\n");

  return `export function pick(value: number): number {\n${branches}\n  return -1;\n}\n`;
}

// A function of `count` + 4 lines: its signature, `let`, `return`, `}`.
function long(count: number): string {
  const lines = Array.from(
    { length: count },
    (_, index) => `  total += ${index};`,
  ).join("\n");

  return `export function sum(): number {\n  let total = 0;\n\n${lines}\n\n  return total;\n}\n`;
}

test("an import cycle fails lint", (t) => {
  assert.deepEqual(
    lint(t, {
      "src/a.ts":
        'import { b } from "./b.js";\n\nexport const a = (): number => b() + 1;\n',
      "src/b.ts":
        'import { a } from "./a.js";\n\nexport const b = (): number => a() - 1;\n',
    }),
    ["no-cycle", "no-cycle"],
  );
});

test("shipped code and gate scripts stay under the complexity and length limits", (t) => {
  assert.deepEqual(lint(t, { "src/probe.ts": branching(14) }), []);
  assert.deepEqual(lint(t, { "src/probe.ts": branching(15) }), ["complexity"]);
  assert.deepEqual(lint(t, { "scripts/probe.ts": branching(15) }), [
    "complexity",
  ]);
  assert.deepEqual(lint(t, { "src/probe.ts": long(116) }), []);
  assert.deepEqual(lint(t, { "src/probe.ts": long(117) }), [
    "max-lines-per-function",
  ]);
  assert.deepEqual(
    lint(t, {
      "src/probe.ts":
        "export function four(a: number, b: number, c: number, d: number): number {\n  return a + b + c + d;\n}\n\nexport function five(a: number, b: number, c: number, d: number, e: number): number {\n  return a + b + c + d + e;\n}\n",
    }),
    ["max-params"],
  );
  assert.deepEqual(
    lint(t, {
      "src/probe.ts": `${Array.from({ length: 800 }, (_, index) => `export const v${index} = ${index};`).join("\n")}\n`,
    }),
    [],
  );
  assert.deepEqual(
    lint(t, {
      "src/probe.ts": `${Array.from({ length: 801 }, (_, index) => `export const v${index} = ${index};`).join("\n")}\n`,
    }),
    ["max-lines"],
  );
  assert.deepEqual(
    lint(t, {
      "src/probe.ts":
        "export function four(v: number): number {\n  if (v) {\n    if (v > 1) {\n      if (v > 2) {\n        if (v > 3) {\n          return 4;\n        }\n      }\n    }\n  }\n\n  return 0;\n}\n\nexport function deep(v: number): number {\n  if (v) {\n    if (v > 1) {\n      if (v > 2) {\n        if (v > 3) {\n          if (v > 4) {\n            return 5;\n          }\n        }\n      }\n    }\n  }\n\n  return 0;\n}\n",
    }),
    ["max-depth"],
  );
});

test("a test reads as one story, so the limits leave tests alone", (t) => {
  assert.deepEqual(
    lint(t, {
      "test/probe.test.ts": `${branching(15)}\n${long(200)}`,
    }),
    [],
  );
});

test("a file over a limit on the day the limits arrived keeps its own limit", (t) => {
  const config = readFileSync(".oxlintrc.json", "utf8");

  const policy =
    /"files": \["src\/policy\.ts"\],\s*"rules": \{\s*"complexity": \["error", \{ "max": (\d+) \}\]/.exec(
      config,
    );

  assert.ok(policy, "src/policy.ts keeps its own complexity limit");

  const limit = Number(policy[1]);

  assert.deepEqual(lint(t, { "src/policy.ts": branching(limit - 1) }), []);
  assert.deepEqual(lint(t, { "src/policy.ts": branching(limit) }), [
    "complexity",
  ]);
});
