import assert from "node:assert/strict";
import { afterAll, test } from "vitest";
import { lookupRunArtifact } from "../src/run-artifact.js";
import type { RunArtifactLookup } from "../src/run-artifact.js";
import { bindResults, LOOKUP_REASONS } from "../src/results.js";
import { bindCoverage, COVERAGE_LOOKUP_REASONS } from "../src/coverage.js";
import {
  harness,
  removeRunnerTemps,
  REPO,
  RESULTS_SHA,
  apiRun,
  apiArtifact,
  type ActionsState,
} from "./action-harness.js";

afterAll(removeRunnerTemps);

const results = {
  workflow: "Tests",
  artifactName: "test-results",
  archive: "results.zip",
  bind: bindResults,
  reasons: LOOKUP_REASONS,
};

const coverage = {
  workflow: "CI",
  artifactName: "fixture-coverage",
  archive: "coverage.zip",
  bind: bindCoverage,
  reasons: COVERAGE_LOOKUP_REASONS,
};

const bytes = Buffer.from("the bound archive");

const run = {
  id: 501,
  url: "https://github.com/acme/sessions/actions/runs/501",
  event: "pull_request",
  repository: "acme/sessions",
  headSha: RESULTS_SHA,
  attempt: 1,
  status: "completed",
  attemptStartedAt: "2026-10-08T10:00:00Z",
  workflowPath: ".github/workflows/tests.yml",
};

const artifact = {
  id: 9001,
  runId: 501,
  name: "test-results",
  sizeInBytes: 200,
  createdAt: "2026-10-08T10:05:00Z",
  expired: false,
};

const metadata = {
  workflow: "Tests",
  artifact: "test-results",
  repository: "acme/sessions",
  runs: [run],
  artifacts: [artifact],
};

const listRuns = `runs ${RESULTS_SHA} 100`;
const listArtifacts = "artifacts 501 test-results 100";

async function check(
  lookup: Partial<ActionsState>,
  handOver: RunArtifactLookup["handOver"],
  calls: string[],
  options: typeof results | typeof coverage = results,
  archiveBytes?: Buffer,
) {
  const { github, state } = harness(1, RESULTS_SHA);
  state.lookup = {
    runs: [apiRun({ name: options.workflow })],
    artifacts: { 501: [apiArtifact({ name: options.artifactName })] },
    archives: { 9001: bytes },
    ...lookup,
  };

  const actual = await lookupRunArtifact({
    github,
    repo: REPO,
    headSha: RESULTS_SHA,
    ...options,
  });

  assert.deepEqual(actual.handOver, handOver);
  assert.equal(JSON.stringify(actual.handOver), JSON.stringify(handOver));
  assert.equal("bytes" in actual, archiveBytes !== undefined);

  if ("bytes" in actual) assert.deepEqual(actual.bytes, archiveBytes);
  assert.deepEqual(state.lookupCalls, calls);
  assert.equal(
    state.lookupCalls.some((call) => call.startsWith("delete")),
    false,
  );
}

test("only the bound artifact is downloaded", async () => {
  const started = "2026-10-08T10:01:00Z";
  const later = "2026-10-08T10:06:00Z";
  await check(
    {
      runs: [
        apiRun({ run_attempt: 2, run_started_at: started }),
        apiRun({ id: 600, name: "Lint" }),
      ],
      attempts: { "501/1": apiRun() },
      artifacts: {
        501: [
          apiArtifact(),
          apiArtifact({ id: 9002, created_at: later }),
          apiArtifact({ id: 9003, name: "behaviorproof-capture" }),
        ],
        600: [apiArtifact({ id: 9600, workflow_run: { id: 600 } })],
      },
      archives: {
        9001: Buffer.from("older"),
        9002: bytes,
        9003: Buffer.from("capture"),
      },
    },
    {
      ...metadata,
      runs: [{ ...run, attempt: 2, attemptStartedAt: started }, run],
      artifacts: [
        artifact,
        { ...artifact, id: 9002, createdAt: later },
        { ...artifact, id: 9003, name: "behaviorproof-capture" },
      ],
      archive: "results.zip",
    },
    [listRuns, "attempt 501/1", listArtifacts, "download 9002 zip"],
    results,
    bytes,
  );
});

test("a missing run URL reads as '?'", async () => {
  const missingUrl = apiRun();
  Reflect.deleteProperty(missingUrl, "html_url");
  await check(
    { runs: [missingUrl] },
    { ...metadata, runs: [{ ...run, url: "?" }], archive: "results.zip" },
    [listRuns, listArtifacts, "download 9001 zip"],
    results,
    bytes,
  );
});

test("an empty or non-string run URL reads as '?'", async () => {
  for (const url of ["", 42]) {
    const invalidUrl = apiRun();
    Object.defineProperty(invalidUrl, "html_url", { value: url });
    await check(
      { runs: [invalidUrl] },
      { ...metadata, runs: [{ ...run, url: "?" }], archive: "results.zip" },
      [listRuns, listArtifacts, "download 9001 zip"],
      results,
      bytes,
    );
  }
});

for (const options of [results, coverage]) {
  for (const cap of ["runs", "attempts", "artifacts"] as const) {
    test(`${options.workflow}: the ${cap} cap hands over its own reason`, async () => {
      const lookup: Partial<ActionsState> = {};

      if (cap === "runs") lookup.totalRuns = 101;

      if (cap === "attempts")
        lookup.runs = [
          apiRun({ name: options.workflow, run_attempt: 60 }),
          apiRun({ id: 502, name: options.workflow, run_attempt: 41 }),
        ];

      if (cap === "artifacts") lookup.totalArtifacts = { 501: 101 };
      await check(
        lookup,
        {
          workflow: options.workflow,
          artifact: options.artifactName,
          reason: options.reasons[cap],
        },
        cap === "artifacts"
          ? [listRuns, `artifacts 501 ${options.artifactName} 100`]
          : [listRuns],
        options,
      );
    });
  }
}

for (const fail of ["runs", "attempt", "artifacts", "download"] as const) {
  test(`a failed ${fail} call hands over the caller's reason`, async () => {
    const calls = [listRuns];

    if (fail === "attempt") calls.push("attempt 501/1");

    if (fail === "artifacts" || fail === "download") calls.push(listArtifacts);

    if (fail === "download") calls.push("download 9001 zip");
    await check(
      { runs: [apiRun({ run_attempt: fail === "attempt" ? 2 : 1 })], fail },
      {
        workflow: "Tests",
        artifact: "test-results",
        reason: LOOKUP_REASONS[fail === "download" ? "download" : "read"],
      },
      calls,
    );
  });
}

for (const unbound of ["in progress", "no artifact", "too large"]) {
  test(`an unbound run (${unbound}) is never downloaded`, async () => {
    const status = unbound === "in progress" ? "in_progress" : "completed";
    const size = unbound === "too large" ? 10 * 1024 * 1024 + 1 : 200;
    await check(
      {
        runs: [apiRun({ status })],
        artifacts: {
          501:
            unbound === "no artifact"
              ? []
              : [apiArtifact({ size_in_bytes: size })],
        },
      },
      {
        ...metadata,
        runs: [{ ...run, status }],
        artifacts:
          unbound === "no artifact" ? [] : [{ ...artifact, sizeInBytes: size }],
      },
      [listRuns, listArtifacts],
    );
  });
}
