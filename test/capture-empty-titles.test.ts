// An empty test or describe title (#548). Playwright runs both, but the
// capture artifact needs a name for every test and suite, so one empty title
// used to make the report reject the whole artifact.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";

import { parseCaptureArtifact } from "../src/artifact.js";
import { captureRepository } from "../src/capture.js";
import { extractTests } from "../src/extract.js";
import { tempDir } from "./temp-dir.js";

const NO_TITLE = "test has no title, so it has no test ID";

const NO_SUITE_TITLE =
  "describe has no title, so its tests are read without it";

const SPEC = "e2e/checkout.spec.ts";
const playwright = "import { test, expect } from '@playwright/test';\n";

const body = `async ({ page }) => {
  await page.goto('/checkout');
  await expect(page.getByText('Paid')).toBeVisible();
}`;

const named = `test('a guest pays for an order', ${body});\n`;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// One base commit on `main` and one head commit on `feature`.
function repo(
  t: TestContext,
  base: Record<string, string>,
  head: Record<string, string>,
): string {
  const cwd = tempDir(t, "behaviorproof-empty-title-");
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");

  const write = (files: Record<string, string>) => {
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      writeFileSync(path.join(cwd, file), content);
    }

    git(cwd, "add", "-A");
  };

  write({ "README.txt": "base\n", ...base });
  git(cwd, "commit", "-q", "-m", "base");
  git(cwd, "switch", "-q", "-c", "feature");
  write({ "README.txt": "head\n", ...head });
  git(cwd, "commit", "-q", "-m", "head");

  return cwd;
}

// Capture as the action does, then read the artifact as the report does.
const captureAndParse = (cwd: string) =>
  parseCaptureArtifact(
    JSON.parse(
      JSON.stringify(
        captureRepository({
          cwd,
          baseRef: "main",
          headRef: "feature",
          prBody: "## Behaviour changes\n\nNone",
        }),
      ),
    ),
  );

// The ID the named test has in a file with no empty title in it.
const plainId = extractTests(SPEC, `${playwright}${named}`).facts[0]!.id;

test("a test with an empty title added at head is listed as unread, and the report still reads the capture", (t) => {
  const cwd = repo(
    t,
    { [SPEC]: `${playwright}${named}` },
    { [SPEC]: `${playwright}${named}test('', ${body});\n` },
  );

  const artifact = captureAndParse(cwd);

  assert.deepEqual(
    artifact.head.tests.map(({ id, title, suite }) => ({ id, title, suite })),
    [{ id: plainId, title: "a guest pays for an order", suite: [] }],
  );

  // The PR added it, so it is marked changed (#641).
  assert.deepEqual(artifact.head.unparsed, [
    { path: SPEC, line: 6, reason: NO_TITLE, changed: true, inSuite: true },
  ]);

  assert.deepEqual(artifact.base.unparsed ?? [], []);
});

test("a describe with an empty title at the merge base is listed as unread, its tests keep their IDs, and the report still reads the capture", (t) => {
  const wrapped = `${playwright}test.describe('', () => {\n  ${named}});\n`;
  const cwd = repo(t, { [SPEC]: wrapped }, {});
  const artifact = captureAndParse(cwd);

  for (const side of [artifact.base, artifact.head]) {
    assert.deepEqual(
      side.tests.map(({ id, title, suite }) => ({ id, title, suite })),
      [{ id: plainId, title: "a guest pays for an order", suite: [] }],
    );

    assert.deepEqual(side.unparsed, [
      { path: SPEC, line: 2, reason: NO_SUITE_TITLE },
    ]);
  }
});

test("an empty title from a template, a loop row or a nested describe leaves every named test's ID alone", () => {
  const source = `${playwright}
test.describe('checkout', () => {
  test.describe.skip(\`\`, () => {
    test('a guest pays for an order', ${body});
  });
  for (const name of ['', 'a member pays for an order']) {
    test(\`\${name}\`, ${body});
  }
  test(\`\`, ${body});
});
`;

  const result = extractTests(SPEC, source);

  const expected = extractTests(
    SPEC,
    `${playwright}
test.describe('checkout', () => {
  test('a guest pays for an order', ${body});
  test('a member pays for an order', ${body});
});
`,
  ).facts;

  assert.deepEqual(
    result.facts.map(({ id, title, suite, skipped }) => ({
      id,
      title,
      suite,
      skipped,
    })),
    expected.map(({ id, title, suite }, index) => ({
      id,
      title,
      suite,
      skipped: index === 0 ? "inside a skipped suite" : undefined,
    })),
  );

  assert.deepEqual(result.unparsed, [
    { path: SPEC, line: 4, reason: NO_SUITE_TITLE },
    { path: SPEC, line: 11, reason: NO_TITLE },
    { path: SPEC, line: 16, reason: NO_TITLE },
  ]);
});

test("a describe with an empty title and a callback defined elsewhere is listed as unread, and its named test keeps its ID", () => {
  const result = extractTests(
    SPEC,
    `${playwright}function register() {\n  ${named}}\ntest.describe('', register);\n`,
  );

  assert.deepEqual(
    result.facts.map(({ id, title, suite }) => ({ id, title, suite })),
    [{ id: plainId, title: "a guest pays for an order", suite: [] }],
  );

  assert.deepEqual(result.unparsed, [
    { path: SPEC, line: 8, reason: NO_SUITE_TITLE },
  ]);
});

test("an empty title inside a describe expanded over several rows is listed once, and every row still reads its named tests", () => {
  const result = extractTests(
    SPEC,
    `${playwright}for (const name of ['A', 'B']) {
  test.describe(\`\${name}\`, () => {
    test.describe('', () => {
      ${named}    });
    test('', ${body});
  });
}
`,
  );

  assert.deepEqual(
    result.facts.map(({ title, suite }) => ({ title, suite })),
    [
      { title: "a guest pays for an order", suite: ["A"] },
      { title: "a guest pays for an order", suite: ["B"] },
    ],
  );

  assert.deepEqual(result.unparsed, [
    { path: SPEC, line: 4, reason: NO_SUITE_TITLE },
    { path: SPEC, line: 10, reason: NO_TITLE },
  ]);
});
