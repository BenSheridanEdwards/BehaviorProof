import { parseCatalogue } from "../src/artifact.js";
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
import { test } from "vitest";

// Git hooks export repository overrides that would redirect a fixture's Git commands.
const gitEnvironment = { ...process.env };

for (const name of execFileSync("git", ["rev-parse", "--local-env-vars"], {
  encoding: "utf8",
}).split(/\s+/)) {
  delete gitEnvironment[name];
}

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = path.join(root, "bin/behaviorproof.mjs");

const declaration =
  "- Given a full record, when its deterministic evidence is rendered, then its first answer says whether behaviour changed and how many declared behaviours have E2E proof.";

test("public CLI product E2E exercises full first answers and proof counts", () => {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", path.join(root, "product-e2e/headline-record-e2e.ts")],
    { encoding: "utf8", env: { ...process.env, GIT_DIR: "/dev/null" } },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /CLI headline proof passed for fixture [a-f0-9]{40}\.\.[a-f0-9]{40}/,
  );
});

test("public CLI captures executable headline proof while retaining catalogue acceptance", () => {
  const cwd = mkdtempSync(
    path.join(tmpdir(), "behaviorproof-headline-proof-scope-"),
  );

  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      env: gitEnvironment,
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
      path.join(cwd, "product-e2e/headline-record-e2e.ts"),
      readFileSync(path.join(root, "product-e2e/headline-record-e2e.ts")),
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
      { encoding: "utf8", env: gitEnvironment },
    );

    assert.equal(captured.status, 0, captured.stderr);

    const artifact: {
      head: {
        tests: {
          id: string;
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

    const accepted = parseCatalogue(
      JSON.parse(
        readFileSync(path.join(root, ".behaviorproof/catalogue.json"), "utf8"),
      ),
    );

    assert.ok(
      accepted.some((entry) =>
        entry.testIds.includes(artifact.head.tests[0]!.id),
      ),
    );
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
      { encoding: "utf8", env: gitEnvironment },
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
