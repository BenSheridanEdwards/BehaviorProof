import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, test, type TestContext } from "vitest";
import { crc32 } from "node:zlib";

import { provenBehaviours } from "../src/compare.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { paginateReport } from "../src/github-report.js";
import { createBehaviourReport, proofVerifies } from "../src/policy.js";
import { proposedCatalogue } from "../src/proposed-catalogue.js";
import { renderReport } from "../src/report.js";
import type { ResultOutcome, ResultRow, ResultsInput } from "../src/results.js";
import type { CaptureArtifact, TestFact } from "../src/types.js";
import { unchangedRefs } from "./exact-refs.js";
import { tempDir } from "./temp-dir.js";

// Not proven yet, through the policy, rendering and summary-line seams
// and the real `report` command. Every capture and results file is
// synthetic, so the test needs no adapter that sets needsResults. The strings
// are copied from .agents/ARCHITECTURE.md ("The summary line", "Test results
// on the record").

const WAITING_TAIL = "blocking: waiting for test results";
const REPAIR_TAIL = "blocking: cannot be approved until repaired";
const APPROVAL_TAIL = "blocking: waiting for approval";
const NO_RESULTS = "No test results for this commit yet";
const WAITING_MARKER = "<!-- behaviorproof-waiting -->";
const HARD_MARKER = "<!-- behaviorproof-hard-failure -->";
const APPROVE = "- [ ] **Approve catalogue changes**";
const NAMES = { workflow: "Tests", artifact: "test-results" };

const WAITING_DETAIL =
  "- **Test results:** waiting for the `test-results` artifact from the `Tests` workflow.";

const HEAD_SHA = "c".repeat(40);

const PAY = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });`;
const PAY_WITH_RECEIPT = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); await expect(page.getByText('Receipt sent')).toBeVisible(); });`;
const REFUND = `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;
const SPEC_PATH = "e2e/payment.spec.ts";

function facts(...tests: string[]): TestFact[] {
  return extractTestFacts(
    SPEC_PATH,
    `import { test, expect } from '@playwright/test';\n${tests.join("\n")}\n`,
  );
}

function needing(list: TestFact[], ...titles: string[]): TestFact[] {
  return list.map((fact) =>
    titles.includes(fact.title) ? { ...fact, needsResults: true } : fact,
  );
}

// SAFETY: PAY and REFUND each define one test; extraction keeps their order.
const [PAYS_ID, REFUNDS_ID] = facts(PAY, REFUND).map((fact) => fact.id) as [
  string,
  string,
];

const PAYS_ENTRY = {
  key: "pays-by-card",
  feature: "Paying",
  given: "the user is at checkout",
  when: "the user pays by card",
  then: ["the payment completes"],
  testIds: [PAYS_ID],
};

const REFUNDS_ENTRY = {
  key: "refunds-a-payment",
  feature: "Refunds",
  given: "the user has an order",
  when: "the user refunds it",
  then: ["a refund is issued"],
  testIds: [REFUNDS_ID],
};

const ACCEPTED_FAILURE =
  "Accepted catalogue behaviour pays-by-card no longer has complete E2E proof.";

// A pull request that adds a scenario: "refunds a payment", declared, with
// its entry already in the head catalogue. "pays by card" is accepted and
// untouched. `needs` names the tests that need results.
function addingCapture(
  needs: string[] = ["pays by card", "refunds a payment"],
  options: { catalogued?: boolean; refundsFacts?: TestFact[] } = {},
): CaptureArtifact {
  const head = options.refundsFacts ?? needing(facts(PAY, REFUND), ...needs);

  return {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: needing(facts(PAY), ...needs),
      catalogue: [PAYS_ENTRY],
    },
    head: {
      ref: "HEAD",
      tests: head,
      catalogue:
        options.catalogued === false
          ? [PAYS_ENTRY]
          : [PAYS_ENTRY, REFUNDS_ENTRY],
    },
    testChanges: [
      {
        path: SPEC_PATH,
        status: "added",
        testId: REFUNDS_ID,
        title: "refunds a payment",
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given the user has an order, when the user refunds it, then a refund is issued.",
    diffs: [],
  };
}

// A pull request that changes the accepted scenario "pays by card" (it now
// also checks the receipt), declared.
function changingCapture(): CaptureArtifact {
  return {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: needing(facts(PAY), "pays by card"),
      catalogue: [PAYS_ENTRY],
    },
    head: {
      ref: "HEAD",
      tests: needing(facts(PAY_WITH_RECEIPT), "pays by card"),
      catalogue: [
        { ...PAYS_ENTRY, then: ["the payment completes", "a receipt is sent"] },
      ],
    },
    testChanges: [
      {
        path: SPEC_PATH,
        status: "modified",
        testId: PAYS_ID,
        title: "pays by card",
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given the user is at checkout, when the user pays by card, then the payment completes and a receipt is sent.",
    diffs: [],
  };
}

// A pull request that touches no test: "pays by card" is accepted, needs
// results, and is untouched.
function untouchedCapture(needs: string[] = ["pays by card"]): CaptureArtifact {
  const tests = needing(facts(PAY), ...needs);

  return {
    schemaVersion: 1,
    base: { ref: "main", tests, catalogue: [PAYS_ENTRY] },
    head: { ref: "HEAD", tests, catalogue: [PAYS_ENTRY] },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };
}

const NONE = {
  readable: false as const,
  reason: "no run of the test workflow for the head commit",
};

const UNREADABLE = {
  readable: false as const,
  reason: "the results are not valid UTF-8 JSON",
};

function readable(rows: ResultRow[]) {
  return { readable: true as const, rows };
}

function row(testId: string, outcome: ResultOutcome): ResultRow {
  return { testId, outcome };
}

function reportFor(
  capture: CaptureArtifact,
  results?: Parameters<typeof createBehaviourReport>[2],
) {
  return createBehaviourReport(
    capture,
    reviewDeterministically(capture),
    results,
  );
}

function mappingOf(
  report: ReturnType<typeof createBehaviourReport>,
  key: string,
) {
  return report.behaviours.find((behaviour) => behaviour.key === key)?.mapping;
}

// The behaviour a test proves, found by its evidence, since an uncatalogued
// scenario's key is derived.
function proving(
  report: ReturnType<typeof createBehaviourReport>,
  testId: string,
) {
  return report.behaviours.find((behaviour) =>
    behaviour.testEvidence.some((fact) => fact.id === testId),
  );
}

function summaryOf(markdown: string): string {
  const lines = markdown.split("\n");

  return lines[lines.indexOf("## 🧭 BehaviorProof") + 2]!;
}

test("the waiting strings and the not-proven-yet rules are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  for (const text of [
    `\`${WAITING_TAIL}\``,
    `\`${NO_RESULTS}\``,
    `\`${WAITING_MARKER}\``,
    "- **Test results:** waiting for the `<artifact>` artifact from the `<workflow>` workflow.",
    `\` · ${NO_RESULTS}\``,
    "`not-proven-yet`",
    '`"waiting": true`',
    "`--results <file>`",
    `\`${ACCEPTED_FAILURE.replace("pays-by-card", "<key>")}\``,
  ])
    assert.ok(architecture.includes(text), text);
});

test("proofVerifies gives three answers for a test that needs results, and the static rule alone for one that does not", () => {
  // SAFETY: PAY and REFUND yield two ordered facts; needing preserves them.
  const [pays, refunds] = needing(facts(PAY, REFUND), "pays by card") as [
    TestFact,
    TestFact,
  ];

  const outcomes = (outcome?: ResultOutcome | "no-results") =>
    new Map(outcome ? [[pays.id, outcome]] : []);

  assert.equal(proofVerifies([pays]), "not-proven-yet");
  assert.equal(proofVerifies([pays], outcomes("no-results")), "not-proven-yet");
  assert.equal(proofVerifies([pays], outcomes("passed")), "proof");

  for (const outcome of ["failed", "timed-out", "did-not-run"] as const)
    assert.equal(proofVerifies([pays], outcomes(outcome)), "not-proof");
  // The static rule comes first: results never add proof.
  const asserting = { ...pays, assertions: [] };
  assert.equal(proofVerifies([asserting], outcomes("passed")), "not-proof");
  assert.equal(proofVerifies([asserting]), "not-proof");
  // A test that does not need results ignores any outcome.
  assert.equal(proofVerifies([refunds]), "proof");
  assert.equal(
    proofVerifies([refunds], new Map([[refunds.id, "failed"]])),
    "proof",
  );
  // Several tests: proof wins, then not proven yet, then not proof.
  assert.equal(proofVerifies([pays, refunds]), "proof");
  assert.equal(
    proofVerifies([asserting, pays], outcomes("no-results")),
    "not-proven-yet",
  );
  assert.equal(proofVerifies([]), "not-proof");
});

test("blocking, a new scenario that needs results, results configured but absent or unreadable, nothing hard-fails: the record waits", () => {
  for (const results of [NONE, UNREADABLE]) {
    for (const catalogued of [true, false]) {
      const report = reportFor(
        addingCapture(undefined, { catalogued }),
        results,
      );

      assert.equal(
        report.hardFailure,
        false,
        report.hardFailureReasons.join("\n"),
      );
      assert.equal(report.waiting, true);
      assert.equal(proving(report, REFUNDS_ID)?.mapping, "not-proven-yet");
      assert.deepEqual(report.gaps, []);
      assert.equal(report.changeRecords[0]!.results, "no-results");

      const markdown = renderReport(report, {
        enforcement: "blocking",
        headSha: HEAD_SHA,
        digest: "0123456789ab",
        testResults: NAMES,
      });

      const lines = markdown.split("\n");
      assert.deepEqual(lines.slice(0, 4), [
        "<!-- behaviorproof-report -->",
        WAITING_MARKER,
        `<!-- behaviorproof-sha:${HEAD_SHA} -->`,
        "<!-- behaviorproof-digest:0123456789ab -->",
      ]);
      assert.equal(
        summaryOf(markdown),
        `**Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour.** · ${WAITING_TAIL}`,
      );
      assert.ok(
        lines.includes(
          `  <sub>\`${SPEC_PATH}:3\` — "refunds a payment" · declared · ${NO_RESULTS}</sub>`,
        ),
        markdown,
      );

      const changed = lines.findIndex((line) =>
        line.startsWith("- **Changed tests:**"),
      );

      assert.equal(lines[changed + 1], WAITING_DETAIL);
      assert.ok(!markdown.includes(APPROVE));
      assert.ok(!markdown.includes(HARD_MARKER));

      // Pagination repeats the waiting marker on every page.
      for (const page of paginateReport(markdown, 600))
        assert.ok(page.split("\n").includes(WAITING_MARKER));
    }
  }
});

test("advisory mode keeps its tail, but a waiting record still carries the marker and names what it waits for", () => {
  const markdown = renderReport(reportFor(addingCapture(), NONE), {
    enforcement: "advisory",
    testResults: NAMES,
  });

  assert.equal(
    summaryOf(markdown),
    "**Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour.** · advisory",
  );
  assert.ok(markdown.split("\n").includes(WAITING_MARKER));
  assert.ok(markdown.split("\n").includes(WAITING_DETAIL));
  assert.ok(!markdown.includes(APPROVE));
});

test("a changed scenario that needs results waits too, and says so on its title line", () => {
  const report = reportFor(changingCapture(), NONE);
  assert.equal(report.hardFailure, false, report.hardFailureReasons.join("\n"));
  assert.equal(report.waiting, true);

  const markdown = renderReport(report, {
    enforcement: "blocking",
    testResults: NAMES,
  });

  assert.match(
    markdown,
    new RegExp(
      `^- \\*\\*"pays by card"\\*\\* · widened · declared · ${NO_RESULTS} · <sub>`,
      "m",
    ),
  );
  assert.equal(summaryOf(markdown).endsWith(WAITING_TAIL), true);
});

test("the same inputs with a hard failure elsewhere: cannot be approved until repaired wins, and nothing waits", () => {
  const capture = { ...addingCapture(), unreadSources: 5 };
  const report = reportFor(capture, NONE);
  assert.equal(report.hardFailure, true);
  assert.equal("waiting" in report, false);

  const markdown = renderReport(report, {
    enforcement: "blocking",
    testResults: NAMES,
  });

  assert.ok(summaryOf(markdown).endsWith(REPAIR_TAIL));
  assert.ok(markdown.split("\n").includes(HARD_MARKER));
  assert.ok(!markdown.includes(WAITING_MARKER));
  assert.ok(!markdown.includes(WAITING_DETAIL));
  // The entry still says it has no results: that is a fact about the entry.
  assert.ok(markdown.includes(`· declared · ${NO_RESULTS}</sub>`));
});

test("a pull request that adds or changes no needs-results test never waits, even with no results", () => {
  // Touches no test at all.
  for (const results of [NONE, UNREADABLE, undefined]) {
    const report = reportFor(untouchedCapture(), results);
    assert.equal("waiting" in report, false);
    assert.equal(
      report.hardFailure,
      false,
      report.hardFailureReasons.join("\n"),
    );
    assert.equal(report.reviewRequired, false);
    assert.deepEqual(report.gaps, []);
    assert.equal(mappingOf(report, "pays-by-card"), "not-proven-yet");
  }

  // Adds a browser test only, while an accepted entry needs results.
  const browserOnly = reportFor(addingCapture(["pays by card"]), NONE);
  assert.equal("waiting" in browserOnly, false);
  assert.equal(browserOnly.hardFailure, false);
  assert.equal(
    summaryOf(
      renderReport(browserOnly, {
        enforcement: "blocking",
        testResults: NAMES,
      }),
    ),
    `**E2E tests prove 1 of 1 behaviours the PR says changed.** · ${APPROVAL_TAIL}`,
  );
  // Results not configured: nothing waits, whatever the capture says.
  assert.equal("waiting" in reportFor(addingCapture()), false);
});

test("an accepted behaviour that is only not proven yet is never a hard failure, never partial proof, and stays in the proposed catalogue", () => {
  for (const capture of [
    untouchedCapture(),
    addingCapture(),
    changingCapture(),
  ]) {
    const report = reportFor(capture, NONE);
    assert.equal(
      report.hardFailure,
      false,
      report.hardFailureReasons.join("\n"),
    );
    assert.equal(mappingOf(report, "pays-by-card"), "not-proven-yet");
    assert.equal(report.summary.partial, 0);
    assert.ok(!report.gaps.some((gap) => gap.behaviourKey === "pays-by-card"));

    const kept = proposedCatalogue(report, capture).find(
      (entry) => entry.key === "pays-by-card",
    );

    assert.deepEqual(kept?.testIds, [PAYS_ID]);
  }

  // A new scenario that is only not proven yet is not added until it passes,
  // unless the pull request already lists it.
  const unlisted = addingCapture(undefined, { catalogued: false });
  assert.deepEqual(
    proposedCatalogue(reportFor(unlisted, NONE), unlisted).map(
      (entry) => entry.key,
    ),
    ["pays-by-card"],
  );
  assert.deepEqual(
    proposedCatalogue(
      reportFor(
        unlisted,
        readable([row(PAYS_ID, "passed"), row(REFUNDS_ID, "passed")]),
      ),
      unlisted,
    ).map((entry) => entry.testIds),
    [[REFUNDS_ID], [PAYS_ID]],
  );
});

test("passed results make a needs-results test proof, and never turn the status green on their own", () => {
  const passed = readable([row(PAYS_ID, "passed"), row(REFUNDS_ID, "passed")]);
  const report = reportFor(addingCapture(), passed);
  assert.equal(report.hardFailure, false, report.hardFailureReasons.join("\n"));
  assert.equal("waiting" in report, false);
  assert.equal(mappingOf(report, "refunds-a-payment"), "complete");
  assert.equal(mappingOf(report, "pays-by-card"), "complete");
  assert.equal(report.changeRecords[0]!.results, "passed");

  const markdown = renderReport(report, {
    enforcement: "blocking",
    testResults: NAMES,
  });

  assert.equal(
    summaryOf(markdown),
    `**E2E tests prove 1 of 1 behaviours the PR says changed.** · ${APPROVAL_TAIL}`,
  );
  assert.ok(markdown.includes(APPROVE));
  assert.ok(!markdown.includes(NO_RESULTS));

  // Results never add proof the static rule refuses: an accepted entry
  // whose test asserts nothing still fails, whatever its row says.
  // SAFETY: PAY and REFUND yield two facts; needing only adds needsResults.
  const [pays, refunds] = needing(
    facts(PAY, REFUND),
    "pays by card",
    "refunds a payment",
  ) as [TestFact, TestFact];

  const hollow = addingCapture(undefined, {
    refundsFacts: [pays, { ...refunds, assertions: [] }],
  });

  const hollowReport = reportFor(hollow, passed);
  assert.equal(hollowReport.hardFailure, true);
  assert.ok(
    hollowReport.hardFailureReasons.includes(
      "Accepted catalogue behaviour refunds-a-payment no longer has complete E2E proof.",
    ),
  );
});

test("failed, did not run and timed out results are not proof: an untouched accepted entry hard-fails with the existing reason", () => {
  for (const outcome of ["failed", "did-not-run", "timed-out"] as const) {
    const report = reportFor(
      untouchedCapture(),
      readable([row(PAYS_ID, outcome)]),
    );

    assert.equal(report.hardFailure, true, outcome);
    assert.deepEqual(report.hardFailureReasons, [ACCEPTED_FAILURE], outcome);
    assert.equal(mappingOf(report, "pays-by-card"), "partial");
  }

  // No row at all in readable results is did not run.
  assert.deepEqual(
    reportFor(untouchedCapture(), readable([])).hardFailureReasons,
    [ACCEPTED_FAILURE],
  );
});

test("failed, did not run and timed out results on a scenario the pull request adds or changes leave it not pinned, never a hard failure", () => {
  for (const outcome of ["failed", "did-not-run", "timed-out"] as const) {
    for (const catalogued of [true, false]) {
      const capture = addingCapture(undefined, { catalogued });

      const report = reportFor(
        capture,
        readable([row(PAYS_ID, "passed"), row(REFUNDS_ID, outcome)]),
      );

      assert.equal(
        report.hardFailure,
        false,
        `${outcome}: ${report.hardFailureReasons.join("\n")}`,
      );
      assert.equal("waiting" in report, false);
      const refunds = proving(report, REFUNDS_ID)!;
      assert.equal(refunds.mapping, "partial");
      assert.ok(report.gaps.some((gap) => gap.behaviourKey === refunds.key));
      // Only results took its proof away, so the proposed catalogue keeps it
      // when its entry is in the head catalogue, and leaves it out otherwise.
      assert.equal(
        proposedCatalogue(report, capture).some((entry) =>
          entry.testIds.includes(REFUNDS_ID),
        ),
        catalogued,
      );
      // The answer counts proof; the folded line still counts did-not-run.
      assert.match(
        renderReport(report),
        new RegExp(
          `^- \\*\\*Change counts:\\*\\* \\*\\*1 new behaviour not pinned${outcome === "did-not-run" ? " · 1 test that does not run" : ""}\\*\\*$`,
          "m",
        ),
      );
      assert.equal(
        summaryOf(renderReport(report, { enforcement: "blocking" })),
        `**Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour.** · ${APPROVAL_TAIL}`,
      );
    }

    const changed = reportFor(
      changingCapture(),
      readable([row(PAYS_ID, outcome)]),
    );

    assert.equal(
      changed.hardFailure,
      false,
      `${outcome}: ${changed.hardFailureReasons.join("\n")}`,
    );
    assert.equal(mappingOf(changed, "pays-by-card"), "partial");
  }
});

test("compare and the spec comparison treat not proven yet as unproven, never as a failure", () => {
  const captured = untouchedCapture().head;
  assert.deepEqual(
    provenBehaviours(captured).map((behaviour) => [
      behaviour.key,
      behaviour.complete,
    ]),
    [["pays-by-card", false]],
  );

  const stated: CaptureArtifact = {
    ...untouchedCapture(),
    head: {
      ...captured,
      specs: [
        {
          key: "pays-by-card",
          feature: "Paying",
          given: "the user is at checkout",
          when: "the user pays by card",
          then: ["the payment completes"],
          path: ".behaviorproof/specs/paying.md",
          line: 3,
        },
      ],
    },
  };

  const report = reportFor(stated, NONE);
  assert.equal(report.hardFailure, false);
  assert.deepEqual(
    report.spec?.unproven.map((entry) => entry.key),
    ["pays-by-card"],
  );
  assert.equal(report.spec?.proven, 0);
});

test("rows for browser tests change nothing: the report is identical with and without them, apart from the results block", () => {
  const capture = addingCapture([]);
  const without = reportFor(capture);
  assert.equal("results" in without, false);

  for (const results of [
    readable([row(PAYS_ID, "failed"), row(REFUNDS_ID, "timed-out")]),
    readable([]),
    NONE,
  ]) {
    const { results: block, ...report } = reportFor(capture, results);
    assert.equal(block?.readable, results.readable);
    assert.deepEqual(report, without);
    assert.equal(
      renderReport(report, { enforcement: "blocking", testResults: NAMES }),
      renderReport(without, { enforcement: "blocking" }),
    );
  }
});

// --- The real report command ------------------------------------------------

function storedZip(name: string, data: Buffer): Buffer {
  const file = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(file.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(0x0314, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(file.length, 28);
  central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
  const records = Buffer.concat([local, file, data]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + file.length, 12);
  end.writeUInt32LE(records.length, 16);

  return Buffer.concat([records, central, file, end]);
}

function resultsFile(rows: ResultRow[], commitSha = HEAD_SHA): string {
  return JSON.stringify({ schemaVersion: 1, commitSha, rows });
}

const REPOSITORY = "acme/payments";

const RUN = {
  id: 77,
  url: "https://github.com/acme/payments/actions/runs/77",
  event: "pull_request",
  repository: REPOSITORY,
  headSha: HEAD_SHA,
  attempt: 1,
  status: "completed",
  attemptStartedAt: "2026-10-08T10:00:00Z",
  workflowPath: ".github/workflows/tests.yml",
};

function artifactFor(bytes: Buffer) {
  return {
    id: 9,
    runId: 77,
    name: "test-results",
    sizeInBytes: bytes.length,
    createdAt: "2026-10-08T10:05:00Z",
    expired: false,
  };
}

type Run = { status: number | null; stderr: string; dir: string; out: string };

const REFS = unchangedRefs();

afterAll(() => rmSync(REFS.repo, { recursive: true, force: true }));

function runReport(
  t: TestContext,
  capture: CaptureArtifact,
  options: {
    results?: ResultsInput;
    files?: Record<string, string | Buffer>;
    enforcement?: "advisory" | "blocking";
    headSha?: string | null;
  } = {},
): Run {
  const dir = tempDir(t, "behaviorproof-results-");
  writeFileSync(path.join(dir, "capture.json"), JSON.stringify(capture));

  for (const [name, content] of Object.entries(options.files ?? {}))
    writeFileSync(path.join(dir, name), content);

  const args = [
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
    options.enforcement ?? "blocking",
  ];

  if (options.headSha !== null)
    args.push("--head-sha", options.headSha ?? HEAD_SHA);

  if (options.results) {
    writeFileSync(
      path.join(dir, "results-input.json"),
      JSON.stringify(options.results),
    );
    // Results read from a run need the exact refs.
    args.push("--results", path.join(dir, "results-input.json"), ...REFS.args);
  }

  const result = spawnSync(process.execPath, args, {
    cwd: path.resolve("."),
    encoding: "utf8",
  });

  return {
    status: result.status,
    stderr: result.stderr,
    dir,
    out: path.join(dir, "out"),
  };
}

function outputs(run: Run) {
  return Object.fromEntries(
    ["report.json", "report.md", "catalogue.json", "inventory.md"].map(
      (name) => [name, readFileSync(path.join(run.out, name), "utf8")],
    ),
  );
}

const ABSENT = { ...NAMES, repository: REPOSITORY, runs: [], artifacts: [] };

test("the report command waits in blocking mode: exit 1, the waiting flag, and the waiting record", (t) => {
  const unreadable = Buffer.from("{ not json");

  for (const results of [
    { input: ABSENT, files: {} },
    {
      input: { ...NAMES, file: "results.json" },
      files: { "results.json": unreadable },
    },
    {
      input: {
        ...NAMES,
        repository: REPOSITORY,
        runs: [RUN],
        artifacts: [artifactFor(storedZip("results.json", unreadable))],
        archive: "results.zip",
      },
      files: { "results.zip": storedZip("results.json", unreadable) },
    },
  ]) {
    const run = runReport(t, addingCapture(), {
      results: results.input,
      files: results.files,
    });

    assert.equal(run.status, 1, run.stderr);
    const out = outputs(run);
    assert.equal(JSON.parse(out["report.json"]!).waiting, true);
    assert.match(out["report.json"]!, /\n {2}"waiting": true,\n/);
    assert.equal(
      summaryOf(out["report.md"]!),
      `**Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour.** · ${WAITING_TAIL}`,
    );
    assert.ok(out["report.md"]!.split("\n").includes(WAITING_DETAIL));
    assert.ok(out["report.md"]!.split("\n").includes(WAITING_MARKER));
    assert.ok(!out["report.md"]!.includes(APPROVE));
  }

  const advisory = runReport(t, addingCapture(), {
    results: ABSENT,
    enforcement: "advisory",
  });

  assert.equal(advisory.status, 0, advisory.stderr);
});

test("the report command reads a results file or a downloaded archive, and passed results end the wait", (t) => {
  const passed = Buffer.from(
    resultsFile([row(PAYS_ID, "passed"), row(REFUNDS_ID, "passed")]),
  );

  const zip = storedZip("results.json", passed);

  for (const results of [
    {
      input: { ...NAMES, file: "results.json" },
      files: { "results.json": passed },
    },
    {
      input: {
        ...NAMES,
        repository: REPOSITORY,
        runs: [RUN],
        artifacts: [artifactFor(zip)],
        archive: "results.zip",
      },
      files: { "results.zip": zip },
    },
  ]) {
    const run = runReport(t, addingCapture(), {
      results: results.input,
      files: results.files,
    });

    assert.equal(run.status, 1, run.stderr);
    const out = outputs(run);
    assert.equal("waiting" in JSON.parse(out["report.json"]!), false);
    assert.equal(
      summaryOf(out["report.md"]!),
      `**E2E tests prove 1 of 1 behaviours the PR says changed.** · ${APPROVAL_TAIL}`,
    );
    assert.ok(out["report.md"]!.includes(APPROVE));
  }

  // Results for another commit are no results, so the pull request waits.
  const other = runReport(t, addingCapture(), {
    results: { ...NAMES, file: "results.json" },
    files: {
      "results.json": resultsFile([row(REFUNDS_ID, "passed")], "d".repeat(40)),
    },
  });

  assert.equal(JSON.parse(outputs(other)["report.json"]!).waiting, true);
});

test("accepting a report written before results arrived keeps the accepted behaviour", (t) => {
  const run = runReport(t, untouchedCapture(), { results: ABSENT });
  assert.equal(run.status, 0, run.stderr);
  const proposed = JSON.parse(outputs(run)["catalogue.json"]!);
  assert.deepEqual(proposed, [PAYS_ENTRY]);

  const accept = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "accept",
      "--report",
      run.out,
      "--cwd",
      run.dir,
    ],
    { cwd: path.resolve("."), encoding: "utf8" },
  );

  assert.equal(accept.status, 0, accept.stderr);
  assert.deepEqual(
    JSON.parse(
      readFileSync(
        path.join(run.dir, ".behaviorproof", "catalogue.json"),
        "utf8",
      ),
    ),
    [PAYS_ENTRY],
  );
});

// With results configured, report.json carries the results block and
// the digest covers it, so only those two differ.
function outputsBesideResults(run: Run) {
  const files = outputs(run);
  const { results, ...report } = JSON.parse(files["report.json"]!);

  return {
    ...files,
    "report.json": `${JSON.stringify(report, null, 2)}\n`,
    "report.md": files["report.md"]!.replace(
      /<!-- behaviorproof-digest:[0-9a-f]{12} -->/,
      "<!-- behaviorproof-digest -->",
    ),
    hasResults: String(results !== undefined),
  };
}

test("with results unset, or only browser tests and a results file present, every output and the exit code are the same apart from the results block and the digest", (t) => {
  const browser = addingCapture([]);
  const plain = runReport(t, browser);

  const withFile = runReport(t, browser, {
    results: { ...NAMES, file: "results.json" },
    files: {
      "results.json": resultsFile([
        row(PAYS_ID, "failed"),
        row(REFUNDS_ID, "passed"),
      ]),
    },
  });

  const absent = runReport(t, browser, { results: ABSENT });
  assert.equal(plain.status, 1, plain.stderr);
  assert.equal(outputsBesideResults(plain).hasResults, "false");

  for (const other of [withFile, absent]) {
    assert.equal(other.status, plain.status, other.stderr);
    assert.deepEqual(outputsBesideResults(other), {
      ...outputsBesideResults(plain),
      hasResults: "true",
    });
  }
});

test("the results input is trusted: without a head SHA, malformed, or binding an artifact it cannot read, the command stops", (t) => {
  const passed = Buffer.from(resultsFile([]));
  const zip = storedZip("results.json", passed);

  for (const [options, message] of [
    [{ results: ABSENT, headSha: null }, /--head-sha/],
    [{ results: { ...NAMES } }, /results input/i],
    [{ results: { ...ABSENT, extra: true } }, /results input/i],
    [
      { results: { ...NAMES, file: "results.json", runs: [] } },
      /results input/i,
    ],
    [
      { results: { ...ABSENT, runs: [RUN], artifacts: [artifactFor(zip)] } },
      /no archive/i,
    ],
  ] as const) {
    // SAFETY: runReport accepts these options, including invalid results data.
    const run = runReport(
      t,
      addingCapture(),
      options as Parameters<typeof runReport>[2],
    );

    assert.equal(run.status, 2, `${JSON.stringify(options)}\n${run.stderr}`);
    assert.match(run.stderr, message);
  }
});

test("a matching test whose results failed never hides another matching test that passed", (t) => {
  // Two copies of one test that need results match the same declaration.
  // Static facts cannot tell them apart; only the results can.
  // SAFETY: REFUND defines one test, so each path yields exactly one fact.
  const [first, later] = ["e2e/a.spec.ts", "e2e/z.spec.ts"].flatMap((path) =>
    needing(
      extractTestFacts(
        path,
        `import { test, expect } from '@playwright/test';\n${REFUND}\n`,
      ),
      "refunds a payment",
    ),
  ) as [TestFact, TestFact];

  const capture = (tests: TestFact[]): CaptureArtifact => ({
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests, catalogue: [] },
    testChanges: tests.map((fact) => ({
      path: fact.path,
      status: "added" as const,
      testId: fact.id,
      title: fact.title,
    })),
    prBody:
      "## Behaviour changes\n\n- Given an order, when the user refunds a payment, then the refund is issued.",
    diffs: [],
  });

  const results = {
    input: { ...NAMES, file: "results.json" },
    files: {
      "results.json": resultsFile([
        row(first.id, "failed"),
        row(later.id, "passed"),
      ]),
    },
  };

  const both = runReport(t, capture([first, later]), {
    results: results.input,
    files: results.files,
    enforcement: "advisory",
  });

  const record = outputs(both)["report.md"]!;
  assert.deepEqual(JSON.parse(outputs(both)["report.json"]!).declarationProof, {
    declared: 1,
    proven: 1,
  });
  assert.match(
    summaryOf(record),
    /E2E tests prove 1 of 1 behaviours the PR says changed/,
  );
  assert.doesNotMatch(record, /Declared behaviour “/);
  // The record shows the test the gate counted: the one that passed.
  assert.match(
    record,
    /### ✅ New behaviours proven by E2E — 1\n\n- \*\*Given\*\* an order, \*\*when\*\* the user refunds a payment, \*\*then\*\* the refund is issued\.\n {2}<sub>`e2e\/z\.spec\.ts:2`/,
  );

  const alone = runReport(t, capture([first]), {
    results: results.input,
    files: results.files,
    enforcement: "advisory",
  });

  const failed = outputs(alone)["report.md"]!;
  assert.deepEqual(
    JSON.parse(outputs(alone)["report.json"]!).declarationProof,
    {
      declared: 1,
      proven: 0,
    },
  );
  assert.match(summaryOf(failed), /E2E tests prove 0 of 1 declared behaviour/);
  // Results took the only match's proof away, so the declared behaviour is
  // listed as not pinned.
  assert.match(
    failed,
    /### ⭕ New behaviours not pinned — 1\n\n- \*\*Given\*\* an order, \*\*when\*\* the user refunds a payment, \*\*then\*\* the refund is issued\.\n {2}<sub>`e2e\/a\.spec\.ts:2`/,
  );
});
