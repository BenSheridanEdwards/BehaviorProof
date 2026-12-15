import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "vitest";

import {
  bindResults,
  COLLAPSE_ORDER,
  joinResults,
  readResults,
  readResultsFile,
  RESULTS_LIMITS,
  type ResultOutcome,
  type ResultRow,
  type ResultsArtifact,
  type ResultsRun,
} from "../src/results.js";
import { zip, type Entry } from "./hostile-zip.js";

// The results contract, at its one seam. Every input is synthetic and
// nothing touches the network. The reasons are copied from
// .agents/ARCHITECTURE.md ("The results file").

const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const REPOSITORY = "acme/sessions";
const NAME = "test-results";
const CAP = 10 * 1024 * 1024;

function run(overrides: Partial<ResultsRun> = {}): ResultsRun {
  return {
    id: 501,
    url: "https://github.com/acme/sessions/actions/runs/501",
    event: "pull_request",
    repository: REPOSITORY,
    headSha: HEAD,
    attempt: 1,
    status: "completed",
    attemptStartedAt: "2026-10-08T10:00:00Z",
    workflowPath: ".github/workflows/tests.yml",
    ...overrides,
  };
}

function artifact(overrides: Partial<ResultsArtifact> = {}): ResultsArtifact {
  return {
    id: 9001,
    runId: 501,
    name: NAME,
    sizeInBytes: 200,
    createdAt: "2026-10-08T10:05:00Z",
    expired: false,
    ...overrides,
  };
}

const ROWS = [
  { testId: "e2e/pay.spec.ts::0123456789ab", outcome: "passed" },
  {
    testId: "features/payment.feature::ba9876543210",
    outcome: "timed-out",
    path: "features/payment.feature",
    line: 12,
    message: "waiting for PaymentCompleted",
    durationMs: 5000,
  },
];

type ResultsOverrides = {
  schemaVersion?: number;
  commitSha?: string;
  extra?: boolean;
  rows?: (Partial<Omit<ResultRow, "outcome">> & {
    outcome?: string;
    extra?: boolean;
  })[];
};

function resultsJson(overrides: ResultsOverrides = {}): string {
  return JSON.stringify({
    schemaVersion: 1,
    commitSha: HEAD,
    rows: ROWS,
    ...overrides,
  });
}

function oneFile(text: string, entry: Partial<Entry> = {}): Buffer {
  return zip([{ name: "results.json", data: Buffer.from(text), ...entry }]);
}

function read(
  bytes: Buffer,
  input: { runs?: ResultsRun[]; artifacts?: ResultsArtifact[] } = {},
) {
  return readResults({
    headSha: HEAD,
    repository: REPOSITORY,
    artifactName: NAME,
    runs: input.runs ?? [run()],
    artifacts: input.artifacts ?? [artifact({ sizeInBytes: bytes.length })],
    bytes,
  });
}

function reason(result: ReturnType<typeof readResults>): string {
  assert.equal(result.readable, false, JSON.stringify(result));

  return result.readable ? "" : result.reason;
}

test("the reasons and the file contract are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  const section = architecture.slice(
    architecture.indexOf("**The results file.**"),
  );

  for (const text of [
    "no pull_request run of the test workflow",
    "no pull_request run of the test workflow in this repository",
    "no run of the test workflow for the head commit",
    "no completed run of the test workflow for the head commit",
    "the run has no results artifact",
    "the results artifact is from another attempt of the run",
    "the results artifact has expired",
    "the results artifact declares N bytes, more than the 10,485,760-byte cap",
    "the downloaded artifact has N bytes, more than the 10,485,760-byte cap",
    "the artifact is not a readable zip archive",
    "the archive holds N entries, not exactly one",
    "the archive entry's path escapes the archive",
    "the archive entry is a link",
    "the archive entry is not a regular file",
    "the archive entry is not a .json file",
    "the archive entry is encrypted or uses an unsupported compression method",
    "the archive entry declares N bytes, more than the 10,485,760-byte cap",
    "the archive entry's local and central headers disagree",
    "the archive entry unpacks to more than the 10,485,760-byte cap",
    "the archive entry declares N bytes but unpacks to M",
    "the archive entry fails its CRC-32 check",
    "the results are not valid UTF-8 JSON",
    "the results fail the schema at <path>: <zod issue code>",
    "the results are for another commit",
    "passed",
    "failed",
    "timed-out",
    "did-not-run",
  ])
    assert.ok(section.includes(`\`${text}\``), text);
  assert.equal(RESULTS_LIMITS.bytes, CAP);
  assert.equal(RESULTS_LIMITS.rows, 100_000);
});

test("a well-formed artifact for the right run, attempt and commit gives readable results", () => {
  const bytes = oneFile(resultsJson());
  assert.deepEqual(read(bytes), {
    readable: true,
    runId: 501,
    runUrl: "https://github.com/acme/sessions/actions/runs/501",
    attempt: 1,
    workflowPath: ".github/workflows/tests.yml",
    artifactSha256: createHash("sha256").update(bytes).digest("hex"),
    commitSha: HEAD,
    rows: ROWS,
  });
});

test("a stored entry, and a deflated one with a data descriptor as streaming zip writers produce, both read", () => {
  for (const entry of [{ method: 0 as const }, { dataDescriptor: true }]) {
    const result = read(oneFile(resultsJson(), entry));
    assert.equal(result.readable, true, JSON.stringify(result));
  }
});

test("binding refuses a wrong event, another repository, a wrong head SHA and an unfinished run, each with its own reason", () => {
  const bytes = oneFile(resultsJson());

  const cases: [ResultsRun, string][] = [
    [run({ event: "push" }), "no pull_request run of the test workflow"],
    [
      run({ repository: "fork/sessions" }),
      "no pull_request run of the test workflow in this repository",
    ],
    [
      run({ headSha: OTHER }),
      "no run of the test workflow for the head commit",
    ],
    [
      run({ status: "in_progress" }),
      "no completed run of the test workflow for the head commit",
    ],
  ];

  for (const [candidate, expected] of cases)
    assert.equal(reason(read(bytes, { runs: [candidate] })), expected);
  assert.equal(
    reason(read(bytes, { runs: [] })),
    "no pull_request run of the test workflow",
  );
});

test("the latest completed attempt wins, and a re-run's results replace the earlier attempt's instead of mixing with them", () => {
  const first = run({ attempt: 1, attemptStartedAt: "2026-10-08T10:00:00Z" });
  const second = run({ attempt: 2, attemptStartedAt: "2026-10-08T11:00:00Z" });
  const old = artifact({ id: 1, createdAt: "2026-10-08T10:05:00Z" });
  const fresh = artifact({ id: 2, createdAt: "2026-10-08T11:05:00Z" });

  const bound = (runs: ResultsRun[], artifacts: ResultsArtifact[]) =>
    bindResults({
      headSha: HEAD,
      repository: REPOSITORY,
      artifactName: NAME,
      runs,
      artifacts,
    });

  // Both attempts finished: the second's artifact, never the first's.
  const both = bound([first, second], [old, fresh]);
  assert.ok(both.bound, JSON.stringify(both));
  assert.equal(both.run.attempt, 2);
  assert.equal(both.artifact.id, 2);
  // The second attempt uploaded nothing: the first's artifact is not reused.
  assert.deepEqual(bound([first, second], [old]), {
    bound: false,
    reason: "the results artifact is from another attempt of the run",
  });

  // The second attempt is still running: the first attempt's results stand,
  // and an artifact the running attempt has already uploaded is not mixed in.
  const running = run({
    attempt: 2,
    status: "in_progress",
    attemptStartedAt: "2026-10-08T11:00:00Z",
  });

  const settled = bound([first, running], [old, fresh]);
  assert.ok(settled.bound, JSON.stringify(settled));
  assert.equal(settled.run.attempt, 1);
  assert.equal(settled.artifact.id, 1);

  // A newer run for the same commit (a re-triggered workflow) wins too.
  const later = run({
    id: 777,
    url: "https://github.com/acme/sessions/actions/runs/777",
    attemptStartedAt: "2026-10-08T12:00:00Z",
  });

  const newer = bound(
    [first, later],
    [artifact({ id: 3, runId: 777, createdAt: "2026-10-08T12:05:00Z" })],
  );

  assert.ok(newer.bound, JSON.stringify(newer));
  assert.equal(newer.run.id, 777);

  // Among several artifacts with the name, the newest from the attempt wins.
  const two = bound(
    [first],
    [old, artifact({ id: 4, createdAt: "2026-10-08T10:06:00Z" })],
  );

  assert.ok(two.bound);
  assert.equal(two.artifact.id, 4);
});

test("a missing, expired, misnamed or other run's artifact gives no results", () => {
  const bytes = oneFile(resultsJson());
  assert.equal(
    reason(read(bytes, { artifacts: [] })),
    "the run has no results artifact",
  );
  assert.equal(
    reason(read(bytes, { artifacts: [artifact({ name: "coverage" })] })),
    "the run has no results artifact",
  );
  assert.equal(
    reason(read(bytes, { artifacts: [artifact({ runId: 502 })] })),
    "the run has no results artifact",
  );
  assert.equal(
    reason(
      read(bytes, {
        artifacts: [artifact({ sizeInBytes: bytes.length, expired: true })],
      }),
    ),
    "the results artifact has expired",
  );
});

test("the 10 MiB cap: declared size at the cap binds and one over does not; downloaded bytes over the cap are refused", () => {
  const input = (sizeInBytes: number) => ({
    headSha: HEAD,
    repository: REPOSITORY,
    artifactName: NAME,
    runs: [run()],
    artifacts: [artifact({ sizeInBytes })],
  });

  assert.equal(bindResults(input(CAP)).bound, true);
  assert.deepEqual(bindResults(input(CAP + 1)), {
    bound: false,
    reason:
      "the results artifact declares 10,485,761 bytes, more than the 10,485,760-byte cap",
  });
  const big = Buffer.alloc(CAP + 1);
  assert.equal(
    reason(read(big, { artifacts: [artifact({ sizeInBytes: 100 })] })),
    "the downloaded artifact has 10,485,761 bytes, more than the 10,485,760-byte cap",
  );
});

test("the unpacked size: an entry of exactly 10 MiB reads, and one byte over is refused whether it declares the size or lies about it", () => {
  const atCap = resultsJson().padEnd(CAP, " ");
  assert.equal(Buffer.byteLength(atCap), CAP);
  assert.equal(read(oneFile(atCap)).readable, true);
  const over = `${atCap} `;
  assert.equal(
    reason(read(oneFile(over))),
    "the archive entry declares 10,485,761 bytes, more than the 10,485,760-byte cap",
  );
  // A bomb that declares a small size is stopped while inflating.
  assert.equal(
    reason(read(oneFile(over, { declaredSize: 100 }))),
    "the archive entry unpacks to more than the 10,485,760-byte cap",
  );
});

test("an archive that is not exactly one regular JSON file inside the archive gives no results", () => {
  const json = Buffer.from(resultsJson());

  const cases: [Buffer, string][] = [
    [Buffer.from("not a zip"), "the artifact is not a readable zip archive"],
    [
      oneFile(resultsJson()).subarray(0, 40),
      "the artifact is not a readable zip archive",
    ],
    [zip([]), "the archive holds 0 entries, not exactly one"],
    [
      zip([
        { name: "results.json", data: json },
        { name: "extra.json", data: json },
      ]),
      "the archive holds 2 entries, not exactly one",
    ],
    [
      zip([{ name: "../results.json", data: json }]),
      "the archive entry's path escapes the archive",
    ],
    [
      zip([{ name: "/etc/results.json", data: json }]),
      "the archive entry's path escapes the archive",
    ],
    [
      zip([{ name: "C:results.json", data: json }]),
      "the archive entry's path escapes the archive",
    ],
    [
      zip([{ name: "dir\\..\\results.json", data: json }]),
      "the archive entry's path escapes the archive",
    ],
    [
      zip([
        {
          name: "results.json",
          data: Buffer.from("/etc/passwd"),
          externalAttributes: (0o120777 << 16) >>> 0,
        },
      ]),
      "the archive entry is a link",
    ],
    [
      zip([
        {
          name: "results.json/",
          data: Buffer.alloc(0),
          externalAttributes: ((0o040755 << 16) | 0x10) >>> 0,
        },
      ]),
      "the archive entry is not a regular file",
    ],
    [
      zip([{ name: "results.txt", data: json }]),
      "the archive entry is not a .json file",
    ],
    [
      oneFile(resultsJson(), { flags: 0x1 }),
      "the archive entry is encrypted or uses an unsupported compression method",
    ],
    [
      oneFile(resultsJson(), { localName: "other.json" }),
      "the archive entry's local and central headers disagree",
    ],
    [
      oneFile(resultsJson(), { declaredSize: json.length + 5 }),
      `the archive entry declares ${json.length + 5} bytes but unpacks to ${json.length}`,
    ],
    [
      oneFile(resultsJson(), { crc: 12345 }),
      "the archive entry fails its CRC-32 check",
    ],
  ];

  for (const [bytes, expected] of cases)
    assert.equal(reason(read(bytes)), expected);
});

test("contents that are not valid JSON, fail the strict schema, or name another commit give no results, each with its own reason", () => {
  const rows = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      testId: `t${index}`,
      outcome: "passed",
    }));

  const cases: [string | Buffer, string][] = [
    ["{", "the results are not valid UTF-8 JSON"],
    [Buffer.from([0x7b, 0xff, 0x7d]), "the results are not valid UTF-8 JSON"],
    [
      resultsJson({ extra: true }),
      "the results fail the schema at the top level: unrecognized_keys",
    ],
    [
      resultsJson({ rows: [{ ...ROWS[0], extra: true }] }),
      "the results fail the schema at rows.0: unrecognized_keys",
    ],
    [
      resultsJson({ rows: [{ testId: "t", outcome: "skipped" }] }),
      "the results fail the schema at rows.0.outcome: invalid_value",
    ],
    [
      resultsJson({ schemaVersion: 2 }),
      "the results fail the schema at schemaVersion: invalid_value",
    ],
    [
      resultsJson({ rows: rows(100_001) }),
      "the results fail the schema at rows: too_big",
    ],
    [
      resultsJson({ rows: [{ testId: "x".repeat(4_097), outcome: "passed" }] }),
      "the results fail the schema at rows.0.testId: too_big",
    ],
    [
      resultsJson({ rows: [{ testId: "t", outcome: "failed", line: 0 }] }),
      "the results fail the schema at rows.0.line: too_small",
    ],
    [
      resultsJson({
        rows: [{ testId: "t", outcome: "failed", durationMs: 1.5 }],
      }),
      "the results fail the schema at rows.0.durationMs: invalid_type",
    ],
    [
      resultsJson({ commitSha: HEAD.toUpperCase() }),
      "the results fail the schema at commitSha: invalid_format",
    ],
    [resultsJson({ commitSha: OTHER }), "the results are for another commit"],
  ];

  for (const [text, expected] of cases) {
    const data = Buffer.isBuffer(text) ? text : Buffer.from(text);
    assert.equal(reason(read(zip([{ name: "results.json", data }]))), expected);
  }

  // 100,000 rows is the cap, not past it.
  assert.equal(
    read(oneFile(resultsJson({ rows: rows(100_000) }))).readable,
    true,
  );
});

test("no hostile input throws past the module", () => {
  const hostile = [
    Buffer.alloc(0),
    Buffer.from([0x50, 0x4b, 0x05, 0x06]),
    oneFile(resultsJson()).subarray(0, -10),
    Buffer.concat([Buffer.alloc(100, 0xff), oneFile(resultsJson())]),
  ];

  for (const bytes of hostile)
    assert.doesNotThrow(() => read(bytes), String(bytes.length));
  assert.doesNotThrow(() =>
    readResults({
      headSha: HEAD,
      repository: REPOSITORY,
      artifactName: NAME,
      runs: [run({ attemptStartedAt: "not a date" })],
      artifacts: [artifact()],
      bytes: oneFile(resultsJson()),
    }),
  );
});

test("the module has no network access and never writes a file: it imports only hashing, inflating and zod", () => {
  const source = readFileSync("src/results.ts", "utf8");
  const imports = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(imports)].sort(), [
    "node:crypto",
    "node:zlib",
    "zod",
  ]);
  assert.doesNotMatch(source, /\brequire\(|import\(|process\.|fetch\(/);
});

test("results reach the report only through the report command's --results input, which the action's lookup step alone fills", () => {
  // Results feed into policy through the report command; the lookup
  // step is the only part of the action that names the results module.
  for (const file of ["src/github-report.ts", "src/report.ts"])
    assert.doesNotMatch(
      readFileSync(file, "utf8"),
      /results\.js|readResults|bindResults|joinResults|--results/,
      file,
    );
  const action = readFileSync("action.yml", "utf8");
  assert.equal([...action.matchAll(/dist\/results\.js/g)].length, 1);
  // The lookup step hands bindResults to the shared lookup once, and no
  // other step names it.
  assert.equal([...action.matchAll(/bind: bindResults,/g)].length, 1);

  const lookupStep = action.slice(
    action.indexOf("    - id: results\n"),
    action.indexOf("    - id: coverage\n"),
  );

  assert.equal(
    [...action.matchAll(/bindResults/g)].length,
    [...lookupStep.matchAll(/bindResults/g)].length,
    "bindResults only in the results lookup step",
  );
  assert.doesNotMatch(action, /readResults|joinResults/);
  assert.equal(
    [...action.matchAll(/--results/g)].length,
    1,
    "one --results, from the lookup's output",
  );
  const cli = readFileSync("src/cli.ts", "utf8");
  assert.match(cli, /const results = readOptional\(opts\.results,/);
  assert.equal(
    [...cli.matchAll(/readResults\(|readResultsFile\(|bindResults\(/g)].length,
    3,
  );
  assert.match(readFileSync("src/policy.ts", "utf8"), /joinResults\(/);
});

// Joining readable results to captured tests, at the same seam. The
// rules are copied from .agents/ARCHITECTURE.md ("Joining results to captured
// tests").

const PAYS = "features/payment.feature::ba9876543210";
const REFUNDS = "features/refund.feature::0f0f0f0f0f0f";
const BROWSER = "e2e/pay.spec.ts::0123456789ab";

// The head ref's captured tests: two that need results and one browser test.
const CAPTURED = [
  {
    id: PAYS,
    path: "features/payment.feature",
    line: 12,
    needsResults: true as const,
  },
  {
    id: REFUNDS,
    path: "features/refund.feature",
    line: 3,
    needsResults: true as const,
  },
  { id: BROWSER, path: "e2e/pay.spec.ts", line: 7 },
];

function readable(rows: ResultRow[]) {
  return { readable: true as const, rows };
}

const NO_RESULTS = {
  readable: false as const,
  reason: "no run of the test workflow for the head commit",
};

function row(
  testId: string,
  outcome: ResultOutcome,
  extra: Partial<ResultRow> = {},
): ResultRow {
  return { testId, outcome, ...extra };
}

function outcomeOf(join: ReturnType<typeof joinResults>, testId: string) {
  return join.joined.find((joined) => joined.testId === testId)?.outcome;
}

test("a row joins a captured test only by test ID: another line still joins, the same line with another ID is unmatched", () => {
  const moved = row(PAYS, "passed", {
    path: "features/payment.feature",
    line: 99,
  });

  const sameLine = row("features/payment.feature::ffffffffffff", "passed", {
    path: "features/payment.feature",
    line: 12,
  });

  const join = joinResults(CAPTURED, readable([moved, sameLine]));
  assert.deepEqual(
    join.joined.find((joined) => joined.testId === PAYS),
    {
      testId: PAYS,
      outcome: "passed",
      readByPolicy: true,
      path: "features/payment.feature",
      line: 99,
    },
  );
  assert.deepEqual(join.unmatched, [sameLine]);
});

test("several rows for one test collapse worst-wins in the fixed order timed out, failed, passed, did not run, in every combination", () => {
  assert.deepEqual(COLLAPSE_ORDER, [
    "timed-out",
    "failed",
    "unbuilt",
    "passed",
    "did-not-run",
  ]);

  const expected: [ResultOutcome[], ResultOutcome][] = [
    [["timed-out"], "timed-out"],
    [["failed"], "failed"],
    [["passed"], "passed"],
    [["did-not-run"], "did-not-run"],
    [["passed", "timed-out"], "timed-out"],
    [["passed", "failed"], "failed"],
    [["did-not-run", "passed"], "passed"],
    [["failed", "timed-out"], "timed-out"],
    [["did-not-run", "timed-out"], "timed-out"],
    [["did-not-run", "failed"], "failed"],
    [["passed", "passed"], "passed"],
    [["did-not-run", "did-not-run"], "did-not-run"],
    [["passed", "did-not-run", "failed"], "failed"],
    [["passed", "did-not-run", "failed", "timed-out"], "timed-out"],
  ];

  for (const [outcomes, winner] of expected)
    for (const order of [outcomes, [...outcomes].reverse()]) {
      const join = joinResults(
        CAPTURED,
        readable(order.map((outcome) => row(PAYS, outcome))),
      );

      assert.equal(outcomeOf(join, PAYS), winner, order.join(" + "));
    }
});

test("rows from several shards and projects collapse across the whole file, keeping the first winning row's provenance, message and duration", () => {
  const join = joinResults(
    CAPTURED,
    readable([
      row(PAYS, "passed", { path: "features/payment.feature", line: 12 }),
      row(REFUNDS, "passed"),
      row(PAYS, "timed-out", {
        line: 13,
        message: "first timeout",
        durationMs: 5000,
      }),
      row(PAYS, "failed", { message: "a failure" }),
      row(PAYS, "timed-out", {
        line: 14,
        message: "second timeout",
        durationMs: 9000,
      }),
    ]),
  );

  assert.deepEqual(join.joined, [
    {
      testId: PAYS,
      outcome: "timed-out",
      readByPolicy: true,
      line: 13,
      message: "first timeout",
      durationMs: 5000,
    },
    { testId: REFUNDS, outcome: "passed", readByPolicy: true },
  ]);
  assert.deepEqual(join.unmatched, []);
});

test("with readable results a test that needs results and has no row did not run; with no results it has no results, never did not run", () => {
  const withResults = joinResults(CAPTURED, readable([row(PAYS, "passed")]));
  assert.deepEqual(withResults.joined, [
    { testId: PAYS, outcome: "passed", readByPolicy: true },
    { testId: REFUNDS, outcome: "did-not-run", readByPolicy: true },
  ]);
  assert.deepEqual(
    joinResults(CAPTURED, readable([])).joined.map((joined) => joined.outcome),
    ["did-not-run", "did-not-run"],
  );

  const without = joinResults(CAPTURED, NO_RESULTS);
  assert.deepEqual(without, {
    joined: [
      { testId: PAYS, outcome: "no-results", readByPolicy: true },
      { testId: REFUNDS, outcome: "no-results", readByPolicy: true },
    ],
    unmatched: [],
  });
});

test("unmatched rows are listed in results order and change nothing else; results never add a test", () => {
  const rows = [
    row(PAYS, "failed", { message: "boom" }),
    row(BROWSER, "passed"),
  ];

  const strangers = [
    row("features/ghost.feature::111111111111", "passed"),
    row("features/ghost.feature::222222222222", "timed-out"),
    row("features/ghost.feature::111111111111", "failed"),
  ];

  const plain = joinResults(CAPTURED, readable(rows));

  const mixed = joinResults(
    CAPTURED,
    readable([
      strangers[0]!,
      ...rows.slice(0, 1),
      strangers[1]!,
      ...rows.slice(1),
      strangers[2]!,
    ]),
  );

  assert.deepEqual(mixed.joined, plain.joined);
  assert.deepEqual(plain.unmatched, []);
  assert.deepEqual(mixed.unmatched, strangers);
  const captured = new Set(CAPTURED.map((test) => test.id));

  for (const joined of mixed.joined) assert.ok(captured.has(joined.testId));
});

test("rows for a browser test are joined and marked as not read by policy, never unmatched; a browser test with no row has no entry", () => {
  const join = joinResults(
    CAPTURED,
    readable([
      row(BROWSER, "passed", { line: 7 }),
      row(BROWSER, "failed", { message: "flaky" }),
    ]),
  );

  assert.deepEqual(
    join.joined.find((joined) => joined.testId === BROWSER),
    {
      testId: BROWSER,
      outcome: "failed",
      readByPolicy: false,
      message: "flaky",
    },
  );
  assert.deepEqual(join.unmatched, []);
  assert.equal(
    joinResults(CAPTURED, readable([])).joined.some(
      (joined) => joined.testId === BROWSER,
    ),
    false,
  );
  assert.deepEqual(joinResults([CAPTURED[2]!], NO_RESULTS), {
    joined: [],
    unmatched: [],
  });
});

test("a test ID captured twice joins once, read by policy when any capture of it needs results", () => {
  const join = joinResults(
    [
      { id: BROWSER },
      { id: PAYS, needsResults: true as const },
      { id: BROWSER, needsResults: true as const },
    ],
    readable([row(BROWSER, "passed")]),
  );

  assert.deepEqual(join.joined, [
    { testId: BROWSER, outcome: "passed", readByPolicy: true },
    { testId: PAYS, outcome: "did-not-run", readByPolicy: true },
  ]);
});

test("the join takes exactly what readResults returns, readable or not", () => {
  const ok = read(oneFile(resultsJson()));
  assert.equal(ok.readable, true);
  assert.deepEqual(joinResults(CAPTURED, ok), {
    joined: [
      {
        testId: PAYS,
        outcome: "timed-out",
        readByPolicy: true,
        path: "features/payment.feature",
        line: 12,
        message: "waiting for PaymentCompleted",
        durationMs: 5000,
      },
      { testId: REFUNDS, outcome: "did-not-run", readByPolicy: true },
      { testId: BROWSER, outcome: "passed", readByPolicy: false },
    ],
    unmatched: [],
  });
  const refused = read(oneFile("{"));
  assert.equal(refused.readable, false);
  assert.deepEqual(
    joinResults(CAPTURED, refused).joined.map((joined) => joined.outcome),
    ["no-results", "no-results"],
  );
});

test("a results file with an unbuilt row is readable", () => {
  const result = readResultsFile(
    Buffer.from(
      resultsJson({ rows: [{ testId: "scenario", outcome: "unbuilt" }] }),
    ),
    HEAD,
  );

  assert.deepEqual(result, {
    readable: true,
    commitSha: HEAD,
    rows: [{ testId: "scenario", outcome: "unbuilt" }],
  });
});

test("an outline with one unbuilt and one passed row is unbuilt; with a failed row it is failed", () => {
  for (const [outcomes, expected] of [
    [["unbuilt", "passed"], "unbuilt"],
    [["passed", "unbuilt", "failed"], "failed"],
    [["unbuilt", "timed-out"], "timed-out"],
  ] as const) {
    const result = readResultsFile(
      Buffer.from(
        resultsJson({
          rows: outcomes.map((outcome) => ({ testId: "scenario", outcome })),
        }),
      ),
      HEAD,
    );

    assert.equal(result.readable, true);

    assert.equal(
      joinResults([{ id: "scenario", needsResults: true }], result).joined[0]
        ?.outcome,
      expected,
    );
  }
});

test("a file without step parts keeps the existing join exactly", () => {
  const result = readResultsFile(
    Buffer.from(
      resultsJson({ rows: [{ testId: PAYS, outcome: "passed", line: 12 }] }),
    ),
    HEAD,
  );

  assert.deepEqual(joinResults(CAPTURED, result), {
    joined: [
      { testId: PAYS, outcome: "passed", readByPolicy: true, line: 12 },
      { testId: REFUNDS, outcome: "did-not-run", readByPolicy: true },
    ],
    unmatched: [],
  });
});

const STEP_PART = {
  line: 6,
  keyword: "Then" as const,
  outcome: "passed" as const,
  asserted: 3,
};

test("a results row carries step parts unchanged", () => {
  const rows = [{ testId: PAYS, outcome: "passed", steps: [STEP_PART] }];

  assert.deepEqual(readResultsFile(Buffer.from(resultsJson({ rows })), HEAD), {
    readable: true,
    commitSha: HEAD,
    rows,
  });
});

test("invalid step parts give the existing unreadable schema reason", () => {
  const cases: [unknown[], string][] = [
    [[{ ...STEP_PART, extra: true }], "steps.0: unrecognized_keys"],
    [[{ ...STEP_PART, keyword: "And" }], "steps.0.keyword: invalid_value"],
    [
      [{ ...STEP_PART, outcome: "timed-out" }],
      "steps.0.outcome: invalid_value",
    ],
    [Array.from({ length: 101 }, () => STEP_PART), "steps: too_big"],
    [[{ ...STEP_PART, asserted: 1001 }], "steps.0.asserted: too_big"],
    [[{ ...STEP_PART, line: 0 }], "steps.0.line: too_small"],
  ];

  for (const [steps, suffix] of cases) {
    const result = readResultsFile(
      Buffer.from(
        JSON.stringify({
          schemaVersion: 1,
          commitSha: HEAD,
          rows: [{ testId: PAYS, outcome: "passed", steps }],
        }),
      ),
      HEAD,
    );

    assert.deepEqual(result, {
      readable: false,
      reason: `the results fail the schema at rows.0.${suffix}`,
    });
  }
});

test("an outline keeps parts from the first row with the winning outcome", () => {
  const first = [{ ...STEP_PART, outcome: "failed" as const }];

  const rows = [
    { testId: PAYS, outcome: "passed" as const, steps: [STEP_PART] },
    { testId: PAYS, outcome: "failed" as const, steps: first },
    {
      testId: PAYS,
      outcome: "failed" as const,
      steps: [{ ...STEP_PART, line: 9 }],
    },
  ];

  assert.deepEqual(joinResults([CAPTURED[0]!], readable(rows)), {
    joined: [
      { testId: PAYS, outcome: "failed", readByPolicy: true, steps: first },
    ],
    unmatched: [],
  });

  assert.deepEqual(joinResults([CAPTURED[0]!], readable([rows[0]!])), {
    joined: [
      {
        testId: PAYS,
        outcome: "passed",
        readByPolicy: true,
        steps: [STEP_PART],
      },
    ],
    unmatched: [],
  });
});
