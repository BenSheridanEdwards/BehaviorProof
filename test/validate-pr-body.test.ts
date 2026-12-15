import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

const script = path.resolve("scripts/validate-pr-body.ts");
const prd = "docs/prd/approval-binding.md";
const template = fs.readFileSync(".github/PULL_REQUEST_TEMPLATE.md", "utf8");

function repository(t: TestContext, changePrd = false) {
  const cwd = fs.mkdtempSync(path.join(tmpdir(), "behaviorproof-pr-body-"));
  t.onTestFinished(() => fs.rmSync(cwd, { recursive: true, force: true }));

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  const identity = ["-c", "user.name=Test", "-c", "user.email=test@test"];

  const commit = () => {
    git("add", ".");
    git(...identity, "commit", "-m", "test: change files");
  };

  git("init", "-b", "main");
  fs.mkdirSync(path.join(cwd, "docs/prd"), { recursive: true });
  fs.writeFileSync(path.join(cwd, prd), "Original\n");
  commit();
  const base = git("rev-parse", "HEAD");
  git("checkout", "-b", "change");
  fs.writeFileSync(path.join(cwd, changePrd ? prd : "change.txt"), "Changed\n");
  commit();
  const head = git("rev-parse", "HEAD");

  let body = template
    .replace(/<!--[^]*?-->/g, "")
    .replace(/^-(.*)$/gm, "$& Checked.");

  body = body.replace(
    /^- Head commit:.*$/m,
    `- Head commit: ${head.slice(0, 7)}`,
  );
  body = body.replace(/^- PRD conflict:.*$/m, "- PRD conflict: None");

  const run = (text = body, overrides: NodeJS.ProcessEnv = {}) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PR_TITLE: "ci(pr): check bodies",
      PR_BODY: text,
      PR_HEAD_REF: "ci/pr-quality",
      PR_BASE_SHA: base,
      PR_HEAD_SHA: head,
      ...overrides,
    };

    delete env.GITHUB_ACTIONS;

    if (overrides.GITHUB_ACTIONS) env.GITHUB_ACTIONS = overrides.GITHUB_ACTIONS;

    const result = spawnSync(process.execPath, [script], {
      cwd,
      env,
      encoding: "utf8",
    });

    return { status: result.status, output: result.stdout + result.stderr };
  };

  return { body, base, head, run };
}

test("a body that follows the PR template, with a Conventional title and branch, passes", (t) => {
  const repo = repository(t);
  const result = repo.run();
  assert.equal(result.status, 0, result.output);
  const ci = repo.run(repo.body, { GITHUB_ACTIONS: "true", PR_HEAD_SHA: "" });
  assert.equal(ci.status, 1);
  assert.match(ci.output, /PR_HEAD_SHA/);
});

test("a body declaring None with a reason passes the PR quality check", (t) => {
  const repo = repository(t);

  const result = repo.run(
    repo.body.replace(
      /## Behaviour changes[^]*?(?=## Not asked for)/,
      "## Behaviour changes\n\n- None. Only the lint gates changed.\n\n",
    ),
  );

  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /pr:check: PR quality passes\./);
});

test("a body missing a template section fails and names the section", (t) => {
  const repo = repository(t);

  const result = repo.run(
    repo.body.replace(/## Review guide[^]*?(?=## Verification summary)/, ""),
  );

  assert.equal(result.status, 1);
  assert.match(result.output, /Missing section "## Review guide"/);
});

test("a body with template sections out of order fails and says so", (t) => {
  const repo = repository(t);

  const result = repo.run(
    repo.body
      .replace("## Proof", "## TEMP")
      .replace("## Reviewer view", "## Proof")
      .replace("## TEMP", "## Reviewer view"),
  );

  assert.equal(result.status, 1);
  assert.match(result.output, /out of order/);
  assert.doesNotMatch(result.output, /Missing section/);
});

test("a template section left as its placeholder bullets fails as empty", (t) => {
  const repo = repository(t);

  for (const content of ["- Extra change:", "<!-- Only a comment. -->"]) {
    const result = repo.run(
      repo.body.replace(
        /## Not asked for[^]*?(?=## Review guide)/,
        `## Not asked for\n${content}\n`,
      ),
    );

    assert.equal(result.status, 1);
    assert.match(result.output, /Not asked for.*empty/);
  }
});

test("a stale Head commit line fails and names both SHAs", (t) => {
  const repo = repository(t);
  const result = repo.run(repo.body.replace(repo.head.slice(0, 7), repo.base));
  assert.equal(result.status, 1);
  assert.ok(result.output.includes(repo.base), result.output);
  assert.ok(result.output.includes(repo.head), result.output);
});

test("a PRD conflict needs a change to that PRD in the same PR", (t) => {
  for (const changed of [false, true]) {
    const repo = repository(t, changed);

    const result = repo.run(
      repo.body.replace(
        "- PRD conflict: None",
        "- PRD conflict: docs/prd/approval-binding.md",
      ),
    );

    assert.equal(result.status, changed ? 0 : 1, result.output);

    if (!changed) assert.match(result.output, /does not change/);
  }
});

test("a title that is not Conventional Commits fails", (t) => {
  const repo = repository(t);

  for (const title of ["[claude] Add thing", "Add thing"]) {
    const result = repo.run(repo.body, { PR_TITLE: title });
    assert.equal(result.status, 1);
    assert.match(result.output, /title/);
  }
});

test("a branch that is neither a Conventional branch nor a factory step fails", (t) => {
  const repo = repository(t);

  for (const branch of ["Feature_X", "ci/pr-quality", "factory/e-205-3-01"]) {
    const result = repo.run(repo.body, { PR_HEAD_REF: branch });
    assert.equal(result.status, branch === "Feature_X" ? 1 : 0, result.output);
  }
});
