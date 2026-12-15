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

// The four promises in the north star's "The record, in reading order".
const promises = [
  {
    script: "new-behaviour-record-e2e.ts",
    passed: "New behaviour record proof passed",
    declaration:
      "Given a pull request adds an end-to-end test, when a reviewer reads the record, then the test appears under “New behaviours proven by E2E” as a Given/When/Then sentence, followed by its file and title.",
  },
  {
    script: "changed-behaviour-record-e2e.ts",
    passed: "Changed behaviour record proof passed",
    declaration:
      "Given a pull request changes what an existing end-to-end test checks, when a reviewer reads the record, then the entry shows what the test checked before and what it checks now, in the pull request's own words when it declares the change, and says plainly when it does not, even when the pull request declares another test's change, while one declared sentence that covers several changed tests declares each of them, and the check fails or passes on the same undeclared changes the entries show.",
  },
  {
    script: "code-moved-record-e2e.ts",
    passed: "Code moved record proof passed",
    declaration:
      "Given a pull request changes production code under an accepted behaviour and leaves its test alone, when a reviewer reads the record, then that behaviour is listed under “Code changed under these behaviours”.",
  },
  {
    script: "lost-behaviour-record-e2e.ts",
    passed: "Lost behaviour record proof passed",
    declaration:
      "Given a pull request deletes an end-to-end test, when a reviewer reads the record, then the behaviour appears under “Behaviours no longer pinned”.",
  },
];

for (const promise of promises) {
  test(`public CLI product E2E ${promise.script} passes over disposable repositories`, () => {
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", path.join(root, "product-e2e", promise.script)],
      { encoding: "utf8", env: { ...process.env, GIT_DIR: "/dev/null" } },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      new RegExp(
        `${promise.passed} for fixture [a-f0-9]{40}\\.\\.[a-f0-9]{40}`,
      ),
    );
  });
}

test("public CLI captures the four record promise scripts as accepted E2E proof", () => {
  const cwd = mkdtempSync(
    path.join(tmpdir(), "behaviorproof-record-promises-scope-"),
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

    for (const { script } of promises)
      writeFileSync(
        path.join(cwd, "product-e2e", script),
        readFileSync(path.join(root, "product-e2e", script)),
      );

    // The scripts arrive with their accepted wording, as in this repository.
    const accepted = parseCatalogue(
      JSON.parse(
        readFileSync(path.join(root, ".behaviorproof/catalogue.json"), "utf8"),
      ),
    );

    writeFileSync(
      path.join(cwd, ".behaviorproof/catalogue.json"),
      JSON.stringify(
        accepted.filter((entry) =>
          entry.testIds.some((id) =>
            promises.some(({ script }) =>
              id.startsWith(`product-e2e/${script}::`),
            ),
          ),
        ),
      ),
    );
    git("add", ".");
    git("commit", "-qm", "add the record promise proofs");
    const head = git("rev-parse", "HEAD");
    const body = path.join(cwd, "body.md");
    writeFileSync(
      body,
      `## Behaviour changes\n\n${promises.map((promise) => `- ${promise.declaration}`).join("\n")}\n`,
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

    assert.equal(artifact.head.tests.length, promises.length);

    for (const fact of artifact.head.tests) {
      assert.equal(fact.kind, "script");
      assert.ok(fact.assertions.length > 0, fact.id);
      assert.notEqual(fact.guardOutcomesOnly, true, fact.id);
      assert.ok(
        accepted.some(
          (entry) =>
            entry.feature === "Reading the BehaviorProof record" &&
            entry.testIds.includes(fact.id),
        ),
        `${fact.id} has no accepted record wording`,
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
      { encoding: "utf8", env: gitEnvironment },
    );

    assert.equal(rendered.status, 0, rendered.stderr);
    const record = readFileSync(path.join(out, "report.md"), "utf8");
    assert.match(record, /^### ✅ New behaviours proven by E2E — 4$/m);

    for (const entry of accepted.filter(
      (item) => item.feature === "Reading the BehaviorProof record",
    ))
      if (artifact.head.tests.some((fact) => entry.testIds.includes(fact.id)))
        assert.ok(
          record.includes(
            `- **Given** ${entry.given}, **when** ${entry.when}, **then** ${entry.then.join(" and ")}.`,
          ),
          `${entry.key} is not shown in its accepted wording`,
        );

    const report: {
      behaviours: { declaredInPr: boolean; mapping: string }[];
      hardFailureReasons: string[];
    } = JSON.parse(readFileSync(path.join(out, "report.json"), "utf8"));

    assert.equal(
      report.behaviours.filter(
        (item) => item.declaredInPr && item.mapping === "complete",
      ).length,
      promises.length,
    );
    assert.equal(
      report.hardFailureReasons.some((reason) =>
        /Declared behaviour.+has no E2E proof/.test(reason),
      ),
      false,
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
