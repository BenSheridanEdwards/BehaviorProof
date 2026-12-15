import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

const script = path.resolve("scripts/check-prd.ts");
const tsx = import.meta.resolve("tsx");
const prd = "docs/prd/example.md";

const proof = (title: string, file = "../../test/example.test.ts") =>
  `  - Proved by [${title}](${file})`;

function prdCheck(t: TestContext, files: Record<string, string>) {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-prd-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));

  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), content);
  }

  const run = spawnSync(process.execPath, ["--import", tsx, script], {
    cwd,
    encoding: "utf8",
  });

  return { status: run.status, output: run.stdout + run.stderr };
}

test("PRDs whose every promise names a declared test pass, and are counted", (t) => {
  const run = prdCheck(t, {
    [prd]: [
      "## Behaviours",
      "- **First promise.**",
      "  Continued prose.",
      proof("first"),
      proof("second"),
      "- **Second promise.**",
      proof("third"),
      "## Not proved yet",
      "- This is outside the section.",
    ].join("\n"),
    "test/example.test.ts":
      'describe("group", () => { test("first", () => {}); });\nit("second", () => {});\ntest(`third`, () => {});',
    "docs/prd/nested/ignored.md": "not a top-level PRD",
  });

  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /1 PRDs, 2 promises, 3 proofs/);
  const empty = prdCheck(t, {});
  assert.equal(empty.status, 0, empty.output);
  assert.match(empty.output, /0 PRDs, 0 promises, 0 proofs/);
});

test("a promise with no Proved by line fails, naming the PRD file and line", (t) => {
  const run = prdCheck(t, {
    [prd]: "# Example\n## Behaviours\n- A promise.\n# Next\n",
  });

  assert.equal(run.status, 1);
  assert.match(
    run.output,
    /prd:check: docs\/prd\/example.md:3: this promise names no test/,
  );
});

test("a Proved by title that the test file does not declare fails, naming the PRD file and line", (t) => {
  const run = prdCheck(t, {
    [prd]: [
      "## Behaviours",
      "- A promise.",
      proof("missing"),
      proof("Title"),
      proof("title extra"),
    ].join("\n"),
    "test/example.test.ts": 'test("title", () => {});',
  });

  assert.equal(run.status, 1);

  for (const line of [3, 4, 5]) {
    assert.ok(run.output.includes(`prd:check: ${prd}:${line}:`), run.output);
  }
});

test("a title only in a comment, a string, a skipped or todo test, or a skipped describe proves nothing", (t) => {
  const sources = [
    '// test("t", () => {})',
    `const s = 'test("t", () => {})';`,
    'test.skip("t", () => {});',
    'test.todo("t");',
    'it.skip("t", () => {});',
    'describe.skip("g", () => { test("t", () => {}); });',
    'describe.todo("g", () => { it("t", () => {}); });',
    'test.each([1])("t", () => {});',
    "test(`t${1}`, () => {});",
  ];

  for (const source of sources) {
    const run = prdCheck(t, {
      [prd]: ["## Behaviours", "- A promise.", proof("t")].join("\n"),
      "test/example.test.ts": source,
    });

    assert.equal(run.status, 1, source);
    assert.ok(run.output.includes(`prd:check: ${prd}:3:`), run.output);
  }
});

test("a proof that links outside test/*.test.ts, an unreadable Proved by line, or a PRD with no promises fails", (t) => {
  const cases = [
    {
      content: [
        "## Behaviours",
        "- A promise.",
        proof("t", "../../test/missing.test.ts"),
      ].join("\n"),
      line: 3,
    },
    {
      content: [
        "## Behaviours",
        "- A promise.",
        proof("t", "../../src/x.ts"),
      ].join("\n"),
      line: 3,
    },
    {
      content: [
        "## Behaviours",
        "- A promise.",
        proof("t", "../../test/sub/x.test.ts"),
      ].join("\n"),
      line: 3,
    },
    { content: "## Behaviours\n- A promise.\n  Proved by t", line: 3 },
    { content: "# Example\n- No section.", line: 1 },
    { content: "# Example\n## Behaviours\nNo promises.", line: 2 },
  ];

  for (const { content, line } of cases) {
    const run = prdCheck(t, {
      [prd]: content,
      "src/x.ts": 'test("t", () => {});',
      "test/sub/x.test.ts": 'test("t", () => {});',
    });

    assert.equal(run.status, 1, content);
    assert.ok(run.output.includes(`prd:check: ${prd}:${line}:`), run.output);
  }
});

test("the committed PRDs pass, and changing one Proved by title in one makes the check fail at that line", (t) => {
  const files: Record<string, string> = {};

  const prds = existsSync("docs/prd")
    ? readdirSync("docs/prd").filter((file) => file.endsWith(".md"))
    : [];

  assert.ok(prds.length > 0, "at least one committed PRD exists");

  for (const file of prds) {
    files[`docs/prd/${file}`] = readFileSync(`docs/prd/${file}`, "utf8");
  }

  for (const file of readdirSync("test").filter((file) =>
    file.endsWith(".test.ts"),
  )) {
    files[`test/${file}`] = readFileSync(`test/${file}`, "utf8");
  }

  const passing = prdCheck(t, files);
  assert.equal(passing.status, 0, passing.output);
  const approval = "docs/prd/approval-binding.md";
  const lines = files[approval]?.split("\n");
  assert.ok(lines, "the approval PRD exists");
  const index = lines.findIndex((line) => line.startsWith("  - Proved by ["));
  assert.ok(index >= 0, "the approval PRD names a proof");
  lines[index] = lines[index]!.replace("](", " again](");
  files[approval] = lines.join("\n");
  const failing = prdCheck(t, files);
  assert.equal(failing.status, 1, failing.output);
  assert.ok(
    failing.output.includes(`${approval}:${index + 1}:`),
    failing.output,
  );
});
