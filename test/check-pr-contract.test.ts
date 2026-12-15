import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { tempDir } from "./temp-dir.js";

const root = process.cwd();

for (const passing of [false, true]) {
  test("PR contract reports all checks when passing is " + passing, (t) => {
    const dir = tempDir(t, "pr-contract-");
    const origin = path.join(dir, "origin");
    const work = path.join(dir, "work");

    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

    git(dir, "init", "-q", "-b", "main", origin);
    copyFileSync(
      path.join(root, "package.json"),
      path.join(origin, "package.json"),
    );
    git(origin, "add", "package.json");
    git(
      origin,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "first",
    );
    git(dir, "clone", "-q", origin, work);
    git(work, "config", "user.name", "Test");
    git(work, "config", "user.email", "test@example.com");
    const base = git(work, "rev-parse", "HEAD");

    git(work, "switch", "-q", "-c", "feature");
    git(
      work,
      "commit",
      "-q",
      "--allow-empty",
      ...(passing ? ["-s"] : []),
      "-m",
      "feat: work",
    );

    if (!passing) {
      git(
        origin,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "second",
      );
    }

    mkdirSync(path.join(work, "scripts"));

    for (const file of [
      "git.ts",
      "require-up-to-date-main.sh",
      "check-signoff.ts",
      "check-changelog.ts",
      "check-dependency-adr.ts",
    ]) {
      copyFileSync(
        path.join(root, "scripts", file),
        path.join(work, "scripts", file),
      );
    }

    copyFileSync(
      path.join(root, "package.json"),
      path.join(work, "package.json"),
    );
    symlinkSync(
      path.join(root, "node_modules"),
      path.join(work, "node_modules"),
      "dir",
    );
    const summary = path.join(dir, "summary");

    const run = spawnSync(
      process.execPath,
      ["--import", "tsx", path.join(root, "scripts/check-pr-contract.ts")],
      {
        cwd: work,
        encoding: "utf8",
        env: {
          ...process.env,
          PR_BASE_SHA: base,
          GITHUB_STEP_SUMMARY: summary,
          BEHAVIORPROOF_HEAD_SHA: git(work, "rev-parse", "HEAD"),
          PR_USER_TYPE: "User",
        },
      },
    );

    assert.equal(run.status, passing ? 0 : 1, run.stdout + run.stderr);

    for (const name of [
      "up-to-date",
      "signoff",
      "changelog",
      "dependency-adr",
    ]) {
      assert.match(
        run.stdout,
        new RegExp(passing ? "✓ " + name : "[✓✗] " + name),
      );
    }

    if (!passing) {
      assert.match(run.stdout, /✗ up-to-date/);
      assert.match(run.stdout, /✗ signoff/);
    }

    const lines = readFileSync(summary, "utf8").trim().split("\n");
    assert.equal(lines[0], "| Check | Result | Command |");
    assert.equal(lines.length, 6);

    for (const name of [
      "up-to-date",
      "signoff",
      "changelog",
      "dependency-adr",
    ]) {
      assert.equal(
        lines.filter((line) => line.startsWith(`| ${name} |`)).length,
        1,
      );
    }
  });
}

test("PR contract rejects an invalid base before running checks", () => {
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/check-pr-contract.ts"],
    { encoding: "utf8", env: { ...process.env, PR_BASE_SHA: "invalid" } },
  );

  assert.equal(run.status, 1);
  assert.match(run.stderr, /PR_BASE_SHA must be 40 hexadecimal characters/);
  assert.equal(run.stdout, "");
});
