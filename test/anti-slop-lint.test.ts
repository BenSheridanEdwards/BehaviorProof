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

function lint(
  t: TestContext,
  source: string,
  file = "probe.ts",
  config = ".oxlintrc.json",
) {
  const cwd = tempDir(t, "behaviorproof-anti-slop-");
  copyFileSync(path.join(root, config), path.join(cwd, config));
  symlinkSync(path.join(root, "tools"), path.join(cwd, "tools"), "dir");
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  writeFileSync(path.join(cwd, file), source);

  // SAFETY: the pinned oxlint package declares bin.oxlint as its CLI path.
  const { bin } = JSON.parse(
    readFileSync(path.join(root, "node_modules/oxlint/package.json"), "utf8"),
  ) as { bin: { oxlint: string } };

  const run = spawnSync(
    process.execPath,
    [
      path.join(root, "node_modules/oxlint", bin.oxlint),
      "-c",
      config,
      ...(config === ".oxlintrc.json" ? ["--deny-warnings"] : []),
      file,
    ],
    { cwd, encoding: "utf8" },
  );

  assert.ifError(run.error);
  assert.notEqual(run.status, null, run.stderr);

  return { status: run.status, output: run.stdout + run.stderr };
}

const unspaced =
  "export function next(a) {\n  const b = a + 1;\n  return b;\n}\n";

// test/coverage-states.ts copies these into the commits behind the coverage
// goldens, so lint cleanups leave their bytes alone.
const goldenInputs = [
  "fixture/recorder/probe.ts",
  "fixture/server.mjs",
  "fixture/app/probe.js",
  "fixture/e2e/probe.ts",
  "playwright.config.ts",
];

for (const file of [
  "probe.ts",
  "src/probe.ts",
  "test/probe.ts",
  "test/workflow-probe.ts",
  "scripts/probe.ts",
  "bin/probe.mjs",
  "eslint.config.js",
]) {
  test(`missing readable spacing fails the gate everywhere we own: ${file}`, (t) => {
    const run = lint(t, unspaced, file);
    assert.notEqual(run.status, 0, run.output);
    assert.match(run.output, /require-readable-spacing/);
  });
}

test("missing readable spacing passes the gate in files that feed the coverage goldens", (t) => {
  for (const file of goldenInputs) {
    const run = lint(t, unspaced, file);
    assert.equal(run.status, 0, run.output);
  }
});

test("a file that calls Reflect.get fails the anti-slop gate and names the rule", (t) => {
  const run = lint(t, 'export const x = Reflect.get({ a: 1 }, "a");');
  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /no-reflect-get/);
});

test("a runtime typeof fails the gate under src and test", (t) => {
  const source =
    'export const isText = (v: string | number) => typeof v === "string";';

  const src = lint(t, source, "src/probe.ts");
  assert.notEqual(src.status, 0, src.output);
  assert.match(src.output, /no-runtime-typeof/);
  const testFile = lint(t, source, "test/probe.ts");
  assert.notEqual(testFile.status, 0, testFile.output);
  assert.match(testFile.output, /no-runtime-typeof/);
  const extract = lint(t, source, "src/extract.ts");
  assert.equal(extract.status, 0, extract.output);
});

test("a clean file passes the gate", (t) => {
  const run = lint(t, "export const x = 1;");
  assert.equal(run.status, 0, run.output);
});

test("a type assertion needs a SAFETY comment to pass the gate", (t) => {
  const source = "export const n = (v: string | number) => v as string;";
  const bare = lint(t, source);
  assert.notEqual(bare.status, 0, bare.output);
  assert.match(bare.output, /require-safety-comment-for-type-assertion/);

  const justified = lint(
    t,
    `// SAFETY: callers pass only strings here.\n${source}`,
  );

  assert.equal(justified.status, 0, justified.output);
});

test("chained type assertions fail the gate", (t) => {
  const run = lint(
    t,
    "export const s = (v: number) => v as unknown as string;",
  );

  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /no-chained-type-assertions/);
});

test("an object parameter fails the gate", (t) => {
  const run = lint(
    t,
    "export const keys = (record: object) => Object.keys(record);",
  );

  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /no-object-parameters/);
});

test("the Oxlint gate fails an unused variable, even one whose name starts with an underscore", (t) => {
  const run = lint(t, "const _unused = 1;\nexport const x = 1;\n");
  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /no-unused-vars/);
});

test("the Oxlint gate fails a value import used only as a type", (t) => {
  const run = lint(t, 'import { A } from "./a.js";\nexport type T = A;\n');
  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /consistent-type-imports/);
});

test("the Oxlint gate fails an explicit any", (t) => {
  const run = lint(t, "export const z: any = 1;\n");
  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /no-explicit-any/);
});

test("the advisory config warns on a conditional empty object spread without failing, and the gate ignores it", (t) => {
  const source =
    "export const o = (c: boolean) => ({ ...(c ? { a: 1 } : {}) });";

  const advisory = lint(t, source, "probe.ts", ".oxlintrc.advisory.json");
  assert.equal(advisory.status, 0, advisory.output);
  assert.match(advisory.output, /no-conditional-empty-object-spread/);
  const gate = lint(t, source);
  assert.equal(gate.status, 0, gate.output);
});

test("an inline oxlint-disable comment fails ESLint", () => {
  const run = spawnSync(
    process.execPath,
    [
      path.join(root, "node_modules/eslint/bin/eslint.js"),
      "--stdin",
      "--stdin-filename",
      "src/probe.ts",
    ],
    {
      cwd: root,
      encoding: "utf8",
      input:
        "// oxlint-disable-next-line anti-slop/no-reflect-get\nexport const x = 1;\n",
    },
  );

  assert.ifError(run.error);
  assert.notEqual(run.status, null, run.stderr);
  assert.notEqual(run.status, 0);
  assert.match(run.stdout + run.stderr, /no-warning-comments/);
});

test("unknown parameters fail except at the artifact boundary and for causes", (t) => {
  const source = "export const f = (value: unknown) => String(value);";
  const run = lint(t, source, "src/probe.ts");
  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /no-unknown-parameters/);
  const boundary = lint(t, source, "src/artifact.ts");
  assert.equal(boundary.status, 0, boundary.output);

  const cause = lint(
    t,
    "export const f = (cause: unknown) => String(cause);",
    "src/probe.ts",
  );

  assert.equal(cause.status, 0, cause.output);
});

test("unknown returns fail the gate", (t) => {
  const run = lint(
    t,
    "export function g(): unknown { return 1; }",
    "src/probe.ts",
  );

  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /no-unknown-returns/);
});

for (const file of ["src/probe.ts", "test/probe.ts", "probe.ts"]) {
  test(`an annotated literal dictionary fails the gate; satisfies passes: ${file}`, (t) => {
    const bad = lint(
      t,
      'export const icons: Record<string, string> = { a: "b" };',
      file,
    );

    assert.notEqual(bad.status, 0, bad.output);
    assert.match(bad.output, /no-known-value-widening/);

    const good = lint(
      t,
      'export const icons = { a: "b" } as const satisfies Record<string, string>;',
      file,
    );

    assert.equal(good.status, 0, good.output);
  });

  test(`an unknown dictionary fails the gate; concrete values pass: ${file}`, (t) => {
    const bad = lint(t, "export type Bag = Record<string, unknown>;", file);

    assert.notEqual(bad.status, 0, bad.output);
    assert.match(bad.output, /no-unsafe-dictionary-type/);

    const good = lint(t, "export type Bag = Record<string, string>;", file);

    assert.equal(good.status, 0, good.output);
  });
}

test("a filter and map chain fails the gate; flatMap passes", (t) => {
  const bad = lint(
    t,
    "export const s = [1, 0, 2].filter(Boolean).map(String);",
  );

  assert.notEqual(bad.status, 0, bad.output);
  assert.match(bad.output, /no-array-filter-map/);

  const good = lint(
    t,
    "export const s = [1, 0, 2].flatMap((n) => (n ? [String(n)] : []));",
  );

  assert.equal(good.status, 0, good.output);
});

test("a symbol named shapes fails the gate", (t) => {
  const run = lint(t, "export const shapes = 1;");

  assert.notEqual(run.status, 0, run.output);
  assert.match(run.output, /no-shape-in-symbol-names/);
});

test("every anti-slop rule is an error in the gate except the conditional spread, which stays advisory", () => {
  const index = readFileSync("tools/oxlint/anti-slop/index.ts", "utf8");

  const registered = [...index.matchAll(/^\s*"([\w-]+)": \w+,?$/gm)].map(
    (match) => `anti-slop/${match[1]}`,
  );

  assert.ok(registered.length > 0, "the plugin registers rules");

  // SAFETY: these committed configs contain rule maps; remove JSONC comment lines.
  const gate = JSON.parse(
    readFileSync(".oxlintrc.json", "utf8").replace(/^\s*\/\/.*$/gm, ""),
  ) as { rules: Record<string, string> };

  // SAFETY: the advisory config uses the same JSONC rule map format.
  const advisory = JSON.parse(
    readFileSync(".oxlintrc.advisory.json", "utf8").replace(
      /^\s*\/\/.*$/gm,
      "",
    ),
  ) as { rules: Record<string, string> };

  const conditionalSpread = "anti-slop/no-conditional-empty-object-spread";

  // The vendored index registers no Effect rules. This repo does not use Effect.
  for (const rule of registered) {
    if (rule !== conditionalSpread)
      assert.equal(gate.rules[rule], "error", rule);
  }

  assert.deepEqual(advisory.rules, { [conditionalSpread]: "warn" });
  assert.ok(
    !readFileSync(".oxlintrc.json", "utf8").includes(conditionalSpread),
  );
});
