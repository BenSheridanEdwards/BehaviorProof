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
import { test, type TestContext } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = path.join(root, "bin/behaviorproof.mjs");

function unrelatedCheckout(t: TestContext) {
  const cwd = mkdtempSync(path.join(tmpdir(), "bp-unrelated-local-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(path.join(cwd, ".behaviorproof"));
  writeFileSync(path.join(cwd, ".behaviorproof/local.json"), "{");

  return cwd;
}

// No negative word, so word overlap may prove it (#610). The repository's
// own catalogue entry, bp-3791dad7, keeps the accepted wording.
const declaration =
  "- Given a PR changes only CI, docs or BehaviorProof setup, when its captured facts contain no blocking loss of proof, then the record groups those files in a short display and names any pending catalogue wording while policy stays the same.";

test("public CLI product E2E exercises compact records and protected approval paths", (t) => {
  const outside = unrelatedCheckout(t);

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      path.join(root, "product-e2e/compact-record-e2e.ts"),
    ],
    { encoding: "utf8", cwd: outside },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /CLI compact proof passed for fixture [a-f0-9]{40}\.\.[a-f0-9]{40}/,
  );
});

test("public CLI captures executable compact-record proof while retaining catalogue acceptance", (t) => {
  const cwd = mkdtempSync(
    path.join(tmpdir(), "behaviorproof-compact-proof-scope-"),
  );

  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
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
    writeFileSync(
      path.join(cwd, "product-e2e/compact-record-e2e.ts"),
      readFileSync(path.join(root, "product-e2e/compact-record-e2e.ts")),
    );
    git("add", ".");
    git("commit", "-qm", "add executable product proof");
    const head = git("rev-parse", "HEAD");
    const body = path.join(cwd, "body.md");
    writeFileSync(body, `## Behaviour changes\n\n${declaration}\n`);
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
      { encoding: "utf8" },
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

    assert.equal(artifact.head.tests.length, 1);
    assert.equal(artifact.head.tests[0]!.kind, "script");
    assert.ok(artifact.head.tests[0]!.assertions.length > 0);
    assert.notEqual(artifact.head.tests[0]!.guardOutcomesOnly, true);
    const out = path.join(cwd, "record");

    const rendered = spawnSync(
      process.execPath,
      [
        cli,
        "report",
        "--cwd",
        cwd,
        "--capture",
        captureFile,
        "--agent",
        "none",
        "--enforcement",
        "advisory",
        "--out",
        out,
      ],
      { encoding: "utf8", cwd: unrelatedCheckout(t) },
    );

    assert.equal(rendered.status, 0, rendered.stderr);

    const report: {
      behaviours: { declaredInPr: boolean; mapping: string }[];
      hardFailureReasons: string[];
      reviewRequired: boolean;
      hardFailure: boolean;
    } = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"));

    assert.equal(
      report.behaviours.filter(
        (item) => item.declaredInPr && item.mapping === "complete",
      ).length,
      1,
    );
    assert.equal(
      report.hardFailureReasons.some((reason) =>
        /Declared behaviour.+has no E2E proof/.test(reason),
      ),
      false,
    );
    assert.equal(report.reviewRequired, true);
    assert.equal(report.hardFailure, true);
    assert.equal(
      git("status", "--porcelain", "--", ".behaviorproof/catalogue.json"),
      "",
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
