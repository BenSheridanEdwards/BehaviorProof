import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { commitStatusDescription } from "../src/github-report.js";
import { createBehaviourReport } from "../src/policy.js";
import { isOneLineRecord } from "../src/markdown.js";
import { renderReport } from "../src/report.js";
import type { ResultRow } from "../src/results.js";
import type { CaptureArtifact, TestFact } from "../src/types.js";
import { uploadArtifactZip } from "./upload-artifact-zip.js";

// A pull request that changes the workflow that produced its own
// test results. Every capture and results file is synthetic, so the test
// does not depend on an adapter that sets needsResults. The strings are copied from
// .agents/ARCHITECTURE.md ("When a pull request changes its own test
// workflow").

const SENTENCE =
  "This pull request changes the workflow that produced its own test results.";

const QUOTED = `\n> ${SENTENCE}\n`;

const NO_REFS =
  "Results read from a run need --repository, --base and --head to tell whether the pull request changes that run's workflow.";

const GIT_FAILED =
  "Git could not tell whether the pull request changes the workflow that produced its test results.";

const GIT_COMMAND =
  "git diff --name-status --no-renames -z <base>...<head> -- :(literal)<workflowPath>";

const APPROVAL_TAIL = "blocking: waiting for approval";
const REPAIR_TAIL = "blocking: cannot be approved until repaired";
const APPROVE = "- [ ] **Approve catalogue changes**";

const WORKFLOW = ".github/workflows/tests.yml";
const HEAD = "c".repeat(40);

test("the workflow review strings are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  const section = architecture.slice(
    architecture.indexOf(
      "**When a pull request changes its own test workflow.**",
    ),
    architecture.indexOf("**Timeout and failure sentences.**"),
  );

  for (const text of [SENTENCE, `> ${SENTENCE}`, NO_REFS, GIT_FAILED])
    assert.ok(section.includes(`\`${text}\``), text);
  assert.ok(section.includes(GIT_COMMAND));

  for (const input of ["repository-path", "base-ref", "head-ref"])
    assert.ok(section.includes(`\`${input}\``), input);
  assert.ok(section.includes("`workflowChanged`"));
});

// --- The policy and rendering seams, with a synthetic changed-path set ---

const PAY = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });`;
const REFUND = `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;

function facts(...tests: string[]): TestFact[] {
  return extractTestFacts(
    "e2e/payment.spec.ts",
    `import { test, expect } from '@playwright/test';\n${tests.join("\n")}\n`,
  ).map((fact) => ({ ...fact, needsResults: true as const }));
}

const TESTS = facts(PAY, REFUND);

// SAFETY: PAY and REFUND each define one test; extraction keeps their order.
const [PAY_ID, REFUND_ID] = TESTS.map((fact) => fact.id) as [string, string];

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

// Nothing about the tests changes: only the workflow. Without workflow review
// this is a one-line record that needs no review.
// SAFETY: QUIET supplies both refs, typed facts, catalogues and changes.
const QUIET: CaptureArtifact = {
  schemaVersion: 1,
  base: { ref: "main", tests: TESTS, catalogue: [PAYS, REFUNDS] },
  head: { ref: "HEAD", tests: TESTS, catalogue: [PAYS, REFUNDS] },
  testChanges: [],
  prBody: "## Behaviour changes\n\nNone\n",
  diffs: [],
} as CaptureArtifact;

// Adds the refund scenario, declared and committed.
// SAFETY: ADDING keeps QUIET's fields and adds the refund test change.
const ADDING: CaptureArtifact = {
  ...QUIET,
  base: { ref: "main", tests: facts(PAY), catalogue: [PAYS] },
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
} as CaptureArtifact;

function fromRun(rows: ResultRow[], workflowPath = WORKFLOW) {
  return {
    readable: true as const,
    runId: 77,
    runUrl: "https://github.com/acme/sessions/actions/runs/77",
    attempt: 1,
    workflowPath,
    artifactSha256: "f".repeat(64),
    commitSha: HEAD,
    rows,
  };
}

const ALL = (outcome: ResultRow["outcome"]): ResultRow[] => [
  { testId: PAY_ID, outcome },
  { testId: REFUND_ID, outcome },
];

function reportFor(
  capture: CaptureArtifact,
  results?: Parameters<typeof createBehaviourReport>[2],
  changedPaths?: readonly string[],
) {
  return createBehaviourReport(
    capture,
    reviewDeterministically(capture),
    results,
    changedPaths,
  );
}

test("results from a run whose workflow the pull request changes: review is required, the sentence renders and the block says so, for passed, failed and timed-out alike", () => {
  for (const capture of [QUIET, ADDING])
    for (const outcome of ["passed", "failed", "timed-out"] as const) {
      const report = reportFor(capture, fromRun(ALL(outcome)), [WORKFLOW]);
      assert.equal(report.reviewRequired, true, outcome);
      assert.equal(
        report.results?.readable && report.results.workflowChanged,
        true,
      );

      for (const enforcement of ["advisory", "blocking"] as const) {
        const markdown = renderReport(report, { enforcement });
        assert.equal(markdown.split(SENTENCE).length - 1, 1, outcome);
        assert.ok(markdown.includes(QUOTED));
      }
    }
});

test("without workflow review the same pull request posts the one-line record; with it, the full record waits for approval in blocking mode and keeps its tail in advisory mode", () => {
  const unchanged = reportFor(QUIET, fromRun(ALL("passed")), ["README.md"]);
  assert.equal(unchanged.reviewRequired, false);
  assert.equal(
    unchanged.results?.readable && unchanged.results.workflowChanged,
    false,
  );

  const quietLine = renderReport(unchanged, { enforcement: "blocking" })
    .split("\n")
    .at(-2)!;

  assert.ok(isOneLineRecord(quietLine), quietLine);

  const changed = reportFor(QUIET, fromRun(ALL("passed")), [WORKFLOW]);
  const blocking = renderReport(changed, { enforcement: "blocking" });
  assert.ok(blocking.includes(APPROVAL_TAIL));
  assert.ok(blocking.includes(APPROVE));
  assert.equal(
    commitStatusDescription(changed, {
      enforcement: "blocking",
      approved: false,
      green: false,
    }),
    "No E2E proof changed. Sign-off needed in the PR report",
  );
  // Passed results never make it green without an approval.
  assert.equal(changed.hardFailure, false);
  const advisory = renderReport(changed, { enforcement: "advisory" });
  assert.ok(advisory.includes(SENTENCE));
  assert.ok(!advisory.includes(APPROVE));
  assert.ok(!advisory.includes("blocking:"));
});

test("a hard failure still wins, and the sentence sits after the caution and before the unread note", () => {
  // SAFETY: QUIET supplies the capture; the override adds an unread test.
  const broken = {
    ...QUIET,
    head: {
      ...QUIET.head,
      catalogue: [PAYS],
      unparsed: [
        {
          path: "e2e/odd.spec.ts",
          line: 3,
          reason: "dynamic title",
          changed: true,
        },
      ],
    },
  } as CaptureArtifact;

  const report = reportFor(broken, fromRun(ALL("passed")), [WORKFLOW]);
  assert.equal(report.hardFailure, true);
  const markdown = renderReport(report, { enforcement: "blocking" });
  assert.ok(markdown.includes(REPAIR_TAIL));
  assert.ok(!markdown.includes(APPROVE));
  const caution = markdown.indexOf("> [!CAUTION]");
  const sentence = markdown.indexOf(QUOTED);
  const unread = markdown.indexOf("can't read 1 changed test entry");
  assert.ok(caution >= 0 && unread >= 0, markdown);
  assert.ok(caution < sentence && sentence < unread, markdown);
  // Straight after the caution block: nothing between them.
  assert.ok(
    markdown
      .slice(caution, sentence)
      .split("\n")
      .every((line) => line === "" || line.startsWith(">")),
  );
});

test("a changed path that is another workflow, a prefix, or the same path in another case does not trigger workflow review", () => {
  for (const changed of [
    [".github/workflows/other.yml"],
    [".github/workflows"],
    [".github/workflows/tests.yml.bak"],
    [".github/workflows/tests"],
    [".github/workflows/Tests.yml"],
    ["GitHub/workflows/tests.yml"],
    [],
  ]) {
    const report = reportFor(QUIET, fromRun(ALL("passed")), changed);
    assert.equal(report.reviewRequired, false, changed.join());
    assert.equal(
      report.results?.readable && report.results.workflowChanged,
      false,
    );
    assert.ok(
      !renderReport(report, { enforcement: "blocking" }).includes(SENTENCE),
    );
  }

  // The run's path in another case than the changed file, too.
  const upper = reportFor(
    QUIET,
    fromRun(ALL("passed"), ".github/workflows/Tests.yml"),
    [WORKFLOW],
  );

  assert.equal(upper.reviewRequired, false);
});

test("no results, unreadable results or a results file read directly: workflow review does not apply, and the record waits as before", () => {
  const none = {
    readable: false as const,
    reason: "no run of the test workflow for the head commit",
  };

  const waiting = reportFor(ADDING, none, [WORKFLOW]);
  assert.equal(waiting.waiting, true);
  assert.deepEqual(waiting.results, none);
  assert.deepEqual(waiting, reportFor(ADDING, none));
  assert.ok(
    !renderReport(waiting, { enforcement: "blocking" }).includes(SENTENCE),
  );

  const file = reportFor(
    QUIET,
    { readable: true, commitSha: HEAD, rows: ALL("passed") },
    [WORKFLOW],
  );

  assert.equal(file.reviewRequired, false);
  assert.equal("workflowChanged" in file.results!, false);
});

test("the block records workflowChanged straight after workflowPath, and with results absent nothing changes", () => {
  const report = reportFor(ADDING, fromRun(ALL("passed")), []);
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
  // Results absent: a changed-path set changes nothing.
  assert.deepEqual(reportFor(ADDING, undefined, [WORKFLOW]), reportFor(ADDING));
});

// --- The real report command, with exact refs in a throwaway repository ---

const SPEC = `import { expect, test } from "@playwright/test";

test("refuses to join an expired session", async ({ page }) => {
  await page.goto("/sessions/expired");
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByText("This session has expired")).toBeVisible();
});
`;

const WORKFLOW_YAML = "name: Tests\non: pull_request\njobs: {}\n";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
    },
  }).trim();
}

function cli(args: string[]) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", ...args],
    { cwd: path.resolve("."), encoding: "utf8" },
  );
}

type Files = Record<string, string | null>;

/** Base and head commits in a throwaway repository; null deletes a file. */
function repository(base: Files, head: Files) {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-q2-"));

  const write = (files: Files) => {
    for (const [file, content] of Object.entries(files)) {
      const full = path.join(repo, file);

      if (content === null) rmSync(full);
      else {
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, content);
      }
    }

    git(repo, ["add", "-A"]);
  };

  git(repo, ["init", "-q"]);
  const id = extractTestFacts("e2e/sessions.spec.ts", SPEC)[0]!.id;
  write({
    "e2e/sessions.spec.ts": SPEC,
    ".behaviorproof/catalogue.json": `${JSON.stringify([
      {
        key: "expired-session-refusal",
        feature: "Joining a session",
        given: "the selected session is expired",
        when: "the user attempts to join",
        then: ["entry is refused"],
        testIds: [id],
      },
    ])}\n`,
    ...base,
  });
  git(repo, ["commit", "-q", "-m", "base"]);
  const baseSha = git(repo, ["rev-parse", "HEAD"]);
  write(head);
  git(repo, ["commit", "-q", "--allow-empty", "-m", "head"]);
  const headSha = git(repo, ["rev-parse", "HEAD"]);

  return { repo, baseSha, headSha, testId: id };
}

function runReport(
  scenario: ReturnType<typeof repository>,
  options: {
    workflowPath?: string;
    refs?: "exact" | "none" | "broken";
    results?: "run" | "absent" | "unreadable";
  } = {},
) {
  const { repo, baseSha, headSha, testId } = scenario;
  const capture = path.join(repo, "capture.json");
  const body = path.join(repo, "body.md");
  writeFileSync(body, "## Behaviour changes\n\nNone\n");

  const captured = cli([
    "capture",
    "--cwd",
    repo,
    "--base",
    baseSha,
    "--head",
    headSha,
    "--pr-body-file",
    body,
    "--out",
    capture,
  ]);

  assert.equal(captured.status, 0, captured.stderr);

  const archive =
    options.results === "unreadable"
      ? Buffer.from("not a zip")
      : uploadArtifactZip(
          "results.json",
          Buffer.from(
            JSON.stringify({
              schemaVersion: 1,
              commitSha: headSha,
              rows: [{ testId, outcome: "passed" }],
            }),
          ),
        );

  writeFileSync(path.join(repo, "results.zip"), archive);
  writeFileSync(
    path.join(repo, "input.json"),
    JSON.stringify({
      workflow: "Tests",
      artifact: "test-results",
      repository: "acme/sessions",
      runs: [
        {
          id: 77,
          url: "https://github.com/acme/sessions/actions/runs/77",
          event: "pull_request",
          repository: "acme/sessions",
          headSha,
          attempt: 1,
          status: "completed",
          attemptStartedAt: "2026-10-08T10:00:00Z",
          workflowPath: options.workflowPath ?? WORKFLOW,
        },
      ],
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
    }),
  );

  const refs =
    options.refs === "none"
      ? []
      : [
          "--repository",
          repo,
          "--base",
          baseSha,
          "--head",
          options.refs === "broken" ? "f".repeat(40) : headSha,
        ];

  const out = path.join(repo, `out-${Math.random().toString(36).slice(2)}`);

  const run = cli([
    "report",
    "--capture",
    capture,
    "--out",
    out,
    "--agent",
    "none",
    "--enforcement",
    "blocking",
    "--head-sha",
    headSha,
    ...(options.results === "absent"
      ? []
      : ["--results", path.join(repo, "input.json")]),
    ...refs,
  ]);

  const read = (name: string) => readFileSync(path.join(out, name), "utf8");

  return run.status === 2
    ? { status: 2, stderr: run.stderr }
    : {
        status: run.status,
        stderr: run.stderr,
        json: JSON.parse(read("report.json")),
        md: read("report.md"),
        files: Object.fromEntries(
          ["report.json", "report.md", "catalogue.json", "inventory.md"].map(
            (name) => [name, read(name)],
          ),
        ),
      };
}

function withRepository<T>(
  base: Files,
  head: Files,
  check: (scenario: ReturnType<typeof repository>) => T,
): T {
  const scenario = repository(base, head);

  try {
    return check(scenario);
  } finally {
    rmSync(scenario.repo, { recursive: true, force: true });
  }
}

test("the report command: a pull request that modifies, adds, or renames onto its own test workflow requires review, even under a head-config ignore prefix", () => {
  const ignoreGithub = {
    ".behaviorproof/config.json": `${JSON.stringify({
      playwrightImports: ["@playwright/test"],
      ignore: [".github/"],
    })}\n`,
  };

  // SAFETY: Each case has a name and two Files maps; null means deletion.
  for (const [name, base, head] of [
    [
      "modified",
      { [WORKFLOW]: WORKFLOW_YAML },
      { [WORKFLOW]: `${WORKFLOW_YAML}# edited\n` },
    ],
    ["added", {}, { [WORKFLOW]: WORKFLOW_YAML }],
    [
      "renamed onto",
      { ".github/workflows/old.yml": WORKFLOW_YAML },
      { ".github/workflows/old.yml": null, [WORKFLOW]: WORKFLOW_YAML },
    ],
    [
      "ignored",
      { [WORKFLOW]: WORKFLOW_YAML },
      { ...ignoreGithub, [WORKFLOW]: `${WORKFLOW_YAML}# edited\n` },
    ],
  ] as [string, Files, Files][])
    withRepository(base, head, (scenario) => {
      const run = runReport(scenario);
      assert.equal(run.status, 1, `${name}: ${run.stderr}`);
      assert.equal(run.json.hardFailure, false, name);
      assert.equal(run.json.reviewRequired, true, name);
      assert.equal(run.json.results.workflowChanged, true, name);
      assert.ok(run.md!.includes(QUOTED), name);
      assert.ok(run.md!.includes(APPROVAL_TAIL), name);
    });
});

test("the report command: another workflow, a directory prefix, another case, or a glob never matches the run's workflow", () => {
  withRepository(
    { [WORKFLOW]: WORKFLOW_YAML, ".github/workflows/other.yml": WORKFLOW_YAML },
    { ".github/workflows/other.yml": `${WORKFLOW_YAML}# edited\n` },
    (scenario) => {
      const run = runReport(scenario);
      assert.equal(run.json.results.workflowChanged, false);
      assert.equal(run.json.reviewRequired, false);
      assert.ok(!run.md!.includes(SENTENCE));
    },
  );
  withRepository(
    { [WORKFLOW]: WORKFLOW_YAML },
    { [WORKFLOW]: `${WORKFLOW_YAML}# edited\n` },
    (scenario) => {
      for (const workflowPath of [
        ".github/workflows",
        ".github/workflows/Tests.yml",
        ".github/workflows/*.yml",
        ".github/workflows/test?.yml",
      ]) {
        const run = runReport(scenario, { workflowPath });
        assert.equal(run.status, 0, `${workflowPath}: ${run.stderr}`);
        assert.equal(run.json.results.workflowChanged, false, workflowPath);
        assert.equal(run.json.reviewRequired, false, workflowPath);
      }
    },
  );
});

test("the report command: results read from a run without the exact refs, or a Git failure, stop it with the named sentence", () => {
  withRepository(
    { [WORKFLOW]: WORKFLOW_YAML },
    { [WORKFLOW]: `${WORKFLOW_YAML}# edited\n` },
    (scenario) => {
      const none = runReport(scenario, { refs: "none" });
      assert.equal(none.status, 2);
      assert.ok(none.stderr.includes(NO_REFS), none.stderr);
      const broken = runReport(scenario, { refs: "broken" });
      assert.equal(broken.status, 2);
      assert.ok(broken.stderr.includes(GIT_FAILED), broken.stderr);

      // Unreadable results never ask Git, so they need no refs.
      const unreadable = runReport(scenario, {
        refs: "none",
        results: "unreadable",
      });

      assert.notEqual(unreadable.status, 2, unreadable.stderr);
      assert.equal("workflowChanged" in unreadable.json.results, false);
    },
  );
});

test("the report command: with results absent, the exact refs change nothing", () => {
  withRepository(
    { [WORKFLOW]: WORKFLOW_YAML },
    { [WORKFLOW]: `${WORKFLOW_YAML}# edited\n` },
    (scenario) => {
      const without = runReport(scenario, { results: "absent", refs: "none" });
      const withRefs = runReport(scenario, { results: "absent" });
      assert.equal(withRefs.status, without.status);
      assert.deepEqual(withRefs.files, without.files);
      assert.equal("results" in without.json, false);
    },
  );
});
