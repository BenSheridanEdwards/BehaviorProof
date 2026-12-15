import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

const script = path.resolve("scripts/check-changelog.ts");

const changelog =
  "# Changelog\n## Unreleased\n- Old line.\n## 0.4.0\n- Released line.\n";

function repository(t: TestContext) {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-changelog-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, stdio: "pipe" });

  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), content);
  };

  const commit = () => {
    git("add", ".");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-m",
      "test: change files",
    );
  };

  git("init", "-b", "main");
  write("src/a.ts", "export const value = 1;\n");
  write("CHANGELOG.md", changelog);
  commit();
  git("checkout", "-b", "change");

  const run = (body = "", base = "main") => {
    const result = spawnSync(
      process.execPath,
      ["--import", import.meta.resolve("tsx"), script, base],
      {
        cwd,
        env: { ...process.env, PR_BODY: body },
        encoding: "utf8",
      },
    );

    return { status: result.status, output: result.stdout + result.stderr };
  };

  return { write, commit, run };
}

function changedSource(t: TestContext) {
  const repo = repository(t);
  repo.write("src/a.ts", "export const value = 2;\n");

  return repo;
}

test("a change to src/ with no new Unreleased changelog line fails, naming the file and the fix", (t) => {
  const repo = changedSource(t);
  repo.commit();
  const run = repo.run();
  assert.equal(run.status, 1);

  for (const text of ["src/a.ts", "## Unreleased", "No changelog line:"])
    assert.ok(run.output.includes(text), run.output);
});

test("the same change passes when the PR body states why no line is needed", (t) => {
  const repo = changedSource(t);
  repo.commit();
  const reason = "internal refactor, nothing a user sees changes.";

  const run = repo.run(
    `## Why\nTemplate text.\n- No changelog line: ${reason}`,
  );

  assert.equal(run.status, 0, run.output);
  assert.ok(run.output.includes(reason), run.output);
});

test("a change to src/ with a new Unreleased line passes", (t) => {
  const repo = changedSource(t);
  repo.write(
    "CHANGELOG.md",
    changelog.replace("- Old line.", "- Old line.\n- New line."),
  );
  repo.commit();
  const run = repo.run();
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /1 new Unreleased lines/);
});

test("a line added under a released version does not count as an Unreleased line", (t) => {
  const repo = changedSource(t);
  repo.write("CHANGELOG.md", `${changelog}- Another released line.\n`);
  repo.commit();
  const run = repo.run();
  assert.equal(run.status, 1);
  assert.match(run.output, /add a line under/);
});

test("a reason inside an HTML comment or with no words does not count", (t) => {
  const repo = changedSource(t);
  repo.commit();

  for (const body of [
    "<!--\nNo changelog line: example\n-->",
    "No changelog line:",
    "No changelog line:   \n## Unrelated heading",
  ]) {
    const run = repo.run(body);
    assert.equal(run.status, 1, run.output);
    assert.match(run.output, /add a line under/);
  }
});

test("a change outside the user-visible paths needs no changelog line", (t) => {
  const repo = repository(t);
  repo.write("test/x.test.ts", "test\n");
  repo.write("docs/y.md", "docs\n");
  repo.commit();
  const run = repo.run();
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /no user-visible files changed/);
});

test("an unknown base fails closed", (t) => {
  const repo = changedSource(t);
  repo.commit();
  const run = repo.run("", "no-such-ref");
  assert.equal(run.status, 1);
  assert.match(run.output, /cannot find the merge base with no-such-ref/);
});

test("PR contract runs changelog against the base", () => {
  assert.ok(
    readFileSync("scripts/check-pr-contract.ts", "utf8").includes(
      'command: ["pnpm", "run", "changelog:check", base]',
    ),
  );
});
