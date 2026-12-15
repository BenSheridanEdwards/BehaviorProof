import assert from "node:assert/strict";
import { cli as runCli, git as runGit } from "./action-harness.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { tempDir } from "./temp-dir.js";
import { parseCaptureArtifact } from "../src/artifact.js";

function cli(command: string, options: Record<string, string>) {
  return runCli([
    command,
    ...Object.entries(options).flatMap(([key, value]) => [`--${key}`, value]),
  ]);
}

function fixture(t: TestContext) {
  const cwd = tempDir(t, "cucumber-results-");

  const git = (...args: string[]) => runGit(cwd, args);

  git("init", "-q");
  mkdirSync(path.join(cwd, ".behaviorproof"));
  writeFileSync(
    path.join(cwd, ".behaviorproof/config.json"),
    '{"cucumber":true}',
  );
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  writeFileSync(
    path.join(cwd, "shop.feature"),
    "Feature: Shop\n  Scenario: accepts payment\n    Given a basket\n    When I pay\n    Then payment succeeds\n  Scenario: refuses payment\n    Given a basket\n    When I pay\n    Then payment fails\n  Scenario: waits for payment\n    Given a basket\n    When I pay\n    Then payment waits\n",
  );
  git("add", ".");
  git("commit", "-qm", "scenarios");
  const sha = git("rev-parse", "HEAD");
  const report = path.join(cwd, "cucumber.json");
  writeFileSync(
    report,
    '[{"uri":"shop.feature","elements":[{"type":"scenario","name":"report title differs","line":2,"steps":[{"result":{"status":"passed","duration":2000000}}]},{"type":"scenario","name":"report title differs","line":6,"steps":[{"result":{"status":"failed","duration":2000000,"error_message":"payment refused"}}]},{"type":"scenario","name":"report title differs","line":10,"steps":[{"result":{"status":"skipped","duration":2000000}}]}]}]',
  );
  const out = path.join(cwd, "results.json");
  const capture = path.join(cwd, "capture.json");
  assert.equal(cli("capture", { cwd, base, out: capture }).status, 0);

  const run = (commit = sha) =>
    cli("results", { cwd, cucumber: report, commit, out });

  return { cwd, sha, report, out, capture, run };
}

test("results writes a passed, a failed and a skipped scenario under the IDs capture gives them", (t) => {
  const f = fixture(t);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  const written = JSON.parse(readFileSync(f.out, "utf8"));

  const facts = parseCaptureArtifact(
    JSON.parse(readFileSync(f.capture, "utf8")),
  ).head.tests;

  assert.equal(written.commitSha, f.sha);
  assert.equal(written.schemaVersion, 1);
  assert.deepEqual(
    written.rows,
    facts.map((fact, i) => ({
      testId: fact.id,
      path: "shop.feature",
      line: 2 + i * 4,
      outcome: ["passed", "failed", "did-not-run"][i],
      durationMs: 2,
      ...(i === 1 ? { message: "payment refused" } : {}),
    })),
  );
});

test("results refuses a Cucumber report it cannot read and writes nothing", (t) => {
  const f = fixture(t);

  for (const content of ["not JSON", '{"wrong":true}']) {
    writeFileSync(f.report, content);
    const result = f.run();
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Invalid input|Cucumber|cucumber|JSON/);
    assert.equal(existsSync(f.out), false);
  }
});

test("results needs the commit the tests ran on", (t) => {
  const f = fixture(t);
  const result = cli("results", { cucumber: f.report, out: f.out });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /--commit/);
  assert.match(result.stderr, /Usage:/);
  assert.equal(existsSync(f.out), false);
});

for (const kind of [
  "background",
  "before",
  "after",
  "background before",
  "background after",
] as const) {
  test(`a failing ${kind === "background" ? kind : `${kind.replace("before", "Before").replace("after", "After")} hook`} fails the scenario it ran for`, (t) => {
    const f = fixture(t);

    const failed = {
      result: { status: "failed", error_message: "setup or cleanup failed" },
    };

    const scenario = {
      type: "scenario",
      name: "accepts payment",
      line: 2,
      steps: [{ result: { status: "passed" } }],
      ...(["before", "after"].includes(kind) ? { [kind]: [failed] } : {}),
    };

    writeFileSync(
      f.report,
      JSON.stringify([
        {
          uri: "shop.feature",
          elements: [
            ...(kind.startsWith("background")
              ? [
                  {
                    type: "background",
                    name: "basket",
                    line: 1,
                    steps: kind === "background" ? [failed] : [],
                    ...(kind === "background before"
                      ? { before: [failed] }
                      : {}),
                    ...(kind === "background after" ? { after: [failed] } : {}),
                  },
                ]
              : []),
            scenario,
            { ...scenario, line: 6, before: [], after: [] },
          ],
        },
      ]),
    );
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    const written = JSON.parse(readFileSync(f.out, "utf8"));
    assert.equal(written.rows.length, 2);
    assert.equal(written.rows[1].outcome, "passed");
    assert.equal(written.rows[0].outcome, "failed");
    assert.equal(written.rows[0].message, "setup or cleanup failed");
  });
}

test("an element at a line that starts no scenario is named and skipped", (t) => {
  const f = fixture(t);
  writeFileSync(
    f.report,
    JSON.stringify([
      {
        uri: "shop.feature",
        elements: [{ type: "scenario", name: "unknown", line: 4, steps: [] }],
      },
    ]),
  );
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(f.out, "utf8")).rows, []);
  assert.match(result.stderr, /no captured scenario starts at this line/);
});

for (const skipped of [false, true]) {
  test(`an outline ends before another payment and ${skipped ? "its skipped row stays unproven" : "its worst row wins"}`, (t) => {
    const f = fixture(t);
    writeFileSync(
      path.join(f.cwd, "shop.feature"),
      "Feature: Shop\n  Scenario Outline: accepts payment\n    Given a basket\n    When I pay <amount>\n    Then payment succeeds\n    Examples:\n      | amount |\n      | 1 |\n      | 2 |\n  Scenario: another payment\n    Given a basket\n    When I pay\n    Then payment succeeds\n",
    );
    writeFileSync(
      f.report,
      JSON.stringify([
        {
          uri: "shop.feature",
          elements: (skipped ? [8, 10] : [8, 9, 10]).map((line) => ({
            type: "scenario",
            name: "row",
            line,
            steps: [
              {
                result: {
                  status:
                    line === 10
                      ? "passed"
                      : skipped
                        ? "skipped"
                        : line === 8
                          ? "passed"
                          : "failed",
                },
              },
            ],
          })),
        },
      ]),
    );
    runGit(f.cwd, ["add", "shop.feature"]);
    runGit(f.cwd, ["commit", "-qm", "outline"]);
    const sha = runGit(f.cwd, ["rev-parse", "HEAD"]);
    assert.equal(
      cli("capture", { cwd: f.cwd, base: f.sha, out: f.capture }).status,
      0,
    );
    const result = f.run(sha);
    assert.equal(result.status, 0, result.stderr);
    const rows = JSON.parse(readFileSync(f.out, "utf8")).rows;

    const facts = parseCaptureArtifact(
      JSON.parse(readFileSync(f.capture, "utf8")),
    ).head.tests;

    assert.equal(rows.length, skipped ? 2 : 3);
    assert.equal(
      rows.at(-1).testId,
      facts.find((fact) => fact.title === "another payment")?.id,
    );
    assert.notEqual(rows[0].testId, rows.at(-1).testId);

    if (!skipped) assert.equal(rows[0].testId, rows[1].testId);
    assert.deepEqual(
      rows.map((row: { outcome: string }) => row.outcome),
      skipped ? ["did-not-run", "passed"] : ["passed", "failed", "passed"],
    );
    const out = path.join(f.cwd, "record");

    const input = path.join(f.cwd, "results-input.json");

    writeFileSync(
      input,
      JSON.stringify({
        workflow: "tests",
        artifact: "results",
        file: "results.json",
      }),
    );

    const report = cli("report", {
      "head-sha": sha,
      capture: f.capture,
      results: input,
      out,
      agent: "none",
    });

    assert.equal(report.status, 0, report.stderr);

    const joined = JSON.parse(
      readFileSync(path.join(out, "report.json"), "utf8"),
    ).results.joined;

    assert.equal(
      joined.find((row: { testId: string }) => row.testId === rows[0].testId)
        .outcome,
      skipped ? "did-not-run" : "failed",
    );

    assert.match(
      readFileSync(path.join(out, "report.md"), "utf8"),
      skipped ? /test that does not run/i : /failed/i,
    );
    assert.match(
      readFileSync(path.join(out, "report.md"), "utf8"),
      /New behaviours proven by E2E(?:(?!\n##)[\s\S])*another payment/,
    );
  });
}

test("the last outline skips a report row beyond the feature file", (t) => {
  const f = fixture(t);
  writeFileSync(
    path.join(f.cwd, "shop.feature"),
    "Feature: Shop\n  Scenario Outline: payment\n    Given a basket\n    When I pay <amount>\n    Then payment succeeds\n    Examples:\n      | amount |\n      | 1 |\n",
  );
  writeFileSync(
    f.report,
    JSON.stringify([
      {
        uri: "shop.feature",
        elements: [
          {
            type: "scenario",
            name: "outside",
            line: 500,
            steps: [{ result: { status: "passed" } }],
          },
        ],
      },
    ]),
  );
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(f.out, "utf8")).rows, []);
  assert.match(result.stderr, /no captured scenario starts at this line/);
});

for (const status of ["undefined", "pending"]) {
  test(`a ${status} step makes the scenario unbuilt, and the record lists it as stated but not proven`, (t) => {
    const f = fixture(t);
    const data = JSON.parse(readFileSync(f.report, "utf8"));
    data[0].elements[0].steps[0].result.status = status;
    writeFileSync(f.report, JSON.stringify(data));
    assert.equal(f.run().status, 0);
    assert.equal(
      JSON.parse(readFileSync(f.out, "utf8")).rows[0].outcome,
      "unbuilt",
    );
    const input = path.join(f.cwd, "input.json");
    writeFileSync(
      input,
      JSON.stringify({
        workflow: "tests",
        artifact: "results",
        file: "results.json",
      }),
    );
    const out = path.join(f.cwd, "record");

    const report = cli("report", {
      "head-sha": f.sha,
      capture: f.capture,
      results: input,
      out,
      agent: "none",
    });

    assert.equal(report.status, 0, report.stderr);
    assert.match(
      readFileSync(path.join(out, "report.md"), "utf8"),
      /stated but not proven/i,
    );
  });
}

test("a pending step with a failed step before it is failed", (t) => {
  const f = fixture(t);
  const data = JSON.parse(readFileSync(f.report, "utf8"));
  data[0].elements[0].steps = [
    { result: { status: "failed", error_message: "payment failed" } },
    { result: { status: "pending" } },
  ];
  writeFileSync(f.report, JSON.stringify(data));
  assert.equal(f.run().status, 0);
  assert.equal(
    JSON.parse(readFileSync(f.out, "utf8")).rows[0].outcome,
    "failed",
  );
});

test("results writes Background first, carries keywords and counts distinct asserted fields", (t) => {
  const f = fixture(t);

  const attachment = (
    value: (string | number)[] | { amount: boolean },
    mime_type = "application/vnd.behaviorproof.asserted+json",
  ) => ({
    data: Buffer.from(JSON.stringify(value)).toString("base64"),
    mime_type,
  });

  const step = (keyword: string, line: number, embeddings?: unknown[]) => ({
    keyword,
    line,
    result: { status: "passed" },
    ...(embeddings ? { embeddings } : {}),
  });

  const steps = [
    step("When ", 4),
    step("Then ", 5, [
      attachment(["amount", "currency"]),
      attachment(["amount"]),
    ]),
    step("And ", 6),
    step("But ", 7, [
      attachment(["ignored"], "text/plain"),
      attachment({ amount: true }),
      attachment(["amount", 3]),
    ]),
  ];

  const hook = {
    hidden: true,
    keyword: "Before",
    result: { status: "passed" },
  };

  const write = (parts: unknown[]) =>
    writeFileSync(
      f.report,
      JSON.stringify([
        {
          uri: "shop.feature",
          elements: [
            {
              type: "background",
              name: "setup",
              line: 1,
              steps: [step("Given ", 3)],
            },
            {
              type: "scenario",
              name: "payment",
              line: 2,
              before: [hook],
              after: [hook],
              steps: parts,
            },
          ],
        },
      ]),
    );

  write([hook, ...steps, { ...hook, keyword: "After" }]);
  assert.equal(f.run().status, 0);
  assert.deepEqual(JSON.parse(readFileSync(f.out, "utf8")).rows[0].steps, [
    { line: 3, keyword: "Given", outcome: "passed" },
    { line: 4, keyword: "When", outcome: "passed" },
    { line: 5, keyword: "Then", outcome: "passed", asserted: 2 },
    { line: 6, keyword: "Then", outcome: "passed" },
    { line: 7, keyword: "Then", outcome: "passed" },
  ]);

  for (const parts of [
    [...steps, { result: { status: "passed" } }],
    [...steps, step("Unknown", 8)],
    Array.from({ length: 100 }, () => step("Then", 5)),
  ]) {
    write(parts);
    assert.equal(f.run().status, 0);
    const row = JSON.parse(readFileSync(f.out, "utf8")).rows[0];
    assert.equal(row.outcome, "passed");
    assert.equal(Object.hasOwn(row, "steps"), false);
  }
});
