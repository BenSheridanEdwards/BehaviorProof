import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

import ts from "typescript";

import { compareTestContract } from "../src/contract.js";
import { extractTestFacts } from "../src/extract.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";

import {
  parseConfig,
  MAX_CODE_CHANGES,
  MAX_ITEMS,
  MAX_LINE,
  MAX_PR_BODY,
  MAX_REF_ENTRIES,
  MAX_SOURCE,
  MAX_TEXT,
  MAX_SPEC_CHANGES,
  MAX_GITHUB_CHANGES,
  MAX_TEST_CHANGES,
} from "../src/artifact.js";
import {
  changedHeadLines,
  CAPTURE_LIMITS,
  captureRepository,
  captureSuite,
  type CaptureLimits,
} from "../src/capture.js";
import { gitReads } from "./git-reads.js";
import { tempDir } from "./temp-dir.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

test("moved Playwright tests claim unchanged source only when imported support is byte-identical", (t) => {
  const cwd = tempDir(t, "behaviorproof-move-reads-");
  git(cwd, "init", "-q", "-b", "main");
  mkdirSync(path.join(cwd, "tests/e2e"), { recursive: true });
  const helperPath = path.join(cwd, "tests/e2e/helper.ts");

  const helper = `// helper comment
export const version = 1;
export async function finish(page) {
  await page.getByText("done").click();
}
`;

  writeFileSync(helperPath, helper);

  const source = `import { test, expect } from "@playwright/test";
import { finish } from "./helper";
test("finishes the journey", async ({ page }) => {
  await finish(page);
  await expect(page.getByText("ready")).toBeVisible();
});`;

  writeFileSync(path.join(cwd, "tests/e2e/old.spec.ts"), source);

  const commit = (...parents: string[]) => {
    git(cwd, "add", ".");

    return git(
      cwd,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit-tree",
      git(cwd, "write-tree"),
      ...parents,
      "-m",
      "snapshot",
    );
  };

  const baseRef = commit();
  git(cwd, "mv", "tests/e2e/old.spec.ts", "tests/e2e/new.spec.ts");

  for (const text of [
    helper,
    helper.replace("helper comment", "reworded comment"),
    helper.replace("version = 1", "version = 2"),
  ]) {
    writeFileSync(helperPath, text);
    const headRef = commit("-p", baseRef);
    const captured = captureRepository({ cwd, baseRef, headRef, prBody: "" });

    const report = createBehaviourReport(
      captured,
      reviewDeterministically(captured),
    );

    const markdown = renderReport(report);
    assert.equal(
      markdown.includes("The file moved; the test did not change."),
      text === helper,
    );
  }
});

for (const [extension, config, source, helperPath, helper] of [
  [
    "py",
    { unittest: true },
    `import unittest
from harness import Scenario
class ReadingTests(unittest.TestCase):
    def test_reads(self):
        with Scenario() as app:
            app.tap()
            self.assertEqual(app.field_text(), "hello")
`,
    "tests/e2e/harness.py",
    `class Scenario:
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass
`,
  ],
  [
    "feature",
    { cucumber: true },
    `Feature: Reading
  Scenario: reads text
    When the user opens the field
    Then the field includes "hello"
`,
    "features/steps/reading.ts",
    'Then("the field includes hello", () => check("hello"));\n',
  ],
] as const) {
  test(`a moved ${extension} test does not claim unchanged code when its support changes`, (t) => {
    const cwd = tempDir(t, "behaviorproof-static-move-");
    git(cwd, "init", "-q", "-b", "main");

    const oldPath =
      extension === "py" ? "tests/e2e/test_old.py" : "features/old.feature";

    const newPath = oldPath.replace("old", "new");

    for (const [file, text] of Object.entries({
      ".behaviorproof/config.json": JSON.stringify(config),
      [oldPath]: source,
      [helperPath]: helper,
    })) {
      mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      writeFileSync(path.join(cwd, file), text);
    }

    const commit = (...parents: string[]) => {
      git(cwd, "add", ".");

      return git(
        cwd,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit-tree",
        git(cwd, "write-tree"),
        ...parents,
        "-m",
        "snapshot",
      );
    };

    const baseRef = commit();
    git(cwd, "mv", oldPath, newPath);

    for (const changed of [false, true]) {
      writeFileSync(
        path.join(cwd, helperPath),
        changed
          ? helper
              .replace("return self", 'raise RuntimeError("changed")')
              .replace('check("hello")', 'check("changed")')
          : helper,
      );

      const captured = captureRepository({
        cwd,
        baseRef,
        headRef: commit("-p", baseRef),
        prBody: "",
      });

      const markdown = renderReport(
        createBehaviourReport(captured, reviewDeterministically(captured)),
      );

      assert.equal(
        markdown.includes("The file moved; the test did not change."),
        !changed,
        markdown,
      );

      if (changed)
        assert.match(
          markdown,
          /Only code the capture does not read changed; preservation is not proven/,
        );
    }
  });
}

test("captures base and head E2E facts directly from Git without executing tests", (t) => {
  const cwd = tempDir(t, "behaviorproof-capture-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  mkdirSync(path.join(cwd, "tests"));
  mkdirSync(path.join(cwd, ".behaviorproof"));
  writeFileSync(
    path.join(cwd, ".behaviorproof", "catalogue.json"),
    JSON.stringify([
      {
        key: "join",
        feature: "Joining",
        given: "a session is available",
        when: "the user joins",
        then: ["the live session is visible"],
        testIds: ["tests/join.spec.ts::legacy"],
      },
    ]),
  );
  writeFileSync(
    path.join(cwd, "tests", "join.spec.ts"),
    "import { test, expect } from '@playwright/test';\ntest('joins an available session', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Live')).toBeVisible(); });\n",
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");
  writeFileSync(
    path.join(cwd, "tests", "join.spec.ts"),
    "import { test, expect } from '@playwright/test';\ntest('refuses an expired session', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Expired')).toBeVisible(); });\n",
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "## Behaviour changes\n\nNone",
  });

  assert.equal(capture.base.tests[0]?.title, "joins an available session");
  assert.equal(capture.head.tests[0]?.title, "refuses an expired session");
  assert.equal(capture.base.catalogue?.[0]?.key, "join");
  // Two different behaviours that happen to share the word "session" are an
  // honest delete plus add, never one invented evolution.
  assert.deepEqual(
    capture.testChanges.map((change) => [
      change.path,
      change.status,
      change.title,
    ]),
    [
      ["tests/join.spec.ts", "added", "refuses an expired session"],
      ["tests/join.spec.ts", "deleted", "joins an available session"],
    ],
  );
  assert.match(capture.diffs[0]?.patch ?? "", /refuses an expired session/);
});

test("captures exact refs from a bare repository without a checkout", (t) => {
  const source = tempDir(t, "behaviorproof-source-");
  const bare = tempDir(t, "behaviorproof-bare-");
  git(source, "init", "-b", "main");
  git(source, "config", "user.name", "Test");
  git(source, "config", "user.email", "test@example.com");
  mkdirSync(path.join(source, "e2e"));
  writeFileSync(
    path.join(source, "e2e", "session.spec.ts"),
    "import { test, expect } from '@playwright/test';\ntest('shows a session', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Live')).toBeVisible(); });\n",
  );
  git(source, "add", ".");
  git(source, "commit", "-m", "base");
  git(source, "switch", "-c", "feature");
  writeFileSync(
    path.join(source, "e2e", "session.spec.ts"),
    "import { test, expect } from '@playwright/test';\ntest('shows a recovered session', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Recovered')).toBeVisible(); });\n",
  );
  git(source, "add", ".");
  git(source, "commit", "-m", "head");
  git(source, "clone", "--bare", source, bare);

  const capture = captureRepository({
    cwd: bare,
    baseRef: "refs/heads/main",
    headRef: "refs/heads/feature",
    prBody: "",
  });

  assert.equal(capture.base.tests[0]?.title, "shows a session");
  assert.equal(capture.head.tests[0]?.title, "shows a recovered session");
  assert.equal(capture.testChanges[0]?.status, "modified");
});

test("does not classify generic unit-test files as Playwright E2E evidence", (t) => {
  const cwd = tempDir(t, "behaviorproof-unit-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  mkdirSync(path.join(cwd, "test"));
  writeFileSync(
    path.join(cwd, "test", "math.test.ts"),
    "import test from 'node:test';\ntest('adds', () => {});\n",
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");
  writeFileSync(
    path.join(cwd, "test", "math.test.ts"),
    "import test from 'node:test';\ntest('adds two numbers', () => {});\n",
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.deepEqual(capture.base.tests, []);
  assert.deepEqual(capture.head.tests, []);
  assert.deepEqual(capture.testChanges, []);
});

test("excludes ignored path prefixes from evidence and change tracking", (t) => {
  const cwd = tempDir(t, "behaviorproof-ignore-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  mkdirSync(path.join(cwd, "e2e"));
  mkdirSync(path.join(cwd, ".behaviorproof"));
  writeFileSync(
    path.join(cwd, ".behaviorproof", "config.json"),
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      ignore: ["e2e/capture-"],
    }),
  );

  const spec = (title: string) =>
    `import { test, expect } from '@playwright/test';\ntest('${title}', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Live')).toBeVisible(); });\n`;

  writeFileSync(path.join(cwd, "e2e", "join.spec.ts"), spec("joins"));
  writeFileSync(
    path.join(cwd, "e2e", "capture-screens.spec.ts"),
    spec("captures screens"),
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");
  writeFileSync(
    path.join(cwd, "e2e", "capture-screens.spec.ts"),
    spec("captures more screens"),
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.deepEqual(
    capture.head.tests.map((fact) => fact.title),
    ["joins"],
  );
  assert.deepEqual(
    capture.base.tests.map((fact) => fact.title),
    ["joins"],
  );
  assert.deepEqual(capture.testChanges, []);
});

test("captures Playwright tests that import a configured custom fixture", (t) => {
  const cwd = tempDir(t, "behaviorproof-fixture-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  mkdirSync(path.join(cwd, "e2e"));
  mkdirSync(path.join(cwd, ".behaviorproof"));
  writeFileSync(
    path.join(cwd, ".behaviorproof", "config.json"),
    JSON.stringify({ playwrightImports: ["@playwright/test", "./fixtures"] }),
  );
  writeFileSync(
    path.join(cwd, "e2e", "join.spec.ts"),
    "import { test, expect } from './fixtures';\ntest('joins', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Live')).toBeVisible(); });\n",
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");
  writeFileSync(
    path.join(cwd, "e2e", "join.spec.ts"),
    "import { test, expect } from './fixtures';\ntest('joins', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Connected')).toBeVisible(); });\n",
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.equal(capture.head.tests[0]?.title, "joins");
  assert.equal(capture.testChanges[0]?.status, "modified");
  assert.equal(capture.testChanges[0]?.testId, capture.head.tests[0]?.id);
});

test("a head ignore list governs both refs and reports what it newly hides", (t) => {
  const cwd = tempDir(t, "behaviorproof-newignore-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  mkdirSync(path.join(cwd, "e2e"));
  mkdirSync(path.join(cwd, "unit"));

  const spec = (title: string) =>
    `import { test, expect } from '@playwright/test';\ntest('${title}', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Live')).toBeVisible(); });\n`;

  writeFileSync(path.join(cwd, "e2e", "join.spec.ts"), spec("joins"));
  // A screenshot utility written as a Playwright spec is real Playwright
  // but not behaviour proof; the ignore list is how a repo excludes it.
  writeFileSync(
    path.join(cwd, "unit", "extract.test.ts"),
    spec("captures screens"),
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");
  mkdirSync(path.join(cwd, ".behaviorproof"));
  writeFileSync(
    path.join(cwd, ".behaviorproof", "config.json"),
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      ignore: ["unit/"],
    }),
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "ignore unit");

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.deepEqual(
    capture.base.tests.map((fact) => fact.path),
    ["e2e/join.spec.ts"],
  );
  assert.deepEqual(capture.base.newlyIgnored, [
    { path: "unit/extract.test.ts", tests: 1 },
  ]);
  assert.equal(capture.head.newlyIgnored, undefined);
  assert.deepEqual(capture.testChanges, []);
});

test("follows relative helper imports at each ref, including .js specifiers to .ts files", (t) => {
  const cwd = tempDir(t, "behaviorproof-helpers-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  mkdirSync(path.join(cwd, "e2e", "helpers"), { recursive: true });
  writeFileSync(
    path.join(cwd, "e2e", "helpers", "live.ts"),
    "import type { Page } from '@playwright/test';\nimport { open } from '../nav.js';\nexport async function reconnect(page: Page) { await open(page); await page.getByRole('button', { name: 'Reconnect' }).click(); }\n",
  );
  writeFileSync(
    path.join(cwd, "e2e", "nav.ts"),
    "export async function open(page) { await page.goto('/live'); }\n",
  );
  writeFileSync(
    path.join(cwd, "e2e", "live.spec.ts"),
    "import { test, expect } from '@playwright/test';\nimport { reconnect } from './helpers/live.js';\ntest('resumes after reconnect', async ({ page }) => { await reconnect(page); await expect(page.getByText('Connected')).toBeVisible(); });\n",
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.deepEqual(capture.head.tests[0]?.steps, [
    'opens "/live"',
    'clicks the "Reconnect" button',
  ]);
  assert.equal(capture.head.tests[0]?.orientation.score, 100);
});

test("reads imported literal loop titles at each Git ref without running the module", (t) => {
  const marker = path.join(tempDir(t, "behaviorproof-no-execution-"), "ran");

  const cases = (name: string) => `
import { writeFileSync } from 'node:fs';
export const scenarios = [{ name: ${JSON.stringify(name)} }, { name: 'keeps the guest notice' }] as const;
writeFileSync(${JSON.stringify(marker)}, 'module ran');
throw new Error('capture must never run this module');
`;

  const spec = `
import { test, expect } from '@playwright/test';
import { scenarios } from './cases.js';
for (const scenario of scenarios) {
  test(\`\${scenario.name}\`, async ({ page }) => {
    await page.goto('/sessions');
    await expect(page.getByRole('heading', { name: 'Sessions' })).toBeVisible();
  });
}
`;

  const cwd = twoCommits(
    t,
    {
      "e2e/cases.ts": cases("shows the live session"),
      "e2e/session.spec.ts": spec,
    },
    {
      "e2e/cases.ts": cases("refuses an expired booking"),
      "e2e/session.spec.ts": `${spec}\n`,
    },
  );

  writeFileSync(
    path.join(cwd, "e2e/cases.ts"),
    cases("uses the uncommitted worktree"),
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.deepEqual(
    capture.base.tests.map((fact) => fact.title),
    ["shows the live session", "keeps the guest notice"],
  );
  assert.deepEqual(
    capture.head.tests.map((fact) => fact.title),
    ["refuses an expired booking", "keeps the guest notice"],
  );
  assert.deepEqual(capture.base.unparsed, []);
  assert.deepEqual(capture.head.unparsed, []);
  assert.notEqual(capture.base.tests[0]?.id, capture.head.tests[0]?.id);
  assert.equal(capture.base.tests[1]?.id, capture.head.tests[1]?.id);
  assert.equal(new Set(capture.head.tests.map((fact) => fact.id)).size, 2);
  assert.deepEqual(
    capture.testChanges
      .filter((change) => change.path === "e2e/session.spec.ts")
      .map((change) => [
        change.status,
        change.previousTitle,
        change.title,
        change.previousTestId,
        change.testId,
      ]),
    [
      [
        "modified",
        "shows the live session",
        "refuses an expired booking",
        capture.base.tests[0]?.id,
        capture.head.tests[0]?.id,
      ],
    ],
  );
  assert.equal(existsSync(marker), false);
});

test("leaves a helper's exported options object unphrased when an importing spec can change it", (t) => {
  const helper =
    "import { expect } from '@playwright/test';\nexport const OPTIONS = { visible: false };\nexport async function checkBanner(page) { await expect(page.getByRole('dialog')).toBeVisible(OPTIONS); }\n";

  const spec = (visible: boolean) =>
    `import { test } from '@playwright/test';\nimport { OPTIONS, checkBanner } from './helpers.js';\nOPTIONS.visible = ${visible};\ntest('shows the cookie banner', async ({ page }) => { await page.goto('/'); await checkBanner(page); });\n`;

  const cwd = twoCommits(
    t,
    { "e2e/helpers.ts": helper, "e2e/banner.spec.ts": spec(false) },
    { "e2e/banner.spec.ts": spec(true) },
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  for (const side of [capture.base, capture.head]) {
    assert.deepEqual(side.tests[0]?.expectations, []);
    assert.deepEqual(side.tests[0]?.unphrasedOutcomes, ["the dialog visible?"]);
  }
});

test("does not treat a unit test that quotes Playwright imports as E2E evidence", (t) => {
  const cwd = tempDir(t, "behaviorproof-quoted-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  mkdirSync(path.join(cwd, "test"));
  writeFileSync(
    path.join(cwd, "test", "extract.test.ts"),
    "import test from 'node:test';\nconst sample = `import { test, expect } from '@playwright/test';\\ntest('x', async ({ page }) => {});`;\ntest('parses', () => {});\n",
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.deepEqual(capture.head.tests, []);
});

test("never pairs a deleted test with an unrelated new one on a single shared word", (t) => {
  const cwd = tempDir(t, "behaviorproof-pairing-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  mkdirSync(path.join(cwd, "e2e"));

  const spec = (title: string, url: string) =>
    `import { test, expect } from '@playwright/test';\ntest('${title}', async ({ page }) => { await page.goto('${url}'); await expect(page.getByText('ok')).toBeVisible(); });\n`;

  writeFileSync(
    path.join(cwd, "e2e", "session.spec.ts"),
    spec("rejects malformed session link", "/broken"),
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");
  writeFileSync(
    path.join(cwd, "e2e", "session.spec.ts"),
    spec("joins a audio session", "/sessions") +
      spec("shows an error page for a broken session link", "/broken").replace(
        /^import.*\n/,
        "",
      ),
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  // "…malformed session link" and "…broken session link" share half their
  // meaning and pair as one evolving test; "joins a audio session" shares
  // one generic word and stays a separate new test.
  assert.deepEqual(
    capture.testChanges.map((change) => [
      change.status,
      change.title,
      change.previousTitle,
    ]),
    [
      [
        "modified",
        "shows an error page for a broken session link",
        "rejects malformed session link",
      ],
      ["added", "joins a audio session", undefined],
    ],
  );
});

// A throwaway repository with one base commit and one head commit on a
// branch. A null in `head` deletes the file; `renames` moves one unchanged.
function twoCommits(
  t: TestContext,
  base: Record<string, string>,
  head: Record<string, string | null>,
  renames: [string, string][] = [],
): string {
  const cwd = tempDir(t, "behaviorproof-code-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  // A large commit starts Git's background maintenance, which would still be
  // writing in .git when the test removes the folder.
  git(cwd, "config", "maintenance.auto", "false");

  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), content);
  };

  for (const [file, content] of Object.entries(base)) write(file, content);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");

  for (const [from, to] of renames) {
    mkdirSync(path.dirname(path.join(cwd, to)), { recursive: true });
    git(cwd, "mv", from, to);
  }

  for (const [file, content] of Object.entries(head)) {
    if (content === null) git(cwd, "rm", "-q", file);
    else write(file, content);
  }

  git(cwd, "add", "-A");
  git(cwd, "commit", "-m", "head");

  return cwd;
}

for (const [name, changed] of [
  [
    "Playwright config",
    { "playwright.config.ts": "export default { retries: 2 };" },
  ],
  [
    "global setup",
    {
      "globalSetup.ts":
        "export default async () => { process.env.MODE = 'changed'; };",
    },
  ],
  ["unittest fixture", { "fixtures/case.json": '{"text":"changed"}' }],
  ["unrelated code", { "src/unrelated.custom": "changed" }],
  ["workflow", { ".github/workflows/test.yml": "name: changed" }],
  ["ignored path", { "ignored/config": "changed" }],
] as const) {
  test(`a content-identical test move with changed ${name} keeps cautious wording`, (t) => {
    const source = `import { test, expect } from "@playwright/test";
      test("shows the field", async ({ page }) => { await page.getByText("Open").click(); await expect(page.getByText("Hello")).toBeVisible(); });`;

    const cwd = twoCommits(
      t,
      {
        ".behaviorproof/config.json": JSON.stringify({
          unittest: true,
          ignore: ["ignored/"],
        }),
        "tests/e2e/old.spec.ts": source,
        "tests/e2e/test_old.py": `import unittest
class ReadingTests(unittest.TestCase):
    def test_reads(self):
        app.tap()
        self.assertEqual(app.field_text(), "hello")
`,
        ...Object.fromEntries(
          Object.keys(changed).map((file) => [file, "old"]),
        ),
      },
      changed,
      [
        ["tests/e2e/old.spec.ts", "tests/e2e/new.spec.ts"],
        ["tests/e2e/test_old.py", "tests/e2e/test_new.py"],
      ],
    );

    const capture = captureRepository({
      cwd,
      baseRef: "main",
      headRef: "HEAD",
      prBody: "",
    });

    const markdown = renderReport(
      createBehaviourReport(capture, reviewDeterministically(capture)),
    );

    assert.doesNotMatch(markdown, /The file moved; the test did not change/);
    assert.match(
      markdown,
      /Only code the capture does not read changed; preservation is not proven/,
    );
  });
}

test("content-identical test and helper moves with documentation edits can use moved wording", (t) => {
  const cwd = twoCommits(
    t,
    {
      "tests/e2e/old.spec.ts": `import { test, expect } from "@playwright/test";
      test("shows the field", async ({ page }) => { await page.getByText("Open").click(); await expect(page.getByText("Hello")).toBeVisible(); });`,
      "tests/e2e/helper.ts":
        'export async function finish(page) { await page.getByText("Open").click(); }',
      "notes.md": "old",
      "guide.mdx": "old",
      "docs/guide.custom": "old",
      LICENSE: "old",
    },
    {
      "notes.md": "new",
      "guide.mdx": "new",
      "docs/guide.custom": "new",
      LICENSE: "new",
    },
    [
      ["tests/e2e/old.spec.ts", "tests/e2e/new.spec.ts"],
      ["tests/e2e/helper.ts", "tests/e2e/helper-moved.ts"],
    ],
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.ok(capture.testChanges.some((change) => change.fileMovedOnly));
  assert.match(
    renderReport(
      createBehaviourReport(capture, reviewDeterministically(capture)),
    ),
    /The file moved; the test did not change/,
  );
});

test("a test move with changed line endings is not a byte-identical move", (t) => {
  const source = `import { test, expect } from "@playwright/test";
test("shows the field", async ({ page }) => {
  await page.getByText("Open").click();
  await expect(page.getByText("Hello")).toBeVisible();
});

`;

  const cwd = twoCommits(
    t,
    { "tests/e2e/old.spec.ts": source },
    {
      "tests/e2e/new.spec.ts": source.replaceAll("\n", "\r\n"),
    },
    [["tests/e2e/old.spec.ts", "tests/e2e/new.spec.ts"]],
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.doesNotMatch(
    renderReport(
      createBehaviourReport(capture, reviewDeterministically(capture)),
    ),
    /The file moved; the test did not change/,
  );
});

test("an identical test moved to another folder does not claim the test is unchanged", (t) => {
  const source = `import { test, expect } from "@playwright/test";
import "./fixtures";
test("deletes the selected account", async ({ page }) => {
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Deleted")).toBeVisible();
});`;

  const cwd = twoCommits(
    t,
    {
      "tests/e2e/admin/delete.spec.ts": source,
      "tests/e2e/admin/fixtures.ts": `import { test } from "@playwright/test";
test.beforeEach(async ({ page }) => { await page.goto("/admin"); });`,
      "tests/e2e/user/fixtures.ts": `import { test } from "@playwright/test";
test.beforeEach(async ({ page }) => { await page.goto("/user"); });`,
    },
    {},
    [["tests/e2e/admin/delete.spec.ts", "tests/e2e/user/delete.spec.ts"]],
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.equal(capture.testChanges.length, 1);
  assert.equal(capture.testChanges[0]?.status, "renamed");
  assert.equal(capture.testChanges[0]?.fileMovedOnly, undefined);

  const markdown = renderReport(
    createBehaviourReport(capture, reviewDeterministically(capture)),
  );

  assert.doesNotMatch(markdown, /The file moved; the test did not change/);
  assert.match(
    markdown,
    /Only code the capture does not read changed; preservation is not proven/,
  );
});

test("a long ignored edit still prevents moved wording", (t) => {
  const ignored = `ignored/${"x".repeat(110)}`;

  const cwd = twoCommits(
    t,
    {
      ".behaviorproof/config.json": JSON.stringify({ ignore: ["ignored/"] }),
      "tests/e2e/old.spec.ts": `import { test, expect } from "@playwright/test";
      test("shows the field", async ({ page }) => { await page.getByText("Open").click(); await expect(page.getByText("Hello")).toBeVisible(); });`,
      [ignored]: "old",
    },
    { [ignored]: "changed" },
    [["tests/e2e/old.spec.ts", "tests/e2e/new.spec.ts"]],
  );

  const capture = captureRepository(
    { cwd, baseRef: "main", headRef: "HEAD", prBody: "" },
    { ...CAPTURE_LIMITS, text: 100 },
  );

  assert.equal(capture.testChanges.length, 1);
  assert.equal(capture.testChanges[0]?.fileMovedOnly, undefined);
});

test("an incomplete blob-ID listing makes no moved-test claim", (t) => {
  const cwd = twoCommits(
    t,
    {
      "e2e/old.spec.ts": `import { test, expect } from "@playwright/test";
      test("shows the field", async ({ page }) => { await page.getByText("Open").click(); await expect(page.getByText("Hello")).toBeVisible(); });`,
    },
    {},
    [["e2e/old.spec.ts", "e2e/new.spec.ts"]],
  );

  const capture = captureRepository(
    { cwd, baseRef: "main", headRef: "HEAD", prBody: "" },
    { ...CAPTURE_LIMITS, listingBytes: 100 },
  );

  assert.equal(capture.testChanges.length, 1);
  assert.equal(capture.testChanges[0]?.fileMovedOnly, undefined);
});

// Contents with nothing in common, so Git pairs each rename with its own
// file and never pairs a deleted file with an unrelated added one.
const body = (file: string) => `${file}\n`;

const E2E = (title: string) =>
  `import { test, expect } from '@playwright/test';\ntest('${title}', async ({ page }) => { await page.getByRole('button').click(); await expect(page.getByText('Live')).toBeVisible(); });\n`;

test("lists changed production code from the exact refs, leaving out tests, docs, ignored paths and BehaviorProof files", (t) => {
  const baseFiles = [
    "src/app.ts",
    "src/old-name.ts",
    "src/gone.ts",
    "src/to-docs.ts",
    "notes/moved.md",
    "docs/guide.txt",
    "README.md",
    "packages/ui/notes.mdx",
    "LICENSE",
    "lib/LICENSE",
    "vendor/lib.js",
    "test/unit.test.ts",
    "package.json",
  ];

  const cwd = twoCommits(
    t,
    {
      ...Object.fromEntries(baseFiles.map((file) => [file, body(file)])),
      "e2e/join.spec.ts": E2E("joins a session"),
    },
    {
      "src/app.ts": body("src/app.ts v2"),
      "src/gone.ts": null,
      "src/added.ts": body("src/added.ts"),
      "docs/guide.txt": body("guide v2"),
      "README.md": body("readme v2"),
      "packages/ui/notes.mdx": body("notes v2"),
      LICENSE: body("licence v2"),
      "lib/LICENSE": body("lib licence v2"),
      "vendor/lib.js": body("vendor v2"),
      "test/unit.test.ts": body("unit v2"),
      "package.json": body("package v2"),
      "e2e/join.spec.ts": E2E("joins a live session"),
      // The head config decides what is ignored, even though base had none.
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test"],
        ignore: ["vendor/"],
      }),
    },
    [
      ["src/old-name.ts", "src/new-name.ts"],
      ["src/to-docs.ts", "docs/to-docs.ts"],
      ["notes/moved.md", "src/moved.ts"],
    ],
  );

  const options = { baseRef: "main", headRef: "feature", prBody: "" };

  const expected = [
    { path: "lib/LICENSE", status: "modified" },
    { path: "package.json", status: "modified" },
    { path: "src/added.ts", status: "added" },
    { path: "src/app.ts", status: "modified" },
    { path: "src/gone.ts", status: "deleted" },
    // Moved in from documentation: new production code.
    { path: "src/moved.ts", status: "added", previousPath: "notes/moved.md" },
    {
      path: "src/new-name.ts",
      status: "renamed",
      previousPath: "src/old-name.ts",
    },
    // Moved out to documentation: production code that is gone.
    { path: "src/to-docs.ts", status: "deleted", movedTo: "docs/to-docs.ts" },
  ];

  const capture = captureRepository({ cwd, ...options });
  assert.deepEqual(capture.codeChanges, expected);
  assert.equal(capture.specChanges, undefined);
  // The E2E change is still a test change, never production code.
  assert.deepEqual(
    capture.testChanges.map((change) => change.path),
    ["e2e/join.spec.ts"],
  );

  // The trusted workflow reads a bare repository: no checkout, same answer.
  const bare = tempDir(t, "behaviorproof-code-bare-");
  git(cwd, "clone", "-q", "--bare", cwd, bare);
  assert.deepEqual(
    captureRepository({
      cwd: bare,
      baseRef: "refs/heads/main",
      headRef: "refs/heads/feature",
      prBody: "",
    }).codeChanges,
    expected,
  );
});

test("a pull request with no production code change carries no codeChanges field", (t) => {
  const cwd = twoCommits(
    t,
    {
      "docs/guide.md": body("guide"),
      ".behaviorproof/catalogue.json": "[]\n",
      "test/unit.test.ts": body("unit"),
    },
    {
      "docs/guide.md": body("guide v2"),
      ".behaviorproof/catalogue.json": "[]\n\n",
      "test/unit.test.ts": body("unit v2"),
    },
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "feature",
    prBody: "",
  });

  assert.equal("codeChanges" in capture, false);
  assert.equal("specChanges" in capture, false);
});

test("lists changes under .behaviorproof/specs/ apart from production code", (t) => {
  const cwd = twoCommits(
    t,
    { ".behaviorproof/specs/old.md": "# Old\n" },
    {
      ".behaviorproof/specs/sessions.md": "# Sessions\n",
      ".behaviorproof/specs/old.md": null,
    },
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "feature",
    prBody: "",
  });

  assert.deepEqual(capture.specChanges, [
    { path: ".behaviorproof/specs/old.md", status: "deleted" },
    { path: ".behaviorproof/specs/sessions.md", status: "added" },
  ]);
  assert.equal(capture.codeChanges, undefined);
});

test("reads unusual file names exactly, never as Git's quoted form", (t) => {
  const cwd = twoCommits(
    t,
    { "docs/café.md": "a\n", "src/café.ts": "b\n" },
    {
      "docs/café.md": "a2\n",
      "src/café.ts": "b2\n",
      "src/tab\tname.ts": "c\n",
    },
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "feature",
    prBody: "",
  });

  assert.deepEqual(capture.codeChanges, [
    { path: "src/café.ts", status: "modified" },
    { path: "src/tab\tname.ts", status: "added" },
  ]);
});

// --- The production-code check's known limits ---
const support = (file: string, status: string) => ({
  path: file,
  status,
  testId: `file:${file}`,
  title: `Shared Playwright support code in ${file}`,
});

const capture = (cwd: string) =>
  captureRepository({ cwd, baseRef: "main", headRef: "feature", prBody: "" });

test("a test file whose own helper changes lists the tests that call it, not support code", (t) => {
  const path = "tests/catalogue-filter-browser.test.ts";

  const source = `
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Page } from 'playwright';

async function expectRows(page: Page, ids: string[]) {
  await page.waitForFunction((n) => document.querySelectorAll('[data-row]').length === n, ids.length);
  assert.equal(await page.getByRole('status', { name: 'Row count' }).innerText(), \`\${ids.length} rows\`);
}

async function filterJourney(page: Page) {
  await page.goto('/catalogue');
  await page.getByRole('combobox', { name: 'Kind' }).selectOption('Report');
  await expectRows(page, ['report.daily', 'report.weekly']);
}

test('filters the catalogue by kind', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await filterJourney(page);
  await browser.close();
});

test('shows the empty catalogue', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('/catalogue?kind=none');
  assert.equal(await page.getByRole('status', { name: 'Row count' }).innerText(), '0 rows');
  await browser.close();
});`;

  const cwd = twoCommits(
    t,
    {
      [path]: source,
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test", "playwright"],
      }),
    },
    {
      [path]: source.replace(
        "'report.weekly'",
        "'report.weekly', 'report.monthly'",
      ),
    },
  );

  const facts = capture(cwd);
  const title = "filters the catalogue by kind";
  const testId = facts.base.tests.find((test) => test.title === title)!.id;
  assert.deepEqual(facts.testChanges, [
    {
      path,
      status: "modified",
      testId,
      previousTestId: testId,
      title,
      previousTitle: title,
    },
  ]);
  assert.equal(
    facts.testChanges.some((change) => change.testId === `file:${path}`),
    false,
  );
});

test("a test that never drives the browser, in a file that imports Playwright for others, is not an E2E test", (t) => {
  const path = "tests/teams.test.ts";

  const source = `import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Browser } from 'playwright';
import { summarise } from '../src/teams';
import { launchBlank } from './support/browser';

async function openTeams() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('/teams');
  return { page, close: () => browser.close() };
}

test('team summary names members with no team', () => {
  let unused: Browser | undefined;
  assert.deepEqual(summarise({ teams: [], members: ['ada'] }), ['ada has no team']);
});

test('Teams page shows the team checks', async () => {
  const { page, close } = await openTeams();
  try { await page.getByRole('region', { name: 'Team checks' }).waitFor(); } finally { await close(); }
});

test('Teams page loads without page errors', async () => {
  const { page, close } = await openTeams();
  try { assert.deepEqual(await page.evaluate(() => window.errors ?? []), []); } finally { await close(); }
});

test('a blank page reports its user agent', async () => {
  const page = await launchBlank();
  assert.match(await page.evaluate(() => navigator.userAgent), /Chrome/);
});`;

  const cwd = twoCommits(
    t,
    {
      [path]: source,
      "tests/support/browser.ts":
        "import { chromium } from 'playwright';\nexport async function launchBlank() { return (await chromium.launch()).newPage(); }\n",
      "e2e/health.spec.ts":
        "import { test, expect } from '@playwright/test';\ntest('health endpoint answers', async ({ request }) => { expect((await request.get('/health')).ok()).toBe(true); });\n",
      "src/teams.ts": "export const summarise = (input: unknown) => [];\n",
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test", "playwright"],
      }),
    },
    {
      [path]: source.replace("['ada has no team']", "['ada has no team yet']"),
    },
  );

  const facts = capture(cwd);
  const titles = facts.head.tests.map((test) => test.title).sort();
  assert.deepEqual(titles, [
    "Teams page loads without page errors",
    "Teams page shows the team checks",
    "a blank page reports its user agent",
    "health endpoint answers",
  ]);
  assert.equal(
    facts.testChanges.some(
      (change) => change.title === "team summary names members with no team",
    ),
    false,
  );
  // No "no test found" entry for the mixed file.
  assert.equal(
    facts.head.unparsed?.some((entry) => entry.path === path) ?? false,
    false,
  );
  assert.deepEqual(
    captureSuite({ cwd, ref: "feature" })
      .tests.map((test) => test.title)
      .sort(),
    titles,
  );
});

test("a file with only plain tests has no E2E facts or unread entries", (t) => {
  const path = "tests/teams.test.ts";

  const source = `import test from 'node:test';
import { chromium } from 'playwright';
test('names a member with no team', () => {
  let unused: typeof chromium;
  assert.equal(summarise('ada'), 'ada has no team');
});`;

  const cwd = twoCommits(
    t,
    {
      [path]: source,
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["@playwright/test", "playwright"],
      }),
    },
    { [path]: source.replace("'ada has no team'", "'ada has no team yet'") },
  );

  const facts = capture(cwd);
  assert.deepEqual(facts.base.tests, []);
  assert.deepEqual(facts.head.tests, []);
  assert.deepEqual(facts.base.unparsed, []);
  assert.deepEqual(facts.head.unparsed, []);
  assert.equal(
    facts.testChanges.some(
      (change) => change.title === "names a member with no team",
    ),
    false,
  );
  const suite = captureSuite({ cwd, ref: "feature" });
  assert.deepEqual(suite.tests, []);
  assert.deepEqual(suite.unparsed, []);
});

test("newly ignored mixed files count only their browser tests", (t) => {
  const path = "tests/teams.test.ts";
  const config = { playwrightImports: ["@playwright/test", "playwright"] };

  const cwd = twoCommits(
    t,
    {
      [path]: `import test from 'node:test';
import { chromium } from 'playwright';
import { launchBlank } from './support/browser';
test('names a member with no team', () => assert.equal(summarise('ada'), 'ada has no team'));
test('a blank page reports its user agent', async () => {
  const page = await launchBlank();
  assert.match(await page.evaluate(() => navigator.userAgent), /Chrome/);
});`,
      "tests/support/browser.ts":
        "import { chromium } from 'playwright';\nexport async function launchBlank() { return (await chromium.launch()).newPage(); }\n",
      ".behaviorproof/config.json": JSON.stringify(config),
    },
    {
      ".behaviorproof/config.json": JSON.stringify({
        ...config,
        ignore: [path],
      }),
    },
  );

  const facts = capture(cwd);
  assert.deepEqual(facts.base.newlyIgnored, [{ path, tests: 1 }]);
  assert.deepEqual(facts.base.tests, []);
  assert.deepEqual(facts.head.tests, []);
});

test("a test file that loads a configured Playwright module with a dynamic import() is read, and its plain tests stay out", (t) => {
  const path = "tests/access.test.ts";

  const config = JSON.stringify({
    playwrightImports: ["@playwright/test", "playwright"],
  });

  const source = `import assert from "node:assert/strict";
import test from "node:test";
import { summarise } from "../src/access";

test("summary names a member with no grant", () => {
  assert.deepEqual(summarise({ grants: [], members: ["ada"] }), ["ada has no grant"]);
});

test("Access page saves a grant", async () => {
  const { chromium } = await import("playwright");
  const page = await (await chromium.launch()).newPage();
  await page.goto("/access");
  await page.getByRole("button", { name: "Save" }).click();
  assert.equal(await page.getByText("Saved").count(), 1);
});

for (const role of ["owner", "editor", "viewer"] as const) {
  test(\`Access page shows the \${role} badge\`, async () => {
    const pw = await import("playwright");
    const page = await (await pw.chromium.launch()).newPage();
    await page.getByText(role).waitFor();
  });
}`;

  const screenshot =
    'export async function shot() { const { chromium } = await import("playwright"); return chromium; }';

  const base = {
    [path]: source,
    "src/access.ts": 'export const summarise = () => ["ada has no grant"];',
    "tests/quoted.test.ts": `import test from "node:test";
test("quotes an import", () => { const source = 'await import("playwright")'; });`,
    "src/screenshot.ts": screenshot,
  };

  const head = {
    [path]: source.replace('"Saved"', '"Saved grant"'),
    "src/screenshot.ts": screenshot.replace(
      "return chromium",
      "return chromium.name()",
    ),
  };

  const cwd = twoCommits(
    t,
    { ...base, ".behaviorproof/config.json": config },
    head,
  );

  const facts = capture(cwd);
  const suite = captureSuite({ cwd, ref: "feature" });
  // These scope guards pass even before dynamic imports are read.
  assert.deepEqual(facts.codeChanges, [
    { path: "src/screenshot.ts", status: "modified" },
  ]);

  const unconfigured = captureSuite({
    cwd: twoCommits(t, base, head),
    ref: "feature",
  });

  assert.deepEqual(unconfigured.tests, []);
  assert.equal("unconfiguredImports" in unconfigured, false);

  const titles = [
    "Access page saves a grant",
    "Access page shows the editor badge",
    "Access page shows the owner badge",
    "Access page shows the viewer badge",
  ];

  assert.deepEqual(
    {
      suite: suite.tests.map((test) => test.title).sort(),
      head: facts.head.tests.map((test) => test.title).sort(),
    },
    { suite: titles, head: titles },
  );
  assert.deepEqual(suite.unparsed, []);
  assert.equal(
    facts.testChanges.find((change) => change.title === titles[0])?.status,
    "modified",
  );

  // Launching alone needs the imported binding: there is no page action.
  const launches = twoCommits(
    t,
    { ".behaviorproof/config.json": config },
    {
      [path]: `import test from "node:test";
test("launches through a local alias", async () => {
  const { chromium: browser } = (await (import("playwright")));
  await browser.launch();
});
test("launches through a namespace", async () => {
  const pw = await import("playwright");
  await pw.chromium.launch();
});`,
    },
  );

  assert.deepEqual(
    captureSuite({ cwd: launches, ref: "feature" }).tests.map(
      (test) => test.title,
    ),
    ["launches through a local alias", "launches through a namespace"],
  );
});

test("a page helper outside the E2E directories is a support file, not production code", (t) => {
  const helper =
    "import { expect, type Page } from '@playwright/test';\nexport async function openSessions(page: Page) { await page.goto('/sessions'); await expect(page).toHaveURL(/sessions/); }\n";

  const cwd = twoCommits(
    t,
    {
      "e2e/join.spec.ts": `import { openSessions } from '../test-utils/session-page';\n${E2E("joins a session")}`,
      "test-utils/session-page.ts": helper,
      "test-utils/old-page.ts": helper.replace("openSessions", "openOld"),
      "test-utils/users.ts": "export const users = ['ada'];\n",
    },
    {
      "test-utils/session-page.ts": helper.replace(
        "/sessions'",
        "/sessions?all'",
      ),
      "test-utils/old-page.ts": null,
      "test-utils/users.ts": "export const users = ['ada', 'grace'];\n",
    },
  );

  const facts = capture(cwd);
  // A helper that imports no Playwright module is not told apart from
  // production code; .agents/ARCHITECTURE.md ("Production code") says so.
  assert.deepEqual(facts.codeChanges, [
    { path: "test-utils/users.ts", status: "modified" },
  ]);
  assert.deepEqual(facts.testChanges, [
    support("test-utils/old-page.ts", "deleted"),
    support("test-utils/session-page.ts", "modified"),
  ]);
});

test("an E2E directory without a configured framework has no support files", (t) => {
  const files = {
    "e2e/catalogue/Card.tsx": "export const Card = () => <div>Card</div>;\n",
    "e2e/catalogue/tailwind.config.ts": "export default { content: [] };\n",
    "e2e/catalogue/tailwind.css": "@tailwind utilities;\n",
    "e2e/catalogue/inventory.json": '["Card"]\n',
    "e2e/electron-isolated.ts": "import { _electron } from 'playwright';\n",
  };

  const cwd = twoCommits(
    t,
    files,
    Object.fromEntries(
      Object.entries(files).map(([file, source]) => [file, `${source}\n`]),
    ),
  );

  const facts = capture(cwd);
  assert.deepEqual(facts.base.tests, []);
  assert.deepEqual(facts.head.tests, []);
  assert.deepEqual(facts.testChanges, []);
  assert.deepEqual(facts.codeChanges, [
    { path: "e2e/catalogue/inventory.json", status: "modified" },
    { path: "e2e/catalogue/tailwind.css", status: "modified" },
  ]);
  const report = createBehaviourReport(facts, reviewDeterministically(facts));
  assert.equal(report.hardFailure, false);
});

test("only code beside a configured framework import is directory support", (t) => {
  const cwd = twoCommits(
    t,
    {
      ".behaviorproof/config.json": JSON.stringify({
        playwrightImports: ["custom-test"],
        ignore: ["e2e/ignored.ts"],
      }),
      "e2e/ignored.ts": "import { test } from 'custom-test';\n",
      "e2e/smoke/fixtures.ts": "import { test } from 'custom-test';\n",
      "e2e/smoke/bootstrap.cjs": "exports.ready = true;\n",
      "e2e/smoke/unused.json": "[]\n",
      "e2e/smoke/unused.css": "body { color: red; }\n",
      "e2e/smoke/catalogue/Card.tsx": "export const Card = () => <div />;\n",
      "e2e/other.ts": "export const value = 1;\n",
    },
    {
      "e2e/smoke/bootstrap.cjs": "exports.ready = false;\n",
      "e2e/smoke/unused.json": "[1]\n",
      "e2e/smoke/unused.css": "body { color: blue; }\n",
      "e2e/smoke/catalogue/Card.tsx": "export const Card = () => <span />;\n",
      "e2e/other.ts": "export const value = 2;\n",
    },
  );

  const facts = capture(cwd);
  assert.deepEqual(facts.testChanges, [
    support("e2e/smoke/bootstrap.cjs", "modified"),
  ]);
  assert.deepEqual(facts.codeChanges, [
    { path: "e2e/smoke/unused.css", status: "modified" },
    { path: "e2e/smoke/unused.json", status: "modified" },
  ]);
});

test("imports from configured fixtures keep reached E2E assets as support", (t) => {
  const cwd = twoCommits(
    t,
    {
      "e2e/fixtures.ts":
        "import { test } from '@playwright/test';\nimport './data/load';\nexport const authedTest = test.extend({});\n",
      "e2e/data/load.ts":
        "import './users.json';\nimport './style.css';\nimport './empty.css';\n",
      "e2e/data/empty.css": "",
      "e2e/data/users.json": '["ada"]\n',
      "e2e/data/style.css": "body { color: red; }\n",
    },
    {
      "e2e/data/users.json": '["ada", "grace"]\n',
      "e2e/data/style.css": "body { color: blue; }\n",
      "e2e/data/empty.css": null,
    },
  );

  const facts = capture(cwd);
  assert.deepEqual(facts.head.tests, []);
  assert.equal(facts.codeChanges, undefined);
  assert.deepEqual(facts.testChanges, [
    support("e2e/data/empty.css", "deleted"),
    support("e2e/data/style.css", "modified"),
    support("e2e/data/users.json", "modified"),
  ]);
});

test("a unit test's fixture probe does not make a file E2E support", (t) => {
  const cwd = twoCommits(
    t,
    {
      "unit/example.test.ts":
        "import { test } from '../e2e/unit-fixtures';\ntest('adds', () => {});\n",
      "e2e/unit-fixtures.ts": "export { test } from 'vitest';\n",
    },
    { "e2e/unit-fixtures.ts": "export { test, expect } from 'vitest';\n" },
  );

  assert.deepEqual(capture(cwd).testChanges, []);
});

test("an imported E2E asset stays support when the helper read cap refuses it", (t) => {
  const cwd = twoCommits(
    t,
    {
      "e2e/join.spec.ts": `import './users.json';\n${E2E("joins a session")}`,
      "e2e/users.json": '["ada"]\n',
    },
    { "e2e/users.json": '["ada", "grace"]\n' },
  );

  const facts = capped(cwd, { helperModules: 0 });
  assert.deepEqual(facts.testChanges, [support("e2e/users.json", "modified")]);
  assert.deepEqual(facts.overCaps, [
    { list: "baseHelperModules", found: 1, cap: 0 },
    { list: "headHelperModules", found: 1, cap: 0 },
  ]);
  assert.equal(
    createBehaviourReport(facts, reviewDeterministically(facts)).hardFailure,
    true,
  );
});

test("assets imported by a captured test are support, and E2E Markdown is documentation", (t) => {
  const cwd = twoCommits(
    t,
    {
      "e2e/join.spec.ts": `import './fixtures/users.json';\nimport './fixtures/data';\n${E2E("joins a session")}`,
      "e2e/fixtures/users.json": '["ada"]\n',
      "e2e/fixtures/data.ts": "export const sessionName = 'Standup';\n",
      "e2e/README.md": "# E2E\n",
    },
    {
      "e2e/fixtures/users.json": '["ada", "grace"]\n',
      "e2e/fixtures/data.ts": "export const sessionName = 'Retro';\n",
      "e2e/README.md": "# E2E tests\n",
    },
  );

  const facts = capture(cwd);
  assert.equal(facts.codeChanges, undefined);
  assert.deepEqual(facts.testChanges, [
    support("e2e/fixtures/data.ts", "modified"),
    support("e2e/fixtures/users.json", "modified"),
  ]);
});

test("the test-change reader takes unusual file names exactly, never as Git's quoted form", (t) => {
  const cwd = twoCommits(
    t,
    {
      "e2e/café.spec.ts": E2E("joins a session"),
      'e2e/say "hi".spec.ts': E2E("says hello to the room"),
      "e2e/old name.spec.ts": E2E("leaves a session"),
    },
    {
      "e2e/café.spec.ts": E2E("joins a live session"),
      'e2e/say "hi".spec.ts': E2E("says hello to the whole room"),
    },
    [["e2e/old name.spec.ts", "e2e/nouveau é.spec.ts"]],
  );

  const facts = capture(cwd);
  // The tests themselves are read, so each change names a test, never the
  // whole file as support code.
  assert.deepEqual(
    facts.testChanges.map((change) => [
      change.path,
      change.status,
      change.previousPath,
      change.title,
      change.testId?.split("::")[0],
    ]),
    [
      [
        "e2e/café.spec.ts",
        "modified",
        undefined,
        "joins a live session",
        "e2e/café.spec.ts",
      ],
      [
        "e2e/nouveau é.spec.ts",
        "renamed",
        "e2e/old name.spec.ts",
        "leaves a session",
        "e2e/nouveau é.spec.ts",
      ],
      [
        'e2e/say "hi".spec.ts',
        "modified",
        undefined,
        "says hello to the whole room",
        'e2e/say "hi".spec.ts',
      ],
    ],
  );
  assert.deepEqual(facts.head.tests.map((fact) => fact.path).sort(), [
    "e2e/café.spec.ts",
    "e2e/nouveau é.spec.ts",
    'e2e/say "hi".spec.ts',
  ]);
});

test("carries each ref's committed reach map, and none when a ref has no map", (t) => {
  const config = (reach?: Record<string, string[]>) =>
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      ...(reach ? { reach } : {}),
    });

  const cwd = twoCommits(
    t,
    { ".behaviorproof/config.json": config() },
    {
      ".behaviorproof/config.json": config({
        "src/sessions/": ["session-list"],
      }),
    },
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "feature",
    prBody: "",
  });

  assert.deepEqual(capture.head.reach, { "src/sessions/": ["session-list"] });
  assert.equal("reach" in capture.base, false);
});

// --- The read bound ---
test("capture runs as many Git commands for thirty test files as for three", async (t) => {
  const titles = Array.from(
    { length: 30 },
    (_, n) => `shows café session ${n}`,
  );

  const runs = [3, 30].map((count) => {
    const cwd = twoCommits(
      t,
      {
        "src/app.ts": "export const app = 1;\n",
        ...Object.fromEntries(
          titles
            .slice(0, count)
            .map((title, n) => [`e2e/s${n}.spec.ts`, E2E(title)]),
        ),
      },
      { "src/app.ts": "export const app = 2;\n" },
    );

    let record: ReturnType<typeof capture> | undefined;
    let suite: ReturnType<typeof captureSuite> | undefined;

    const repository = gitReads(() => {
      record = capture(cwd);
    }).ran.length;

    const inventory = gitReads(() => {
      suite = captureSuite({ cwd, ref: "feature" });
    }).ran.length;

    const expected = titles.slice(0, count).sort();

    for (const facts of [record?.base.tests, record?.head.tests, suite?.tests])
      assert.deepEqual(facts?.map((fact) => fact.title).sort(), expected);

    return { repository, inventory };
  });

  await t.annotate(JSON.stringify(runs));
  assert.deepEqual(runs[1], runs[0]);
});

// Git reads observed outside capture, including batch requests.
function shows(run: () => void): string[] {
  return gitReads(run).asked;
}

// The paths asked of Git, without their refs.
function pathsRead(run: () => void): string[] {
  return shows(run).map((shown) => shown.slice(shown.indexOf(":") + 1));
}

const ignoring = (prefix: string) =>
  JSON.stringify({ playwrightImports: ["@playwright/test"], ignore: [prefix] });

const PAGE_HELPER =
  "import { type Page } from '@playwright/test';\nexport const open = (page: Page) => page.goto('/');\n";

test("a path under an ignore prefix is never read", (t) => {
  const cwd = twoCommits(
    t,
    {
      ".behaviorproof/config.json": ignoring("vendor/"),
      "vendor/page.ts": PAGE_HELPER,
      "src/app.ts": "export const app = 1;\n",
    },
    {
      "vendor/page.ts": PAGE_HELPER.replace("'/'", "'/home'"),
      "src/app.ts": "export const app = 2;\n",
    },
  );

  let facts: ReturnType<typeof capture> | undefined;

  const read = pathsRead(() => {
    facts = capture(cwd);
  });

  // The unignored file is read, so the trace is working.
  assert.ok(read.includes("src/app.ts"), read.join("\n"));
  assert.deepEqual(
    read.filter((file) => file.startsWith("vendor/")),
    [],
  );
  assert.deepEqual(facts?.testChanges, []);
  assert.deepEqual(facts?.codeChanges, [
    { path: "src/app.ts", status: "modified" },
  ]);
});

test("a pull request past the read cap reads none of its changed source files and says how many", (t) => {
  const generated = Array.from(
    { length: 10_001 },
    (_, index) => `src/generated/file-${index}.ts`,
  );

  const cwd = twoCommits(
    t,
    { ".behaviorproof/config.json": ignoring("vendor/") },
    {
      ...Object.fromEntries(
        generated.map((file) => [file, `export const value = "${file}";\n`]),
      ),
      // Ignored paths are not counted against the cap.
      "vendor/a.ts": "export const a = 1;\n",
      "vendor/b.ts": "export const b = 1;\n",
      "docs/guide.md": "# Guide\n",
    },
  );

  let facts: ReturnType<typeof capture> | undefined;

  const read = pathsRead(() => {
    facts = capture(cwd);
  });

  assert.deepEqual(
    read.filter(
      (file) => file.startsWith("src/") || file.startsWith("vendor/"),
    ),
    [],
  );
  assert.equal(facts?.unreadSources, 10_001);
  assert.equal(facts?.codeChanges?.length, 10_001);
  assert.deepEqual(facts?.testChanges, []);
});

test("a pull request within the read cap carries no unread count", (t) => {
  const cwd = twoCommits(
    t,
    { "src/app.ts": "export const app = 1;\n" },
    { "src/app.ts": "export const app = 2;\n" },
  );

  assert.equal("unreadSources" in capture(cwd), false);
});

// --- The capture caps ---
const BASE = { "README.txt": "base\n" };

// Small caps reach each boundary cheaply. Production never passes limits; the
// two tests straight below hold that.
const capped = (cwd: string, limits: Partial<CaptureLimits>) =>
  captureRepository(
    { cwd, baseRef: "main", headRef: "feature", prBody: "" },
    { ...CAPTURE_LIMITS, ...limits },
  );

const files = (prefix: string, count: number, suffix: string) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      `${prefix}${index}${suffix}`,
      `${index}\n`,
    ]),
  );

test("the capture caps default to the artifact schema's caps", () => {
  assert.deepEqual(CAPTURE_LIMITS, {
    sourceReads: MAX_TEST_CHANGES,
    codeChanges: MAX_CODE_CHANGES,
    specChanges: MAX_SPEC_CHANGES,
    githubChanges: MAX_GITHUB_CHANGES,
    testChanges: MAX_TEST_CHANGES,
    testFiles: MAX_REF_ENTRIES,
    specFiles: MAX_REF_ENTRIES,
    helperModules: MAX_REF_ENTRIES,
    listingBytes: 256 * 1024 * 1024,
    refEntries: MAX_REF_ENTRIES,
    text: MAX_TEXT,
    items: MAX_ITEMS,
    source: MAX_SOURCE,
    prBody: MAX_PR_BODY,
    lines: MAX_LINE,
    fileBytes: 10 * 1024 * 1024,
  });
  // A test or spec listing that does not fit always holds more paths than
  // the cap, even at the 4,096-character path maximum plus its separator.
  assert.ok(CAPTURE_LIMITS.listingBytes > (MAX_REF_ENTRIES + 1) * 4_097);
  // The line cap stays reachable inside the read cap: a file of 10,000,001
  // newlines fits in one read (.agents/ARCHITECTURE.md, "What capture
  // cannot read whole").
  assert.ok(CAPTURE_LIMITS.fileBytes > MAX_LINE + 1);
});

test("no production caller passes its own capture caps", () => {
  const callers: string[] = [];

  for (const directory of ["src", "scripts", "bin"])
    for (const file of readdirSync(directory, { recursive: true })) {
      const name = path.join(directory, String(file));

      if (!/\.[cm]?[jt]s$/.test(name)) continue;

      const source = ts.createSourceFile(
        name,
        readFileSync(name, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );

      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          /(?:^|\.)capture(?:Repository|Suite)$/.test(
            node.expression.getText(source),
          )
        )
          callers.push(`${name}:${node.arguments.length}`);
        ts.forEachChild(node, visit);
      };

      visit(source);
    }

  assert.deepEqual(callers, [
    "src/cli.ts:1",
    "src/cli.ts:1",
    "src/cli.ts:1",
    "src/cli.ts:1",
    "src/cli.ts:1",
  ]);
});

test("the source-read cap: at the cap every file is read, one over and none is", (t) => {
  const at = twoCommits(t, BASE, files("src/f", 3, ".ts"));
  let atCap: ReturnType<typeof capture> | undefined;

  const readAt = pathsRead(() => {
    atCap = capped(at, { sourceReads: 3 });
  });

  assert.deepEqual(
    [...new Set(readAt.filter((file) => file.startsWith("src/")))].sort(),
    ["src/f0.ts", "src/f1.ts", "src/f2.ts"],
  );
  assert.equal(atCap && "unreadSources" in atCap, false);

  const over = twoCommits(t, BASE, files("src/f", 4, ".ts"));
  let overCap: ReturnType<typeof capture> | undefined;

  const readOver = pathsRead(() => {
    overCap = capped(over, { sourceReads: 3 });
  });

  assert.deepEqual(
    readOver.filter((file) => file.startsWith("src/")),
    [],
  );
  assert.equal(overCap?.unreadSources, 4);
  assert.equal(overCap?.codeChanges?.length, 4);
});

test("the codeChanges cap: at the cap all are listed, one over keeps the first by path and says how many", (t) => {
  const at = twoCommits(t, BASE, files("data/f", 3, ".json"));
  const atCap = capped(at, { codeChanges: 3 });
  assert.equal(atCap.codeChanges?.length, 3);
  assert.equal("overCaps" in atCap, false);

  const over = twoCommits(t, BASE, files("data/f", 4, ".json"));
  let overCap: ReturnType<typeof capture> | undefined;

  const read = pathsRead(() => {
    overCap = capped(over, { codeChanges: 3 });
  });

  // Non-source files never need a read, over the cap or not.
  assert.deepEqual(
    read.filter((file) => file.startsWith("data/")),
    [],
  );
  assert.deepEqual(overCap?.codeChanges, [
    { path: "data/f0.json", status: "added" },
    { path: "data/f1.json", status: "added" },
    { path: "data/f2.json", status: "added" },
  ]);
  assert.deepEqual(overCap?.overCaps, [
    { list: "codeChanges", found: 4, cap: 3 },
  ]);
});

test("the specChanges cap: at the cap all are listed, one over keeps the first by path and says how many", (t) => {
  const spec = (index: number) => `# Spec ${index}\n`;

  const specs = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `.behaviorproof/specs/s${index}.md`,
        spec(index),
      ]),
    );

  const atCap = capped(twoCommits(t, BASE, specs(2)), { specChanges: 2 });
  assert.equal(atCap.specChanges?.length, 2);
  assert.equal("overCaps" in atCap, false);

  const overCap = capped(twoCommits(t, BASE, specs(3)), { specChanges: 2 });
  assert.deepEqual(overCap.specChanges, [
    { path: ".behaviorproof/specs/s0.md", status: "added" },
    { path: ".behaviorproof/specs/s1.md", status: "added" },
  ]);
  assert.deepEqual(overCap.overCaps, [
    { list: "specChanges", found: 3, cap: 2 },
  ]);
});

test("the testChanges cap: at the cap all are listed, one over keeps the first and says how many", (t) => {
  const base = {
    ...BASE,
    "e2e/fixtures.ts":
      "import { test } from '@playwright/test';\nimport './data/d0.json';\nimport './data/d1.json';\nimport './data/d2.json';\n",
  };

  const atCap = capped(twoCommits(t, base, files("e2e/data/d", 2, ".json")), {
    testChanges: 2,
  });

  assert.equal(atCap.testChanges.length, 2);
  assert.equal("overCaps" in atCap, false);

  const overCap = capped(twoCommits(t, base, files("e2e/data/d", 3, ".json")), {
    testChanges: 2,
  });

  assert.deepEqual(
    overCap.testChanges.map((change) => change.path),
    ["e2e/data/d0.json", "e2e/data/d1.json"],
  );
  assert.deepEqual(overCap.overCaps, [
    { list: "testChanges", found: 3, cap: 2 },
  ]);
});

test("a diff larger than Git's read buffer no longer stops capture, and keeps the same text", (t) => {
  const big = "x".repeat(99) + "\n";

  const cwd = twoCommits(
    t,
    { "notes.txt": "start\n" },
    { "notes.txt": big.repeat(110_000) },
  );

  const full = execFileSync(
    "git",
    ["diff", "--unified=20", "main...feature", "--"],
    { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );

  assert.ok(full.length > 10 * 1024 * 1024);
  const facts = capture(cwd);
  assert.equal(
    facts.diffs[0]?.patch,
    `${full.slice(0, 200_000)}\n[diff truncated]`,
  );
});

// --- The reads across the repository ---
const specImporting = (helpers: string[], title: string) =>
  `${helpers.map((helper, index) => `import { h${index} } from '${helper}';`).join("\n")}\n${E2E(title)}`;

const helperModule = (name: string) =>
  `export async function ${name}() { return '${name}'; }\n`;

test("a module many test files import is read once at each ref, and so is every other file", (t) => {
  const specs = (version: string) =>
    Object.fromEntries(
      Array.from({ length: 5 }, (_, index) => [
        `e2e/s${index}.spec.ts`,
        specImporting(["../support/page"], `opens page ${index} ${version}`),
      ]),
    );

  const cwd = twoCommits(
    t,
    { ...specs("v1"), "support/page.ts": helperModule("open") },
    { ...specs("v2"), "support/page.ts": helperModule("openAgain") },
  );

  const read = shows(() => {
    capture(cwd);
  });

  assert.equal(
    read.filter(
      (shown) =>
        shown === `${git(cwd, "rev-parse", "main").trim()}:support/page.ts`,
    ).length,
    1,
  );
  assert.equal(
    read.filter((shown) => shown === "feature:support/page.ts").length,
    1,
  );
  const twice = read.filter((shown, index) => read.indexOf(shown) !== index);
  assert.deepEqual(twice, []);
});

test("the test-file cap at the head ref: at the cap every file is read, one over and none is", (t) => {
  const specs = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `e2e/s${index}.spec.ts`,
        E2E(`joins session ${index}`),
      ]),
    );

  // The head config hides one file, which does not count against the cap.
  const config = { ".behaviorproof/config.json": ignoring("e2e/hidden") };

  const at = twoCommits(t, BASE, {
    ...config,
    ...specs(3),
    "e2e/hidden.spec.ts": E2E("is hidden"),
  });

  let atCap: ReturnType<typeof capture> | undefined;

  const readAt = pathsRead(() => {
    atCap = capped(at, { testFiles: 3 });
  });

  assert.deepEqual(readAt.filter((file) => file.startsWith("e2e/")).sort(), [
    "e2e/s0.spec.ts",
    "e2e/s1.spec.ts",
    "e2e/s2.spec.ts",
  ]);
  assert.equal(atCap?.head.tests.length, 3);
  assert.equal(atCap && "overCaps" in atCap, false);

  const over = twoCommits(t, BASE, { ...config, ...specs(4) });
  let overCap: ReturnType<typeof capture> | undefined;

  const readOver = pathsRead(() => {
    overCap = capped(over, { testFiles: 3 });
  });

  assert.deepEqual(
    readOver.filter((file) => file.startsWith("e2e/")),
    [],
  );
  assert.deepEqual(overCap?.head.tests, []);
  assert.deepEqual(overCap?.overCaps, [
    { list: "headTestFiles", found: 4, cap: 3 },
  ]);
});

test("the test-file cap at the base ref reads none at the base and still reads the head", (t) => {
  const specs = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `e2e/s${index}.spec.ts`,
        E2E(`joins session ${index}`),
      ]),
    );

  const cwd = twoCommits(t, specs(4), { "e2e/s3.spec.ts": null });
  let facts: ReturnType<typeof capture> | undefined;

  const read = shows(() => {
    facts = capped(cwd, { testFiles: 3 });
  });

  assert.deepEqual(
    read.filter((shown) => shown.startsWith("main:e2e/")),
    [],
  );
  assert.equal(
    read.filter((shown) => shown.startsWith("feature:e2e/")).length,
    3,
  );
  assert.deepEqual(facts?.base.tests, []);
  assert.equal(facts?.head.tests.length, 3);
  assert.deepEqual(facts?.overCaps, [
    { list: "baseTestFiles", found: 4, cap: 3 },
  ]);
});

test("at the base the test-file cap counts every file capture would read, including one only the base ignores", (t) => {
  // The head's ignore decides what the base reads, so a file only the base
  // config hides is still read at the base, and must count.
  const config = (ignore: string[]) =>
    JSON.stringify({ playwrightImports: ["@playwright/test"], ignore });

  const cwd = twoCommits(
    t,
    {
      ".behaviorproof/config.json": config(["e2e/old/"]),
      "e2e/s0.spec.ts": E2E("joins session 0"),
      "e2e/s1.spec.ts": E2E("joins session 1"),
      "e2e/s2.spec.ts": E2E("joins session 2"),
      "e2e/old/s3.spec.ts": E2E("joins session 3"),
    },
    { ".behaviorproof/config.json": config([]) },
  );

  let facts: ReturnType<typeof capture> | undefined;

  const read = shows(() => {
    facts = capped(cwd, { testFiles: 3 });
  });

  assert.deepEqual(
    read.filter((shown) => shown.startsWith("main:e2e/")),
    [],
  );
  assert.deepEqual(facts?.overCaps, [
    { list: "baseTestFiles", found: 4, cap: 3 },
    { list: "headTestFiles", found: 4, cap: 3 },
  ]);
});

test("the spec-file cap: at the cap every spec is read, one over and none is", (t) => {
  const specs = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `.behaviorproof/specs/s${index}.md`,
        `# Spec ${index}\n\n## Behaviours\n\n- **s${index}** — Given a page, when it opens, then it shows.\n`,
      ]),
    );

  const at = twoCommits(t, BASE, specs(2));

  const readAt = pathsRead(() => {
    capped(at, { specFiles: 2 });
  });

  assert.deepEqual(
    readAt.filter((file) => file.startsWith(".behaviorproof/specs/")).sort(),
    [".behaviorproof/specs/s0.md", ".behaviorproof/specs/s1.md"],
  );

  const over = twoCommits(t, BASE, specs(3));
  let overCap: ReturnType<typeof capture> | undefined;

  const readOver = pathsRead(() => {
    overCap = capped(over, { specFiles: 2 });
  });

  assert.deepEqual(
    readOver.filter((file) => file.startsWith(".behaviorproof/specs/")),
    [],
  );
  assert.equal(overCap?.head.specs, undefined);
  assert.equal(overCap?.head.unreadSpecs, undefined);
  assert.deepEqual(overCap?.overCaps, [
    { list: "headSpecFiles", found: 3, cap: 2 },
  ]);
});

test("the imported-module cap: at the cap every module is read, one over and capture stops following imports", (t) => {
  const helpers = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `support/h${index}.ts`,
        helperModule(`h${index}`),
      ]),
    );

  const spec = (count: number) => ({
    "e2e/join.spec.ts": specImporting(
      Array.from({ length: count }, (_, index) => `../support/h${index}`),
      "joins a session",
    ),
  });

  const readAt = pathsRead(() => {
    capped(twoCommits(t, { ...BASE, ...helpers(2) }, spec(2)), {
      helperModules: 2,
    });
  });

  assert.deepEqual(
    readAt.filter((file) => file.startsWith("support/")).sort(),
    ["support/h0.ts", "support/h1.ts"],
  );

  let overCap: ReturnType<typeof capture> | undefined;

  const readOver = pathsRead(() => {
    overCap = capped(twoCommits(t, { ...BASE, ...helpers(3) }, spec(3)), {
      helperModules: 2,
    });
  });

  assert.deepEqual(
    readOver.filter((file) => file.startsWith("support/")).sort(),
    ["support/h0.ts", "support/h1.ts"],
  );
  assert.deepEqual(overCap?.overCaps, [
    { list: "headHelperModules", found: 3, cap: 2 },
  ]);
});

test("a changed-file listing larger than its read keeps the entries that fit and says how many files changed", (t) => {
  // Each entry is "A", a separator, the path and a separator: 15 bytes.
  const cwd = twoCommits(t, BASE, files("data/f", 10, ".json"));
  const facts = capped(cwd, { listingBytes: 60 });
  assert.deepEqual(facts.codeChanges, [
    { path: "data/f0.json", status: "added" },
    { path: "data/f1.json", status: "added" },
    { path: "data/f2.json", status: "added" },
    { path: "data/f3.json", status: "added" },
  ]);
  assert.deepEqual(facts.overCaps, [
    { list: "changedFiles", found: 10, cap: 4 },
  ]);
});

const SUITE_TEST_FILES =
  "HEAD has 20,001 test files to read, more than capture's cap of 20,000. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.";

test("the suite capture behind inventory and compare stops with a sentence past a cap", (t) => {
  const cwd = twoCommits(t, BASE, {
    "e2e/a.spec.ts": E2E("joins a session"),
    "e2e/b.spec.ts": E2E("leaves a session"),
    "e2e/c.spec.ts": E2E("mutes a session"),
  });

  assert.throws(
    () =>
      captureSuite(
        { cwd, ref: "feature" },
        { ...CAPTURE_LIMITS, testFiles: 2 },
      ),
    {
      // The sentence in .agents/ARCHITECTURE.md ("The reads across the
      // repository"), with this ref and these counts.
      message: SUITE_TEST_FILES.replace("HEAD", "feature")
        .replace("20,001", "3")
        .replace("20,000", "2"),
    },
  );
  assert.ok(
    readFileSync(".agents/ARCHITECTURE.md", "utf8").includes(
      `\`${SUITE_TEST_FILES}\``,
    ),
  );
  assert.equal(
    captureSuite({ cwd, ref: "feature" }, { ...CAPTURE_LIMITS, testFiles: 3 })
      .tests.length,
    3,
  );
});

test("the source-read sentence names the cap capture was given", (t) => {
  const facts = capped(twoCommits(t, BASE, files("src/f", 4, ".ts")), {
    sourceReads: 3,
  });

  assert.equal(facts.unreadSources, 4);
  assert.equal(facts.unreadSourcesCap, 3);
  const atDefault = capture(twoCommits(t, BASE, files("src/f", 4, ".ts")));
  assert.equal("unreadSourcesCap" in atDefault, false);
});

test("a capture of the fixture suite never says a test needs results: the Playwright adapter never sets it", () => {
  const suite = captureSuite({ cwd: process.cwd(), ref: "HEAD" });

  const fixtureTests = suite.tests.filter((fact) =>
    fact.path.startsWith("fixture/e2e/"),
  );

  assert.ok(fixtureTests.length > 0, "the fixture suite was captured");

  for (const fact of suite.tests)
    assert.equal("needsResults" in fact, false, `${fact.path}: ${fact.title}`);

  for (const file of ["src/extract.ts", "src/capture.ts"])
    assert.doesNotMatch(readFileSync(file, "utf8"), /needsResults/, file);
});

// A local fixtures module built with `test.extend`, the shape Playwright's
// docs recommend; specs reach Playwright through it.
const FIXTURES =
  "import { test as base, expect } from '@playwright/test';\nexport const test = base.extend({});\nexport { expect };\n";

const viaFixtures = (specifier: string, title: string, body: string) =>
  `import { test, expect } from '${specifier}';\ntest('${title}', async ({ page }) => { ${body} });\n`;

const PAY =
  "await page.goto('/cart'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Paid')).toBeVisible();";

test("a spec that imports Playwright through a local fixtures module the config does not list is read as a test file", (t) => {
  const facts = capture(
    twoCommits(
      t,
      {
        "fixtures.ts": FIXTURES,
        "specs/pay.spec.ts": viaFixtures(
          "../fixtures",
          "shopper pays for the cart",
          PAY,
        ),
      },
      {
        "specs/pay.spec.ts": viaFixtures(
          "../fixtures",
          "shopper pays for the cart",
          "await page.goto('/cart');",
        ),
      },
    ),
  );

  assert.deepEqual(
    facts.head.tests.map((fact) => `${fact.path} ${fact.title}`),
    ["specs/pay.spec.ts shopper pays for the cart"],
  );
  assert.deepEqual(
    facts.testChanges.map((change) => `${change.status} ${change.title}`),
    ["modified shopper pays for the cart"],
  );
  assert.equal(facts.codeChanges, undefined);
});

test("a spec that reaches the fixtures module at a depth the config does not list is a test, not a support file", (t) => {
  const facts = capture(
    twoCommits(
      t,
      {
        ".behaviorproof/config.json": JSON.stringify({
          playwrightImports: ["@playwright/test", "./fixtures", "../fixtures"],
        }),
        "e2e/fixtures.ts": FIXTURES,
      },
      {
        "e2e/checkout/flows/card.spec.ts": viaFixtures(
          "../../fixtures",
          "shopper pays by card",
          PAY,
        ),
      },
    ),
  );

  assert.deepEqual(
    facts.testChanges.map(
      (change) => `${change.status} ${change.path} ${change.title}`,
    ),
    ["added e2e/checkout/flows/card.spec.ts shopper pays by card"],
  );
});

test("a unit test that takes no test function from a Playwright module stays out of the record, and its imports fill no cap", (t) => {
  const pageTest = (title: string) =>
    `import test from 'node:test';\nimport { openPage } from './pw-helper';\ntest('${title}', () => { openPage; });\n`;

  const facts = capped(
    twoCommits(
      t,
      {
        "src/pw-helper.ts": PAGE_HELPER,
        "src/page.test.ts": pageTest("opens"),
        "src/math.ts": "export const add = (a: number, b: number) => a + b;\n",
        "src/big.ts": `export const table = ${JSON.stringify("x".repeat(512))};\n`,
        "src/data.json": "[1, 2, 3]\n",
        "src/math.test.ts":
          "import test from 'node:test';\nimport { add } from './math';\nimport { table } from './big';\nimport data from './data.json';\ntest('adds', () => { add(1, 2); });\n",
      },
      {
        "src/math.test.ts":
          "import test from 'node:test';\nimport { add } from './math';\nimport { table } from './big';\nimport data from './data.json';\ntest('adds two numbers', () => { add(1, 2); });\n",
        "src/page.test.ts": pageTest("opens the page"),
      },
    ),
    { helperModules: 0, fileBytes: 256 },
  );

  assert.deepEqual(facts.head.tests, []);
  assert.deepEqual(facts.testChanges, []);
  assert.equal(facts.codeChanges, undefined);
  assert.equal(facts.overCaps, undefined);
});

test("a fixtures module two relative hops away is not followed", (t) => {
  const facts = capture(
    twoCommits(
      t,
      {
        "fixtures.ts": FIXTURES,
        "support/setup.ts": "export { test, expect } from '../fixtures';\n",
      },
      {
        "specs/pay.spec.ts": viaFixtures(
          "../support/setup",
          "shopper pays for the cart",
          PAY,
        ),
      },
    ),
  );

  assert.deepEqual(facts.head.tests, []);
  assert.deepEqual(facts.testChanges, []);
});

test("a fixtures module two relative hops away is not followed when the config lists that relative specifier", (t) => {
  const facts = capture(
    twoCommits(
      t,
      {
        ".behaviorproof/config.json": JSON.stringify({
          playwrightImports: ["@playwright/test", "../fixtures"],
        }),
        "fixtures.ts": FIXTURES,
        "support/setup.ts": "export { test, expect } from '../fixtures';\n",
      },
      {
        "specs/pay.spec.ts": viaFixtures(
          "../support/setup",
          "shopper pays for the cart",
          PAY,
        ),
      },
    ),
  );

  assert.deepEqual(facts.head.tests, []);
  assert.deepEqual(facts.testChanges, []);
});

test("a spec read through a local fixtures module that the head newly ignores is named as newly ignored", (t) => {
  const facts = capture(
    twoCommits(
      t,
      {
        "fixtures.ts": FIXTURES,
        "specs/pay.spec.ts": viaFixtures(
          "../fixtures",
          "shopper pays for the cart",
          PAY,
        ),
      },
      { ".behaviorproof/config.json": ignoring("specs/") },
    ),
  );

  assert.deepEqual(facts.base.newlyIgnored, [
    { path: "specs/pay.spec.ts", tests: 1 },
  ]);
});

test("a file that is not a candidate test stays production code when it reaches Playwright one hop away", (t) => {
  const facts = capture(
    twoCommits(
      t,
      { "fixtures.ts": FIXTURES },
      {
        "src/runner.ts":
          "import { test } from '../fixtures';\nexport const run = () => test;\n",
      },
    ),
  );

  assert.deepEqual(facts.codeChanges, [
    { path: "src/runner.ts", status: "added" },
  ]);
});

test("a CommonJS spec that requires its test function from a local fixtures module is read as a test file", (t) => {
  const facts = capture(
    twoCommits(
      t,
      {
        "fixtures.js":
          "const { test } = require('@playwright/test');\nmodule.exports = { test: test.extend({}) };\n",
      },
      {
        "specs/pay.spec.js":
          "const { test } = require('../fixtures');\ntest('shopper pays for the cart', async ({ page }) => { await page.goto('/cart'); });\n",
      },
    ),
  );

  assert.deepEqual(
    facts.testChanges.map((change) => `${change.status} ${change.title}`),
    ["added shopper pays for the cart"],
  );
});

test("a fixtures module capture cannot read whole is named, so the spec it serves never vanishes quietly", (t) => {
  const facts = capped(
    twoCommits(t, BASE, {
      "fixtures.ts": `${FIXTURES}// ${"x".repeat(600)}\n`,
      "specs/pay.spec.ts": viaFixtures(
        "../fixtures",
        "shopper pays for the cart",
        "await page.goto('/cart');",
      ),
    }),
    { fileBytes: 400 },
  );

  const helper = facts.overCaps?.find(
    (over) => over.list === "headHelperModules",
  );

  assert.equal(helper && "field" in helper && helper.field, "bytes");
  assert.equal(helper && "path" in helper && helper.path, "fixtures.ts");
});

test("a unit test that takes its test function from a local Vitest fixtures module stays out of the record", (t) => {
  const unit = (title: string) =>
    `import { test, expect } from './my-test';\ntest('${title}', ({ todos }) => { expect(todos).toEqual([]); });\n`;

  const facts = capture(
    twoCommits(
      t,
      {
        "src/my-test.ts":
          "import { test as base } from 'vitest';\nexport const test = base.extend({ todos: async ({}, use) => use([]) });\nexport { expect } from 'vitest';\n",
        "src/todos.test.ts": unit("starts empty"),
      },
      { "src/todos.test.ts": unit("starts with no todos") },
    ),
  );

  assert.deepEqual(facts.head.tests, []);
  assert.deepEqual(facts.testChanges, []);
  assert.equal(facts.codeChanges, undefined);
  assert.equal(facts.overCaps, undefined);
});

test("a unit test whose Vitest fixtures module imports local data named like a configured relative specifier stays out of the record", (t) => {
  const unit = (title: string) =>
    `import { test, expect } from './my-test';\ntest('${title}', ({ todos }) => { expect(todos).toEqual([]); });\n`;

  const facts = capture(
    twoCommits(
      t,
      {
        ".behaviorproof/config.json": JSON.stringify({
          playwrightImports: ["@playwright/test", "./fixtures"],
        }),
        "src/fixtures.ts": "export const todos: string[] = [];\n",
        "src/my-test.ts":
          "import { test as base } from 'vitest';\nimport { todos } from './fixtures';\nexport const test = base.extend({ todos: async ({}, use) => use(todos) });\nexport { expect } from 'vitest';\n",
        "src/todo.test.ts": unit("starts empty"),
      },
      { "src/todo.test.ts": unit("starts with no todos") },
    ),
  );

  assert.deepEqual(facts.head.tests, []);
  assert.deepEqual(facts.testChanges, []);
  assert.equal(facts.codeChanges, undefined);
});

test("a helper called 35 times stays under the step cap and kept after a source-only edit", () => {
  const cwd = mkdtempSync(
    path.join(tmpdir(), "behaviorproof-repeated-helper-"),
  );

  try {
    git(cwd, "init", "-b", "main");
    git(cwd, "config", "user.name", "Test");
    git(cwd, "config", "user.email", "test@example.com");
    mkdirSync(path.join(cwd, "e2e"));

    const spec = `import { test, expect } from '@playwright/test';
import { addItem } from './helpers';
test('adds items to the cart', async ({ page }) => {
${"  await addItem(page);\n".repeat(35)}  await expect(page.getByText('In cart')).toBeVisible();
});
`;

    writeFileSync(path.join(cwd, "e2e/cart.spec.ts"), spec);
    mkdirSync(path.join(cwd, ".behaviorproof"));
    writeFileSync(
      path.join(cwd, ".behaviorproof/catalogue.json"),
      JSON.stringify([
        {
          key: "cart-items",
          feature: "Shopping",
          given: "the user is in the shop",
          when: "the user adds items to the cart",
          then: ["the items are in the cart"],
          testIds: [extractTestFacts("e2e/cart.spec.ts", spec)[0]!.id],
        },
      ]),
    );
    writeFileSync(
      path.join(cwd, "e2e/helpers.ts"),
      `export async function addItem(page) {
  await page.goto('/shop');
  await page.getByLabel('Item').fill('Book');
  await page.getByRole('button', { name: 'Add to cart' }).click();
}
`,
    );
    git(cwd, "add", ".");
    git(cwd, "commit", "-qm", "base");
    const baseRef = git(cwd, "rev-parse", "HEAD");
    writeFileSync(
      path.join(cwd, "e2e/cart.spec.ts"),
      spec.replace(
        "  await expect",
        "  await page.waitForLoadState('networkidle');\n  await expect",
      ),
    );
    git(cwd, "add", ".");
    git(cwd, "commit", "-qm", "head");

    const capture = captureRepository({
      cwd,
      baseRef,
      headRef: "HEAD",
      prBody: "## Behaviour changes\n\nNone",
    });

    assert.equal(capture.overCaps, undefined);
    assert.equal(capture.base.tests.length, 1);
    assert.equal(capture.head.tests.length, 1);
    assert.deepEqual(capture.head.tests[0]!.steps, [
      'opens "/shop"',
      'fills the "Item" field',
      'clicks the "Add to cart" button',
    ]);
    assert.deepEqual(capture.head.tests[0]!.stepCounts, [35, 35, 35]);
    assert.deepEqual(
      capture.testChanges.map((change) => change.status),
      ["modified"],
    );
    assert.equal(
      compareTestContract(capture.base.tests[0]!, capture.head.tests[0]!)
        .verdict,
      "kept",
    );

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.equal(
      report.hardFailure,
      false,
      report.hardFailureReasons.join("\n"),
    );
    assert.equal(report.changeRecords[0]?.contract?.verdict, "kept");
    assert.equal(captureSuite({ cwd, ref: "HEAD" }).tests.length, 1);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("a repeated step at the text cap stays readable without changing its phrase", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-long-repeat-"));

  try {
    git(cwd, "init", "-b", "main");
    git(cwd, "config", "user.name", "Test");
    git(cwd, "config", "user.email", "test@example.com");
    mkdirSync(path.join(cwd, "e2e"));
    const label = "x".repeat(MAX_TEXT - 'fills the "" field'.length);
    const fill = `await page.getByLabel('${label}').fill('Ada');`;
    writeFileSync(
      path.join(cwd, "e2e/name.spec.ts"),
      `import { test, expect } from '@playwright/test';
 test('saves the user name', async ({ page }) => {
 ${fill}
${fill}
 await expect(page.getByText('Saved')).toBeVisible();
 });`,
    );
    git(cwd, "add", ".");
    git(cwd, "commit", "-qm", "base");

    const capture = captureRepository({
      cwd,
      baseRef: "main",
      headRef: "HEAD",
      prBody: "",
    });

    assert.equal(capture.overCaps, undefined);
    assert.equal(capture.head.tests.length, 1);
    assert.equal(capture.head.tests[0]!.steps[0], `fills the "${label}" field`);
    assert.deepEqual(capture.head.tests[0]!.stepCounts, [2]);
    assert.equal(captureSuite({ cwd, ref: "HEAD" }).tests.length, 1);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("a suite without repeated phrases has main's byte-identical capture artifact", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-no-repeats-"));

  try {
    git(cwd, "init", "-qb", "main");
    git(cwd, "config", "user.name", "Test");
    git(cwd, "config", "user.email", "test@example.com");
    mkdirSync(path.join(cwd, "e2e"));
    writeFileSync(
      path.join(cwd, "e2e/pay.spec.ts"),
      `import { test, expect } from '@playwright/test';
test('pays by card', async ({ page }) => {
  await page.goto('/checkout');
  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page.getByText('Paid')).toBeVisible();
});
`,
    );
    git(cwd, "add", ".");
    git(cwd, "commit", "-qm", "base");

    const capture = captureRepository({
      cwd,
      baseRef: "main",
      headRef: "HEAD",
      prBody: "",
    });

    const { changedE2EFile, ...legacyCapture } = capture;

    assert.equal(changedE2EFile, false);
    // Captured with origin/main at c59cd33, before written counts existed.
    assert.equal(
      JSON.stringify(legacyCapture, null, 2) + "\n",
      readFileSync(
        new URL("./fixtures/capture-no-repeats.json", import.meta.url),
        "utf8",
      ),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("coverage reads changed head lines when Git omits diff prefixes by default", (t) => {
  const cwd = tempDir(t, "behaviorproof-lines-noprefix-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  git(cwd, "config", "diff.noprefix", "true");
  writeFileSync(path.join(cwd, "app.js"), "one\ntwo\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");
  writeFileSync(path.join(cwd, "app.js"), "one\nchanged\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");

  assert.deepEqual(changedHeadLines(cwd, "main", "HEAD")?.get("app.js"), {
    lines: [[2, 2]],
    deletionOnly: false,
  });
});

test("coverage reads added, replaced, deleted and renamed head lines from the exact three-dot refs", (t) => {
  const cwd = tempDir(t, "behaviorproof-lines-");
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");

  for (const name of [
    "replace.js",
    "delete.js",
    "rename.js",
    'a\t"b.js',
    "space name.js",
  ])
    writeFileSync(path.join(cwd, name), "one\ntwo\nthree\n");
  writeFileSync(path.join(cwd, "binary"), Buffer.from([0, 1]));
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");
  writeFileSync(path.join(cwd, "replace.js"), "one\nchanged\nthree\n");
  writeFileSync(path.join(cwd, "delete.js"), "one\nthree\n");
  git(cwd, "mv", "rename.js", "renamed.js");
  writeFileSync(path.join(cwd, "added.js"), "new\n++ b/not-a-path\n");

  for (const name of ['a\t"b.js', "space name.js"])
    writeFileSync(path.join(cwd, name), "one\nnew\nthree\n");
  writeFileSync(path.join(cwd, "binary"), Buffer.from([0, 2]));
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");
  const changed = changedHeadLines(cwd, "main", "HEAD");
  assert.ok(changed);
  assert.deepEqual(changed.get("replace.js"), {
    lines: [[2, 2]],
    deletionOnly: false,
  });
  assert.deepEqual(changed.get("delete.js"), { lines: [], deletionOnly: true });
  assert.deepEqual(changed.get("renamed.js"), {
    lines: [[1, 3]],
    deletionOnly: false,
  });
  assert.deepEqual(changed.get("added.js"), {
    lines: [[1, 2]],
    deletionOnly: false,
  });
  assert.deepEqual(changed.get('a\t"b.js')?.lines, [[2, 2]]);
  assert.deepEqual(changed.get("space name.js")?.lines, [[2, 2]]);
  assert.equal(changed.has("not-a-path"), false);
  assert.equal(changed.has("binary"), false);
  assert.equal(changedHeadLines(cwd, "missing", "HEAD"), undefined);
  writeFileSync(path.join(cwd, "large.txt"), "x".repeat(10_485_761));
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "large");
  assert.equal(changedHeadLines(cwd, "main", "HEAD"), undefined);
});

function mainMovesOn(
  t: TestContext,
  base: Record<string, string>,
  head: Record<string, string>,
  mainAfter: Record<string, string>,
): string {
  const cwd = twoCommits(t, base, head);
  git(cwd, "switch", "main");

  for (const [file, content] of Object.entries(mainAfter)) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), content);
  }

  git(cwd, "add", "-A");
  git(cwd, "commit", "-m", "main moves on");

  return cwd;
}

const headingTest = (title: string, name: string) =>
  `test('${title}', async ({ page }) => { await page.goto('/'); await expect(page.getByRole('heading', { name: '${name}' })).toBeVisible(); });`;

const homeTest = headingTest("shows the home heading", "Home");
const aboutTest = headingTest("shows the about heading", "About");

const headingSuite = (tests: string) =>
  `import { test, expect } from '@playwright/test';\n${tests}`;

test("a test main adds after the fork is not read as deleted by the pull request", (t) => {
  const cwd = mainMovesOn(
    t,
    { "e2e/a.spec.ts": headingSuite(homeTest) },
    { "e2e/b.spec.ts": headingSuite(aboutTest) },
    {
      "e2e/a.spec.ts": headingSuite(
        homeTest + headingTest("shows the login button", "Login"),
      ),
    },
  );

  const result = capture(cwd);
  assert.deepEqual(
    result.testChanges.map((c) => [c.path, c.status, c.title]),
    [["e2e/b.spec.ts", "added", "shows the about heading"]],
  );
  assert.deepEqual(
    result.base.tests.map((f) => f.title),
    ["shows the home heading"],
  );
  const report = createBehaviourReport(result, reviewDeterministically(result));

  const atFork = captureRepository({
    cwd,
    baseRef: git(cwd, "merge-base", "main", "feature").trim(),
    headRef: "feature",
    prBody: "",
  });

  const expected = createBehaviourReport(
    { ...atFork, base: { ...atFork.base, ref: "main" } },
    reviewDeterministically(atFork),
  );

  assert.doesNotMatch(
    JSON.stringify(report),
    /shows the login button|Deleted test/i,
  );
  assert.deepEqual(report, expected);
  assert.ok(
    !report.gaps.some((gap) => /shows the login button/.test(gap.description)),
  );
  assert.equal(result.base.ref, "main");
});

test("main's edit to one test after the fork is not credited to a pull request that edits another", (t) => {
  const suite = headingSuite(homeTest + aboutTest);

  const cwd = mainMovesOn(
    t,
    { "e2e/a.spec.ts": suite },
    { "e2e/a.spec.ts": suite.replace("'About'", "'About us'") },
    { "e2e/a.spec.ts": suite.replace("'Home'", "'Welcome'") },
  );

  const result = capture(cwd);
  assert.deepEqual(
    result.testChanges.map((c) => c.title),
    ["shows the about heading"],
  );
  assert.equal(result.testChanges[0]?.status, "modified");
  assert.doesNotMatch(result.diffs[0]?.patch ?? "", /Welcome/);
});

test("a base that is an ancestor of the head gives the same capture by name or by SHA", (t) => {
  const cwd = twoCommits(
    t,
    { "e2e/a.spec.ts": headingSuite(homeTest) },
    { "e2e/a.spec.ts": headingSuite(homeTest.replace("'Home'", "'Welcome'")) },
  );

  const byName = capture(cwd);

  const bySha = captureRepository({
    cwd,
    baseRef: git(cwd, "rev-parse", "main").trim(),
    headRef: "feature",
    prBody: "",
  });

  assert.deepEqual({ ...bySha, base: { ...bySha.base, ref: "main" } }, byName);
  assert.equal(byName.base.ref, "main");
});

test("refs that share no commit stop capture with a sentence that says so", (t) => {
  const cwd = twoCommits(t, { a: "base" }, { a: "head" });
  git(cwd, "switch", "--orphan", "other");
  git(cwd, "commit", "--allow-empty", "-m", "unrelated");
  assert.throws(
    () =>
      captureRepository({ cwd, baseRef: "main", headRef: "other", prBody: "" }),
    {
      message:
        "The base ref main and the head ref other share no commit, so capture cannot tell what the pull request changed.",
    },
  );
});

test("a shallow clone without the merge base says to fetch the full history", (t) => {
  const cwd = mainMovesOn(t, { a: "base" }, { a: "feature" }, { a: "main" });
  const shallow = path.join(tempDir(t, "behaviorproof-shallow-"), "clone");
  git(
    cwd,
    "clone",
    "-q",
    "--depth=1",
    "--no-single-branch",
    `file://${cwd}`,
    shallow,
  );
  assert.throws(
    () =>
      captureRepository({
        cwd: shallow,
        baseRef: "origin/main",
        headRef: "origin/feature",
        prBody: "",
      }),
    /shallow clone\. Fetch the full history, for example with fetch-depth: 0/,
  );
});

for (const focus of ["test.only", "test.describe.only"])
  test(`capture leaves out tests across files with ${focus}`, (t) => {
    const cwd = tempDir(t, "focus-");
    git(cwd, "init", "-q");
    mkdirSync(path.join(cwd, "e2e"));
    writeFileSync(
      path.join(cwd, "e2e/a.spec.ts"),
      `import { test } from "@playwright/test";
 ${
   focus === "test.only"
     ? `test.only("focused", async () => {});`
     : `test.describe.only("focus", () => {
   test("focused", async () => {});
   test("nested", async () => {});
 });`
 }
 test("sibling", async () => {});`,
    );
    writeFileSync(
      path.join(cwd, "e2e/b.spec.ts"),
      `import { test } from "@playwright/test";
 test("other", async () => {});`,
    );
    git(cwd, "add", ".");
    git(
      cwd,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "fixture",
    );
    const facts = captureSuite({ cwd, ref: "HEAD" }).tests;
    assert.equal(facts.length, focus === "test.only" ? 3 : 4);
    assert.equal(facts.find((f) => f.title === "focused")?.skipped, undefined);

    if (focus === "test.describe.only")
      assert.equal(facts.find((f) => f.title === "nested")?.skipped, undefined);

    for (const title of ["sibling", "other"])
      assert.match(
        facts.find((f) => f.title === title)?.skipped ?? "",
        /^left out by test\.(?:describe\.)?only at e2e\/a.spec.ts:2/,
      );
  });

test("Playwright focus keeps native and script tests running and removes accepted proof", (t) => {
  const source = `import { test, expect } from '@playwright/test';
test('shows greeting', async ({page}) => { await page.goto('/'); await expect(page.getByText('Hello')).toBeVisible(); });`;

  const cwd = twoCommits(
    t,
    {
      ".behaviorproof/config.json": JSON.stringify({
        unittest: true,
        scripts: ["scripts/*.test.ts"],
      }),
      ".behaviorproof/catalogue.json": JSON.stringify([
        {
          key: "greeting",
          feature: "Greeting",
          given: "the user opens the page",
          when: "the greeting loads",
          then: ["Hello is visible"],
          testIds: [extractTestFacts("e2e/b.spec.ts", source)[0]!.id],
        },
      ]),
      "e2e/b.spec.ts": source,
      "tests/e2e/test_native.py": `import unittest
class Greeting(unittest.TestCase):
    def test_greeting(self):
        self.assertEqual(1, 1)
`,
      "scripts/focus.test.ts": `import test from 'node:test'; import assert from 'node:assert/strict';
test.only('script', () => { assert.equal(1, 1); });`,
    },
    { "e2e/a.spec.ts": source.replace("test('", "test.only('") },
  );

  const facts = capture(cwd);

  const before = facts.base.tests.find(
    (fact) => fact.path === "e2e/b.spec.ts",
  )!;

  const after = facts.head.tests.find((fact) => fact.path === "e2e/b.spec.ts")!;

  assert.equal(before.skipped, undefined);
  assert.equal(before.sourceHash, after.sourceHash);

  assert.match(after.skipped ?? "", /^left out by test.only/);

  for (const file of ["tests/e2e/test_native.py", "scripts/focus.test.ts"]) {
    const fact = facts.head.tests.find((fact) => fact.path === file);

    assert.ok(fact, file);
    assert.equal(fact.skipped, undefined);
  }

  const report = createBehaviourReport(facts, reviewDeterministically(facts));

  assert.equal(report.hardFailure, true);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /proved only by a test that does not run/,
  );
});

test("a suite read with a given config ignores the committed one", (t) => {
  const cwd = tempDir(t, "bp-config-override-");
  git(cwd, "init", "-q");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  mkdirSync(path.join(cwd, ".behaviorproof"));
  writeFileSync(path.join(cwd, ".behaviorproof/config.json"), "invalid");
  writeFileSync(
    path.join(cwd, "a.spec.ts"),
    'import { test } from "@playwright/test"; test("visible", () => {});',
  );
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", "suite");
  assert.throws(() => captureSuite({ cwd, ref: "HEAD" }));
  assert.equal(
    captureSuite({ cwd, ref: "HEAD", config: parseConfig({}) }).tests.length,
    1,
  );
});

// #605: a test file the pull request renamed, whose one test's title became
// dynamic, leaves its base test unmatched under the old path and its unread
// entry under the new one. The rename joins them.
for (const [name, renamed] of [
  ["renamed", true],
  ["deleted, with the unread title in a new file", false],
] as const)
  test(`an accepted test whose file was ${name} and whose title became dynamic`, (t) => {
    const literal = `import { test, expect } from "@playwright/test";
test("shows the account balance", async ({ page }) => {
  await page.goto("/account");
  await page.getByRole("button", { name: "Show balance" }).click();
  await expect(page.getByText("Balance")).toBeVisible();
});
`;

    const dynamic = literal.replace(
      'test("shows the account balance"',
      'const name = "shows the account balance";\ntest(name',
    );

    const [fact] = extractTestFacts("e2e/account.spec.ts", literal);

    const catalogue = JSON.stringify([
      {
        key: "account balance",
        feature: "Account",
        given: "the customer has an account",
        when: "the customer opens the balance",
        then: ["the balance appears"],
        testIds: [fact!.id],
      },
    ]);

    const cwd = twoCommits(
      t,
      {
        "e2e/account.spec.ts": literal,
        ".behaviorproof/catalogue.json": catalogue,
      },
      renamed
        ? { "e2e/balance.spec.ts": dynamic }
        : {
            "e2e/account.spec.ts": null,
            "e2e/orders.spec.ts": `import { test } from "@playwright/test";
test(process.env.ORDERS_TITLE ?? "lists orders", async ({ page }) => {
  await page.goto("/orders");
});
`,
          },
      renamed ? [["e2e/account.spec.ts", "e2e/balance.spec.ts"]] : [],
    );

    const capture = captureRepository({
      cwd,
      baseRef: "main",
      headRef: "feature",
      prBody: "## Behaviour changes\n\nNone",
    });

    const markdown = renderReport(
      createBehaviourReport(capture, reviewDeterministically(capture)),
    );

    if (renamed) {
      assert.match(
        markdown,
        /references E2E test ID\(s\) in test files BehaviorProof could not read/,
      );
      assert.doesNotMatch(
        markdown,
        /no longer exist|no longer pinned|Deleted test|No E2E tests or test helpers changed/,
      );
      assert.match(
        markdown,
        /^- \*\*Change counts:\*\* \*\*1 test file unread · head tests not all read\*\*$/m,
      );
    } else {
      assert.equal(capture.head.unparsed?.[0]?.path, "e2e/orders.spec.ts");
      assert.match(
        markdown,
        /references E2E test ID\(s\) that no longer exist/,
      );
    }
  });

// #605: a second test in the same changed Playwright file gets a dynamic
// title. Capture marks its unread entry changed, as the base copy of the file
// had no such entry, so a declaration a readable test checks only in part is
// not called partial: the unread test may check the rest.
for (const unread of [true, false])
  test(`a declaration a readable test checks in part, ${unread ? "beside" : "without"} a test in the same changed file whose title became dynamic`, (t) => {
    const title =
      "an archived session returns to the session list when its owner restores it";

    const lists = `test("lists sessions", async ({ page }) => {
  await page.goto("/sessions");
  await expect(page.getByText("Sessions")).toBeVisible();
});
`;

    const cwd = twoCommits(
      t,
      {
        "e2e/archive.spec.ts": `import { test, expect } from "@playwright/test";
${lists}`,
      },
      {
        "e2e/archive.spec.ts": `import { test, expect } from "@playwright/test";
${lists}
test(${JSON.stringify(title)}, async ({ page }) => {
  await expect(page.getByText("Session list")).toBeVisible();
});
${
  unread
    ? `
test(process.env.RESTORE_TITLE ?? "restores a session", async ({ page }) => {
  await page.goto("/archive");
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText("Session list")).toBeVisible();
});
`
    : ""
}`,
      },
    );

    const capture = captureRepository({
      cwd,
      baseRef: "main",
      headRef: "feature",
      prBody: `## Behaviour changes\n\n- Given an archived session exists, when its owner restores it, then it returns to the session list. Proof: \`e2e/archive.spec.ts\` "${title}"`,
    });

    const markdown = renderReport(
      createBehaviourReport(capture, reviewDeterministically(capture)),
    );

    const declared =
      "Declared behaviour “Given an archived session exists, when its owner restores it, then it returns to the session list.”";

    if (unread) {
      assert.deepEqual(
        capture.head.unparsed?.map(({ path, changed, inSuite }) => ({
          path,
          changed,
          inSuite,
        })),
        [{ path: "e2e/archive.spec.ts", changed: true, inSuite: true }],
      );
      assert.ok(
        markdown.includes(
          `${declared} is partly checked by “${title}”, and BehaviorProof could not read another changed test, which may check the rest.`,
        ),
        markdown,
      );
      assert.doesNotMatch(
        markdown,
        /only partial E2E proof|lacks complete E2E evidence/,
      );
    } else {
      assert.deepEqual(capture.head.unparsed ?? [], []);
      assert.ok(
        markdown.includes(`${declared} has only partial E2E proof.`),
        markdown,
      );
    }
  });

// #605: entries are matched one by one, never by a count per reason. One
// test's title becomes readable while another's becomes dynamic, beside a
// dynamic title the pull request leaves alone: only the test whose title
// became dynamic is a changed test capture could not read.
test("only the test whose title became dynamic is marked changed, when another title becomes readable", (t) => {
  const spec = (
    titles: Record<"standing" | "fixed" | "hidden", string>,
  ) => `import { test, expect } from "@playwright/test";
test(${titles.standing}, async ({ page }) => {
  await page.goto("/standing");
  await expect(page.getByText("Standing")).toBeVisible();
});

test(${titles.fixed}, async ({ page }) => {
  await page.goto("/fixed");
  await expect(page.getByText("Fixed")).toBeVisible();
});

test(${titles.hidden}, async ({ page }) => {
  await page.goto("/hidden");
  await expect(page.getByText("Hidden")).toBeVisible();
});
`;

  const head = spec({
    standing: 'process.env.STANDING ?? "standing"',
    fixed: '"fixed"',
    hidden: 'process.env.HIDDEN ?? "hidden"',
  });

  const cwd = twoCommits(
    t,
    {
      "e2e/titles.spec.ts": spec({
        standing: 'process.env.STANDING ?? "standing"',
        fixed: 'process.env.FIXED ?? "fixed"',
        hidden: '"hidden"',
      }),
    },
    { "e2e/titles.spec.ts": head },
  );

  const capture = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "feature",
    prBody: "## Behaviour changes\n\nNone",
  });

  const lineOf = (text: string) =>
    head.split("\n").findIndex((line) => line.includes(text)) + 1;

  assert.deepEqual(
    capture.head.unparsed?.map(({ line, changed }) => ({ line, changed })),
    [
      { line: lineOf("process.env.STANDING"), changed: undefined },
      { line: lineOf("process.env.HIDDEN"), changed: true },
    ],
  );
});
