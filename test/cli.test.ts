import {
  coverageFixture,
  renderCoverageFixture,
  COVERAGE_NAMES,
} from "./coverage-states.js";
import { cli as coverageCli, removeRunnerTemps } from "./action-harness.js";
import { zip as coverageZip } from "./hostile-zip.js";
import { COVERAGE_LOOKUP_REASONS } from "../src/coverage.js";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  readdirSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, test } from "vitest";

import { parseCaptureArtifact } from "../src/artifact.js";
import { overCapReason, refusalReason } from "../src/caps.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { paginateReport } from "../src/github-report.js";
import type { CaptureArtifact } from "../src/types.js";
import { tempDir } from "./temp-dir.js";

afterAll(removeRunnerTemps);

test("report command writes an advisory report without failing", (t) => {
  const cwd = tempDir(t, "behaviorproof-cli-");
  const captureFile = path.join(cwd, "capture.json");
  const outDir = path.join(cwd, "report");

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [{ path: "tests/join.spec.ts", status: "modified" }],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  writeFileSync(captureFile, JSON.stringify(capture));

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "report",
      "--capture",
      captureFile,
      "--out",
      outDir,
      "--agent",
      "none",
    ],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(path.join(outDir, "report.json")), true);
  assert.equal(existsSync(path.join(outDir, "report.md")), true);
  assert.equal(existsSync(path.join(outDir, "catalogue.json")), true);
  assert.equal(existsSync(path.join(outDir, "inventory.md")), true);
  assert.match(result.stdout, /1 changed E2E entries/);
  assert.match(
    readFileSync(path.join(outDir, "report.md"), "utf8"),
    /advisory/,
  );
});

test("report command exits review-required in explicit blocking mode", (t) => {
  const cwd = tempDir(t, "behaviorproof-cli-blocking-");
  const captureFile = path.join(cwd, "capture.json");
  const outDir = path.join(cwd, "report");

  // A declared support-file change needs sign-off, and nothing in it is a
  // hard failure, so the exit code comes from review alone.
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [
      {
        path: "tests/session-fixture.ts",
        status: "modified",
        testId: "file:tests/session-fixture.ts",
        title: "Shared Playwright support code in tests/session-fixture.ts",
      },
    ],
    prBody:
      "## Behaviour changes\n\nNone\n\n## E2E support changes\n\n- `tests/session-fixture.ts` adds shared Playwright support for session proof.",
    diffs: [],
  };

  writeFileSync(captureFile, JSON.stringify(capture));

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "report",
      "--capture",
      captureFile,
      "--out",
      outDir,
      "--agent",
      "none",
      "--enforcement=blocking",
    ],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  assert.equal(result.status, 1, result.stderr);
  assert.match(
    readFileSync(path.join(outDir, "report.md"), "utf8"),
    /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: waiting for approval$/m,
  );
});

test("inventory command grades a whole suite from one ref without a base", (t) => {
  const repo = tempDir(t, "behaviorproof-inventory-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8" });

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  mkdirSync(path.join(repo, "e2e"));
  writeFileSync(
    path.join(repo, "e2e", "join.spec.ts"),
    "import { test, expect } from '@playwright/test';\ntest('joins an available session', async ({ page }) => { await page.goto('/sessions'); await page.getByRole('button', { name: 'Join' }).click(); await expect(page.getByText('Live')).toBeVisible(); });\ntest('x', async ({ page }) => { await page.locator('#a').click(); await page.waitForTimeout(10); });\n",
  );
  mkdirSync(path.join(repo, ".behaviorproof"));
  writeFileSync(
    path.join(repo, ".behaviorproof/config.json"),
    '{"playwrightImports":["@playwright/test","playwright"]}',
  );
  writeFileSync(
    path.join(repo, "e2e/page.spec.ts"),
    `
    import test from 'node:test';
    import assert from 'node:assert/strict';
    import { chromium } from 'playwright';
    test('the home page names the product', async () => { const browser = await chromium.launch(); const page = await browser.newPage(); await page.goto('/'); assert.equal(await page.title(), 'Acme'); });
    test('the security policy blocks outbound connections', async () => { const browser = await chromium.launch(); const page = await browser.newPage(); await page.goto('/'); assert.match(await page.locator('meta').getAttribute('content') ?? '', /none/); });
    test('the access page names the credential authority', async () => { const browser = await chromium.launch(); const page = await browser.newPage(); await page.goto('/'); const text = await page.locator('body').innerText(); assert.match(text, /AUTHORITY/); });
  `,
  );
  git("add", ".");
  git("commit", "-q", "-m", "suite");
  const out = path.join(repo, "inventory.md");

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "inventory",
      `--cwd=${repo}`,
      "--ref",
      "HEAD",
      "--out",
      out,
    ],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /5 E2E tests at HEAD/);
  const markdown = readFileSync(out, "utf8");
  assert.match(markdown, /\*\*5 E2E tests across 2 files\*\*/);
  assert.match(markdown, /## Needs attention — 1/);
  assert.match(markdown, /\*\*x\*\* · `e2e\/join\.spec\.ts:3`/);
  assert.equal(markdown.match(/<summary>Show test<\/summary>/g)?.length, 5);
  assert.match(markdown, /the page title becomes "Acme"/);
  assert.match(markdown, /carries the expected attribute/);
  assert.match(markdown, /shows the expected text/);
  assert.doesNotMatch(markdown, /asserts with node:assert/);
  assert.match(
    markdown,
    /Given the user starts at "\/sessions", when the user clicks the "Join" button, then the "Live" text is visible\./,
  );
  assert.match(markdown, /\*\*joins an available session\*\* · line 2 ·/);
});

for (const configured of [false, true]) {
  describe(`suite commands ${configured ? "omit the import hint for configured Playwright tests" : "name the missing playwrightImports entry"}`, () => {
    let repo: string;
    beforeAll(() => {
      repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-suite-imports-"));

      const git = (...args: string[]) =>
        execFileSync("git", args, { cwd: repo, encoding: "utf8" });

      git("init", "-q", "-b", "main");
      git("config", "user.name", "Test");
      git("config", "user.email", "test@example.com");
      mkdirSync(path.join(repo, "tests"));

      const source = configured
        ? `import { test, expect } from "@playwright/test";
test("saving a note shows it in the list", async ({ page }) => {
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved")).toBeVisible();
});
`
        : `import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
test("saving a note shows it in the list", async () => {
  const page = await (await chromium.launch()).newPage();
  await page.getByRole("button", { name: "Save" }).click();
  assert.equal(await page.getByText("Saved").count(), 1);
});
`;

      writeFileSync(path.join(repo, "tests/notes-browser.test.ts"), source);
      writeFileSync(path.join(repo, "tests/drafts-browser.test.ts"), source);
      git("add", ".");
      git("commit", "-q", "-m", "suite");
    });
    afterAll(() => rmSync(repo, { recursive: true, force: true }));

    for (const command of ["inventory", "compare"]) {
      test(command, () => {
        const out = path.join(repo, `${command}.md`);

        const result = spawnSync(
          process.execPath,
          [
            "--import",
            "tsx",
            "src/cli.ts",
            command,
            "--cwd",
            repo,
            "--ref",
            "HEAD",
            "--out",
            out,
          ],
          { cwd: path.resolve("."), encoding: "utf8" },
        );

        assert.equal(result.status, 0, result.stderr);
        const markdown = readFileSync(out, "utf8");

        if (configured) {
          assert.doesNotMatch(markdown, /playwrightImports` does not list/);
        } else {
          assert.ok(
            markdown.includes(
              "2 test files import `playwright`, which `playwrightImports` does not list, so capture read no tests from them. Add `playwright` to `playwrightImports` in `.behaviorproof/config.json` to read them.",
            ),
            markdown,
          );
        }
      });
    }
  });
}

test("init --agents writes kit skeletons that pass agents:check in a fresh repo", (t) => {
  const repo = tempDir(t, "behaviorproof-init-agents-");
  writeFileSync(
    path.join(repo, "package.json"),
    JSON.stringify(
      { name: "consumer", version: "0.0.0", scripts: {} },
      null,
      2,
    ) + "\n",
  );

  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "init", "--agents", `--cwd=${repo}`],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /init --agents/);

  const agents = readFileSync(path.join(repo, "AGENTS.md"), "utf8");
  assert.ok(
    agents.split("\n").length <= 60,
    `AGENTS.md is ${agents.split("\n").length} lines`,
  );
  assert.match(agents, /behaviorproof-kit|canonical index|\.agents\//i);

  assert.equal(existsSync(path.join(repo, "CLAUDE.md")), true);
  assert.equal(existsSync(path.join(repo, ".agents", "NORTH_STAR.md")), true);
  assert.equal(existsSync(path.join(repo, ".agents", "CONTEXT.md")), true);
  assert.equal(existsSync(path.join(repo, ".agents", "CONVENTIONS.md")), true);
  assert.equal(existsSync(path.join(repo, ".agents", "ARCHITECTURE.md")), true);
  assert.equal(
    existsSync(path.join(repo, ".agents", "DEFINITION_OF_DONE.md")),
    true,
  );
  assert.equal(existsSync(path.join(repo, ".agents", "domain.md")), true);
  assert.equal(
    existsSync(path.join(repo, ".agents", "issue-tracker.md")),
    true,
  );
  assert.equal(
    existsSync(path.join(repo, ".agents", "examples", "README.md")),
    true,
  );
  assert.equal(
    existsSync(path.join(repo, ".agents", "adr", "README.md")),
    true,
  );

  const adrTemplate = readFileSync(
    path.join(repo, ".agents", "adr", "README.md"),
    "utf8",
  );

  assert.match(
    adrTemplate,
    /---\nstatus: accepted\ndate: YYYY-MM-DD\n---\n<!-- behaviorproof-local -->\n\n# Title\n\n## Context\n[\s\S]*## Decision\n[\s\S]*## Consequences\n/,
  );
  assert.match(adrTemplate, /status: superseded/);
  assert.match(adrTemplate, /superseded-by: NNNN/);
  assert.equal(
    existsSync(path.join(repo, "scripts", "check-agents.mjs")),
    true,
  );

  // SAFETY: init-agents just wrote this package with its agents:check script.
  const pkg = JSON.parse(
    readFileSync(path.join(repo, "package.json"), "utf8"),
  ) as {
    scripts: Record<string, string>;
  };

  assert.equal(pkg.scripts["agents:check"], "node scripts/check-agents.mjs");

  const check = spawnSync(
    process.execPath,
    [path.join(repo, "scripts", "check-agents.mjs")],
    { cwd: repo, encoding: "utf8" },
  );

  assert.equal(check.status, 0, check.stderr || check.stdout);
});

test("init --agents checks pnpm script names in the Definition of Done", (t) => {
  const repo = tempDir(t, "behaviorproof-init-agents-pnpm-");

  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "init", "--agents", "--cwd", repo],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr || result.stdout);

  const dod = path.join(repo, ".agents", "DEFINITION_OF_DONE.md");
  const checker = path.join(repo, "scripts", "check-agents.mjs");
  writeFileSync(dod, "- `pnpm run gone:check` passes.\n");

  const missing = spawnSync(process.execPath, [checker], {
    cwd: repo,
    encoding: "utf8",
  });

  assert.equal(missing.status, 1, missing.stderr || missing.stdout);
  assert.match(
    missing.stdout + missing.stderr,
    /names pnpm run gone:check, which is not a script/,
  );

  writeFileSync(dod, "- `pnpm run agents:check` passes.\n");

  const existing = spawnSync(process.execPath, [checker], {
    cwd: repo,
    encoding: "utf8",
  });

  assert.equal(existing.status, 0, existing.stderr || existing.stdout);
});

test("init --agents edits existing AGENTS.md only and never writes CLAUDE.md", (t) => {
  const repo = tempDir(t, "behaviorproof-init-agents-only-");
  writeFileSync(
    path.join(repo, "package.json"),
    JSON.stringify(
      { name: "consumer", version: "0.0.0", scripts: {} },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(
    path.join(repo, "AGENTS.md"),
    "# Existing agents index\n\nKeep this file.\n",
  );

  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "init", "--agents", "--cwd", repo],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(existsSync(path.join(repo, "CLAUDE.md")), false);
  assert.match(
    readFileSync(path.join(repo, "AGENTS.md"), "utf8"),
    /Existing agents index/,
  );
  assert.equal(existsSync(path.join(repo, ".agents", "NORTH_STAR.md")), true);
  assert.equal(
    existsSync(path.join(repo, "scripts", "check-agents.mjs")),
    true,
  );
});

test("init --agents edits existing CLAUDE.md only and never writes AGENTS.md", (t) => {
  const repo = tempDir(t, "behaviorproof-init-claude-only-");
  writeFileSync(
    path.join(repo, "package.json"),
    JSON.stringify(
      { name: "consumer", version: "0.0.0", scripts: {} },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(
    path.join(repo, "CLAUDE.md"),
    "# Existing Claude adapter\n\nKeep this file.\n",
  );

  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "init", "--agents", "--cwd", repo],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(existsSync(path.join(repo, "AGENTS.md")), false);
  assert.match(
    readFileSync(path.join(repo, "CLAUDE.md"), "utf8"),
    /Existing Claude adapter/,
  );
  assert.equal(existsSync(path.join(repo, ".agents", "domain.md")), true);
});

test("a capture past the codeChanges cap still gets a record, which fails closed with the cap's sentence", (t) => {
  const cwd = tempDir(t, "behaviorproof-cli-overcap-");
  const captureFile = path.join(cwd, "capture.json");
  const outDir = path.join(cwd, "report");

  // What capture writes for 100,001 changed production files: the list cut
  // to the schema's cap, and the cut named.
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [],
    prBody: "",
    diffs: [],
    codeChanges: Array.from({ length: 100_000 }, (_, index) => ({
      path: `data/f${index}.json`,
      status: "added" as const,
    })),
    overCaps: [{ list: "codeChanges", found: 100_001, cap: 100_000 }],
  };

  writeFileSync(captureFile, JSON.stringify(capture));

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "report",
      "--capture",
      captureFile,
      "--out",
      outDir,
      "--agent",
      "none",
      "--enforcement",
      "blocking",
    ],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  // 2 is "no trustworthy report", which posts nothing; 1 is a record that
  // cannot be approved.
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    readFileSync(path.join(outDir, "report.md"), "utf8"),
    /> - This pull request changes 100,001 production code files, more than the record's cap of 100,000/,
  );

  const report = JSON.parse(
    readFileSync(path.join(outDir, "report.json"), "utf8"),
  );

  assert.equal(report.hardFailure, true);
});

test("a capture that read none of the head's tests still gets a record, which fails closed with the cap's sentence", (t) => {
  const cwd = tempDir(t, "behaviorproof-cli-headcap-");
  const captureFile = path.join(cwd, "capture.json");
  const outDir = path.join(cwd, "report");

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [],
    prBody: "",
    diffs: [],
    overCaps: [{ list: "headTestFiles", found: 20_001, cap: 20_000 }],
  };

  writeFileSync(captureFile, JSON.stringify(capture));

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "report",
      "--capture",
      captureFile,
      "--out",
      outDir,
      "--agent",
      "none",
      "--enforcement",
      "blocking",
    ],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  assert.equal(result.status, 1, result.stderr);
  assert.match(
    readFileSync(path.join(outDir, "report.md"), "utf8"),
    /> - The head ref has 20,001 test files to read, more than capture's cap of 20,000/,
  );
});

test("an empty describe title at base and an empty test title at head still get a record that lists both as unread", (t) => {
  const cwd = tempDir(t, "behaviorproof-cli-empty-title-");
  const repoDir = path.join(cwd, "repo");
  const spec = path.join(repoDir, "e2e", "checkout.spec.ts");
  mkdirSync(path.dirname(spec), { recursive: true });

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repoDir, encoding: "utf8" });

  const body = `async ({ page }) => { await page.goto("/checkout"); await expect(page.getByText("Paid")).toBeVisible(); }`;
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");

  writeFileSync(
    spec,
    `import { test, expect } from "@playwright/test";\ntest.describe("", () => {\n  test("a guest pays for an order", ${body});\n});\n`,
  );

  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("switch", "-q", "-c", "feature");
  writeFileSync(spec, `${readFileSync(spec, "utf8")}test("", ${body});\n`);
  git("add", "-A");
  git("commit", "-q", "-m", "head");

  const captureFile = path.join(cwd, "capture.json");
  const outDir = path.join(cwd, "report");

  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
      cwd: path.resolve("."),
      encoding: "utf8",
    });

  const captured = run(
    "capture",
    "--cwd",
    repoDir,
    "--base",
    "main",
    "--head",
    "feature",
    "--out",
    captureFile,
  );

  assert.equal(captured.status, 0, captured.stderr);

  // 2 is "no trustworthy report", which posts nothing.
  const reported = run(
    "report",
    "--capture",
    captureFile,
    "--out",
    outDir,
    "--agent",
    "none",
  );

  assert.equal(reported.status, 0, reported.stderr);

  const report = JSON.parse(
    readFileSync(path.join(outDir, "report.json"), "utf8"),
  );

  assert.deepEqual(report.unparsed, [
    {
      path: "e2e/checkout.spec.ts",
      line: 2,
      reason: "describe has no title, so its tests are read without it",
    },
    {
      path: "e2e/checkout.spec.ts",
      line: 5,
      reason: "test has no title, so it has no test ID",
      // The PR added it, so it is marked changed (#641).
      changed: true,
      inSuite: true,
    },
  ]);

  assert.match(
    readFileSync(path.join(outDir, "report.md"), "utf8"),
    /\*\*Behaviour change is not established: BehaviorProof could not read all the evidence\.\*\*/,
  );
});

// Git's 10 MiB read used to drop a larger test file without a word.
// At the default read cap, through the CLI exactly as the action runs it.
test("a test file past the 10 MiB read gets a record that fails closed and names it, instead of vanishing", (t) => {
  const cwd = tempDir(t, "behaviorproof-cli-bigfile-");
  const repoDir = path.join(cwd, "repo");
  mkdirSync(path.join(repoDir, "e2e"), { recursive: true });

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repoDir, encoding: "utf8" });

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(path.join(repoDir, "README.txt"), "base\n");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("switch", "-q", "-c", "feature");
  const opening = `import { test, expect } from "@playwright/test";\ntest("a guest joins the live session", async ({ page }) => { await page.goto("/"); await expect(page.getByRole("heading")).toHaveText("Live"); });\n`;
  const huge = `${opening}//${"p".repeat(11_000_000 - opening.length - 3)}\n`;
  writeFileSync(path.join(repoDir, "e2e", "huge.spec.ts"), huge);
  git("add", "-A");
  git("commit", "-q", "-m", "head");

  const captureFile = path.join(cwd, "capture.json");
  const outDir = path.join(cwd, "report");

  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
      cwd: path.resolve("."),
      encoding: "utf8",
    });

  const captured = run(
    "capture",
    "--cwd",
    repoDir,
    "--base",
    "main",
    "--head",
    "feature",
    "--out",
    captureFile,
  );

  assert.equal(captured.status, 0, captured.stderr);

  const artifact = parseCaptureArtifact(
    JSON.parse(readFileSync(captureFile, "utf8")),
  );

  assert.deepEqual(artifact.overCaps, [
    {
      list: "headTestFiles",
      field: "bytes",
      found: 11_000_000,
      cap: 10_485_760,
      dropped: 1,
      path: "e2e/huge.spec.ts",
    },
  ]);

  const reported = run(
    "report",
    "--capture",
    captureFile,
    "--out",
    outDir,
    "--agent",
    "none",
    "--enforcement",
    "blocking",
  );

  assert.equal(reported.status, 1, reported.stderr);
  assert.ok(
    readFileSync(path.join(outDir, "report.md"), "utf8").includes(
      "> - 1 test file at the head ref is larger than capture's read of 10,485,760 bytes (e2e/huge.spec.ts has 11,000,000 bytes), so capture did not read it and this record cannot show its tests.\n",
    ),
  );
});

// Every field capture bounds, past its default cap at once, through the CLI
// exactly as the action runs it (.agents/ARCHITECTURE.md, "The capture caps"
// and "What capture can only count after reading"). The listing and
// changed-path caps have their own full-size runs.
test("every bounded field past its cap still gives an artifact the report reads, and a record that posts and fails closed", (t) => {
  const cwd = tempDir(t, "behaviorproof-cli-everycap-");
  const repoDir = path.join(cwd, "repo");
  mkdirSync(repoDir);

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repoDir, encoding: "utf8" }).trim();

  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(repoDir, file)), { recursive: true });
    writeFileSync(path.join(repoDir, file), content);
  };

  const addUnwritable = (file: string, content: string) => {
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: repoDir,
      input: content,
      encoding: "utf8",
    }).trim();

    git("update-index", "--add", "--cacheinfo", `100644,${blob},${file}`);
  };

  const IMPORT = 'import { test, expect } from "@playwright/test";\n';

  const e2e = (title: string, body = 'await page.goto("/");') =>
    `test(${JSON.stringify(title)}, async ({ page }) => { ${body} });\n`;

  const many = (url: string) =>
    IMPORT +
    Array.from({ length: 20_001 }, (_, index) =>
      e2e(`case ${index}`, `await page.goto("${url}");`),
    ).join("");

  const entry = (key: string) => ({
    key,
    feature: "Joining",
    given: "a session",
    when: "the user joins",
    then: ["the session is live"],
    testIds: [],
  });

  const behaviour = (key: string, given = "a session", then = "it is live") =>
    `- \`${key}\`: Given ${given}, when the user joins, then ${then}`;

  const long = (character: string) =>
    Array.from({ length: 20 }, () => character.repeat(250)).join("/");

  git("init", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  write(".behaviorproof/config.json", "not json");
  write(".behaviorproof/catalogue.json", JSON.stringify([entry("")]));
  write("e2e/many.spec.ts", many("/a"));
  write(
    "e2e/dynamic.spec.ts",
    IMPORT +
      "const name = process.env.NAME;\n" +
      Array.from(
        { length: 20_001 },
        (_, index) =>
          `test(\`\${name} ${index}\`, async ({ page }) => { await page.goto("/"); });\n`,
      ).join(""),
  );
  git("add", "-A");
  git("commit", "-m", "base");
  git("switch", "-c", "feature");
  write(
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      reach: Object.fromEntries(
        Array.from({ length: 1_001 }, (_, index) => [`src/${index}/`, ["k"]]),
      ),
    }),
  );
  write(
    ".behaviorproof/catalogue.json",
    JSON.stringify(
      Array.from({ length: 20_001 }, (_, index) => entry(`k${index}`)),
    ),
  );
  write("e2e/many.spec.ts", many("/b"));
  let nested = e2e("deep inside");

  for (let depth = 0; depth < 101; depth += 1)
    nested = `test.describe("level ${depth}", () => { ${nested} });\n`;
  write(
    "e2e/fields.spec.ts",
    IMPORT +
      `test.describe(${JSON.stringify("s".repeat(5_000))}, () => { ${e2e("t".repeat(5_000))} });\n` +
      e2e(
        "a long step",
        `await test.step(${JSON.stringify("x".repeat(5_000))}, async () => {});`,
      ) +
      e2e(
        "many matchers",
        Array.from(
          { length: 101 },
          (_, index) => `expect(page).custom${index}();`,
        ).join(" "),
      ) +
      e2e("a wide source", `// ${"w".repeat(30_000)}\n await page.goto("/");`) +
      nested,
  );
  write("e2e/huge.spec.ts", "\n".repeat(10_000_000) + IMPORT + e2e("far down"));
  write(
    ".behaviorproof/specs/a.md",
    [
      "# Joining",
      "",
      "## Behaviours",
      "",
      ...Array.from({ length: 20_001 }, (_, index) => behaviour(`k${index}`)),
      behaviour("long", "g".repeat(5_000)),
      behaviour(
        "thens",
        "a session",
        Array.from({ length: 101 }, (_, index) => `outcome ${index}`).join(
          " and ",
        ),
      ),
      ...Array.from(
        { length: 20_001 },
        (_, index) => `- not an entry ${index}`,
      ),
      `- not an entry ${"u".repeat(5_000)}`,
      "",
    ].join("\n"),
  );
  write(".behaviorproof/specs/huge.md", "\n".repeat(10_000_001));
  git("add", "-A");
  addUnwritable(`e2e/${long("p")}.spec.ts`, IMPORT + e2e("hidden by its path"));
  addUnwritable(`.behaviorproof/specs/${long("q")}.md`, "# Long\n");
  git("commit", "-m", "head");

  const bodyFile = path.join(cwd, "body.md");
  writeFileSync(bodyFile, "b".repeat(100_001));
  const captureFile = path.join(cwd, "capture.json");

  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
      cwd: path.resolve("."),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });

  const captured = run(
    "capture",
    "--cwd",
    repoDir,
    "--base",
    "main",
    "--head",
    "feature",
    "--pr-body-file",
    bodyFile,
    "--out",
    captureFile,
  );

  assert.equal(captured.status, 0, captured.stderr);

  const artifact = parseCaptureArtifact(
    JSON.parse(readFileSync(captureFile, "utf8")),
  );

  assert.deepEqual(
    artifact.overCaps?.map((entry) =>
      "field" in entry ? `${entry.list}.${entry.field}` : entry.list,
    ),
    [
      "changedFiles.path",
      "headTestFiles.path",
      "headTestFiles.lines",
      "headSpecFiles.path",
      "headSpecFiles.lines",
      "baseTests",
      "headTests.text",
      "headTests.items",
      "headTests",
      "baseUnparsed",
      "headUnparsed",
      "headCatalogue",
      "headSpecs.text",
      "headSpecs.items",
      "headSpecs",
      "headUnreadSpecs",
      "prBody",
      "testChanges",
    ],
  );
  assert.deepEqual(
    artifact.refused?.map(({ ref, file }) => `${ref}.${file}`),
    ["base.config", "base.catalogue", "head.reach"],
  );

  const fields = artifact.head.tests.filter(
    (fact) => fact.path === "e2e/fields.spec.ts",
  );

  assert.ok(fields.some((fact) => fact.title.length === 4_096));
  assert.ok(fields.some((fact) => fact.suite[0]?.length === 4_096));
  assert.ok(
    fields.some((fact) =>
      /\n\/\/ … [\d,]+ more characters$/.test(fact.source ?? ""),
    ),
  );

  const outDir = path.join(cwd, "report");

  const reported = run(
    "report",
    "--capture",
    captureFile,
    "--out",
    outDir,
    "--agent",
    "none",
    "--enforcement",
    "blocking",
  );

  assert.equal(reported.status, 1, reported.stderr);

  // Every cap and refusal is a named hard failure, and they lead the list,
  // so the caution's first lines say why the record is incomplete.
  const capReasons = [
    ...(artifact.overCaps ?? []).map(overCapReason),
    ...(artifact.refused ?? []).map(refusalReason),
  ];

  // SAFETY: The report command just serialised BehaviourReport.hardFailureReasons.
  const { hardFailureReasons } = JSON.parse(
    readFileSync(path.join(outDir, "report.json"), "utf8"),
  ) as { hardFailureReasons: string[] };

  assert.deepEqual(hardFailureReasons.slice(0, capReasons.length), capReasons);
  assert.ok(
    capReasons.some((reason) =>
      /^1 test file at the head ref has more than 10,000,000 lines \(the most is 10,000,0\d\d\)/.test(
        reason,
      ),
    ),
  );
  assert.ok(
    capReasons.some((reason) =>
      reason.startsWith(
        "The reach map in .behaviorproof/config.json at the head ref is past its caps",
      ),
    ),
  );
  const markdown = readFileSync(path.join(outDir, "report.md"), "utf8");
  assert.doesNotMatch(markdown.split("<details>")[0]!, /reach map/);
  assert.ok(
    markdown.includes(`> [!CAUTION]\n> **This record is incomplete:**\n`),
  );
  assert.ok(markdown.includes(`> - ${capReasons[0]}\n`), capReasons[0]);

  for (const page of paginateReport(markdown))
    assert.ok(page.length <= 65_536, `page of ${page.length} characters`);
});

test("report command with the agent on writes a catalogue that groups tests as code does", (t) => {
  const cwd = tempDir(t, "behaviorproof-cli-agent-");
  const captureFile = path.join(cwd, "capture.json");
  const outDir = path.join(cwd, "report");

  const tests = extractTestFacts(
    "e2e/payment.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });\n",
  );

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests, catalogue: [] },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  writeFileSync(captureFile, JSON.stringify(capture));

  // The agent calls the code-proven test partial.
  const assessment = {
    behaviours: reviewDeterministically(capture).behaviours.map(
      (behaviour) => ({
        ...behaviour,
        mapping: "partial",
        declaredInPr: false,
      }),
    ),
    gaps: [],
    intentReviews: [],
  };

  const stub = path.join(cwd, "openai-stub.mjs");
  writeFileSync(
    stub,
    `globalThis.fetch = async () => new Response(${JSON.stringify(
      JSON.stringify({
        output: [
          {
            type: "message",
            content: [
              { type: "output_text", text: JSON.stringify(assessment) },
            ],
          },
        ],
      }),
    )}, { status: 200 });\n`,
  );

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      stub,
      "src/cli.ts",
      "report",
      "--capture",
      captureFile,
      "--out",
      outDir,
      "--agent",
      "required",
    ],
    {
      cwd: path.resolve("."),
      encoding: "utf8",
      env: { ...process.env, OPENAI_API_KEY: "test-key" },
    },
  );

  assert.equal(result.status, 0, result.stderr);

  const report = JSON.parse(
    readFileSync(path.join(outDir, "report.json"), "utf8"),
  );

  assert.equal(report.behaviours[0].mapping, "partial");
  // With no catalogue the record names it once, not once per test.
  assert.ok(
    report.hardFailureReasons.includes(
      "The behaviour catalogue is missing or empty: 1 tested behaviour has no entry. Commit .behaviorproof/catalogue.json generated by this report.",
    ),
  );

  const catalogue = JSON.parse(
    readFileSync(path.join(outDir, "catalogue.json"), "utf8"),
  );

  assert.deepEqual(
    catalogue.map((entry: { testIds: string[] }) => entry.testIds),
    [[tests[0]!.id]],
  );
});

test("coverage's file, archive and reason inputs preserve report.json and the default writes no coverage file", (t) => {
  const fixture = coverageFixture();
  t.onTestFinished(fixture.dispose);
  const before = renderCoverageFixture(fixture, undefined, "before");
  assert.equal(existsSync(path.join(before.out, "coverage.json")), false);
  const after = renderCoverageFixture(fixture, fixture.evidence);
  assert.equal(after.json, before.json);
  assert.equal(
    JSON.parse(readFileSync(path.join(after.out, "coverage.json"), "utf8"))
      .read,
    true,
  );
  const input = path.join(fixture.cwd, "input.json");

  const archive = coverageZip([
    {
      name: "coverage.json",
      data: Buffer.from(JSON.stringify(fixture.evidence)),
    },
  ]);

  writeFileSync(path.join(fixture.cwd, "coverage.zip"), archive);

  const metadata = {
    ...COVERAGE_NAMES,
    repository: "acme/app",
    runs: [
      {
        id: 1,
        url: "https://github.com/acme/app/actions/runs/1",
        event: "pull_request",
        repository: "acme/app",
        headSha: fixture.headSha,
        attempt: 1,
        status: "completed",
        attemptStartedAt: "2026-10-22T10:00:00Z",
        workflowPath: ".github/workflows/ci.yml",
      },
    ],
    artifacts: [
      {
        id: 2,
        runId: 1,
        name: COVERAGE_NAMES.artifact,
        sizeInBytes: archive.length,
        createdAt: "2026-10-22T10:01:00Z",
        expired: false,
      },
    ],
    archive: "coverage.zip",
  };

  for (const value of [
    metadata,
    { ...COVERAGE_NAMES, reason: COVERAGE_LOOKUP_REASONS.download },
  ]) {
    writeFileSync(input, JSON.stringify(value));

    const result = coverageCli([
      "report",
      "--capture",
      path.join(fixture.cwd, "capture.json"),
      "--out",
      after.out,
      "--agent",
      "none",
      "--head-sha",
      fixture.headSha,
      "--coverage",
      input,
      "--repository",
      fixture.cwd,
      "--base",
      "main",
      "--head",
      "HEAD",
    ]);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      readFileSync(path.join(after.out, "report.json"), "utf8"),
      before.json,
    );
    const md = readFileSync(path.join(after.out, "report.md"), "utf8");

    if ("runs" in value) assert.match(md, /\[run 1, attempt 1\]/);
    else
      assert.ok(
        md.includes(
          `not read: ${COVERAGE_LOOKUP_REASONS.download}. Every changed path keeps the reach map.`,
        ),
      );
  }
});

test("coverage input errors stop, but missing refs and refused evidence leave a report", (t) => {
  const fixture = coverageFixture();
  t.onTestFinished(fixture.dispose);

  const input = path.join(fixture.cwd, "input.json"),
    out = path.join(fixture.cwd, "report");

  writeFileSync(
    path.join(fixture.cwd, "coverage.json"),
    JSON.stringify(fixture.evidence),
  );
  writeFileSync(
    input,
    JSON.stringify({ ...COVERAGE_NAMES, file: "coverage.json" }),
  );

  const args = [
    "report",
    "--capture",
    path.join(fixture.cwd, "capture.json"),
    "--out",
    out,
    "--agent",
    "none",
    "--coverage",
    input,
  ];

  assert.match(coverageCli(args).stderr, /--coverage needs --head-sha/);
  const result = coverageCli([...args, "--head-sha", fixture.headSha]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    readFileSync(path.join(out, "report.md"), "utf8"),
    /the report has no exact refs for the changed lines/,
  );
  writeFileSync(
    input,
    JSON.stringify({ ...COVERAGE_NAMES, file: "missing.json" }),
  );
  assert.equal(coverageCli([...args, "--head-sha", fixture.headSha]).status, 0);
  assert.match(
    readFileSync(path.join(out, "report.md"), "utf8"),
    /the coverage file could not be read/,
  );
  writeFileSync(
    input,
    JSON.stringify({ ...COVERAGE_NAMES, reason: "anything" }),
  );
  assert.equal(coverageCli([...args, "--head-sha", fixture.headSha]).status, 2);
});

test("the CLI prints a thrown non-Error cause and exits 2", (t) => {
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      'data:text/javascript,process.stdout.write=()=>{throw "pipe closed"}',
      "src/cli.ts",
      "init",
      "--agents",
      "--cwd",
      tempDir(t, "behaviorproof-cli-cause-"),
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 2);
  assert.equal(result.stderr, "BehaviorProof error: pipe closed\n");
});

test("accept refuses duplicate behaviour keys before writing the catalogue", (t) => {
  const cwd = tempDir(t, "behaviorproof-duplicate-");
  const report = path.join(cwd, "report");
  mkdirSync(report);

  const entry = {
    key: "reading",
    feature: "Reading",
    given: "text",
    when: "read",
    then: ["spoken"],
    testIds: ["test-one"],
  };

  writeFileSync(
    path.join(report, "catalogue.json"),
    JSON.stringify([entry, { ...entry, testIds: ["test-two"] }]),
  );

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "bin/behaviorproof.mjs",
      "accept",
      "--cwd",
      cwd,
      "--report",
      report,
    ],
    { encoding: "utf8" },
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /duplicate.*reading.*test-one.*test-two/i);
  assert.equal(
    existsSync(path.join(cwd, ".behaviorproof", "catalogue.json")),
    false,
  );
});

for (const [input, message] of [
  ["inventory --ref", "inventory --ref needs a value."],
  ["inventory --cwd", "inventory --cwd needs a value."],
  ["inventory extra", 'inventory takes no argument "extra".'],
  ["init --agents=yes", "init --agents takes no value."],
  ["report --enforcement=x --enforcement=y", "report --enforcement is given"],
  ["report --enforcment blocking", "report has no option --enforcment."],
  ["inventory --out --ref HEAD", "inventory --out needs a value"],
] as const) {
  test(`CLI refuses ${input}`, (t) => {
    const cwd = tempDir(t, "strict-options-");
    const loader = import.meta.resolve("tsx");
    const cli = path.resolve("src/cli.ts");

    const result = spawnSync(
      process.execPath,
      ["--import", loader, cli, ...input.split(" ")],
      { cwd, encoding: "utf8" },
    );

    assert.equal(result.status, 2);
    assert.equal(result.stderr.split("\n").length, 2);
    assert.ok(result.stderr.startsWith(`BehaviorProof error: ${message}`));
    assert.deepEqual(readdirSync(cwd), []);
  });
}

for (const args of [
  ["--help"],
  ["-h"],
  ["help"],
  ["inventory", "-h"],
  ["setup", "--help"],
  ...["capture", "report", "inventory", "compare", "accept", "init"].map(
    (cmd) => [cmd, "--help"],
  ),
]) {
  test(`CLI help ${args.join(" ")} prints usage without writing`, (t) => {
    const cwd = tempDir(t, "cli-help-");

    const result = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        path.resolve("src/cli.ts"),
        ...args,
      ],
      { cwd, encoding: "utf8" },
    );

    assert.equal(result.status, 0);
    assert.match(result.stdout, /Usage: behaviorproof/);

    const rows = new Map<string, string[]>(
      Object.entries({
        capture: ["base", "head", "cwd", "out", "pr-body-file"],
        report: [
          "capture",
          "out",
          "cwd",
          "agent",
          "enforcement",
          "head-sha",
          "results",
          "coverage",
          "repository",
          "base",
          "head",
          "run-url",
        ],
        inventory: ["ref", "cwd", "out"],
        compare: ["ref", "cwd", "out"],
        accept: ["report", "cwd"],
        init: ["agents", "cwd"],
        setup: ["cwd"],
      }),
    );

    for (const name of rows.get(args[0] ?? "") ?? rows.keys())
      assert.ok(
        result.stdout.includes(rows.has(args[0] ?? "") ? `--${name}` : name),
      );

    if (args[0] === "capture") {
      // With no --base, capture compares with the default branch.
      assert.ok(result.stdout.includes("capture [--base <ref>]"));
      assert.ok(result.stdout.includes("[--head <ref>]"));
    }

    assert.equal(result.stderr, "");
    assert.deepEqual(readdirSync(cwd), []);
  });
}

for (const args of [
  ["inventory", "--out="],
  ["inventory", "--out", ""],
  ["accept", "--report="],
  ["report", "--capture="],
]) {
  test(`CLI empty path ${args.join(" ")} stops before work`, (t) => {
    const cwd = tempDir(t, "cli-empty-");

    if (args[0] === "accept")
      writeFileSync(path.join(cwd, "catalogue.json"), "[]");
    const before = readdirSync(cwd);

    const result = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        path.resolve("src/cli.ts"),
        ...args,
      ],
      { cwd, encoding: "utf8" },
    );

    assert.equal(result.status, 2);
    assert.equal(
      result.stderr,
      `BehaviorProof error: ${args[0]} ${args[1]?.split("=")[0]} needs a value, but it is empty.\n`,
    );
    assert.deepEqual(readdirSync(cwd), before);
  });
}

test("CLI version prints the shipped package version", () => {
  const result = spawnSync(
    process.execPath,
    ["bin/behaviorproof.mjs", "--version"],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0);
  assert.equal(
    result.stdout,
    `${JSON.parse(readFileSync("package.json", "utf8")).version}\n`,
  );
  assert.equal(result.stderr, "");
});

test("CLI keeps -h as a capture file value", (t) => {
  const cwd = tempDir(t, "cli-help-value-");

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      path.resolve("src/cli.ts"),
      "report",
      "--capture",
      "-h",
    ],
    { cwd, encoding: "utf8" },
  );

  assert.equal(result.status, 2);
  assert.match(result.stderr, /ENOENT.*-h/);
  assert.equal(result.stdout, "");
});

for (const args of [
  [],
  ["unknown"],
  ["inventory", "--help=x"],
  ["compare", "--version"],
]) {
  test(`CLI usage error ${args.join(" ")} stays on stderr`, (t) => {
    const cwd = tempDir(t, "cli-usage-");

    const result = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        path.resolve("src/cli.ts"),
        ...args,
      ],
      { cwd, encoding: "utf8" },
    );

    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.length > 0);

    if (args[0] === "unknown")
      assert.match(result.stderr, /unknown command "unknown"/);

    if (args.length === 0) assert.match(result.stderr, /Usage: behaviorproof/);

    if (args[1] === "--help=x")
      assert.match(result.stderr, /inventory --help takes no value/);

    if (args[1] === "--version")
      assert.match(result.stderr, /compare has no option --version/);
    assert.deepEqual(readdirSync(cwd), []);
  });
}

function malformedConfigCapture(
  t: Parameters<typeof tempDir>[0],
  source: string,
) {
  const cwd = tempDir(t, "behaviorproof-config-note-");
  const repo = path.join(cwd, "repo");
  mkdirSync(path.join(repo, ".behaviorproof"), { recursive: true });

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8" });

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(path.join(repo, ".behaviorproof/config.json"), source);
  git("add", ".");
  git("commit", "-qm", "base");
  writeFileSync(
    path.join(repo, "session.spec.ts"),
    `import { test, expect } from "@playwright/test";
    test("a guest sees the session", async ({ page }) => {
      await page.goto("/"); await expect(page.getByRole("heading")).toHaveText("Session");
    });`,
  );
  git("add", ".");
  git("commit", "-qm", "head");

  const env = {
    ...process.env,
    BEHAVIORPROOF_ASSESSMENT: "0",
    OPENAI_API_KEY: "",
    BEHAVIORPROOF_MODEL: "",
  };

  const run = (...args: string[]) =>
    spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
      encoding: "utf8",
      env,
    });

  const capture = path.join(cwd, "capture.json");

  const captured = run(
    "capture",
    "--cwd",
    repo,
    "--base",
    "HEAD~1",
    "--head",
    "HEAD",
    "--out",
    capture,
  );

  assert.equal(captured.status, 0, captured.stderr);

  return { cwd, repo, capture, run, env };
}

for (const [label, source, reason] of [
  [
    "not valid JSON",
    '{"playwrightImports": ["@playwright/test"],}',
    /JSON|property name/i,
  ],
  [
    "valid JSON but not a valid config",
    '{"playwrightImports": 3}',
    /expected array/i,
  ],
] as const) {
  test(`report posts a record with a note when its working folder config is ${label}`, (t) => {
    const { cwd, repo, capture, run } = malformedConfigCapture(t, source);
    const out = path.join(cwd, "report");

    const result = run(
      "report",
      "--capture",
      capture,
      "--cwd",
      repo,
      "--out",
      out,
    );

    assert.equal(result.status, 0, result.stderr);
    const markdown = readFileSync(path.join(out, "report.md"), "utf8");
    assert.match(markdown, /The committed .*config.*not a valid config/);
    assert.match(
      markdown,
      /\n> \[!NOTE\]\n> The \.behaviorproof\/config\.json in the folder the report ran in is not a valid config .*so the report ignored its assessment settings\.\n$/,
    );
    assert.match(markdown.split("> [!NOTE]").at(-1)!, reason);
    assert.match(result.stderr, reason);
  });
}

test("the runtime config note changes neither report.json nor the blocking exit code", (t) => {
  const { cwd, repo, capture, run } = malformedConfigCapture(t, "{");
  const baseline = path.join(cwd, "baseline");
  const blocking = path.join(cwd, "blocking");

  const first = run(
    "report",
    "--capture",
    capture,
    "--cwd",
    cwd,
    "--out",
    baseline,
    "--enforcement",
    "blocking",
  );

  const second = run(
    "report",
    "--capture",
    capture,
    "--cwd",
    repo,
    "--out",
    blocking,
    "--enforcement",
    "blocking",
  );

  assert.equal(first.status, 1, first.stderr);
  assert.equal(second.status, first.status, second.stderr);
  assert.equal(
    readFileSync(path.join(blocking, "report.json"), "utf8"),
    readFileSync(path.join(baseline, "report.json"), "utf8"),
  );
  assert.equal(
    /\[!NOTE\]/.test(readFileSync(path.join(baseline, "report.md"), "utf8")),
    false,
  );

  const digest = (file: string) =>
    readFileSync(path.join(file, "report.md"), "utf8").match(
      /<!-- behaviorproof-digest:.*?-->/,
    )?.[0];

  assert.ok(digest(baseline));
  assert.equal(digest(blocking), digest(baseline));
});

test("an explicit assessment still wins over a config it cannot read", (t) => {
  const { cwd, repo, capture, env } = malformedConfigCapture(t, "{");

  for (const [args, flag] of [
    [[], "1"],
    [["--agent", "required"], "0"],
  ] as const) {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "src/cli.ts",
        "report",
        "--capture",
        capture,
        "--cwd",
        repo,
        "--out",
        path.join(cwd, "report"),
        ...args,
      ],
      { encoding: "utf8", env: { ...env, BEHAVIORPROOF_ASSESSMENT: flag } },
    );

    assert.equal(result.status, 2);
    assert.match(result.stderr, /An API key is required/);
  }
});

test("report routes Anthropic with an environment key and preserves the OpenAI record", (t) => {
  const cwd = tempDir(t, "provider-cli-");
  const captureFile = path.join(cwd, "capture.json");
  const requestFile = path.join(cwd, "request.json");
  const stub = path.join(cwd, "stub.mjs");
  const answer = { behaviours: [], gaps: [], intentReviews: [] };
  writeFileSync(
    captureFile,
    JSON.stringify({
      schemaVersion: 1,
      base: { ref: "main", tests: [] },
      head: { ref: "HEAD", tests: [] },
      testChanges: [],
      prBody: "",
      diffs: [],
    }),
  );
  writeFileSync(
    stub,
    `import {writeFileSync} from 'node:fs'; globalThis.fetch = async (url, init) => {writeFileSync(${JSON.stringify(requestFile)}, JSON.stringify({url, ...init})); const text = ${JSON.stringify(JSON.stringify(answer))}; return Response.json(url.includes('anthropic') ? {content:[{type:'text',text}],stop_reason:process.env.TEST_STOP ?? 'end_turn'} : {output:[{type:'message',content:[{type:'output_text',text}]}]}); };`,
  );

  const run = (provider: string, extra = {}) => {
    const argv = [
      "--import",
      "tsx",
      "--import",
      stub,
      "src/cli.ts",
      "report",
      "--cwd",
      cwd,
      "--capture",
      captureFile,
      "--out",
      path.join(cwd, provider),
      "--agent",
      "required",
    ];

    for (const key of ["test-key-abc", "anthropic-test-key", "local-test-key"])
      assert.equal(argv.join(" ").includes(key), false);

    return spawnSync(process.execPath, argv, {
      encoding: "utf8",
      env: {
        ...process.env,
        BEHAVIORPROOF_PROVIDER: provider,
        OPENAI_API_KEY: "test-key-abc",
        ANTHROPIC_API_KEY: "anthropic-test-key",
        ...extra,
      },
    });
  };

  assert.equal(run("openai").status, 0);
  assert.equal(run("anthropic").status, 0);
  const request = JSON.parse(readFileSync(requestFile, "utf8"));
  const body = JSON.parse(request.body);
  assert.equal(request.url, "https://api.anthropic.com/v1/messages");
  assert.equal(request.headers["x-api-key"], "anthropic-test-key");
  assert.equal(request.headers.authorization, undefined);
  assert.equal(request.headers["anthropic-version"], "2026-10-21");
  assert.equal(body.model, "claude-opus-5-5");
  assert.equal(body.max_tokens, 16000);
  assert.equal(body.output_config.effort, "medium");
  assert.equal(body.output_config.format.type, "json_schema");

  for (const key of ["temperature", "top_p", "top_k", "thinking", "fallbacks"])
    assert.equal(key in body, false);
  assert.equal(request.body.includes('"minLength"'), false);
  assert.equal(
    readFileSync(path.join(cwd, "anthropic/report.json"), "utf8"),
    readFileSync(path.join(cwd, "openai/report.json"), "utf8"),
  );
  const refused = run("anthropic", { TEST_STOP: "refusal" });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /gave no usable answer/);

  const refusedOutputs = [
    refused.stdout,
    refused.stderr,
    ...["report.json", "report.md", "assessment.json"].flatMap((file) =>
      existsSync(path.join(cwd, "anthropic", file))
        ? [readFileSync(path.join(cwd, "anthropic", file), "utf8")]
        : [],
    ),
  ];

  for (const output of refusedOutputs)
    for (const key of ["test-key-abc", "anthropic-test-key", "local-test-key"])
      assert.equal(output.includes(key), false);
  const localFile = path.join(cwd, ".behaviorproof/local.json");
  mkdirSync(path.dirname(localFile), { recursive: true });
  writeFileSync(
    localFile,
    JSON.stringify({ anthropicApiKey: "local-test-key" }),
  );
  assert.equal(run("anthropic", { ANTHROPIC_API_KEY: "" }).status, 0);
  const localRequest = JSON.parse(readFileSync(requestFile, "utf8"));
  assert.equal(localRequest.headers["x-api-key"], "local-test-key");
  assert.equal(localRequest.headers.authorization, undefined);
  writeFileSync(localFile, "{}");
  const openaiMissing = run("openai", { OPENAI_API_KEY: "" });
  assert.equal(openaiMissing.status, 2);
  mkdirSync(path.join(cwd, ".behaviorproof"), { recursive: true });
  writeFileSync(
    path.join(cwd, ".behaviorproof/local.json"),
    JSON.stringify({ openaiApiKey: "local-test-key" }),
  );
  const missing = run("anthropic", { ANTHROPIC_API_KEY: "" });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /Set ANTHROPIC_API_KEY, or put anthropicApiKey/);
});
