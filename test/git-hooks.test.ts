import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

const upToDate = path.resolve("scripts/require-up-to-date-main.sh");

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// The pnpm commands a file runs, in order.
function pnpmRuns(text: string): string[] {
  return [...text.matchAll(/^\s*(?:- run: )?(pnpm run [\w:-]+)\s*$/gm)].map(
    (match) => match[1]!,
  );
}

test("the runtime audit rejects high advisories and registry errors", () => {
  // SAFETY: The committed package manifest defines scripts as command strings.
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
    scripts: Record<string, string>;
  };

  assert.equal(
    pkg.scripts["audit:check"],
    "pnpm audit --prod --audit-level high",
  );
});

test("the anti-slop gate runs in check, so in CI and pre-push, and in pre-commit", () => {
  // SAFETY: The committed package.json defines scripts.check as a command string.
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as {
    scripts: { check: string };
  };

  assert.ok(scripts.check.split(" && ").includes("pnpm run lint:anti-slop"));
  assert.ok(
    readFileSync(".husky/pre-commit", "utf8")
      .split("\n")
      .includes("pnpm run --silent lint:anti-slop"),
  );
});

// A clone of a scratch origin, with one commit on main.
function clone(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), "behaviorproof-hooks-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const origin = path.join(root, "origin");
  const work = path.join(root, "work");
  git(root, "init", "-q", "-b", "main", origin);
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
  git(root, "clone", "-q", origin, work);
  git(work, "config", "user.name", "Test");
  git(work, "config", "user.email", "test@example.com");

  return { origin, work };
}

function advanceOriginMain(origin: string): void {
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

function checkUpToDate(cwd: string, args: string[] = [], input = "") {
  const run = spawnSync("sh", [upToDate, ...args], {
    cwd,
    input,
    encoding: "utf8",
  });

  return { status: run.status, stderr: run.stderr };
}

test("a branch that contains origin/main passes the up-to-date check", (t) => {
  const { work } = clone(t);
  git(work, "switch", "-q", "-c", "feature");
  git(work, "commit", "-q", "--allow-empty", "-m", "feat: work");

  assert.deepEqual(checkUpToDate(work), { status: 0, stderr: "" });
});

test("a branch behind origin/main fails the up-to-date check and names the fix", (t) => {
  const { origin, work } = clone(t);
  git(work, "switch", "-q", "-c", "feature");
  advanceOriginMain(origin);

  const run = checkUpToDate(work);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /feature is behind origin\/main/);
  assert.match(run.stderr, /git fetch origin && git merge origin\/main/);
});

// Run the job's shell steps at the PR head, stopping at the first failure.
function runUpToDateJob(work: string, head: string) {
  mkdirSync(path.join(work, "scripts"), { recursive: true });
  copyFileSync(upToDate, path.join(work, "scripts/require-up-to-date-main.sh"));
  git(work, "switch", "-q", "--detach", head);

  const runner = readFileSync("scripts/check-pr-contract.ts", "utf8");
  assert.match(
    runner,
    /name: "up-to-date", command: \["sh", "scripts\/require-up-to-date-main.sh"\]/,
  );
  const runs = ["sh scripts/require-up-to-date-main.sh"];

  assert.ok(runs.length > 0);

  for (const run of runs) {
    const step = spawnSync("sh", ["-c", run], {
      cwd: work,
      env: { ...process.env, BEHAVIORPROOF_HEAD_SHA: head },
      encoding: "utf8",
    });

    if (step.status !== 0) return { status: step.status, stderr: step.stderr };
  }

  return { status: 0, stderr: "" };
}

test("CI fails a pull request whose head does not contain origin/main, and prints the fix", (t) => {
  const { origin, work } = clone(t);
  git(work, "switch", "-q", "-c", "feature");
  git(work, "commit", "-q", "--allow-empty", "-m", "feat: work");
  const head = git(work, "rev-parse", "HEAD");
  advanceOriginMain(origin);

  const run = runUpToDateJob(work, head);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /HEAD is behind origin\/main/);
  assert.match(run.stderr, /git fetch origin && git merge origin\/main/);
});

test("CI passes a pull request whose head contains origin/main", (t) => {
  const { work } = clone(t);
  git(work, "switch", "-q", "-c", "feature");
  git(work, "commit", "-q", "--allow-empty", "-m", "feat: work");

  assert.deepEqual(runUpToDateJob(work, git(work, "rev-parse", "HEAD")), {
    status: 0,
    stderr: "",
  });
});

test("offline, the pre-commit form checks the last known origin/main, and the default form fails closed", (t) => {
  const { origin, work } = clone(t);
  git(work, "switch", "-q", "-c", "feature");
  advanceOriginMain(origin);
  git(work, "fetch", "-q", "origin");
  git(work, "remote", "set-url", "origin", path.join(origin, "gone"));

  const offline = checkUpToDate(work, ["--allow-offline"]);
  assert.equal(offline.status, 1);
  assert.match(offline.stderr, /checking against the last known origin\/main/);
  assert.match(offline.stderr, /feature is behind origin\/main/);

  const strict = checkUpToDate(work);
  assert.equal(strict.status, 1);
  assert.match(strict.stderr, /Could not fetch origin\/main/);
});

test("the pre-push form checks each pushed branch, not the checkout", (t) => {
  const { origin, work } = clone(t);
  const stale = git(work, "rev-parse", "HEAD");
  advanceOriginMain(origin);
  git(work, "pull", "-q", "origin", "main");
  const fresh = git(work, "rev-parse", "HEAD");
  const zero = "0".repeat(40);

  const pushStale = `refs/heads/old ${stale} refs/heads/old ${zero}\n`;
  const run = checkUpToDate(work, ["--pushed-refs"], pushStale);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /old is behind origin\/main/);

  const pushFresh = `refs/heads/new ${fresh} refs/heads/new ${zero}\n`;
  assert.deepEqual(checkUpToDate(work, ["--pushed-refs"], pushFresh), {
    status: 0,
    stderr: "",
  });
  // Tags and deletions are not branches to bring up to date.
  const tagAndDelete = `refs/tags/v1 ${stale} refs/tags/v1 ${zero}\n(delete) ${zero} refs/heads/old ${stale}\n`;
  assert.deepEqual(checkUpToDate(work, ["--pushed-refs"], tagAndDelete), {
    status: 0,
    stderr: "",
  });
});

// Runs the real .husky/pre-push in `work`, whose pnpm scripts are stand-ins
// that fail when the checkout has a file named `fail`.
function prePush(work: string, input: string) {
  mkdirSync(path.join(work, ".husky"), { recursive: true });
  mkdirSync(path.join(work, "scripts"), { recursive: true });
  copyFileSync(".husky/pre-push", path.join(work, ".husky/pre-push"));

  for (const script of readdirSync("scripts").filter((name) =>
    name.endsWith(".sh"),
  ))
    copyFileSync(`scripts/${script}`, path.join(work, "scripts", script));
  const gate = `node -e "require('fs').writeFileSync('gate-ran', ''); process.exit(require('fs').existsSync('fail') ? 1 : 0)"`;

  const names = pnpmRuns(readFileSync(".husky/pre-push", "utf8")).map((run) =>
    run.replace("pnpm run ", ""),
  );

  writeFileSync(
    path.join(work, "package.json"),
    JSON.stringify({
      scripts: Object.fromEntries(names.map((name) => [name, gate])),
    }),
  );

  const run = spawnSync("sh", [".husky/pre-push", "origin", "origin"], {
    cwd: work,
    input,
    encoding: "utf8",
  });

  return { status: run.status, stderr: run.stderr };
}

test("pre-push refuses a pushed branch that is not the checkout its checks ran on", (t) => {
  const { work } = clone(t);
  const zero = "0".repeat(40);
  git(work, "switch", "-q", "-c", "broken");
  writeFileSync(path.join(work, "fail"), "");
  git(work, "add", "fail");
  git(work, "commit", "-q", "-m", "feat: broken");
  const broken = git(work, "rev-parse", "HEAD");
  git(work, "switch", "-q", "main");
  const passing = git(work, "rev-parse", "HEAD");

  const pushBroken = `refs/heads/broken ${broken} refs/heads/broken ${zero}\n`;
  const refused = prePush(work, pushBroken);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /broken is not the checkout/);

  // The same branch pushed from its own checkout runs the checks on it.
  git(work, "switch", "-q", "broken");
  assert.equal(prePush(work, pushBroken).status, 1);

  git(work, "switch", "-q", "main");
  const pushMain = `refs/heads/main ${passing} refs/heads/main ${zero}\n`;
  assert.equal(prePush(work, pushMain).status, 0);
});

test("pre-push skips its checks for a push that only deletes branches, and runs them when it also pushes one", (t) => {
  const { work } = clone(t);
  const zero = "0".repeat(40);
  git(work, "switch", "-q", "-c", "broken");
  writeFileSync(path.join(work, "fail"), "");
  git(work, "add", "fail");
  git(work, "commit", "-q", "-m", "feat: broken");
  const broken = git(work, "rev-parse", "HEAD");

  // A deletion lands no commit, so a failing checkout does not stop it.
  const deletes = `(delete) ${zero} refs/heads/old ${broken}\n(delete) ${zero} refs/heads/older ${broken}\n`;
  assert.deepEqual(prePush(work, deletes), { status: 0, stderr: "" });

  const marker = path.join(work, "gate-ran");
  assert.equal(existsSync(marker), false);

  const branch = `refs/heads/broken ${broken} refs/heads/broken ${zero}\n`;
  git(work, "tag", "v1");
  git(work, "tag", "-a", "v2", "-m", "release");
  const tag = `refs/tags/v1 ${broken} refs/tags/v1 ${zero}\n`;
  const annotated = `refs/tags/v2 ${git(work, "rev-parse", "v2")} refs/tags/v2 ${zero}\n`;

  // Every non-deletion, in either order, must reach the failing pnpm gate.
  // Empty stdin is not evidence of a delete-only push either.
  for (const input of [
    branch,
    deletes + branch,
    branch + deletes,
    tag,
    deletes + tag,
    tag + deletes,
    annotated,
    "",
  ]) {
    rmSync(marker, { force: true });
    assert.equal(prePush(work, input).status, 1, input);
    assert.equal(existsSync(marker), true, input);
  }
});

function commitlint(t: TestContext, message: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "behaviorproof-commitlint-"));
  t.onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "COMMIT_EDITMSG");
  writeFileSync(file, message);

  const run = spawnSync(
    process.execPath,
    [path.resolve("node_modules/@commitlint/cli/cli.js"), "--edit", file],
    { encoding: "utf8" },
  );

  return { status: run.status, output: run.stdout + run.stderr };
}

test("commit-msg accepts the Conventional Commits this history uses", (t) => {
  for (const message of [
    "feat(report): name the missing test\n",
    "fix: keep counts apart\n\nA body line that carries a long URL: https://example.com/" +
      "x".repeat(120) +
      "\n",
    "release: 0.4.0\n",
  ])
    assert.equal(commitlint(t, message).status, 0, message);
});

test("commit-msg refuses a message with no type, an unknown type, or a capitalised subject", (t) => {
  for (const [message, rule] of [
    ["Add hooks\n", "type-empty"],
    ["feature: add hooks\n", "type-enum"],
    ["feat: Add Git Hooks\n", "subject-case"],
  ] as const) {
    const run = commitlint(t, message);
    assert.equal(run.status, 1, message);
    assert.match(run.output, new RegExp(rule));
  }
});

test("pre-commit scans staged files with gitleaks when it is installed", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "behaviorproof-secrets-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  mkdirSync(bin);

  for (const name of ["sh", "pnpm"])
    writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const hook = path.resolve(".husky/pre-commit");

  const run = () =>
    spawnSync("/bin/sh", [hook], {
      cwd: root,
      env: { PATH: bin },
      encoding: "utf8",
    });

  writeFileSync(path.join(bin, "gitleaks"), '#!/bin/sh\necho "$@"\nexit 1\n', {
    mode: 0o755,
  });
  const refused = run();
  assert.equal(refused.status, 1);
  assert.match(
    refused.stdout,
    /git --pre-commit --staged --redact --no-banner --config .gitleaks.toml/,
  );
  rmSync(path.join(bin, "gitleaks"));
  const skipped = run();
  assert.equal(skipped.status, 0);
  assert.match(
    skipped.stdout,
    /gitleaks is not installed here; CI's verify job scans the tree/,
  );
});
