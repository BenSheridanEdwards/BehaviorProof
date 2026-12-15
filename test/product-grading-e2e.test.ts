import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { parseCaptureArtifact, readCatalogue } from "../src/artifact.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";

const root = fileURLToPath(new URL("..", import.meta.url));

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

const cli = path.join(root, "bin/behaviorproof.mjs");

for (const file of ["scoped-locators-e2e.ts", "prose-titles-e2e.ts"]) {
  test(`public CLI product E2E executes ${file}, leaving a caller's repository alone`, () => {
    // A hook runs with GIT_DIR and GIT_INDEX_FILE set to the caller's
    // repository; the fixture must not write to either.
    const caller = mkdtempSync(path.join(tmpdir(), "behaviorproof-caller-"));
    const callerIndex = path.join(caller, "caller-index");

    execFileSync("git", ["init", "-q", "--bare", caller], { env });

    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", path.join(root, "product-e2e", file)],
      {
        encoding: "utf8",
        env: { ...env, GIT_DIR: caller, GIT_INDEX_FILE: callerIndex },
      },
    );

    try {
      assert.equal(result.status, 0, result.stderr);
      assert.match(
        result.stdout,
        /CLI .+ proof passed for fixture [a-f0-9]{40}\.\.[a-f0-9]{40}/,
      );
      assert.doesNotMatch(
        readFileSync(path.join(caller, "config"), "utf8"),
        /Product test/,
      );
      assert.equal(existsSync(callerIndex), false);
    } finally {
      rmSync(caller, { recursive: true, force: true });
    }
  });
}

test("grading scripts map to declarations and accepted wording clears a docs-only comparison", () => {
  const cwd = mkdtempSync(
    path.join(tmpdir(), "behaviorproof-cli-proof-scope-"),
  );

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
    mkdirSync(path.join(cwd, ".behaviorproof"));
    writeFileSync(
      path.join(cwd, ".behaviorproof/config.json"),
      readFileSync(path.join(root, ".behaviorproof/config.json")),
    );
    git("add", ".");
    git("commit", "-qm", "base config");
    const base = git("rev-parse", "HEAD");
    mkdirSync(path.join(cwd, "product-e2e"));

    for (const file of ["scoped-locators-e2e.ts", "prose-titles-e2e.ts"]) {
      writeFileSync(
        path.join(cwd, "product-e2e", file),
        readFileSync(path.join(root, "product-e2e", file)),
      );
    }

    git("add", ".");
    git("commit", "-qm", "add executable product proof");
    const head = git("rev-parse", "HEAD");
    const body = path.join(cwd, "body.md");
    writeFileSync(
      body,
      "## Behaviour changes\n\n- Given scoped semantic locators, when capture grades their assertions, then they count as product targets.\n- Given prose punctuation and accented letters in a test title, when capture grades it, then it remains readable prose.\n",
    );
    const captureFile = path.join(cwd, "capture.json");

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
          kind?: string;
          assertions: string[];
          guardOutcomesOnly?: boolean;
        }[];
      };
    } = JSON.parse(readFileSync(captureFile, "utf8"));

    assert.equal(artifact.head.tests.length, 2);

    for (const fact of artifact.head.tests) {
      assert.equal(fact.kind, "script");
      assert.ok(fact.assertions.length > 0);
      assert.notEqual(fact.guardOutcomesOnly, true);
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
      behaviours: { declaredInPr: boolean; mapping: string }[];
      hardFailureReasons: string[];
      reviewRequired: boolean;
    } = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"));

    assert.equal(
      report.behaviours.filter(
        (item) => item.declaredInPr && item.mapping === "complete",
      ).length,
      2,
    );
    assert.equal(
      report.hardFailureReasons.some((reason) =>
        /Declared behaviour.+has no E2E proof/.test(reason),
      ),
      false,
    );
    assert.equal(report.reviewRequired, true);
    assert.equal(
      git("status", "--porcelain", "--", ".behaviorproof/catalogue.json"),
      "",
    );
    assert.match(
      readFileSync(path.join(out, "report.md"), "utf8"),
      /catalogue/,
    );

    const parsed = readCatalogue(
      readFileSync(path.join(root, ".behaviorproof/catalogue.json"), "utf8"),
    );

    assert.ok("entries" in parsed);

    // Only the two grading scripts this repository copies; other product
    // tests have their own catalogue entries.
    const catalogue = parsed.entries.filter((entry) =>
      entry.testIds.some((id) =>
        /^product-e2e\/(?:prose-titles|scoped-locators)-e2e\.ts::/.test(id),
      ),
    );

    writeFileSync(
      path.join(cwd, ".behaviorproof/catalogue.json"),
      JSON.stringify(catalogue),
    );
    git("add", ".behaviorproof/catalogue.json");
    git("commit", "-qm", "accept product grading wording");
    const accepted = git("rev-parse", "HEAD");

    writeFileSync(path.join(cwd, "README.md"), "# Documentation\n");
    git("add", "README.md");
    git("commit", "-qm", "add documentation");

    // Through the CLI with the fixture's environment, like the first capture:
    // in-process Git would inherit a caller's GIT_DIR.
    const docsBody = path.join(cwd, "docs-body.md");
    const docsFile = path.join(cwd, "docs-capture.json");

    writeFileSync(docsBody, "## Behaviour changes\n\nNone. Docs only.");

    const docsCaptured = spawnSync(
      process.execPath,
      [
        cli,
        "capture",
        "--cwd",
        cwd,
        "--base",
        accepted,
        "--head",
        "HEAD",
        "--pr-body-file",
        docsBody,
        "--out",
        docsFile,
      ],
      { encoding: "utf8", env },
    );

    assert.equal(docsCaptured.status, 0, docsCaptured.stderr);

    const docs = parseCaptureArtifact(
      JSON.parse(readFileSync(docsFile, "utf8")),
    );

    assert.deepEqual(docs.testChanges, []);
    assert.deepEqual(
      createBehaviourReport(docs, reviewDeterministically(docs))
        .hardFailureReasons,
      [],
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
