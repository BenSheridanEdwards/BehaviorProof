// Scoped semantic locators count as product targets when capture grades assertions.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Only the fixture's own repository: a caller's repository-scoped Git
// variables (a hook sets GIT_DIR and GIT_INDEX_FILE) would send these
// commands, and the CLI's, to the caller's repository.
const repositoryVariables = new Set(
  execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean),
);

const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !repositoryVariables.has(name),
  ),
);

const cli =
  process.env.BEHAVIORPROOF_TEST_CLI ??
  fileURLToPath(new URL("../bin/behaviorproof.mjs", import.meta.url));

const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-cli-locators-"));

const git = (...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

try {
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Product test");
  git("config", "user.email", "product-test@example.invalid");
  writeFileSync(
    path.join(cwd, "README.md"),
    "A disposable CLI input repository.\n",
  );
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  mkdirSync(path.join(cwd, "e2e"));
  writeFileSync(
    path.join(cwd, "e2e/orders.spec.ts"),
    `import { test, expect } from '@playwright/test';
test('shows the saved order in a dialog', async ({ page }) => {
  await page.goto('/checkout');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Save' })).toHaveClass('primary');
});
test('shows the saved order in a row', async ({ page }) => {
  await page.goto('/checkout');
  const row = page.getByRole('row');
  await expect(row.getByText('Paid')).toHaveClass('primary');
});
test('shows the saved order in a form', async ({ page }) => {
  await page.goto('/checkout');
  const form = page.getByRole('form');
  await expect(form.getByLabel('Email')).toHaveClass('primary');
});
test('shows the basket through a page object', async ({ page }) => {
  const basketPage = { page };
  await basketPage.page.goto('/basket');
  expect(basketPage.page.url()).toContain('/basket');
});
test('shows the saved order through a wrapped method key', async ({ page: p }) => {
  await p.goto('/checkout');
  const save = p[("getByRole")]('button', { name: 'Save' });
  expect(save).toEqual(expected);
});
test('shows the saved order from internal state', async ({ page }) => {
  await page.goto('/checkout');
  expect(internalState).toEqual({ saved: true });
});
test('shows the saved order from a spy', async ({ page }) => {
  await page.goto('/checkout');
  expect(saveSpy).toHaveBeenCalled();
});
test('shows the saved order from a cached page number', async ({ page }) => {
  await page.goto('/checkout');
  expect(cache.page).toEqual(2);
});
`,
  );
  git("add", ".");
  git("commit", "-qm", "add source files");
  const head = git("rev-parse", "HEAD");
  const captureFile = path.join(cwd, "capture.json");
  const body = path.join(cwd, "body.md");
  writeFileSync(body, "## Behaviour changes\n\nNone\n");

  const captured = spawnSync(
    process.execPath,
    [
      cli,
      "capture",
      "--cwd",
      cwd,
      "--base",
      base,
      "--head",
      head,
      "--pr-body-file",
      body,
      "--out",
      captureFile,
    ],
    { encoding: "utf8", env },
  );

  assert.equal(captured.status, 0, captured.stderr);

  // The public command wrote this JSON. Assertions below check its observable fields.
  const artifact: {
    head: {
      tests: {
        id: string;
        title: string;
        orientation: { deductions: { principle?: string }[] };
      }[];
    };
  } = JSON.parse(readFileSync(captureFile, "utf8"));

  assert.equal(artifact.head.tests.length, 8);

  for (const fact of artifact.head.tests.slice(0, 5)) {
    assert.equal(
      fact.orientation.deductions.some((item) => item.principle === "P4"),
      false,
      fact.title,
    );
  }

  for (const fact of artifact.head.tests.slice(5)) {
    assert.equal(
      fact.orientation.deductions.some((item) => item.principle === "P4"),
      true,
      fact.title,
    );
  }

  const out = path.join(cwd, "record");

  const rendered = spawnSync(
    process.execPath,
    [
      cli,
      "report",
      "--capture",
      captureFile,
      "--agent",
      "none",
      "--enforcement",
      "advisory",
      "--out",
      out,
    ],
    { encoding: "utf8", env },
  );

  assert.equal(rendered.status, 0, rendered.stderr);

  const report: {
    summary: { changedTests: number };
    reviewRequired: boolean;
    hardFailure: boolean;
  } = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"));

  assert.equal(report.summary.changedTests, 8);
  assert.equal(report.reviewRequired, true);
  assert.equal(
    report.hardFailure,
    true,
    "None must disagree with the added tests",
  );
  assert.match(
    readFileSync(path.join(out, "report.md"), "utf8"),
    /shows the saved order/,
  );
  process.stdout.write(
    `CLI locator proof passed for fixture ${base}..${head}\n`,
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
