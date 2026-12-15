import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { extractTestFacts } from "../src/extract.js";
import {
  cli,
  harness,
  removeRunnerTemps,
  REPORT_RUN_URL,
} from "./action-harness.js";
import { unchangedRefs } from "./exact-refs.js";
import { zip, type Entry } from "./hostile-zip.js";

// The synthetic test-results states. They do not depend on an adapter
// that sets needsResults or on a workflow that emits results. So each state is a synthetic capture whose tests
// carry needsResults, plus a synthetic results artifact, run through the real
// `report` command with the input the action's lookup hands over, then through
// the report action's shipped gate, upsert and status scripts. The goldens are
// docs/proof/dogfood/<state>.{md,report.json,status}: the record exactly as
// the upsert step posts it, the report.json the digest covers, and the commit
// status the status step sets. Every state runs in blocking mode except 29,
// which shows advisory mode while results are awaited.
//
//   pnpm exec tsx test/results-states.ts --write   regenerates the goldens.

const GOLDEN_DIR = "docs/proof/dogfood";
export const HEAD_SHA = "5ca1ab1e".repeat(5);

const REPOSITORY = "acme/sessions";
const WORKFLOW_PATH = ".github/workflows/tests.yml";
const SPEC = "e2e/payment.spec.ts";
const NAMES = { workflow: "Tests", artifact: "test-results" };
const CAP = 10 * 1024 * 1024;

const PAY_SOURCE = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });`;
const REFUND_SOURCE = `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;

function needingResults(...sources: string[]) {
  return extractTestFacts(
    SPEC,
    `import { test, expect } from '@playwright/test';\n${sources.join("\n")}\n`,
  ).map((fact) => ({ ...fact, needsResults: true as const }));
}

const HEAD_TESTS = needingResults(PAY_SOURCE, REFUND_SOURCE);
export const PAY_ID = HEAD_TESTS[0]!.id;
export const REFUND_ID = HEAD_TESTS[1]!.id;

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

/**
 * The pull requests behind the states: one that touches no scenario, one that
 * adds a scenario, and one that only edits the test workflow.
 */
export type Pull = "untouched" | "added" | "workflow";

function capture(pull: Pull) {
  const base = {
    ref: "main",
    tests: needingResults(PAY_SOURCE),
    catalogue: [PAYS],
  };

  // Adds a scenario, declares it, and commits its catalogue entry, as this
  // repository requires of a new behaviour (state 2).
  if (pull === "added")
    return {
      schemaVersion: 1,
      base,
      head: {
        ref: "HEAD",
        tests: HEAD_TESTS,
        catalogue: [PAYS, REFUNDS],
      },
      testChanges: [
        {
          path: SPEC,
          status: "added",
          testId: REFUND_ID,
          title: "refunds a payment",
        },
      ],
      prBody:
        "## Behaviour changes\n\n- Given the user has an order, when the user refunds it, then a refund is issued.\n",
      diffs: [],
    };

  // Touches no scenario: the accepted entry's test is unchanged, and only
  // production code (or the test workflow) changes.
  return {
    schemaVersion: 1,
    base,
    head: { ...base, ref: "HEAD" },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone\n",
    diffs: [],
    ...(pull === "workflow"
      ? { githubChanges: [{ path: WORKFLOW_PATH, status: "modified" }] }
      : { codeChanges: [{ path: "src/checkout.ts", status: "modified" }] }),
  };
}

export type Row = {
  testId: string;
  outcome: "passed" | "failed" | "timed-out" | "did-not-run";
  path?: string;
  line?: number;
  message?: string;
  durationMs?: number;
};

const PAY_LINE = 2;
const REFUND_LINE = 3;

const pay = (outcome: Row["outcome"], extra: Partial<Row> = {}): Row => ({
  testId: PAY_ID,
  outcome,
  path: SPEC,
  line: PAY_LINE,
  ...extra,
});

const refund = (outcome: Row["outcome"], extra: Partial<Row> = {}): Row => ({
  testId: REFUND_ID,
  outcome,
  path: SPEC,
  line: REFUND_LINE,
  ...extra,
});

type ResultsOverrides = {
  schemaVersion?: number;
  commitSha?: string;
  rows?: Row[];
  extra?: boolean;
};

export function resultsFile(
  rows: Row[],
  overrides: ResultsOverrides = {},
): string {
  return JSON.stringify({
    schemaVersion: 1,
    commitSha: HEAD_SHA,
    rows,
    ...overrides,
  });
}

/**
 * Stored, not deflated, so the archive's bytes and its SHA-256 in report.json
 * do not depend on the zlib build. The reader takes both methods.
 */
export function storedArchive(text: string, entry: Partial<Entry> = {}) {
  return zip([
    { name: "results.json", data: Buffer.from(text), method: 0, ...entry },
  ]);
}

export type Run = {
  id: number;
  url: string;
  event: string;
  repository: string;
  headSha: string;
  attempt: number;
  status: string;
  attemptStartedAt: string;
  workflowPath: string;
};

export type Artifact = {
  id: number;
  runId: number;
  name: string;
  sizeInBytes: number;
  createdAt: string;
  expired: boolean;
};

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: 501,
    url: "https://github.com/acme/sessions/actions/runs/501",
    event: "pull_request",
    repository: REPOSITORY,
    headSha: HEAD_SHA,
    attempt: 1,
    status: "completed",
    attemptStartedAt: "2026-10-08T10:00:00Z",
    workflowPath: WORKFLOW_PATH,
    ...overrides,
  };
}

function artifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: 9001,
    runId: 501,
    name: NAMES.artifact,
    sizeInBytes: 0,
    createdAt: "2026-10-08T10:05:00Z",
    expired: false,
    ...overrides,
  };
}

/** What the action's lookup hands the report command. */
export type Lookup = {
  runs: Run[];
  artifacts: Artifact[];
  archive?: Buffer;
};

/** A finished run whose one artifact holds these bytes. */
export function finished(archive: Buffer): Lookup {
  return {
    runs: [run()],
    artifacts: [artifact({ sizeInBytes: archive.length })],
    archive,
  };
}

/** The test workflow is still running: no completed run, so no results. */
export const RUNNING: Lookup = {
  runs: [run({ status: "in_progress" })],
  artifacts: [],
};

/** A throwaway repository whose head commit edits the test workflow. */
function workflowRefs() {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-q2-refs-"));

  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@t",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@t",
      },
    }).trim();

  git(["init", "-q"]);
  mkdirSync(path.join(repo, ".github/workflows"), { recursive: true });
  const yaml = "name: Tests\non: pull_request\njobs: {}\n";
  writeFileSync(path.join(repo, WORKFLOW_PATH), yaml);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "base"]);
  const base = git(["rev-parse", "HEAD"]);
  writeFileSync(
    path.join(repo, WORKFLOW_PATH),
    `${yaml}# skip the slow suite\n`,
  );
  git(["commit", "-q", "-am", "head"]);
  const head = git(["rev-parse", "HEAD"]);

  return { repo, args: ["--repository", repo, "--base", base, "--head", head] };
}

export type Outcome = {
  /** The record exactly as the upsert step posts it. */
  md: string;
  /** report.json as the report command writes it. */
  json: string;
  /** `<state> · <description>`, as the status step sets it. */
  status: string;
  digest: string;
  gate: Record<string, string>;
  /** The keys of the proposed catalogue, catalogue.json. */
  catalogue: string[];
  /** The approve workflow, fired by a person with write access. */
  approve: () => Promise<string>;
};

/**
 * One report run, then the action's gate, upsert and status on a fresh pull
 * request (or on `h`, to continue one). The input is the run form the lookup
 * hands over; `file` uses the results-file form instead.
 */
export type Enforcement = "advisory" | "blocking";

export async function runState(
  pull: Pull,
  lookup: Lookup | { file: string },
  h = harness(132, HEAD_SHA),
  enforcement: Enforcement = "blocking",
): Promise<Outcome> {
  const dir = mkdtempSync(path.join(tmpdir(), "behaviorproof-state-"));
  const refs = pull === "workflow" ? workflowRefs() : unchangedRefs();

  try {
    writeFileSync(
      path.join(dir, "capture.json"),
      `${JSON.stringify(capture(pull), null, 2)}\n`,
    );

    if ("file" in lookup) {
      writeFileSync(path.join(dir, "results.json"), lookup.file);
      writeFileSync(
        path.join(dir, "input.json"),
        JSON.stringify({ ...NAMES, file: "results.json" }),
      );
    } else {
      if (lookup.archive)
        writeFileSync(path.join(dir, "results.zip"), lookup.archive);
      writeFileSync(
        path.join(dir, "input.json"),
        JSON.stringify({
          ...NAMES,
          repository: REPOSITORY,
          runs: lookup.runs,
          artifacts: lookup.artifacts,
          ...(lookup.archive ? { archive: "results.zip" } : {}),
        }),
      );
    }

    const out = path.join(dir, "behaviorproof-report");

    const report = cli([
      "report",
      "--capture",
      path.join(dir, "capture.json"),
      "--out",
      out,
      "--agent",
      "none",
      "--enforcement",
      enforcement,
      "--head-sha",
      HEAD_SHA,
      "--results",
      path.join(dir, "input.json"),
      "--run-url",
      REPORT_RUN_URL,
      ...refs.args,
    ]);

    if (report.status !== 0 && report.status !== 1)
      throw new Error(`report exited ${report.status}: ${report.stderr}`);
    const previousActionPath = process.env.GITHUB_ACTION_PATH;
    process.env.GITHUB_ACTION_PATH = path.resolve(".");

    try {
      const gate = await h.runAction(out, enforcement);
      const json = readFileSync(path.join(out, "report.json"), "utf8");

      // SAFETY: The report command writes keyed entries to catalogue.json.
      const catalogue = (
        JSON.parse(readFileSync(path.join(out, "catalogue.json"), "utf8")) as {
          key: string;
        }[]
      ).map((entry) => entry.key);

      const md = h.record().body;
      const latest = h.latestStatus();

      const digest = md.match(
        /<!-- behaviorproof-digest:([0-9a-f]{12}) -->/,
      )![1]!;

      return {
        md,
        json,
        status: `${latest.state} · ${latest.description}`,
        digest,
        gate,
        catalogue,
        approve: async () => {
          const comment = h.record();
          h.tick(comment);
          const before = h.state.statuses.length;
          await h.runApprove(comment.id, "ben");
          const after = h.state.statuses.slice(before);

          return after.length
            ? after.map((s) => `${s.state} · ${s.description}`).join("\n")
            : "no status written";
        },
      };
    } finally {
      if (previousActionPath === undefined)
        delete process.env.GITHUB_ACTION_PATH;
      else process.env.GITHUB_ACTION_PATH = previousActionPath;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(refs.repo, { recursive: true, force: true });
  }
}

const passedAdded = () =>
  finished(storedArchive(resultsFile([pay("passed"), refund("passed")])));

/** The gallery states, in order, with their screenshot titles. */
export const STATES: {
  name: string;
  title: string;
  pull: Pull;
  lookup: () => Lookup;
  enforcement?: Enforcement;
}[] = [
  {
    name: "15-results-none-untouched",
    title: "Synthetic · no test results yet, no scenario touched (Q1)",
    pull: "untouched",
    lookup: () => RUNNING,
  },
  {
    name: "16-results-waiting",
    title: "Synthetic · no test results yet, a new scenario waits",
    pull: "added",
    lookup: () => RUNNING,
  },
  {
    name: "17-results-passed-untouched",
    title: "Synthetic · passed, no scenario touched",
    pull: "untouched",
    lookup: () => finished(storedArchive(resultsFile([pay("passed")]))),
  },
  {
    name: "18-results-passed-added",
    title: "Synthetic · passed, a new scenario still needs approval",
    pull: "added",
    lookup: passedAdded,
  },
  {
    name: "19-results-failed-untouched",
    title: "Synthetic · failed on an accepted entry nobody touched",
    pull: "untouched",
    lookup: () =>
      finished(
        storedArchive(
          resultsFile([
            pay("failed", {
              message: 'expected "Payment complete" to be visible',
            }),
          ]),
        ),
      ),
  },
  {
    name: "20-results-failed-added",
    title: "Synthetic · failed on a new scenario, not pinned",
    pull: "added",
    lookup: () =>
      finished(
        storedArchive(
          resultsFile([
            pay("passed"),
            refund("failed", {
              message: 'expected "Refund issued" to be visible',
            }),
          ]),
        ),
      ),
  },
  {
    name: "21-results-did-not-run-untouched",
    title: "Synthetic · did not run on an accepted entry nobody touched",
    pull: "untouched",
    lookup: () => finished(storedArchive(resultsFile([pay("did-not-run")]))),
  },
  {
    name: "22-results-did-not-run-added",
    title: "Synthetic · did not run on a new scenario, not pinned",
    pull: "added",
    lookup: () =>
      finished(
        storedArchive(resultsFile([pay("passed"), refund("did-not-run")])),
      ),
  },
  {
    name: "23-results-timed-out-untouched",
    title: "Synthetic · timed out on an accepted entry nobody touched (Q1)",
    pull: "untouched",
    lookup: () =>
      finished(
        storedArchive(
          resultsFile([
            pay("timed-out", {
              message: "waiting for PaymentCompleted",
              durationMs: 5000,
            }),
          ]),
        ),
      ),
  },
  {
    name: "24-results-timed-out-added",
    title: "Synthetic · timed out on a new scenario, not pinned",
    pull: "added",
    lookup: () =>
      finished(
        storedArchive(
          resultsFile([
            pay("passed"),
            refund("timed-out", {
              message: "waiting for RefundIssued",
              durationMs: 30000,
            }),
          ]),
        ),
      ),
  },
  {
    name: "25-results-collapse",
    title: "Synthetic · several rows for one test, the worst wins",
    pull: "added",
    lookup: () =>
      finished(
        storedArchive(
          resultsFile([
            // Two shards for the accepted test: passed beats did not run.
            pay("did-not-run", { line: PAY_LINE }),
            pay("passed"),
            // Four projects for the new test: timed out beats failed and
            // passed, and the first timed-out row gives the sentence.
            refund("passed"),
            refund("failed", { message: "Refund button stayed disabled" }),
            refund("timed-out", {
              message: "waiting for RefundIssued on webkit",
              durationMs: 12000,
            }),
            refund("timed-out", {
              message: "waiting for RefundIssued on firefox",
              durationMs: 30000,
            }),
          ]),
        ),
      ),
  },
  {
    name: "26-results-unmatched",
    title: "Synthetic · rows that match no captured test",
    pull: "added",
    lookup: () =>
      finished(
        storedArchive(
          resultsFile([
            pay("passed"),
            refund("passed"),
            { testId: `${SPEC}::000000000000`, outcome: "failed" },
            {
              testId: "features/old-checkout.feature::ba9876543210",
              outcome: "timed-out",
              path: "features/old-checkout.feature",
              line: 12,
            },
          ]),
        ),
      ),
  },
  {
    name: "27-results-unreadable",
    title: "Synthetic · unreadable results (for another commit) are no results",
    pull: "added",
    lookup: () =>
      finished(
        storedArchive(
          resultsFile([pay("passed"), refund("passed")], {
            commitSha: "0".repeat(40),
          }),
        ),
      ),
  },
  {
    name: "28-results-workflow-changed",
    title: "Synthetic · the pull request changes its own test workflow (Q2)",
    pull: "workflow",
    lookup: () => finished(storedArchive(resultsFile([pay("passed")]))),
  },
  {
    name: "29-results-waiting-advisory",
    title: "Synthetic · advisory mode while a new scenario waits for results",
    pull: "added",
    lookup: () => RUNNING,
    enforcement: "advisory",
  },
];

export const PASSED_ADDED = passedAdded;
export const ROWS = { pay, refund };

/**
 * Every unreadable case, in the architecture's order, each through
 * the real report command on the pull request that adds a scenario. Every
 * results file inside passes, so a case that read as results would be proof.
 */
function unreadableCases(): { label: string; lookup: Lookup }[] {
  const good = resultsFile([pay("passed"), refund("passed")]);
  const json = Buffer.from(good);

  const one = (bytes: Buffer, extra: Partial<Lookup> = {}): Lookup => ({
    ...finished(bytes),
    ...extra,
  });

  const entry = (e: Partial<Entry>) => storedArchive(good, e);
  const atCap = good.padEnd(CAP, " ");

  return [
    {
      label: "no pull_request run",
      lookup: { runs: [run({ event: "push" })], artifacts: [] },
    },
    {
      label: "a fork's own run",
      lookup: { runs: [run({ repository: "fork/sessions" })], artifacts: [] },
    },
    {
      label: "a run for another commit",
      lookup: { runs: [run({ headSha: "0".repeat(40) })], artifacts: [] },
    },
    { label: "the run is still in progress", lookup: RUNNING },
    { label: "no results artifact", lookup: { runs: [run()], artifacts: [] } },
    {
      label: "the artifact is from an earlier attempt",
      lookup: {
        runs: [
          run(),
          run({ attempt: 2, attemptStartedAt: "2026-10-08T11:00:00Z" }),
        ],
        artifacts: [artifact({ sizeInBytes: json.length })],
      },
    },
    {
      label: "the artifact has expired",
      lookup: {
        runs: [run()],
        artifacts: [artifact({ sizeInBytes: 200, expired: true })],
      },
    },
    {
      label: "declared over the cap",
      lookup: {
        runs: [run()],
        artifacts: [artifact({ sizeInBytes: CAP + 1 })],
      },
    },
    {
      label: "downloaded over the cap",
      lookup: {
        runs: [run()],
        artifacts: [artifact({ sizeInBytes: 200 })],
        archive: Buffer.alloc(CAP + 1),
      },
    },
    { label: "not a zip", lookup: one(Buffer.from("not a zip")) },
    {
      label: "two entries",
      lookup: one(
        zip([
          { name: "results.json", data: json, method: 0 },
          { name: "extra.json", data: json, method: 0 },
        ]),
      ),
    },
    {
      label: "a path that escapes",
      lookup: one(entry({ name: "../results.json" })),
    },
    {
      label: "a link",
      lookup: one(entry({ externalAttributes: (0o120777 << 16) >>> 0 })),
    },
    {
      label: "a directory",
      lookup: one(
        zip([
          {
            name: "results.json/",
            data: Buffer.alloc(0),
            method: 0,
            externalAttributes: ((0o040755 << 16) | 0x10) >>> 0,
          },
        ]),
      ),
    },
    { label: "not a .json file", lookup: one(entry({ name: "results.txt" })) },
    { label: "encrypted", lookup: one(entry({ flags: 0x1 })) },
    {
      label: "the entry declares over the cap",
      // Deflated, so the archive is small and only the entry is over.
      lookup: one(
        zip([{ name: "results.json", data: Buffer.from(`${atCap} `) }]),
      ),
    },
    {
      label: "the headers disagree",
      lookup: one(entry({ localName: "other.json" })),
    },
    {
      label: "a zip bomb",
      lookup: one(
        zip([
          {
            name: "results.json",
            data: Buffer.from(`${atCap} `),
            declaredSize: 100,
          },
        ]),
      ),
    },
    {
      label: "the size is a lie",
      lookup: one(entry({ declaredSize: json.length + 5 })),
    },
    { label: "a bad CRC-32", lookup: one(entry({ crc: 12345 })) },
    { label: "not JSON", lookup: one(storedArchive("{")) },
    {
      label: "an extra field",
      lookup: one(
        storedArchive(
          resultsFile([pay("passed"), refund("passed")], { extra: true }),
        ),
      ),
    },
    {
      label: "results for another commit",
      lookup: one(
        storedArchive(
          resultsFile([pay("passed"), refund("passed")], {
            commitSha: "0".repeat(40),
          }),
        ),
      ),
    },
  ];
}

export type Built = {
  states: Map<string, Outcome>;
  cases: {
    label: string;
    reason: string;
    status: string;
    md: string;
    json: string;
  }[];
};

/** Every state and every unreadable case. */
export async function buildAll(): Promise<Built> {
  const states = new Map<string, Outcome>();

  for (const state of STATES)
    states.set(
      state.name,
      await runState(
        state.pull,
        state.lookup(),
        undefined,
        state.enforcement ?? "blocking",
      ),
    );
  const cases: Built["cases"] = [];

  for (const { label, lookup } of unreadableCases()) {
    const outcome = await runState("added", lookup);
    // SAFETY: runState reads report.json; unreadable results carry a reason.
    const block = JSON.parse(outcome.json).results as { reason?: string };
    cases.push({
      label,
      reason: block.reason ?? "(readable)",
      status: outcome.status,
      md: outcome.md,
      json: outcome.json,
    });
  }

  return { states, cases };
}

/** The golden table of unreadable cases. */
function casesTable(cases: Built["cases"]): string {
  const lines = [
    "# Every unreadable case gives no results",
    "",
    "Each case runs through the real `report` command on the pull request of",
    "state 16, which adds a scenario. Wherever a case has a results file, every",
    "row in it passed. Each gives no results with its reason in `report.json`,",
    "and its record is state 16's apart from the digest. None is proof.",
    "",
    "| # | Case | Reason in `report.json` | Status |",
    "| --- | --- | --- | --- |",
    ...cases.map(
      (c, index) =>
        `| ${index + 1} | ${c.label} | \`${c.reason}\` | ${c.status} |`,
    ),
    "",
  ];

  return lines.join("\n");
}

/** The golden files, by path. */
export function goldenFiles(built: Built): Map<string, string> {
  const files = new Map<string, string>();

  for (const [name, outcome] of built.states) {
    files.set(path.join(GOLDEN_DIR, `${name}.md`), outcome.md);
    files.set(path.join(GOLDEN_DIR, `${name}.report.json`), outcome.json);
    files.set(path.join(GOLDEN_DIR, `${name}.status`), `${outcome.status}\n`);
  }

  files.set(
    path.join(GOLDEN_DIR, "27-results-unreadable.cases.md"),
    casesTable(built.cases),
  );

  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (!process.argv.includes("--write"))
    throw new Error("Usage: tsx test/results-states.ts --write");

  try {
    const built = await buildAll();

    for (const [file, content] of goldenFiles(built))
      writeFileSync(file, content);
    process.stdout.write(`wrote ${goldenFiles(built).size} golden files\n`);
  } finally {
    removeRunnerTemps();
  }
}
