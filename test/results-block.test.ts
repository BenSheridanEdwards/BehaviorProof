import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, test } from "vitest";
import { inflateRawSync } from "node:zlib";

import { readConfig } from "../src/artifact.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import {
  joinResults,
  LOOKUP_REASONS,
  readResults,
  resultsInputSchema,
  type ResultRow,
  type ResultsInput,
  type ResultsRun,
  type ResultsArtifact,
} from "../src/results.js";
import type { CaptureArtifact, TestFact } from "../src/types.js";
import { unchangedRefs } from "./exact-refs.js";
import { uploadArtifactZip } from "./upload-artifact-zip.js";

// The live lookup's reasons, the report.json results block, and the
// real artifact layout. Every capture is synthetic, so the test needs no
// adapter that sets needsResults. The strings are copied from .agents/ARCHITECTURE.md
// ("Results inputs", "The results lookup", "The `results` block").

const HEAD = "c".repeat(40);
const REPOSITORY = "acme/sessions";
const NAMES = { workflow: "Tests", artifact: "test-results" };
const NO_RESULTS_BADGE = " · No test results for this commit yet";
const SOURCE_BADGE = " · Test results are from this pull request's own CI run.";

const PAY = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });`;
const REFUND = `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;
const BROWSER = `test('shows the basket', async ({ page }) => { await page.goto('/basket'); await expect(page.getByText('Basket')).toBeVisible(); });`;

function facts(...tests: string[]): TestFact[] {
  return extractTestFacts(
    "e2e/payment.spec.ts",
    `import { test, expect } from '@playwright/test';\n${tests.join("\n")}\n`,
  );
}

// Pay and refund need results; the basket test is a browser test.
const HEAD_TESTS = facts(PAY, REFUND, BROWSER).map((fact) =>
  fact.title === "shows the basket"
    ? fact
    : { ...fact, needsResults: true as const },
);

// SAFETY: PAY, REFUND and BROWSER yield three facts in that order.
const [PAY_ID, REFUND_ID, BROWSER_ID] = HEAD_TESTS.map((fact) => fact.id) as [
  string,
  string,
  string,
];

const PAYS = {
  key: "pays-by-card",
  feature: "Paying",
  given: "the user is at checkout",
  when: "the user pays by card",
  then: ["the payment completes"],
  testIds: [PAY_ID],
};

const REFUNDS = {
  key: "refunds-a-payment",
  feature: "Refunds",
  given: "the user has an order",
  when: "the user refunds it",
  then: ["a refund is issued"],
  testIds: [REFUND_ID],
};

const BASKET = {
  key: "shows-the-basket",
  feature: "Basket",
  given: "the user has a basket",
  when: "the user opens it",
  then: ["the basket shows"],
  testIds: [BROWSER_ID],
};

// SAFETY: Both refs contain typed facts; the refund change names its test.
const CAPTURE: CaptureArtifact = {
  schemaVersion: 1,
  base: {
    ref: "main",
    tests: HEAD_TESTS.filter((fact) => fact.id !== REFUND_ID),
    catalogue: [PAYS, BASKET],
  },
  head: {
    ref: "HEAD",
    tests: HEAD_TESTS,
    catalogue: [PAYS, BASKET, REFUNDS],
  },
  testChanges: [
    {
      path: "e2e/payment.spec.ts",
      status: "added",
      testId: REFUND_ID,
      title: "refunds a payment",
    },
  ],
  prBody:
    "## Behaviour changes\n\n- Given the user has an order, when the user refunds it, then a refund is issued.",
  diffs: [],
} as CaptureArtifact;

const ROWS: ResultRow[] = [
  { testId: PAY_ID, outcome: "passed", path: "e2e/payment.spec.ts", line: 2 },
  {
    testId: REFUND_ID,
    outcome: "timed-out",
    message: "waiting",
    durationMs: 5000,
  },
  { testId: BROWSER_ID, outcome: "failed" },
  { testId: "e2e/other.spec.ts::000000000000", outcome: "passed" },
];

const METADATA = {
  runId: 77,
  runUrl: "https://github.com/acme/sessions/actions/runs/77",
  attempt: 2,
  workflowPath: ".github/workflows/tests.yml",
  artifactSha256: "f".repeat(64),
  commitSha: HEAD,
};

function reportFor(results?: Parameters<typeof createBehaviourReport>[2]) {
  return createBehaviourReport(
    CAPTURE,
    reviewDeterministically(CAPTURE),
    results,
  );
}

test("the lookup's reasons and the block are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  const lookup = architecture.slice(
    architecture.indexOf("**The results lookup.**"),
    architecture.indexOf("**The `results` block.**"),
  );

  assert.deepEqual(LOOKUP_REASONS, {
    runs: "the head commit has more than 100 workflow runs",
    attempts:
      "the test workflow has more than 100 attempts for the head commit",
    artifacts: "a run of the test workflow has more than 100 results artifacts",
    read: "the lookup could not read the test workflow's runs or artifacts",
    download: "the results artifact could not be downloaded",
  });

  for (const reason of Object.values(LOOKUP_REASONS))
    assert.ok(lookup.includes(`- \`${reason}\``), reason);
  assert.ok(
    architecture.includes('`{ "workflow", "artifact", "reason" }`'),
    "the third input form",
  );

  const block = architecture.slice(
    architecture.indexOf("**The `results` block.**"),
  );

  for (const key of [
    "readable",
    "runId",
    "runUrl",
    "attempt",
    "workflowPath",
    "artifactSha256",
    "commitSha",
    "joined",
    "unmatched",
  ])
    assert.ok(block.includes(`"${key}"`), key);
  assert.ok(
    block.includes('`{ "readable": false, "reason": "<reason>" }`'),
    "the unreadable block",
  );
});

test("without results the report has no block; with readable results the block is the join and its run, after waiting and before the summary", () => {
  assert.equal("results" in reportFor(), false);
  const report = reportFor({ readable: true, ...METADATA, rows: ROWS });
  const join = joinResults(CAPTURE.head.tests, { readable: true, rows: ROWS });
  assert.deepEqual(report.results, {
    readable: true,
    ...METADATA,
    // Asked about no changed path, so the run's workflow did not change.
    workflowChanged: false,
    joined: join.joined,
    unmatched: join.unmatched,
  });
  // The join as policy read it: two tests that need results, the browser
  // test's row kept but not read, and the row for no captured test unmatched.
  assert.deepEqual(report.results?.readable && report.results.joined, [
    {
      testId: PAY_ID,
      outcome: "passed",
      readByPolicy: true,
      path: "e2e/payment.spec.ts",
      line: 2,
    },
    {
      testId: REFUND_ID,
      outcome: "timed-out",
      readByPolicy: true,
      message: "waiting",
      durationMs: 5000,
    },
    { testId: BROWSER_ID, outcome: "failed", readByPolicy: false },
  ]);
  assert.deepEqual(report.results?.readable && report.results.unmatched, [
    ROWS[3],
  ]);
  // The key order, exactly.
  assert.deepEqual(Object.keys(report.results!), [
    "readable",
    "runId",
    "runUrl",
    "attempt",
    "workflowPath",
    "workflowChanged",
    "artifactSha256",
    "commitSha",
    "joined",
    "unmatched",
  ]);
  const keys = Object.keys(report);
  assert.deepEqual(keys.slice(0, 8), [
    "schemaVersion",
    "declarationProof",
    "catalogueEvidence",
    "reviewRequired",
    "hardFailure",
    "hardFailureReasons",
    "results",
    "summary",
  ]);
});

test("a results file read directly has no run or artifact in its block", () => {
  const report = reportFor({ readable: true, commitSha: HEAD, rows: ROWS });
  assert.deepEqual(Object.keys(report.results!), [
    "readable",
    "commitSha",
    "joined",
    "unmatched",
  ]);
});

test("configured results that are not readable give exactly the reason, after the waiting flag", () => {
  const report = reportFor({
    readable: false,
    reason: "the archive holds 2 entries, not exactly one",
  });

  assert.deepEqual(report.results, {
    readable: false,
    reason: "the archive holds 2 entries, not exactly one",
  });
  assert.equal(report.waiting, true);
  assert.deepEqual(Object.keys(report).slice(5, 9), [
    "hardFailureReasons",
    "waiting",
    "results",
    "summary",
  ]);
  // Not proven yet stays in summary.missing and each behaviour's mapping;
  // the block carries no count of its own.
  assert.deepEqual(Object.keys(report.results!), ["readable", "reason"]);
  assert.equal(
    report.behaviours.find((behaviour) => behaviour.key === "refunds-a-payment")
      ?.mapping,
    "not-proven-yet",
  );
});

test("the block is built before any gate decision: the outcomes it lists are the ones policy decided from", () => {
  // A timed-out refund leaves the new scenario not pinned, and
  // the block names that same outcome; a passing one proves it.
  const timedOut = reportFor({ readable: true, ...METADATA, rows: ROWS });

  const passed = reportFor({
    readable: true,
    ...METADATA,
    rows: ROWS.map((row) =>
      row.testId === REFUND_ID ? { testId: REFUND_ID, outcome: "passed" } : row,
    ),
  });

  const refund = (report: ReturnType<typeof reportFor>) =>
    report.results?.readable
      ? report.results.joined.find((entry) => entry.testId === REFUND_ID)
          ?.outcome
      : undefined;

  assert.equal(refund(timedOut), "timed-out");
  assert.equal(refund(passed), "passed");

  const mapping = (report: ReturnType<typeof reportFor>) =>
    report.behaviours.find((behaviour) => behaviour.key === "refunds-a-payment")
      ?.mapping;

  assert.notEqual(mapping(timedOut), mapping(passed));
  assert.equal(mapping(passed), "complete");
});

// --- The report command, through the lookup's three input forms ---

const REFS = unchangedRefs();

afterAll(() => rmSync(REFS.repo, { recursive: true, force: true }));

type ResultsReportInput =
  | ResultsInput
  | {
      workflow: string;
      artifact: string;
      reason: string;
      file?: string;
      repository?: string;
      runs?: ResultsRun[];
      artifacts?: ResultsArtifact[];
    };

function runReport(
  input: ResultsReportInput,
  files: Record<string, Buffer> = {},
) {
  const dir = mkdtempSync(path.join(tmpdir(), "behaviorproof-block-"));
  writeFileSync(path.join(dir, "capture.json"), JSON.stringify(CAPTURE));
  writeFileSync(path.join(dir, "input.json"), JSON.stringify(input));

  for (const [name, bytes] of Object.entries(files))
    writeFileSync(path.join(dir, name), bytes);

  const run = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "report",
      "--capture",
      path.join(dir, "capture.json"),
      "--out",
      path.join(dir, "out"),
      "--agent",
      "none",
      "--enforcement",
      "blocking",
      "--head-sha",
      HEAD,
      "--results",
      path.join(dir, "input.json"),
      // Results read from a run need the exact refs.
      ...REFS.args,
    ],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  const read = (name: string) =>
    readFileSync(path.join(dir, "out", name), "utf8");

  try {
    return {
      status: run.status,
      stderr: run.stderr,
      ...(run.status === 2
        ? {}
        : { json: JSON.parse(read("report.json")), md: read("report.md") }),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function resultsFile(rows: ResultRow[]): Buffer {
  return Buffer.from(
    JSON.stringify({ schemaVersion: 1, commitSha: HEAD, rows }),
  );
}

const RUN = {
  id: 77,
  url: "https://github.com/acme/sessions/actions/runs/77",
  event: "pull_request",
  repository: REPOSITORY,
  headSha: HEAD,
  attempt: 1,
  status: "completed",
  attemptStartedAt: "2026-10-08T10:00:00Z",
  workflowPath: ".github/workflows/tests.yml",
};

test("the report command: each lookup reason gives no results with that reason, and any other reason stops the command", () => {
  for (const reason of Object.values(LOOKUP_REASONS)) {
    const run = runReport({ ...NAMES, reason });
    assert.equal(run.status, 1, run.stderr);
    assert.deepEqual(run.json.results, { readable: false, reason });
    assert.equal(run.json.waiting, true);
    assert.ok(run.md!.includes(NO_RESULTS_BADGE), reason);
    assert.ok(!run.md!.includes(SOURCE_BADGE), reason);
    assert.ok(!run.md!.includes(reason), "a reason is never on the record");
  }

  for (const input of [
    { ...NAMES, reason: "the API said no" },
    { ...NAMES, reason: LOOKUP_REASONS.runs, file: "results.json" },
    {
      ...NAMES,
      reason: LOOKUP_REASONS.runs,
      repository: REPOSITORY,
      runs: [],
      artifacts: [],
    },
  ]) {
    assert.equal(resultsInputSchema.safeParse(input).success, false);
    const run = runReport(input);
    assert.equal(run.status, 2, JSON.stringify(input));
    assert.match(run.stderr, /results input/i);
  }
});

test("the report command: an archive the lookup downloaded fills the block with its run and the archive's SHA-256", () => {
  const archive = uploadArtifactZip(
    "results.json",
    resultsFile([
      { testId: PAY_ID, outcome: "passed" },
      { testId: REFUND_ID, outcome: "passed" },
    ]),
  );

  const run = runReport(
    {
      ...NAMES,
      repository: REPOSITORY,
      runs: [RUN],
      artifacts: [
        {
          id: 9001,
          runId: 77,
          name: "test-results",
          sizeInBytes: archive.length,
          createdAt: "2026-10-08T10:05:00Z",
          expired: false,
        },
      ],
      archive: "results.zip",
    },
    { "results.zip": archive },
  );

  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(
    { ...run.json.results, joined: undefined },
    {
      readable: true,
      runId: 77,
      runUrl: RUN.url,
      attempt: 1,
      workflowPath: ".github/workflows/tests.yml",
      workflowChanged: false,
      artifactSha256: createHash("sha256").update(archive).digest("hex"),
      commitSha: HEAD,
      joined: undefined,
      unmatched: [],
    },
  );
  assert.equal("waiting" in run.json, false);
  assert.ok(run.md!.includes(SOURCE_BADGE));
});

test("the input schema takes the 10,000 artifacts a lookup within its caps can hand over, and no more", () => {
  const artifact = (id: number) => ({
    id,
    runId: 77,
    name: "x",
    sizeInBytes: 1,
    createdAt: "2026-10-08T10:05:00Z",
    expired: false,
  });

  const input = (count: number) => ({
    ...NAMES,
    repository: REPOSITORY,
    runs: [RUN],
    artifacts: Array.from({ length: count }, (_, index) => artifact(index)),
  });

  assert.equal(resultsInputSchema.safeParse(input(10_000)).success, true);
  assert.equal(resultsInputSchema.safeParse(input(10_001)).success, false);
});

test("head config cannot name the test workflow or the results artifact", () => {
  for (const key of [
    "results",
    "testWorkflow",
    "test-workflow",
    "resultsArtifact",
    "results-artifact",
  ]) {
    const read = readConfig(JSON.stringify({ [key]: "Tests" }));
    assert.equal(read.refused?.file, "config", key);
  }
});

// --- The real artifact layout ---

const FIXTURE_ENTRY = readFileSync(
  "test/fixtures/upload-artifact-v4-entry.zip",
);

const FIXTURE_ARTIFACT = readFileSync(
  "test/fixtures/upload-artifact-v4-artifact.zip",
);

function readArchive(bytes: Buffer) {
  return readResults({
    headSha: HEAD,
    repository: REPOSITORY,
    artifactName: "test-results",
    runs: [RUN],
    artifacts: [
      {
        id: 9001,
        runId: 77,
        name: "test-results",
        sizeInBytes: bytes.length,
        createdAt: "2026-10-08T10:05:00Z",
        expired: false,
      },
    ],
    bytes,
  });
}

test("a real upload-artifact v4 archive passes the zip reader: one entry reaches the schema, and the whole artifact is refused only for its entry count", () => {
  // One entry sliced from a real artifact of this repository's own runs
  // (catalogue.json): the zip layer accepts it, and it fails only the
  // results schema, because it is not a results file.
  const entry = readArchive(FIXTURE_ENTRY);
  assert.equal(entry.readable, false);
  assert.match(
    entry.readable ? "" : entry.reason,
    /^the results fail the schema at /,
  );
  // The whole artifact holds four files.
  const whole = readArchive(FIXTURE_ARTIFACT);
  assert.deepEqual(whole, {
    readable: false,
    reason: "the archive holds 4 entries, not exactly one",
  });
});

test("a results file zipped in the real layout reads, and the synthetic layout is the real one", () => {
  const archive = uploadArtifactZip(
    "results.json",
    resultsFile([{ testId: PAY_ID, outcome: "passed" }]),
  );

  const result = readArchive(archive);
  assert.equal(result.readable, true, JSON.stringify(result));

  // Header for header, the builder writes what upload-artifact writes.
  const layout = (zip: Buffer) => {
    const central = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));

    return {
      local: [4, 6, 8, 10, 12, 14, 18, 22].map((at) =>
        at >= 14 ? zip.readUInt32LE(at) : zip.readUInt16LE(at),
      ),
      central: [4, 6, 8, 10, 12, 14].map((at) =>
        zip.readUInt16LE(central + at),
      ),
      externalAttributes: zip.readUInt32LE(central + 38),
      descriptor: zip.includes(Buffer.from([0x50, 0x4b, 0x07, 0x08])),
    };
  };

  const real = FIXTURE_ENTRY;
  const name = "catalogue.json";
  const compressed = real.subarray(30 + name.length);

  const data = inflateRawSync(
    compressed.subarray(
      0,
      real.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08])) - 30 - name.length,
    ),
  );

  assert.deepEqual(layout(uploadArtifactZip(name, data)), layout(real));
});

test("a report with rows without parts keeps the existing results block", () => {
  assert.deepEqual(
    reportFor({ readable: true, ...METADATA, rows: ROWS }).results,
    {
      readable: true,
      ...METADATA,
      workflowChanged: false,
      joined: [
        {
          testId: PAY_ID,
          outcome: "passed",
          readByPolicy: true,
          path: "e2e/payment.spec.ts",
          line: 2,
        },
        {
          testId: REFUND_ID,
          outcome: "timed-out",
          readByPolicy: true,
          message: "waiting",
          durationMs: 5000,
        },
        { testId: BROWSER_ID, outcome: "failed", readByPolicy: false },
      ],
      unmatched: [
        { testId: "e2e/other.spec.ts::000000000000", outcome: "passed" },
      ],
    },
  );
});
