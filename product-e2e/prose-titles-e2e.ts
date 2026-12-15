// Prose punctuation and accented test titles remain readable when capture grades them.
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

const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-cli-prose-"));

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

  const prose = [
    "applies a 50% discount at checkout",
    "shows the user’s saved cards",
    "shows the café menu to guests",
    "charges $10 for delivery",
    "shows tea & coffee + cake",
    "shows the order — ready to collect",
    "charges 10.50 for delivery",
    "shows 1,000 matching orders",
    "opens at 10:30 for guests",
    "shows prices in U.S. dollars",
    "opens at 10.30 a.m. for guests",
    "shows examples e.g. saved orders",
    "shows member(s) in the list",
    "shows Ph.D. holders in the directory",
    "shows offers for U.S.-based customers",
    "shows the U.S.'s shipping rates",
    "shows Ph.D.s in the directory",
    "redirects to example.com after login",
    "opens docs.example.com in a new tab",
    "signs in via auth0.com",
    "streams updates over socket.io",
    "works in a Node.js app",
    "renders the Next.js page",
    "renders a Vue.js form",
    "draws the Three.js scene",
  ];

  const code = [
    "checks sessionState is ready",
    "checks session_state is ready",
    "checks order.status is ready",
    "checks orders[0] is ready",
    "checks order.total is ready",
    "counts cart.items.length after adding",
    "stubs window.fetch before loading",
    "shows user.name in the header",
    "loads config.js on start",
    "calls page.goto before checking",
  ];

  mkdirSync(path.join(cwd, "e2e"));

  const source =
    "import { test, expect } from '@playwright/test';\n" +
    [...prose, ...code]
      .map(
        (title) => `test(${JSON.stringify(title)}, async ({ page }) => {
  await page.goto('/checkout');
  await expect(page.getByText('Paid')).toBeVisible();
});\n`,
      )
      .join("");

  writeFileSync(path.join(cwd, "e2e/orders.spec.ts"), source);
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

  const artifact: {
    head: {
      tests: {
        title: string;
        readability: { deductions: { principle?: string }[] };
      }[];
    };
  } = JSON.parse(readFileSync(captureFile, "utf8"));

  assert.equal(artifact.head.tests.length, prose.length + code.length);

  for (const fact of artifact.head.tests.slice(0, prose.length)) {
    assert.equal(
      fact.readability.deductions.some((item) => item.principle === "P1"),
      false,
      fact.title,
    );
  }

  for (const fact of artifact.head.tests.slice(prose.length)) {
    assert.equal(
      fact.readability.deductions.some((item) => item.principle === "P1"),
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

  const report: { summary: { changedTests: number }; reviewRequired: boolean } =
    JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"));

  assert.equal(report.summary.changedTests, prose.length + code.length);
  assert.equal(report.reviewRequired, true);
  assert.match(readFileSync(path.join(out, "report.md"), "utf8"), /café menu/);
  process.stdout.write(`CLI prose proof passed for fixture ${base}..${head}\n`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
