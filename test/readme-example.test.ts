// The README's example is what the current build prints for its run. The
// test rebuilds the example's commits from docs/readme-example/, so its
// recording (coverage.json) names the same head commit, and runs capture and
// report on them. Playwright does not run here: make-example.sh runs it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { tempDir } from "./temp-dir.js";

const root = path.resolve(".");
const inputs = path.join(root, "docs/readme-example");
const sample = path.join(root, "sample/react-checkout");

// The names, dates and environment make-example.sh gives its commits.
const env: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "Sample Shop",
  GIT_AUTHOR_EMAIL: "shop@example.com",
  GIT_COMMITTER_NAME: "Sample Shop",
  GIT_COMMITTER_EMAIL: "shop@example.com",
  GIT_AUTHOR_DATE: "2026-01-01T12:00:00Z",
  GIT_COMMITTER_DATE: "2026-01-01T12:00:00Z",
};

for (const name of ["CI", "GITHUB_ACTIONS", "PR_BODY"]) delete env[name];

// Git hooks export variables that would point these commands at this checkout.
for (const name of execFileSync("git", ["rev-parse", "--local-env-vars"], {
  encoding: "utf8",
}).split(/\s+/))
  if (name) delete env[name];

// No global or system Git config: signing or a hooks path set on this
// machine would refuse the commits or change their ids.
env.GIT_CONFIG_GLOBAL = os.devNull;

env.GIT_CONFIG_NOSYSTEM = "1";

function run(cwd: string, command: string, ...args: string[]): string {
  return execFileSync(command, args, { cwd, env, encoding: "utf8" });
}

// The built CLI, as the package ships it.
function behaviorproof(cwd: string, ...args: string[]): string {
  return run(
    cwd,
    process.execPath,
    path.join(root, "bin/behaviorproof.mjs"),
    ...args,
  );
}

function copy(from: string, to: string): void {
  cpSync(from, to, { recursive: true });
}

// The record of the example's pull request, from the committed inputs.
function exampleRecord(dir: string): string {
  const shop = path.join(dir, "shop");
  mkdirSync(path.join(shop, "e2e"), { recursive: true });

  for (const name of [
    "index.html",
    "playwright.config.ts",
    "vite.config.ts",
    "src",
  ])
    copy(path.join(sample, name), path.join(shop, name));

  copy(
    path.join(sample, "e2e/checkout.spec.ts"),
    path.join(shop, "e2e/checkout.spec.ts"),
  );
  copy(
    path.join(inputs, "package.before.json"),
    path.join(shop, "package.json"),
  );
  copy(path.join(inputs, "gitignore"), path.join(shop, ".gitignore"));
  run(shop, "git", "init", "-q", "-b", "main");
  run(shop, "git", "add", "-A");
  run(shop, "git", "commit", "-qm", "Checkout");

  copy(path.join(inputs, "package.json"), path.join(shop, "package.json"));
  run(shop, "git", "add", "package.json");
  run(shop, "git", "commit", "-qm", "Install BehaviorProof");

  const seed = path.join(dir, "seed.json");
  behaviorproof(shop, "capture", "--base", "HEAD", "--out", seed);
  behaviorproof(shop, "report", "--capture", seed, "--out", `${seed}.report`);
  behaviorproof(shop, "accept", "--report", `${seed}.report`);
  run(shop, "git", "add", ".behaviorproof/catalogue.json");
  run(shop, "git", "commit", "-qm", "Accept the behaviour catalogue");

  run(shop, "git", "checkout", "-q", "-b", "thank-you");
  copy(path.join(inputs, "Checkout.tsx"), path.join(shop, "src/Checkout.tsx"));
  copy(
    path.join(inputs, "checkout.spec.ts"),
    path.join(shop, "e2e/checkout.spec.ts"),
  );
  run(shop, "git", "commit", "-qam", "Thank the guest after payment");

  const capture = path.join(dir, "capture.json");
  const out = path.join(dir, "record");

  behaviorproof(
    shop,
    "capture",
    "--out",
    capture,
    "--pr-body-file",
    path.join(inputs, "pr-body.md"),
  );
  behaviorproof(
    shop,
    "report",
    "--capture",
    capture,
    "--out",
    out,
    "--coverage",
    path.join(inputs, "coverage.json"),
  );

  return readFileSync(path.join(out, "report.md"), "utf8");
}

// The README's example block, between its markers, without the fences.
function readmeExample(): string {
  const readme = readFileSync(path.join(root, "README.md"), "utf8");

  const block =
    /<!-- readme-example:start -->\n```markdown\n([\s\S]*?)```\n<!-- readme-example:end -->/.exec(
      readme,
    );

  assert.ok(block, "README.md has no example between its markers");

  return block[1]!;
}

// The recording's own line names the file it was read from and that file's
// hash. Only those two differ from the run make-example.sh records.
const evidenceLine = (record: string) =>
  record.replace(
    /^(- \*\*Coverage evidence:\*\* the local recording )`[^`]+`, SHA-256 `[0-9a-f]+`/m,
    "$1`<recording>`, SHA-256 `<hash>`",
  );

test("the README's example is what the current build prints for its run", (t) => {
  const record = exampleRecord(tempDir(t, "behaviorproof-readme-example-"));
  const example = readmeExample();

  // The block is the record's first lines: it starts under the heading.
  assert.ok(
    record.includes(`## 🧭 BehaviorProof\n\n${example}`),
    `${example}\n---\n${record}`,
  );
  assert.match(example, /\*\*Was:\*\*/);
  assert.match(example, /This test runs the lines you changed/);

  // The whole record, which the README's picture is drawn from.
  assert.equal(
    evidenceLine(record),
    evidenceLine(readFileSync(path.join(inputs, "report.md"), "utf8")),
  );
});
