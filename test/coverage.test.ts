import { coverageView } from "../src/coverage.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import type { CaptureArtifact } from "../src/types.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import {
  readCoverage,
  readCoverageFile,
  COVERAGE_BINDING_REASONS,
  type CoverageFile,
} from "../src/coverage.js";
import type { ResultsRun, ResultsArtifact } from "../src/results.js";
import { zip, type Entry } from "./hostile-zip.js";

const HEAD = "a".repeat(40);
const CAP = 10_485_760;

const run: ResultsRun = {
  id: 1,
  url: "https://github.com/acme/app/actions/runs/1",
  event: "pull_request",
  repository: "acme/app",
  headSha: HEAD,
  attempt: 1,
  status: "completed",
  attemptStartedAt: "2026-10-22T10:00:00Z",
  workflowPath: ".github/workflows/ci.yml",
};

const artifact: ResultsArtifact = {
  id: 2,
  runId: 1,
  name: "coverage",
  sizeInBytes: 200,
  createdAt: "2026-10-22T10:01:00Z",
  expired: false,
};

type CoverageOverrides = Omit<Partial<CoverageFile>, "schemaVersion"> & {
  schemaVersion?: number;
  surprise?: boolean;
};

function file(overrides: CoverageOverrides = {}): CoverageFile {
  // SAFETY: This fixture is serialised for parsing; malformed overrides test rejection.
  return {
    schemaVersion: 1,
    commitSha: HEAD,
    complete: true,
    executions: [{ project: "chromium", shard: "1/1", reported: true }],
    recorded: [{ path: "app.js", executable: [[1, 10]] }],
    tests: [
      {
        testId: "e2e/a.spec.ts::a",
        files: [{ path: "app.js", lines: [[2, 3]] }],
      },
    ],
    shared: [{ path: "app.js", lines: [[1, 1]] }],
    omitted: [],
    ...overrides,
  } as CoverageFile;
}

const bytes = (value: CoverageFile) => Buffer.from(JSON.stringify(value));

function read(data: Buffer, runs = [run], artifacts = [artifact]) {
  return readCoverage({
    headSha: HEAD,
    repository: "acme/app",
    artifactName: "coverage",
    runs,
    artifacts,
    bytes: data,
  });
}

function reason(result: ReturnType<typeof readCoverageFile>): string {
  assert.equal(result.readable, false);

  return result.readable ? "" : result.reason;
}

const refusals: [string, CoverageOverrides, RegExp][] = [
  ["schema version 2", { schemaVersion: 2 }, /schemaVersion: invalid_value/],
  ["uppercase SHA", { commitSha: "A".repeat(40) }, /commitSha: invalid_format/],
  ["another commit", { commitSha: "b".repeat(40) }, /for another commit/],
  ["unknown key", { surprise: true }, /top level: unrecognized_keys/],
  [
    "20,001 tests",
    {
      tests: Array.from({ length: 20_001 }, (_, i) => ({
        testId: String(i).padStart(5, "0"),
        files: [],
      })),
    },
    /tests: too_big/,
  ],
  [
    "line zero",
    { shared: [{ path: "app.js", lines: [[0, 1]] }] },
    /shared.0.lines.0.0: too_small/,
  ],
  [
    "line above the cap",
    { shared: [{ path: "app.js", lines: [[1, 10_000_001]] }] },
    /shared.0.lines.0.1: too_big/,
  ],
  [
    "reversed range",
    { shared: [{ path: "app.js", lines: [[5, 2]] }] },
    /shared.0.lines.0: custom/,
  ],
  [
    "overlapping ranges",
    {
      shared: [
        {
          path: "app.js",
          lines: [
            [1, 3],
            [2, 4],
          ],
        },
      ],
    },
    /sorted and merged/,
  ],
  [
    "touching ranges",
    {
      shared: [
        {
          path: "app.js",
          lines: [
            [1, 3],
            [4, 5],
          ],
        },
      ],
    },
    /sorted and merged/,
  ],
  [
    "duplicate test IDs",
    {
      tests: [
        { testId: "a", files: [] },
        { testId: "a", files: [] },
      ],
    },
    /tests.*sorted and unique/,
  ],
  [
    "paths out of order",
    {
      recorded: [
        { path: "b", executable: [] },
        { path: "a", executable: [] },
      ],
    },
    /recorded.*sorted and unique/,
  ],
  [
    "omissions out of order",
    {
      omitted: [
        { reason: "byte-budget", count: 0 },
        { reason: "tests-cap", count: 0 },
      ],
    },
    /omitted.*sorted and unique/,
  ],
  [
    "duplicate omission reason",
    {
      omitted: [
        { reason: "tests-cap", count: 0 },
        { reason: "tests-cap", count: 0 },
      ],
    },
    /omitted.*sorted and unique/,
  ],
  [
    "parent path",
    { recorded: [{ path: "../app.js", executable: [] }] },
    /recorded.0.path: custom/,
  ],
  [
    "absolute path",
    { recorded: [{ path: "/app.js", executable: [] }] },
    /recorded.0.path: custom/,
  ],
  [
    "unreported execution in a complete recording",
    { executions: [{ project: "chromium", shard: "1/1", reported: false }] },
    /complete.*unreported/,
  ],
  [
    "omission in a complete recording",
    { omitted: [{ reason: "byte-budget", count: 1 }] },
    /complete.*omissions/,
  ],
  [
    "no executions in a complete recording",
    { executions: [] },
    /complete.*no executions/,
  ],
];

for (const [name, overrides, expected] of refusals)
  test(`refuses coverage with ${name}`, () => {
    assert.match(
      reason(readCoverageFile(bytes(file(overrides)), HEAD)),
      expected,
    );
  });

test("accepts the minimal byte-budget form as incomplete", () => {
  const result = readCoverageFile(
    bytes(
      file({
        complete: false,
        executions: [],
        recorded: [],
        tests: [],
        shared: [],
        omitted: [{ reason: "byte-budget", count: 1 }],
      }),
    ),
    HEAD,
  );

  assert.ok(result.readable);
  assert.equal(result.complete, false);
});

test("refuses invalid UTF-8 and invalid JSON", () => {
  for (const data of [Buffer.from([0xff]), Buffer.from("{")])
    assert.equal(
      reason(readCoverageFile(data, HEAD)),
      "the coverage is not valid UTF-8 JSON",
    );
});

test("hashes the downloaded archive, not its JSON entry", () => {
  const raw = bytes(file());
  const data = zip([{ name: "coverage.json", data: raw }]);
  const result = read(data);
  assert.ok(result.readable);
  assert.equal(
    result.artifactSha256,
    createHash("sha256").update(data).digest("hex"),
  );
  assert.notEqual(
    result.artifactSha256,
    createHash("sha256").update(raw).digest("hex"),
  );
  assert.equal(result.runId, 1);
  const local = readCoverageFile(raw, HEAD);
  assert.ok(local.readable);
  assert.equal(
    local.artifactSha256,
    createHash("sha256").update(raw).digest("hex"),
  );
});

const hostile: [string, Partial<Entry>, RegExp][] = [
  ["path escape", { name: "../coverage.json" }, /path escapes/],
  ["link", { externalAttributes: (0o120777 << 16) >>> 0 }, /is a link/],
  ["directory", { name: "coverage.json/" }, /not a regular file/],
  ["non-JSON", { name: "coverage.txt" }, /not a .json file/],
  ["encryption", { flags: 1 }, /encrypted or uses an unsupported/],
  [
    "declared size above cap",
    { declaredSize: CAP + 1 },
    /declares 10,485,761 bytes/,
  ],
  ["local header mismatch", { localName: "other.json" }, /headers disagree/],
  [
    "unpacked size above cap",
    { data: Buffer.alloc(CAP + 1), declaredSize: CAP },
    /unpacks to more than/,
  ],
  ["wrong unpacked size", { declaredSize: 1 }, /declares 1 bytes but unpacks/],
  ["CRC mismatch", { crc: 123 }, /CRC-32/],
];

for (const [name, entry, expected] of hostile)
  test(`refuses a coverage zip with ${name}`, () => {
    assert.match(
      reason(
        read(zip([{ name: "coverage.json", data: bytes(file()), ...entry }])),
      ),
      expected,
    );
  });

test("refuses unreadable, multiple-entry and oversized downloaded archives", () => {
  assert.match(
    reason(read(Buffer.from("broken"))),
    /not a readable zip archive/,
  );
  assert.match(reason(read(zip([]))), /holds 0 entries/);
  assert.match(
    reason(
      read(
        zip([
          { name: "a.json", data: bytes(file()) },
          { name: "b.json", data: bytes(file()) },
        ]),
      ),
    ),
    /holds 2 entries/,
  );
  assert.match(
    reason(read(Buffer.alloc(CAP + 1))),
    /downloaded artifact has 10,485,761 bytes/,
  );
});

const bindings: [string, ResultsRun[], ResultsArtifact[], string][] = [
  [
    "wrong event",
    [{ ...run, event: "push" }],
    [artifact],
    "no pull_request run of the coverage workflow",
  ],
  [
    "another repository",
    [{ ...run, repository: "elsewhere/app" }],
    [artifact],
    "no pull_request run of the coverage workflow in this repository",
  ],
  [
    "wrong head",
    [{ ...run, headSha: "b".repeat(40) }],
    [artifact],
    "no run of the coverage workflow for the head commit",
  ],
  [
    "unfinished run",
    [{ ...run, status: "in_progress" }],
    [artifact],
    "no completed run of the coverage workflow for the head commit",
  ],
  ["absent artifact", [run], [], "the run has no coverage artifact"],
  [
    "another attempt",
    [run],
    [{ ...artifact, createdAt: "2026-10-22T09:00:00Z" }],
    "the coverage artifact is from another attempt of the run",
  ],
  [
    "expired artifact",
    [run],
    [{ ...artifact, expired: true }],
    "the coverage artifact has expired",
  ],
  [
    "oversized artifact",
    [run],
    [{ ...artifact, sizeInBytes: CAP + 1 }],
    "the coverage artifact declares 10,485,761 bytes, more than the 10,485,760-byte cap",
  ],
];

for (const [name, runs, artifacts, expected] of bindings)
  test(`refuses binding for ${name} before reading the archive`, () => {
    assert.equal(
      reason(read(Buffer.from("invalid zip"), runs, artifacts)),
      expected,
    );
  });

test("every binding refusal has an exact coverage translation", () => {
  const source = readFileSync("src/results.ts", "utf8");

  const body = source.slice(
    source.indexOf("export function bindResults"),
    source.indexOf("export function readResults"),
  );

  const reasons = [...body.matchAll(/return no\(\s*["`]([^"`]+)["`]/g)].map(
    (m) =>
      m[1]!
        .replace(/\$\{formatNumber\(artifact.sizeInBytes\)\}/, "N")
        .replace(/\$\{CAP\}/, "the 10,485,760-byte cap"),
  );

  assert.equal(reasons.length, 8);
  assert.deepEqual(
    Object.keys(COVERAGE_BINDING_REASONS).sort(),
    reasons.sort(),
  );
});

const captured = extractTestFacts(
  "e2e/a.spec.ts",
  "import { test, expect } from '@playwright/test'; test('shows a session', async ({page}) => { await page.goto('/'); await expect(page.getByText('Session')).toBeVisible(); });",
);

function outcomeView(
  overrides: CoverageOverrides = {},
  deletionOnly = false,
  noCode?: [number, number][],
) {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: captured },
    head: { ref: "HEAD", tests: captured },
    testChanges: [],
    diffs: [],
    prBody: "",
    codeChanges: [{ path: "app.js", status: "modified" }],
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const result = readCoverageFile(
    bytes(
      file({
        tests: [
          {
            testId: captured[0]!.id,
            files: [{ path: "app.js", lines: [[2, 3]] }],
          },
        ],
        ...overrides,
      }),
    ),
    HEAD,
  );

  assert.ok(result.readable);

  return coverageView({
    capture,
    report,
    coverage: result,
    changed: new Map([
      [
        "app.js",
        {
          lines: deletionOnly ? [] : [[1, 12]],
          deletionOnly,
          ...(noCode ? { noCode } : {}),
        },
      ],
    ]),
    workflow: "CI",
    artifact: "coverage",
  });
}

test("names only captured tests and intersects their ranges with changed lines", () => {
  const view = outcomeView();
  assert.deepEqual(view.output.paths[0]?.runBy, [
    { testId: captured[0]!.id, lines: [[2, 3]] },
  ]);
});

test("calls executable recorded lines unrun only with complete evidence", () => {
  assert.deepEqual(outcomeView().output.paths[0]?.unrun, [[4, 10]]);
});

test("a path absent from a complete recording has unavailable lines, never unrun lines", () => {
  const result = outcomeView({ recorded: [], tests: [], shared: [] }).output
    .paths[0]!;

  assert.deepEqual(result.unrun, []);
  assert.deepEqual(result.unavailable, [[1, 12]]);
  assert.equal(result.reachFallback, true);
});

test("calls shared lines setup-only only with complete evidence", () => {
  assert.deepEqual(outcomeView().output.paths[0]?.setupOnly, [[1, 1]]);
});

test("incomplete evidence keeps named runs and marks shared observations without negative claims", () => {
  const result = outcomeView({ complete: false }).output.paths[0]!;
  assert.deepEqual(result.observedInSetup, [[1, 1]]);
  assert.deepEqual(result.setupOnly, []);
  assert.deepEqual(result.unrun, []);
  assert.deepEqual(result.runBy[0]?.lines, [[2, 3]]);
});

test("comments and unclassified lines are unavailable and keep reach fallback", () => {
  const result = outcomeView().output.paths[0]!;
  assert.deepEqual(result.unavailable, [[11, 12]]);
  assert.equal(result.reachFallback, true);
});

// ADR 0024: lines 11-12 hold no code in the head source. A complete
// recording needs no outcome for them; an incomplete one keeps them
// unavailable, since it cannot account for anything.
test("in a complete recording, changed lines with no code need no outcome", () => {
  // Line 1 runs only in setup, which keeps the reach map; 11-12 get nothing.
  const result = outcomeView({}, false, [[11, 12]]).output.paths[0]!;
  assert.deepEqual(result.unavailable, []);
  assert.deepEqual(result.setupOnly, [[1, 1]]);
});

test("in an incomplete recording, changed lines with no code stay unavailable", () => {
  const result = outcomeView(
    { complete: false, omitted: [{ reason: "not-in-head", count: 1 }] },
    false,
    [[11, 12]],
  ).output.paths[0]!;

  assert.ok(
    result.unavailable.some(([start, end]) => start <= 11 && end >= 12),
    JSON.stringify(result.unavailable),
  );
  assert.equal(result.reachFallback, true);
});

test("a filtered-out test's lines can never be called unrun or setup-only", () => {
  const result = outcomeView({
    tests: [
      { testId: "uncaptured", files: [{ path: "app.js", lines: [[1, 4]] }] },
    ],
  }).output;

  assert.deepEqual(result.paths[0]?.unavailable, [
    [1, 4],
    [11, 12],
  ]);
  assert.deepEqual(result.paths[0]?.unrun, [[5, 10]]);
  assert.deepEqual(result.paths[0]?.setupOnly, []);
  assert.equal(result.read && result.filteredOut, 1);
});

test("a kept test can name a line that an uncaptured test also ran", () => {
  const tests: CoverageFile["tests"] = [
    { testId: captured[0]!.id, files: [{ path: "app.js", lines: [[2, 3]] }] },
    { testId: "uncaptured", files: [{ path: "app.js", lines: [[1, 4]] }] },
  ];

  const result = outcomeView({ tests }).output.paths[0]!;
  assert.deepEqual(result.runBy[0]?.lines, [[2, 3]]);
  assert.deepEqual(result.unavailable, [
    [1, 1],
    [4, 4],
    [11, 12],
  ]);
});

test("a deletion-only hunk retains reach links", () => {
  const result = outcomeView({}, true).output.paths[0]!;
  assert.equal(result.reachFallback, true);
  assert.deepEqual(result.runBy, []);
  assert.deepEqual(result.unrun, []);
});

test("keeps all 20,000 captured rows after filtering", () => {
  const facts = Array.from({ length: 20_000 }, (_, i) => ({
    ...captured[0]!,
    id: `test-${String(i).padStart(5, "0")}`,
  }));

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: facts },
    testChanges: [],
    diffs: [],
    prBody: "",
    codeChanges: [{ path: "app.js", status: "modified" }],
  };

  const report = createBehaviourReport(
    { ...capture, head: { ...capture.head, tests: [] } },
    reviewDeterministically({
      ...capture,
      head: { ...capture.head, tests: [] },
    }),
  );

  const result = readCoverageFile(
    bytes(
      file({
        tests: facts.map((fact) => ({
          testId: fact.id,
          files: [{ path: "app.js", lines: [[2, 2]] }],
        })),
      }),
    ),
    HEAD,
  );

  const view = coverageView({
    capture,
    report,
    coverage: result,
    changed: new Map([["app.js", { lines: [[2, 2]], deletionOnly: false }]]),
    workflow: "CI",
    artifact: "coverage",
  });

  assert.equal(view.output.paths[0]?.runBy.length, 20_000);
});

test("support IDs and uncaptured rows stay unavailable even beside incomplete setup", () => {
  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: {
      ref: "HEAD",
      tests: [...captured, { ...captured[0]!, id: "file:helper.ts" }],
    },
    testChanges: [],
    diffs: [],
    prBody: "",
    codeChanges: [{ path: "app.js", status: "modified" }],
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  for (const complete of [true, false]) {
    const coverage = readCoverageFile(
      bytes(
        file({
          complete,
          tests: [
            {
              testId: "file:helper.ts",
              files: [{ path: "app.js", lines: [[1, 2]] }],
            },
            {
              testId: "uncaptured",
              files: [{ path: "app.js", lines: [[3, 4]] }],
            },
          ],
          shared: [{ path: "app.js", lines: [[1, 4]] }],
        }),
      ),
      HEAD,
    );

    const view = coverageView({
      capture,
      report,
      coverage,
      changed: new Map([["app.js", { lines: [[1, 4]], deletionOnly: false }]]),
      workflow: "CI",
      artifact: "coverage",
    });

    assert.ok(view.output.read);
    assert.equal(view.output.filteredOut, 2);
    const result = view.output.paths[0]!;
    assert.deepEqual(result.unavailable, [[1, 4]]);
    assert.deepEqual(result.runBy, []);
    assert.deepEqual(result.unrun, []);
    assert.deepEqual(result.setupOnly, []);
    assert.deepEqual(result.observedInSetup, []);
    assert.equal(result.reachFallback, true);
  }
});
