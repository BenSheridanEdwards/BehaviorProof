import { paginateReport } from "../src/github-report.js";
import {
  COMPACT_NONE_UNCONFIRMED,
  REACH_SETUP_SENTENCE,
} from "../src/markdown.js";
import { coverageFixture, renderCoverageFixture } from "./coverage-states.js";
import assert from "node:assert/strict";
import type { SpawnSyncReturns } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, type TestContext } from "vitest";

import { extractTestFacts } from "../src/extract.js";
import {
  apiArtifact,
  apiRun,
  cli,
  digestOf,
  fakeCore,
  git,
  harness,
  removeRunnerTemps,
  MARKER,
  REPO,
  REPORT_RUN_ID,
  REPORT_RUN_URL,
  RESULTS_SHA,
  runScript,
  runBashStep,
  scriptBlocks,
  shippedScripts,
  type ActionsState,
  type Comment,
  type Status,
} from "./action-harness.js";
import { unchangedRefs } from "./exact-refs.js";
import { uploadArtifactZip } from "./upload-artifact-zip.js";
import { tempDir } from "./temp-dir.js";
import { test } from "./github-e2e-shard.js";
import { privateWorkflow } from "./workflow-files.js";

afterAll(removeRunnerTemps);

// End to end, with the backend mocked: the exact `script:` blocks that ship in
// action.yml and the approve workflow run against a fake GitHub client. The
// record is the CLI's real output for a real base/head pair. Nothing here is
// reimplemented; if the YAML changes, this test runs the new YAML.

const BASE_SPEC = `import { expect, test } from "@playwright/test";

test("refuses to join an expired session", async ({ page }) => {
  await page.goto("/sessions");
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByText("Refused")).toBeVisible();
  await expect(page.getByText("This session has expired")).toBeVisible();
});
`;

// Same title, one asserted outcome added: a widened contract.
const WIDENED_SPEC = `import { expect, test } from "@playwright/test";

test("refuses to join an expired session", async ({ page }) => {
  await page.goto("/sessions");
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByText("Refused")).toBeVisible();
  await expect(page.getByText("This session has expired")).toBeVisible();
  await expect(page).toHaveURL("/sessions");
});
`;

// Same title, one asserted outcome removed: a narrowed contract.
const NARROWED_SPEC = `import { expect, test } from "@playwright/test";

test("refuses to join an expired session", async ({ page }) => {
  await page.goto("/sessions");
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByText("Refused")).toBeVisible();
});
`;

// Same title and outcomes, one uncaptured wait added: the kept verdict, which
// the record labels tidied.
const TIDIED_SPEC = BASE_SPEC.replace(
  '  await page.goto("/sessions");\n',
  '  await page.goto("/sessions");\n  await page.waitForLoadState("networkidle");\n',
);

const DECLARED_BODY = `## Behaviour changes

- Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible and the user stays on the sessions page.
`;

const UNDECLARED_BODY = "## Behaviour changes\n\nNone\n";

/**
 * A real repository with one catalogued test, changed by the head commit. A
 * PR that widens a behaviour commits the new accepted wording with it; that
 * committed entry is the proof of its declaration.
 */
function scenario(
  repo: string,
  headSpec: string,
  prBody: string,
  headThen?: string[],
) {
  git(repo, ["init", "-q"]);
  mkdirSync(path.join(repo, "e2e"), { recursive: true });
  mkdirSync(path.join(repo, ".behaviorproof"), { recursive: true });
  writeFileSync(path.join(repo, "e2e/sessions.spec.ts"), BASE_SPEC);
  const baseFacts = extractTestFacts("e2e/sessions.spec.ts", BASE_SPEC);

  const catalogue = (then: string[]) =>
    writeFileSync(
      path.join(repo, ".behaviorproof/catalogue.json"),
      `${JSON.stringify(
        [
          {
            key: "expired-session-refusal",
            feature: "Joining a session",
            given: "the selected session is expired",
            when: "the user attempts to join",
            then,
            testIds: [baseFacts[0]!.id],
          },
        ],
        null,
        2,
      )}\n`,
    );

  catalogue(["entry is refused", "the reason is visible"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const baseSha = git(repo, ["rev-parse", "HEAD"]);
  writeFileSync(path.join(repo, "e2e/sessions.spec.ts"), headSpec);

  if (headThen) catalogue(headThen);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "head"]);
  const headSha = git(repo, ["rev-parse", "HEAD"]);

  const prBodyFile = path.join(repo, "pr-body.md");
  writeFileSync(prBodyFile, prBody);
  const captureFile = path.join(repo, "capture.json");

  const captureRun = cli([
    "capture",
    "--cwd",
    repo,
    "--base",
    baseSha,
    "--head",
    headSha,
    "--pr-body-file",
    prBodyFile,
    "--out",
    captureFile,
  ]);

  assert.equal(captureRun.status, 0, captureRun.stderr);

  const report = (enforcement: "advisory" | "blocking"): string => {
    const outDir = path.join(repo, `report-${enforcement}`);

    const run = cli([
      "report",
      "--capture",
      captureFile,
      "--out",
      outDir,
      "--agent",
      "none",
      "--enforcement",
      enforcement,
      "--head-sha",
      headSha,
      "--run-url",
      "https://github.com/acme/sessions/actions/runs/1",
    ]);

    assert.ok(
      run.status === 0 || run.status === 1,
      `report exited ${run.status}: ${run.stderr}`,
    );

    return outDir;
  };

  return { headSha, report };
}

test("mocked GitHub: a declared widened contract posts one record, needs sign-off in blocking mode, and approval binds to the exact SHA and digest", async () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-github-e2e-"));
  const previousActionPath = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");

  try {
    const { headSha, report } = scenario(repo, WIDENED_SPEC, DECLARED_BODY, [
      "entry is refused",
      "the reason is visible",
      "the user stays on the sessions page",
    ]);

    const h = harness(7, headSha);

    // 1. Blocking mode: a declared behaviour change still needs sign-off.
    const blockingDir = report("blocking");
    const digest = digestOf(blockingDir);
    let gate = await h.runAction(blockingDir, "blocking");
    assert.equal(gate["review-required"], "true");
    assert.equal(gate["hard-failure"], "false");
    assert.equal(gate["approved"], "false");
    assert.equal(gate["green"], "false");

    const record = h.record();
    assert.equal(record.issue_number, 7);
    assert.match(record.body, new RegExp(`behaviorproof-sha:${headSha}`));
    assert.match(record.body, new RegExp(`behaviorproof-digest:${digest}`));
    assert.doesNotMatch(record.body, /behaviorproof-hard-failure/);
    assert.match(record.body, /Behaviour intent changes/);
    assert.match(record.body, /widened/);
    assert.match(record.body, /the user stays on the sessions page/);
    assert.match(record.body, /declared/);
    assert.doesNotMatch(record.body, /undeclared/);
    assert.match(record.body, /- \[ \] \*\*Approve catalogue changes\*\*/);
    // The summary line's tail restates the status below; it never sets it.
    assert.match(
      record.body,
      /^- \*\*Change counts:\*\* \*\*1 behaviour changed · 1 needs a look\*\*$/m,
    );
    assert.match(
      record.body,
      /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: waiting for approval$/m,
    );
    assert.equal(h.latestStatus().sha, headSha);
    assert.equal(h.latestStatus().state, "failure");
    assert.equal(
      h.latestStatus().description,
      "Behaviour changes need sign-off in the PR report · 1 needs a look",
    );

    // 2. Posting again on the same head updates the record, never duplicates it.
    await h.runAction(blockingDir, "blocking");
    h.record();

    // 3. A reader without write access cannot approve, and is told why.
    h.tick(record);
    const statusesBefore = h.state.statuses.length;
    await h.runApprove(record.id, "guest");
    assert.equal(h.state.statuses.length, statusesBefore, "no status written");
    assert.ok(
      h.state.comments.some((c) =>
        /@guest — BehaviorProof approval requires repository write access/.test(
          c.body,
        ),
      ),
    );

    // 4. A writer approves: the status names them and the exact report digest.
    h.tick(record);
    await h.runApprove(record.id, "ben");
    assert.equal(h.latestStatus().sha, headSha);
    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      h.latestStatus().description,
      `Approved by @ben · report:${digest}`,
    );
    assert.match(
      record.body,
      /Approve catalogue changes\*\* — _approved by @ben_/,
    );

    // 5. The report re-runs on the same head and honours the approval.
    gate = await h.runAction(blockingDir, "blocking");
    assert.equal(gate["approved"], "true");
    assert.equal(gate["green"], "true");
    assert.equal(
      h.latestStatus().description,
      `Approved by @ben · report:${digest}`,
    );

    // 6. Once the head moves, the old approval does nothing.
    h.state.headSha = "f".repeat(40);
    const statusesBeforeStale = h.state.statuses.length;
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statusesBeforeStale);
    h.state.headSha = headSha;

    // 7. Advisory mode: same findings, green status, no checkbox, same comment.
    const advisoryDir = report("advisory");
    gate = await h.runAction(advisoryDir, "advisory");
    assert.equal(gate["green"], "true");
    const advisoryRecord = h.record();
    assert.equal(advisoryRecord.id, record.id, "the same comment is updated");
    assert.doesNotMatch(advisoryRecord.body, /Approve catalogue changes/);
    assert.match(advisoryRecord.body, /widened/);
    assert.match(
      advisoryRecord.body,
      /^- \*\*Change counts:\*\* \*\*1 behaviour changed · 1 needs a look\*\*$/m,
    );
    assert.match(
      advisoryRecord.body,
      /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · advisory$/m,
    );
    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      h.latestStatus().description,
      "Advisory: behaviour changes found · 1 needs a look",
    );
  } finally {
    if (previousActionPath === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previousActionPath;
    rmSync(repo, { recursive: true, force: true });
  }
});

test("mocked GitHub: an approval survives any number of report re-runs at the same head and digest", async () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-github-e2e-"));
  const previousActionPath = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");

  try {
    const { headSha, report } = scenario(repo, WIDENED_SPEC, DECLARED_BODY, [
      "entry is refused",
      "the reason is visible",
      "the user stays on the sessions page",
    ]);

    const h = harness(26, headSha);
    const blockingDir = report("blocking");
    const digest = digestOf(blockingDir);
    await h.runAction(blockingDir, "blocking");
    assert.equal(h.latestStatus().state, "failure");

    const record = h.record();
    h.tick(record);
    await h.runApprove(record.id, "ben");
    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      h.latestStatus().description,
      `Approved by @ben · report:${digest}`,
    );

    for (const rerun of [1, 2, 3]) {
      const gate = await h.runAction(blockingDir, "blocking");
      assert.equal(gate.approved, "true", `re-run ${rerun}`);
      assert.equal(gate.green, "true", `re-run ${rerun}`);
      assert.deepEqual(
        {
          state: h.latestStatus().state,
          description: h.latestStatus().description,
        },
        {
          state: "success",
          description: `Approved by @ben · report:${digest}`,
        },
        `re-run ${rerun}`,
      );
      assert.equal(
        h.latestStatus().creator?.login,
        "github-actions[bot]",
        `re-run ${rerun}`,
      );
      assert.equal(
        h.latestStatus().target_url,
        REPORT_RUN_URL,
        `re-run ${rerun}`,
      );
    }
  } finally {
    if (previousActionPath === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previousActionPath;
    rmSync(repo, { recursive: true, force: true });
  }
});

test("mocked GitHub: an approval a re-run restated still reopens when the report changes, and does not come back", async () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-github-e2e-"));
  const previousActionPath = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");

  try {
    const { headSha, report } = scenario(repo, WIDENED_SPEC, DECLARED_BODY, [
      "entry is refused",
      "the reason is visible",
      "the user stays on the sessions page",
    ]);

    const h = harness(27, headSha);
    const blockingDir = report("blocking");
    const digest = digestOf(blockingDir);
    await h.runAction(blockingDir, "blocking");
    assert.equal(h.latestStatus().state, "failure");
    const record = h.record();
    h.tick(record);
    await h.runApprove(record.id, "ben");

    for (const rerun of [1, 2]) {
      const gate = await h.runAction(blockingDir, "blocking");
      assert.equal(gate.approved, "true", `re-run ${rerun}`);
      assert.equal(gate.green, "true", `re-run ${rerun}`);
    }

    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      h.latestStatus().description,
      `Approved by @ben · report:${digest}`,
    );
    const approvedDir = path.join(repo, "report-approved");
    cpSync(blockingDir, approvedDir, { recursive: true });

    const prBodyFile = path.join(repo, "pr-body.md");
    writeFileSync(
      prBodyFile,
      DECLARED_BODY.replace(
        "entry is refused and the reason is visible and the user stays on the sessions page",
        'the "Refused" text is visible and the "This session has expired" text is visible and the page URL is "/sessions"',
      ),
    );

    const captureRun = cli([
      "capture",
      "--cwd",
      repo,
      "--base",
      git(repo, ["rev-parse", "HEAD~1"]),
      "--head",
      headSha,
      "--pr-body-file",
      prBodyFile,
      "--out",
      path.join(repo, "capture.json"),
    ]);

    assert.equal(captureRun.status, 0, captureRun.stderr);
    const changedDir = report("blocking");
    assert.notEqual(digestOf(changedDir), digest);
    let gate = await h.runAction(changedDir, "blocking");
    assert.equal(gate["hard-failure"], "false");
    assert.equal(gate.approved, "false");
    assert.equal(gate.green, "false");
    assert.equal(h.latestStatus().state, "failure");
    assert.equal(
      h.latestStatus().description,
      "Behaviour changes need sign-off in the PR report · 1 needs a look",
    );

    gate = await h.runAction(approvedDir, "blocking");
    assert.equal(gate.approved, "false");
    assert.equal(h.latestStatus().state, "failure");
  } finally {
    if (previousActionPath === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previousActionPath;
    rmSync(repo, { recursive: true, force: true });
  }
});

test("mocked GitHub: an undeclared narrowed contract is a hard failure that nobody can approve", async () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-github-e2e-"));
  const previousActionPath = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");

  try {
    const { headSha, report } = scenario(repo, NARROWED_SPEC, UNDECLARED_BODY);
    const h = harness(8, headSha);

    // Blocking: blocked, no checkbox, and the status says it cannot be approved.
    const blockingDir = report("blocking");
    const gate = await h.runAction(blockingDir, "blocking");
    assert.equal(gate["hard-failure"], "true");
    assert.equal(gate["green"], "false");
    const record = h.record();
    assert.match(record.body, /behaviorproof-hard-failure/);
    assert.match(record.body, /narrowed/);
    assert.match(record.body, /undeclared/);
    assert.doesNotMatch(record.body, /Approve catalogue changes/);
    assert.match(
      record.body,
      /^- \*\*Change counts:\*\* \*\*1 behaviour changed \(1 undeclared\) · 1 needs a look\*\*$/m,
    );
    assert.match(
      record.body,
      /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: cannot be approved until repaired$/m,
    );
    assert.equal(h.latestStatus().state, "failure");
    assert.equal(
      h.latestStatus().description,
      "Behaviour coverage is incomplete and cannot be approved · 1 needs a look",
    );

    // Even a writer who forges the checkbox line cannot turn it green.
    record.body += "\n- [x] **Approve catalogue changes**\n";
    const statusesBefore = h.state.statuses.length;
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statusesBefore, "no status written");

    // Advisory: the same finding is visible and the status stays green.
    const advisoryDir = report("advisory");
    const advisory = await h.runAction(advisoryDir, "advisory");
    assert.equal(advisory["hard-failure"], "true");
    assert.equal(advisory["green"], "true");
    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      h.latestStatus().description,
      "Advisory: behaviour findings need attention · 1 needs a look",
    );
  } finally {
    if (previousActionPath === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previousActionPath;
    rmSync(repo, { recursive: true, force: true });
  }
});

test("mocked GitHub: an undeclared tidied test needs sign-off in blocking mode but is not a hard failure", async () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-github-e2e-"));
  const previousActionPath = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");

  try {
    const { headSha, report } = scenario(repo, TIDIED_SPEC, UNDECLARED_BODY);
    const h = harness(9, headSha);

    // Blocking: review required, the checkbox is offered, nothing is blocked.
    const blockingDir = report("blocking");
    const gate = await h.runAction(blockingDir, "blocking");
    assert.equal(gate["hard-failure"], "false");
    assert.equal(gate["review-required"], "true");
    assert.equal(gate["green"], "false");
    const record = h.record();
    assert.doesNotMatch(record.body, /behaviorproof-hard-failure/);
    assert.match(
      record.body,
      /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: waiting for approval$/m,
    );
    assert.match(
      record.body,
      /\*\*"refuses to join an expired session"\*\* · tidied · <sub>/,
    );
    assert.doesNotMatch(record.body, /undeclared|\[!CAUTION\]/);
    assert.match(record.body, /^- \*\*Change counts:\*\* \*\*1 tidied\*\*$/m);
    assert.match(record.body, /- \[ \] \*\*Approve catalogue changes\*\*/);
    assert.equal(h.latestStatus().state, "failure");
    assert.equal(
      h.latestStatus().description,
      "Behaviour changes need sign-off in the PR report",
    );

    // A writer's approval turns it green, as for any other test change.
    h.tick(record);
    await h.runApprove(record.id, "ben");
    assert.equal(h.latestStatus().state, "success");
    assert.match(h.latestStatus().description, /^Approved by @ben · report:/);

    // Advisory: green, no checkbox.
    const advisoryDir = report("advisory");
    const advisory = await h.runAction(advisoryDir, "advisory");
    assert.equal(advisory["hard-failure"], "false");
    assert.equal(advisory["green"], "true");
    assert.doesNotMatch(h.record().body, /Approve catalogue changes/);
    assert.equal(h.latestStatus().state, "success");
  } finally {
    if (previousActionPath === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previousActionPath;
    rmSync(repo, { recursive: true, force: true });
  }
});

const SESSION_SUITE = `import { test, expect } from '@playwright/test';

test("refuses to join an expired session", async ({ page }) => {
  await page.goto("/sessions");
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByText("This session has expired")).toBeVisible();
});
`;

function baseConfig(reach?: Record<string, string[]>): string {
  return `${JSON.stringify({
    playwrightImports: ["@playwright/test"],
    ignore: ["vendor/"],
    ...(reach ? { reach } : {}),
  })}\n`;
}

/**
 * A real repository whose PR touches only the given files. The base commit
 * has an E2E suite, its catalogue, and a config that ignores `vendor/`.
 */
function quietScenario(
  repo: string,
  head: Record<string, string>,
  reach?: Record<string, string[]>,
) {
  git(repo, ["init", "-q"]);

  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), content);
  };

  const facts = extractTestFacts("e2e/sessions.spec.ts", SESSION_SUITE);
  write("e2e/sessions.spec.ts", SESSION_SUITE);
  write(
    ".behaviorproof/catalogue.json",
    `${JSON.stringify(
      [
        {
          key: "expired-session-refusal",
          feature: "Joining a session",
          given: "the selected session is expired",
          when: "the user attempts to join",
          then: ["the reason is visible"],
          testIds: [facts[0]!.id],
        },
      ],
      null,
      2,
    )}\n`,
  );
  write(".behaviorproof/config.json", baseConfig(reach));

  for (const file of [
    "docs/guide.md",
    "README.md",
    "src/sessions.ts",
    "test/sessions.test.ts",
    "vendor/lib.js",
  ])
    write(file, `${file} at base\n`);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const baseSha = git(repo, ["rev-parse", "HEAD"]);

  for (const [file, content] of Object.entries(head)) write(file, content);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "head"]);
  const headSha = git(repo, ["rev-parse", "HEAD"]);
  const prBodyFile = path.join(repo, "pr-body.md");
  writeFileSync(prBodyFile, "## Behaviour changes\n\nNone\n");
  const captureFile = path.join(repo, "capture.json");

  const run = cli([
    "capture",
    "--cwd",
    repo,
    "--base",
    baseSha,
    "--head",
    headSha,
    "--pr-body-file",
    prBodyFile,
    "--out",
    captureFile,
  ]);

  assert.equal(run.status, 0, run.stderr);

  const report = (enforcement: "advisory" | "blocking") => {
    const outDir = path.join(repo, `report-${enforcement}`);

    const result = cli([
      "report",
      "--capture",
      captureFile,
      "--out",
      outDir,
      "--agent",
      "none",
      "--enforcement",
      enforcement,
      "--head-sha",
      headSha,
    ]);

    assert.equal(result.status, 0, result.stderr);

    return outDir;
  };

  return { headSha, report };
}

// Copied from .agents/ARCHITECTURE.md ("The one-line record").
const ONE_LINE_CASES: [string, Record<string, string>, string][] = [
  [
    "docs only",
    { "docs/guide.md": "new guide\n", "README.md": "new readme\n" },
    'No production code or E2E changes. This matches the PR\'s "Behaviour change: none".\n\nChanged: docs, 2 files (`README.md`, `docs/guide.md`).',
  ],
  [
    "a unit test only",
    { "test/sessions.test.ts": "new unit test\n" },
    "No production code or E2E changes.",
  ],
  [
    "BehaviorProof files only",
    { ".behaviorproof/notes.json": "{}\n" },
    'No production code or E2E changes. This matches the PR\'s "Behaviour change: none".\n\nChanged: BehaviorProof setup, 1 file (`.behaviorproof/notes.json`).',
  ],
  [
    "an ignored prefix only",
    { "vendor/lib.js": "new vendor code\n" },
    "No production code or E2E changes.",
  ],
  [
    "production code only",
    { "src/sessions.ts": "new production code\n" },
    // No reach map and a "none" declaration: the evidence cannot confirm it, and the line links setup (#614).
    `Production code changed; no E2E proof changed. \`src/sessions.ts\`.\n${COMPACT_NONE_UNCONFIRMED} ${REACH_SETUP_SENTENCE}`,
  ],
];

for (const [name, head, line] of ONE_LINE_CASES) {
  test(`mocked GitHub: ${name} posts the quiet record, with the status it always had`, async () => {
    const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-one-line-"));
    const previousActionPath = process.env.GITHUB_ACTION_PATH;
    process.env.GITHUB_ACTION_PATH = path.resolve(".");

    try {
      const { headSha, report } = quietScenario(repo, head);
      const h = harness(9, headSha);

      for (const [enforcement, description] of [
        ["advisory", "Advisory: no behaviour changes found"],
        ["blocking", "No behaviour changes require review"],
      ] as const) {
        const outDir = report(enforcement);

        const json = JSON.parse(
          readFileSync(path.join(outDir, "report.json"), "utf8"),
        );

        assert.equal(json.reviewRequired, false);
        assert.equal(json.hardFailure, false);
        assert.equal("code" in json, line.startsWith("Production"));
        const gate = await h.runAction(outDir, enforcement);
        assert.equal(gate["green"], "true");
        assert.equal(
          h.record().body,
          `${MARKER}\n<!-- behaviorproof-report-page:1 -->\n<!-- behaviorproof-sha:${headSha} -->\n<!-- behaviorproof-digest:${digestOf(outDir)} -->\n${line}`,
          enforcement,
        );
        assert.equal(h.latestStatus().state, "success");
        assert.equal(h.latestStatus().description, description);
      }
    } finally {
      if (previousActionPath === undefined)
        delete process.env.GITHUB_ACTION_PATH;
      else process.env.GITHUB_ACTION_PATH = previousActionPath;
      rmSync(repo, { recursive: true, force: true });
    }
  });
}

// A head that waits on a timer earns a readability deduction, and a declared
// behaviour that no test proves is a gap: the record offers two agent actions.
// Only a model reports a contradiction, so Action bugs never renders here.
const TIMED_WAIT_SPEC = BASE_SPEC.replace(
  '  await page.goto("/sessions");\n',
  '  await page.goto("/sessions");\n  await page.waitForTimeout(500);\n',
);

const UNPROVEN_BODY = `## Behaviour changes

- Given the user is signed in, when the user archives a session, then the session leaves the list.
`;

test("mocked GitHub: a writer's ticked agent action dispatches once with the record's head SHA, and a reader's tick dispatches nothing", async () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-github-e2e-"));
  const previousActionPath = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");
  const gaps = "- [ ] **Action gaps** — cover change-scoped behaviour gaps";

  const improvements =
    "- [ ] **Action improvements** — make changed tests easier to read";

  const ticked = (box: string) => box.replace("- [ ]", "- [x]");

  const tick = (comment: Comment, box: string) => {
    assert.ok(comment.body.includes(box), `the record offers ${box}`);
    comment.body = comment.body.replace(box, ticked(box));
  };

  const lineOf = (comment: Comment, box: string) =>
    comment.body.split("\n").find((line) => line.startsWith(ticked(box)));

  try {
    const { headSha, report } = scenario(repo, TIMED_WAIT_SPEC, UNPROVEN_BODY);
    const outDir = report("blocking");

    const dispatch = (kind: string, requester = "ben") => ({
      ...REPO,
      event_type: `behaviorproof-${kind}`,
      client_payload: {
        pull_request: 11,
        head_sha: headSha,
        requested_by: requester,
      },
    });

    // The pull request moves on after the record is posted.
    const posted = async () => {
      const h = harness(11, headSha);
      await h.runAction(outDir, "blocking");
      h.state.headSha = "f".repeat(40);

      return h;
    };

    const writer = await posted();
    const record = writer.record();
    tick(record, gaps);
    await writer.runDispatch(record.id, "ben");
    assert.deepEqual(writer.state.dispatches, [dispatch("gaps")]);
    assert.match(lineOf(record, gaps) ?? "", /_dispatched/);
    assert.ok(record.body.includes(improvements), "the unticked box is left");

    const marked = record.body;
    await writer.runDispatch(record.id, "ben");
    assert.deepEqual(
      writer.state.dispatches,
      [dispatch("gaps")],
      "a second edit does not dispatch again",
    );
    assert.equal(record.body, marked, "a second edit leaves the record alone");

    tick(record, improvements);
    await writer.runDispatch(record.id, "ben");
    assert.deepEqual(
      writer.state.dispatches,
      [dispatch("gaps"), dispatch("improvements")],
      "a later edit dispatches only the newly ticked box",
    );
    assert.match(lineOf(record, improvements) ?? "", /_dispatched/);
    assert.doesNotMatch(lineOf(record, gaps) ?? "", /_dispatched.*_dispatched/);

    const both = await posted();
    both.state.permissions["mia"] = "maintain";
    const bothRecord = both.record();
    tick(bothRecord, gaps);
    tick(bothRecord, improvements);
    await both.runDispatch(bothRecord.id, "mia");
    await both.runDispatch(bothRecord.id, "mia");
    assert.deepEqual(
      both.state.dispatches,
      [dispatch("improvements", "mia"), dispatch("gaps", "mia")],
      "a maintainer's edit ticking two boxes dispatches each once",
    );

    for (const box of [gaps, improvements])
      assert.match(lineOf(bothRecord, box) ?? "", /_dispatched/, box);

    const reader = await posted();
    reader.state.permissions["guest"] = "read";
    const readerRecord = reader.record();
    tick(readerRecord, gaps);
    const tickedByReader = readerRecord.body;

    for (const actor of ["guest", "stranger"])
      await reader.runDispatch(readerRecord.id, actor);
    assert.deepEqual(
      reader.state.dispatches,
      [],
      "a reader or a non-collaborator dispatches nothing",
    );
    assert.equal(readerRecord.body, tickedByReader, "and the record is left");
  } finally {
    if (previousActionPath === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previousActionPath;
    rmSync(repo, { recursive: true, force: true });
  }
});

test("mocked GitHub: an E2E change beside production code still posts the full record", async () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-one-line-"));
  const previousActionPath = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");

  try {
    const { headSha, report } = quietScenario(repo, {
      "src/sessions.ts": "new production code\n",
      "e2e/sessions.spec.ts": SESSION_SUITE.replace(
        "This session has expired",
        "This session ended",
      ),
    });

    const h = harness(10, headSha);
    const outDir = report("advisory");
    await h.runAction(outDir, "advisory");
    assert.match(h.record().body, /^## 🧭 BehaviorProof$/m);
    assert.match(h.record().body, /Behaviour intent changes/);
    assert.doesNotMatch(h.record().body, /no E2E proof changed/);
  } finally {
    if (previousActionPath === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previousActionPath;
    rmSync(repo, { recursive: true, force: true });
  }
});

/** Posts one PR in both modes; returns the record body and status per mode. */
async function postBothModes(
  repo: string,
  head: Record<string, string>,
  reach?: Record<string, string[]>,
) {
  const { headSha, report } = quietScenario(repo, head, reach);
  const h = harness(11, headSha);

  const results: Record<
    string,
    { body: string; status: Status; gate: Record<string, string> }
  > = {};

  for (const enforcement of ["advisory", "blocking"] as const) {
    const gate = await h.runAction(report(enforcement), enforcement);
    results[enforcement] = {
      body: h.record().body,
      status: { ...h.latestStatus(), sha: "" },
      gate,
    };
  }

  return results;
}

async function withActionPath<T>(run: (repo: string) => Promise<T>) {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-reach-"));
  const previousActionPath = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");

  try {
    return await run(repo);
  } finally {
    if (previousActionPath === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previousActionPath;
    rmSync(repo, { recursive: true, force: true });
  }
}

const SESSIONS_REACH = { "src/": ["expired-session-refusal"] };

test("mocked GitHub: code under an accepted behaviour with an unchanged test posts the section, with the status the same PR gets without reach", async () => {
  const head = { "src/sessions.ts": "new production code\n" };

  const withReach = await withActionPath((repo) =>
    postBothModes(repo, head, SESSIONS_REACH),
  );

  const withoutReach = await withActionPath((repo) =>
    postBothModes(repo, head),
  );

  for (const enforcement of ["advisory", "blocking"]) {
    const body = withReach[enforcement]!.body;
    assert.match(body, /^### 🛠️ Code changed under these behaviours — 1$/m);
    assert.match(
      body,
      /^- \*\*Given\*\* the selected session is expired, \*\*when\*\* the user attempts to join, \*\*then\*\* the reason is visible\.\n {2}The product moved and the test did not: `src\/sessions\.ts`\n {2}<sub>`e2e\/sessions\.spec\.ts:3` — "refuses to join an expired session" · `expired-session-refusal`<\/sub>$/m,
    );
    assert.doesNotMatch(body, /no E2E proof changed/);
    // Without a map the same PR is one-line case 2, with the setup link (#614).
    const quiet = withoutReach[enforcement]!.body;
    assert.equal(
      quiet.slice(quiet.indexOf("\nProduction")),
      `\nProduction code changed; no E2E proof changed. \`src/sessions.ts\`.\n${COMPACT_NONE_UNCONFIRMED} ${REACH_SETUP_SENTENCE}`,
    );
    // Status-neutral: the gate and the commit status state are identical.
    // The description gives the summary line's count instead of saying no
    // behaviour changed, so it never contradicts the record.
    assert.deepEqual(
      withReach[enforcement]!.gate,
      withoutReach[enforcement]!.gate,
    );
    assert.equal(withReach[enforcement]!.status.state, "success");
    assert.equal(
      withoutReach[enforcement]!.status.state,
      withReach[enforcement]!.status.state,
    );
    assert.match(
      body,
      /^- \*\*Change counts:\*\* \*\*1 under changed code · 1 needs a look\*\*$/m,
    );
    assert.match(body, /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · /m);
    assert.equal(
      withReach[enforcement]!.status.description,
      enforcement === "advisory"
        ? "Advisory: 1 needs a look"
        : "Blocking: 1 needs a look",
    );
  }
});

test("mocked GitHub: a PR that only changes the reach map posts a full record naming the change, with an unchanged status", async () => {
  const mapOnly = await withActionPath((repo) =>
    postBothModes(repo, {
      ".behaviorproof/config.json": baseConfig(SESSIONS_REACH),
    }),
  );

  const docsOnly = await withActionPath((repo) =>
    postBothModes(repo, { "docs/guide.md": "new guide\n" }),
  );

  for (const enforcement of ["advisory", "blocking"]) {
    const body = mapOnly[enforcement]!.body;
    assert.match(body, /^## 🧭 BehaviorProof$/m);
    assert.match(
      body,
      /\*\*Links between app code and behaviours changed\*\*\n\n- `src\/` → `expired-session-refusal` \(added\)/,
    );
    assert.deepEqual(mapOnly[enforcement]!.gate, docsOnly[enforcement]!.gate);
    assert.deepEqual(
      mapOnly[enforcement]!.status,
      docsOnly[enforcement]!.status,
    );
  }
});

// --- the report workflow's context step, for both triggers ---
// The exact context script of each report workflow, run against a fake
// GitHub. A stale run, including one whose pull request the commit lookup
// cannot find because the head moved, ends with the notice ARCHITECTURE pins
// and sets only `current: false`, so every later step (fetch, capture, the
// report action that posts and sets the status) is skipped. Copied from
// .agents/ARCHITECTURE.md (the trusted report workflow's rules).
const STALE_NOTICE =
  "BehaviorProof run is stale for the current pull-request head, so it posts nothing.";

const HEAD = "a".repeat(40);
const MOVED = "b".repeat(40);

type ContextRun = {
  name: string;
  conclusion: string;
  prNumbers: number[];
  // What GitHub says now: the PR's current head, and what the commit lookup
  // returns for the run's head SHA.
  currentHead: string;
  associated: { number: number; state: string; head: { sha: string } }[];
  // What the open pull requests for the run's head branch say.
  listed?: ListedPull[];
};

type ListedPull = {
  number: number;
  head: { sha: string; repo: { full_name: string } | null };
};

async function runContextStep(
  workflow: string,
  run: ContextRun,
  script = scriptBlocks(readFileSync(workflow, "utf8"))[0],
) {
  assert.ok(script);
  const calls: string[] = [];

  const github = {
    rest: {
      repos: {
        listPullRequestsAssociatedWithCommit: async ({
          commit_sha,
        }: {
          commit_sha: string;
        }) => {
          calls.push(`associated ${commit_sha}`);

          return { data: run.associated };
        },
      },
      pulls: {
        list: async ({ state, head }: { state: string; head: string }) => {
          calls.push(`list ${state} ${head}`);

          return { data: run.listed ?? [] };
        },
        get: async ({ pull_number }: { pull_number: number }) => {
          calls.push(`pull ${pull_number}`);

          return {
            data: {
              number: pull_number,
              state: "open",
              body: "## Behaviour changes\n\nNone\n",
              base: { ref: "main" },
              head: {
                sha: run.currentHead,
                ref: "feature",
                repo: { full_name: "fork/sessions" },
              },
            },
          };
        },
      },
    },
  };

  const notices: string[] = [];

  const core = {
    ...fakeCore(),
    notice: (message: string) => {
      notices.push(message);
    },
  };

  const context = {
    repo: REPO,
    eventName: "workflow_run",
    payload: {
      workflow_run: {
        name: run.name,
        event: "pull_request",
        conclusion: run.conclusion,
        head_sha: HEAD,
        head_branch: "feature",
        head_repository: { full_name: "fork/sessions" },
        pull_requests: run.prNumbers.map((number) => ({ number })),
      },
    },
  };

  await runScript(script, { github, context, core });

  return { outputs: core.outputs, notices, calls };
}

// The private repository also runs its own copy of the report workflow. The
// public copy has none, so these tests then run the example alone;
// test/private-workflows.test.ts requires the copy where it exists.
const REPORT_WORKFLOWS = [
  "example/behaviorproof-report.yml",
  ...(privateWorkflow("behaviorproof-report.yml")
    ? [".github/workflows/behaviorproof-report.yml"]
    : []),
];

const CURRENT_OUTPUTS = {
  current: "true",
  "base-ref": "main",
  "head-ref": "feature",
  "head-repository": "fork/sessions",
  "head-sha": HEAD,
  "pr-body": "## Behaviour changes\n\nNone\n",
};

test("report workflow: a run triggered by the test workflow, whatever its conclusion, resolves the same exact refs as one triggered by capture", async () => {
  for (const workflow of REPORT_WORKFLOWS) {
    const byCapture = await runContextStep(workflow, {
      name: "BehaviorProof capture",
      conclusion: "success",
      prNumbers: [7],
      currentHead: HEAD,
      associated: [],
    });

    assert.deepEqual(byCapture.outputs, CURRENT_OUTPUTS, workflow);
    assert.deepEqual(byCapture.notices, []);

    for (const conclusion of ["success", "failure", "cancelled", "timed_out"]) {
      const byTests = await runContextStep(workflow, {
        name: "Tests",
        conclusion,
        prNumbers: [7],
        currentHead: HEAD,
        associated: [],
      });

      assert.deepEqual(byTests.outputs, byCapture.outputs, workflow);
      assert.deepEqual(byTests.notices, []);
    }
  }
});

test("report workflow: a fork run with no pull-request number is found through its commit when its head is current", async () => {
  for (const workflow of REPORT_WORKFLOWS) {
    const fork = await runContextStep(workflow, {
      name: "BehaviorProof capture",
      conclusion: "success",
      prNumbers: [],
      currentHead: HEAD,
      associated: [
        { number: 3, state: "closed", head: { sha: HEAD } },
        { number: 7, state: "open", head: { sha: HEAD } },
      ],
    });

    assert.deepEqual(fork.outputs, CURRENT_OUTPUTS, workflow);
    assert.deepEqual(fork.calls, [`associated ${HEAD}`, "pull 7"]);
    assert.deepEqual(fork.notices, []);
  }
});

test("report workflow: a stale run posts nothing, sets no status, and ends with the notice instead of failing, whether the head moved or the commit lookup finds no pull request", async () => {
  for (const workflow of REPORT_WORKFLOWS) {
    // The pull request's head moved past the run's commit.
    const moved = await runContextStep(workflow, {
      name: "Tests",
      conclusion: "failure",
      prNumbers: [7],
      currentHead: MOVED,
      associated: [],
    });

    // A fork's head moved: the run has no pull-request number, and no open
    // pull request has the run's head any more. This was a failure
    // ("could not resolve the pull request for this capture run").
    const forkMoved = await runContextStep(workflow, {
      name: "BehaviorProof capture",
      conclusion: "success",
      prNumbers: [],
      currentHead: MOVED,
      associated: [{ number: 7, state: "open", head: { sha: MOVED } }],
    });

    for (const stale of [moved, forkMoved]) {
      // fakeCore's setFailed throws, so reaching here means no failure.
      assert.deepEqual(stale.notices, [STALE_NOTICE], workflow);
      assert.deepEqual(stale.outputs, { current: "false" }, workflow);
    }

    // Nothing but reads: the fake has no comment or status calls at all.
    // The commit lookup missed, so the open pull requests for the run's
    // head branch were asked too, and none is current.
    assert.deepEqual(forkMoved.calls, [
      `associated ${HEAD}`,
      "list open fork:feature",
    ]);
  }
});

// --- Waiting for test results ---
//
// The record and report.json are the real report command's output for a
// synthetic capture, so the test needs no adapter that sets needsResults. The
// strings are copied from .agents/ARCHITECTURE.md ("The commit status",
// "While a report waits").

const WAITING = "Waiting for test results for this commit";
const WAITING_MARKER = "<!-- behaviorproof-waiting -->";

function waitingScenario(t: TestContext) {
  const source = (...tests: string[]) =>
    extractTestFacts(
      "e2e/payment.spec.ts",
      `import { test, expect } from '@playwright/test';\n${tests.join("\n")}\n`,
    ).map((fact) => ({ ...fact, needsResults: true as const }));

  const pay = `test('pays by card', async ({ page }) => { await page.goto('/checkout'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });`;
  const refund = `test('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });`;
  const head = source(pay, refund);
  // SAFETY: source(pay, refund) extracts exactly those two literal tests, in order.
  const [payId, refundId] = head.map((fact) => fact.id) as [string, string];

  const pays = {
    key: "pays-by-card",
    feature: "Paying",
    given: "the user is at checkout",
    when: "the user pays by card",
    then: ["the payment completes"],
    testIds: [payId],
  };

  const refunds = {
    key: "refunds-a-payment",
    feature: "Refunds",
    given: "the user has an order",
    when: "the user refunds it",
    then: ["a refund is issued"],
    testIds: [refundId],
  };

  const dir = mkdtempSync(path.join(tmpdir(), "behaviorproof-waiting-e2e-"));
  writeFileSync(
    path.join(dir, "capture.json"),
    JSON.stringify({
      schemaVersion: 1,
      base: { ref: "main", tests: source(pay), catalogue: [pays] },
      head: { ref: "HEAD", tests: head, catalogue: [pays, refunds] },
      testChanges: [
        {
          path: "e2e/payment.spec.ts",
          status: "added",
          testId: refundId,
          title: "refunds a payment",
        },
      ],
      prBody:
        "## Behaviour changes\n\n- Given the user has an order, when the user refunds it, then a refund is issued.",
      diffs: [],
    }),
  );
  const names = { workflow: "Tests", artifact: "test-results" };
  const refs = unchangedRefs();
  t.onTestFinished(() => rmSync(refs.repo, { recursive: true, force: true }));
  writeFileSync(
    path.join(dir, "absent.json"),
    JSON.stringify({
      ...names,
      repository: "acme/sessions",
      runs: [],
      artifacts: [],
    }),
  );
  writeFileSync(
    path.join(dir, "results.json"),
    JSON.stringify({
      schemaVersion: 1,
      commitSha: RESULTS_SHA,
      rows: [
        { testId: payId, outcome: "passed" },
        { testId: refundId, outcome: "passed" },
      ],
    }),
  );
  writeFileSync(
    path.join(dir, "arrived.json"),
    JSON.stringify({ ...names, file: "results.json" }),
  );

  const report = (
    enforcement: "advisory" | "blocking",
    input: string,
    label = input,
  ): string => {
    const outDir = path.join(dir, `report-${enforcement}-${label}`);

    const run = cli([
      "report",
      "--capture",
      path.join(dir, "capture.json"),
      "--out",
      outDir,
      "--agent",
      "none",
      "--enforcement",
      enforcement,
      "--head-sha",
      RESULTS_SHA,
      "--results",
      path.resolve(dir, input),
      "--run-url",
      "https://github.com/acme/sessions/actions/runs/1",
      // Results read from a run need the exact refs.
      ...refs.args,
    ]);

    assert.ok(
      run.status === 0 || run.status === 1,
      `report exited ${run.status}: ${run.stderr}`,
    );

    return outDir;
  };

  return { dir, report, payId, refundId };
}

test("mocked GitHub: a waiting report sets a pending status in blocking mode, ignores an earlier approval, and nobody can approve it until the results arrive", async (t) => {
  const previousActionPath = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");
  const { dir, report } = waitingScenario(t);

  try {
    const h = harness(11, RESULTS_SHA);

    // 1. Blocking mode, no results yet: pending, the waiting row, no box.
    const waitingDir = report("blocking", "absent.json");
    assert.equal(
      JSON.parse(readFileSync(path.join(waitingDir, "report.json"), "utf8"))
        .waiting,
      true,
    );
    let gate = await h.runAction(waitingDir, "blocking");
    assert.equal(gate["waiting"], "true");
    assert.equal(gate["hard-failure"], "false");
    assert.equal(gate["approved"], "false");
    assert.equal(gate["green"], "false");
    assert.deepEqual(
      {
        state: h.latestStatus().state,
        description: h.latestStatus().description,
      },
      { state: "pending", description: WAITING },
    );
    assert.equal(h.latestStatus().context, "BehaviorProof");
    let record = h.record();
    assert.match(record.body, new RegExp(WAITING_MARKER));
    assert.doesNotMatch(record.body, /Approve catalogue changes/);

    // 2. An earlier approval for this commit and this exact record is ignored.
    // SAFETY: This status literal supplies every required Status field with a string.
    h.state.statuses.push({
      sha: RESULTS_SHA,
      context: "BehaviorProof",
      state: "success",
      description: `Approved by @ben · report:${digestOf(waitingDir)}`,
    } as (typeof h.state.statuses)[number]);
    gate = await h.runAction(waitingDir, "blocking");
    assert.equal(gate["approved"], "false");
    assert.equal(gate["green"], "false");
    assert.equal(h.latestStatus().state, "pending");
    assert.equal(h.latestStatus().description, WAITING);

    // 3. A writer who hand-writes a ticked box cannot approve a waiting
    // record: the approve workflow writes no status and edits nothing.
    record = h.record();
    record.body = `${record.body}\n- [x] **Approve catalogue changes**\n`;
    const forged = record.body;
    const statuses = h.state.statuses.length;
    const comments = h.state.comments.length;
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statuses);
    assert.equal(h.state.comments.length, comments);
    assert.equal(h.record().body, forged);

    // 4. A hard failure wins over waiting: today's failure and description.
    const hardDir = path.join(dir, "report-hard");
    mkdirSync(hardDir);

    const waitingJson = JSON.parse(
      readFileSync(path.join(waitingDir, "report.json"), "utf8"),
    );

    writeFileSync(
      path.join(hardDir, "report.json"),
      `${JSON.stringify({ ...waitingJson, hardFailure: true, hardFailureReasons: ["Something is inconsistent."] }, null, 2)}\n`,
    );
    writeFileSync(
      path.join(hardDir, "report.md"),
      readFileSync(path.join(waitingDir, "report.md"), "utf8"),
    );
    gate = await h.runAction(hardDir, "blocking");
    assert.equal(gate["waiting"], "false");
    assert.equal(gate["green"], "false");
    assert.equal(h.latestStatus().state, "failure");
    assert.equal(
      h.latestStatus().description,
      "Behaviour coverage is incomplete and cannot be approved",
    );

    // 4b. Defence in depth: the report command never writes a waiting report
    // without a test change, so it always requires review, but a waiting
    // report.json that said otherwise would still not be green.
    const quietDir = path.join(dir, "report-quiet");
    mkdirSync(quietDir);
    writeFileSync(
      path.join(quietDir, "report.json"),
      `${JSON.stringify({ ...waitingJson, reviewRequired: false }, null, 2)}\n`,
    );
    writeFileSync(
      path.join(quietDir, "report.md"),
      readFileSync(path.join(waitingDir, "report.md"), "utf8"),
    );
    gate = await h.runAction(quietDir, "blocking");
    assert.equal(gate["waiting"], "true");
    assert.equal(gate["green"], "false");
    assert.equal(h.latestStatus().state, "pending");
    assert.equal(h.latestStatus().description, WAITING);

    // 5. Advisory mode never shows the waiting row and stays green.
    gate = await h.runAction(report("advisory", "absent.json"), "advisory");
    assert.equal(gate["waiting"], "true");
    assert.equal(gate["green"], "true");
    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      h.latestStatus().description,
      "Advisory: behaviour changes found",
    );

    // 6. The results arrive: the record now waits for approval like any
    // other, and a writer's approval of that record turns it green.
    const arrivedDir = report("blocking", "arrived.json");
    gate = await h.runAction(arrivedDir, "blocking");
    assert.equal(gate["waiting"], "false");
    assert.equal(gate["green"], "false");
    assert.equal(h.latestStatus().state, "failure");
    assert.equal(
      h.latestStatus().description,
      "Behaviour changes need sign-off in the PR report",
    );
    record = h.record();
    assert.doesNotMatch(record.body, new RegExp(WAITING_MARKER));
    h.tick(record);
    await h.runApprove(record.id, "ben");
    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      h.latestStatus().description,
      `Approved by @ben · report:${digestOf(arrivedDir)}`,
    );
    gate = await h.runAction(arrivedDir, "blocking");
    assert.equal(gate["approved"], "true");
    assert.equal(gate["green"], "true");
    assert.equal(
      h.latestStatus().description,
      `Approved by @ben · report:${digestOf(arrivedDir)}`,
    );
  } finally {
    if (previousActionPath === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previousActionPath;
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- The sturdier fork lookup ---
//
// GitHub's commit-to-pull-request lookup can miss a fork's pull request. The
// run then also lists open pull requests by head owner and branch, and is
// stale only when that pull request's head differs or there is none. Copied
// from .agents/ARCHITECTURE.md ("Stale runs").

const FORK_PULL = (sha: string, repo = "fork/sessions"): ListedPull => ({
  number: 7,
  head: { sha, repo: { full_name: repo } },
});

test("report workflow: a current fork the commit lookup misses is found through its head branch, and still read with the exact head check", async () => {
  for (const workflow of REPORT_WORKFLOWS) {
    const fork = await runContextStep(workflow, {
      name: "BehaviorProof capture",
      conclusion: "success",
      prNumbers: [],
      currentHead: HEAD,
      associated: [],
      listed: [FORK_PULL(HEAD)],
    });

    assert.deepEqual(fork.outputs, CURRENT_OUTPUTS, workflow);
    assert.deepEqual(fork.notices, []);
    assert.deepEqual(fork.calls, [
      `associated ${HEAD}`,
      "list open fork:feature",
      "pull 7",
    ]);
  }
});

test("report workflow: through the head branch, a fork whose head moved, a same-named branch in another repository, or no pull request is stale", async () => {
  for (const workflow of REPORT_WORKFLOWS)
    for (const listed of [
      [FORK_PULL(MOVED)],
      [FORK_PULL(HEAD, "fork/other-sessions")],
      [{ number: 7, head: { sha: HEAD, repo: null } }],
      [],
    ]) {
      const stale = await runContextStep(workflow, {
        name: "Tests",
        conclusion: "success",
        prNumbers: [],
        currentHead: HEAD,
        associated: [],
        listed,
      });

      assert.deepEqual(stale.notices, [STALE_NOTICE], workflow);
      assert.deepEqual(stale.outputs, { current: "false" }, workflow);
      assert.deepEqual(stale.calls, [
        `associated ${HEAD}`,
        "list open fork:feature",
      ]);
    }
});

/** The report action's steps in order, each from just after its `- `. */
function actionSteps(): string[] {
  return readFileSync("action.yml", "utf8")
    .split(/^ {4}- /m)
    .slice(1);
}

test("report action: its own context step finds a current fork the commit lookup misses, and a head that moved since the workflow's lookup ends with the stale notice and no status", async () => {
  const { context } = shippedScripts();

  const found = await runContextStep(
    "action.yml",
    {
      name: "BehaviorProof capture",
      conclusion: "success",
      prNumbers: [],
      currentHead: HEAD,
      associated: [],
      listed: [FORK_PULL(MOVED, "fork/other"), FORK_PULL(HEAD)],
    },
    context,
  );

  assert.deepEqual(found.outputs, {
    current: "true",
    "pr-number": "7",
    "head-sha": HEAD,
  });
  assert.deepEqual(found.calls, [
    `associated ${HEAD}`,
    "list open fork:feature",
  ]);

  for (const listed of [[FORK_PULL(MOVED)], []]) {
    const stale = await runContextStep(
      "action.yml",
      {
        name: "BehaviorProof capture",
        conclusion: "success",
        prNumbers: [],
        currentHead: HEAD,
        associated: [],
        listed,
      },
      context,
    );

    assert.deepEqual(stale.notices, [STALE_NOTICE]);
    assert.deepEqual(stale.outputs, { current: "false" });
  }

  // A composite action cannot end early, so every step after the context
  // step must skip a stale run: no report, no comment, no status.
  const steps = actionSteps();

  const afterContext = steps.slice(
    steps.findIndex((step) => step.startsWith("id: context")) + 1,
  );

  assert.ok(
    afterContext.some((step) => /name: Set BehaviorProof status/.test(step)),
  );

  for (const step of afterContext)
    assert.match(
      step,
      /^ {6}if: steps\.context\.outputs\.current == 'true'( &&|$)/m,
      step.split("\n")[0],
    );
});

test("report action: a run without an exact head SHA, or with no pull request outside workflow_run, still fails", async () => {
  const { context } = shippedScripts();

  for (const run of [
    { eventName: "push", payload: {} },
    {
      eventName: "workflow_run",
      payload: { workflow_run: { head_sha: "abc", pull_requests: [] } },
    },
  ])
    await assert.rejects(
      runScript(context, {
        github: {
          rest: {
            repos: {
              listPullRequestsAssociatedWithCommit: async () => ({ data: [] }),
            },
          },
        },
        context: { repo: REPO, ...run },
        core: fakeCore(),
      }),
      /BehaviorProof could not resolve a trusted PR number and exact head SHA\./,
      run.eventName,
    );
});

// --- The live results lookup ---
//
// The action's lookup step against a fake Actions API, then the real report
// command with whatever it handed over, then the action's gate, upsert and
// status. Copied from .agents/ARCHITECTURE.md ("The results lookup", "The
// `results` block").

/** Runs the action's lookup step with these inputs; returns what it handed over. */
async function runLookup(
  t: TestContext,
  state: ActionsState,
  inputs: { workflow: string; artifact: string } = {
    workflow: "Tests",
    artifact: "test-results",
  },
  headSha = RESULTS_SHA,
) {
  const { results } = shippedScripts();
  const { state: gitHub, github } = harness(1, headSha);
  gitHub.lookup = state;
  const core = fakeCore();
  const temp = tempDir(t, "behaviorproof-lookup-");

  const env = {
    BEHAVIORPROOF_TEST_WORKFLOW: inputs.workflow,
    BEHAVIORPROOF_RESULTS_ARTIFACT: inputs.artifact,
    BEHAVIORPROOF_HEAD_SHA: headSha,
    RUNNER_TEMP: temp,
    GITHUB_ACTION_PATH: path.resolve("."),
  };

  const previous = Object.fromEntries(
    Object.keys(env).map((key) => [key, process.env[key]]),
  );

  Object.assign(process.env, env);

  try {
    await runScript(results, {
      github,
      context: { repo: REPO, eventName: "workflow_run", payload: {} },
      core,
    });
  } finally {
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }

  const input = core.outputs["input"];

  return {
    calls: gitHub.lookupCalls,
    input,
    handed: input ? JSON.parse(readFileSync(input, "utf8")) : undefined,
  };
}

function resultsZip(rows: { testId: string; outcome: string }[]): Buffer {
  return uploadArtifactZip(
    "results.json",
    Buffer.from(
      JSON.stringify({ schemaVersion: 1, commitSha: RESULTS_SHA, rows }),
    ),
  );
}

function reportJson(outDir: string) {
  return JSON.parse(readFileSync(path.join(outDir, "report.json"), "utf8"));
}

async function withLookupEnv<T>(run: () => Promise<T>): Promise<T> {
  const previous = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");

  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previous;
  }
}

test("results lookup: with either input unset it makes no call and hands over nothing, and never reads the triggering run", async (t) => {
  for (const inputs of [
    { workflow: "", artifact: "" },
    { workflow: "Tests", artifact: "" },
    { workflow: "", artifact: "test-results" },
  ]) {
    const lookup = await runLookup(
      t,
      { runs: [apiRun()], artifacts: {}, archives: {} },
      inputs,
    );

    assert.deepEqual(lookup.calls, [], JSON.stringify(inputs));
    assert.equal(lookup.input, undefined);
  }

  // The lookup asks for the head commit's runs itself: what triggered the
  // report run never reaches it, so capture-first and tests-first agree.
  assert.doesNotMatch(shippedScripts().results, /context\.payload/);
});

test("results lookup: the latest completed attempt's artifact is the only one downloaded, and its results fill the block", async (t) => {
  const { dir, report, payId, refundId } = waitingScenario(t);

  try {
    const passed = resultsZip([
      { testId: payId, outcome: "passed" },
      { testId: refundId, outcome: "passed" },
    ]);

    const lookup = await runLookup(t, {
      runs: [
        apiRun({ run_attempt: 2, run_started_at: "2026-10-08T10:10:00Z" }),
        // Another workflow's run for the same commit: never read.
        apiRun({
          id: 600,
          name: "Lint",
          html_url: "https://github.com/acme/sessions/actions/runs/600",
        }),
      ],
      attempts: { "501/1": apiRun() },
      artifacts: {
        501: [
          apiArtifact({ id: 9001, created_at: "2026-10-08T10:05:00Z" }),
          apiArtifact({
            id: 9002,
            size_in_bytes: passed.length,
            created_at: "2026-10-08T10:15:00Z",
          }),
          apiArtifact({
            id: 9003,
            name: "behaviorproof-capture",
            created_at: "2026-10-08T10:16:00Z",
          }),
        ],
        600: [apiArtifact({ id: 9600, workflow_run: { id: 600 } })],
      },
      archives: { 9002: passed },
    });

    assert.deepEqual(lookup.calls, [
      `runs ${RESULTS_SHA} 100`,
      "attempt 501/1",
      "artifacts 501 test-results 100",
      "download 9002 zip",
    ]);
    assert.equal(lookup.handed.archive, "results.zip");
    assert.deepEqual(
      readFileSync(path.join(path.dirname(lookup.input!), "results.zip")),
      passed,
    );
    const outDir = report("blocking", lookup.input!, "readable");
    assert.deepEqual(reportJson(outDir).results, {
      readable: true,
      runId: 501,
      runUrl: "https://github.com/acme/sessions/actions/runs/501",
      attempt: 2,
      workflowPath: ".github/workflows/tests.yml",
      workflowChanged: false,
      artifactSha256: createHash("sha256").update(passed).digest("hex"),
      commitSha: RESULTS_SHA,
      joined: [
        { testId: payId, outcome: "passed", readByPolicy: true },
        { testId: refundId, outcome: "passed", readByPolicy: true },
      ],
      unmatched: [],
    });
    assert.equal("waiting" in reportJson(outDir), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("results lookup: an artifact that is not readable gives no results with the module's reason, and the record shows only the badge", async (t) => {
  const { dir, report } = waitingScenario(t);

  try {
    // A real upload-artifact v4 archive of this repository's own report
    // run: a readable zip, but four files, not one results file.
    const archive = readFileSync(
      "test/fixtures/upload-artifact-v4-artifact.zip",
    );

    const lookup = await runLookup(t, {
      runs: [apiRun()],
      artifacts: { 501: [apiArtifact({ size_in_bytes: archive.length })] },
      archives: { 9001: archive },
    });

    assert.equal(lookup.calls.at(-1), "download 9001 zip");

    const outDir = await withLookupEnv(async () =>
      report("blocking", lookup.input!, "unreadable"),
    );

    const json = reportJson(outDir);
    assert.deepEqual(json.results, {
      readable: false,
      reason: "the archive holds 4 entries, not exactly one",
    });
    assert.equal(json.waiting, true);
    const md = readFileSync(path.join(outDir, "report.md"), "utf8");
    assert.ok(md.includes(" · No test results for this commit yet"));
    assert.ok(
      !md.includes("Test results are from this pull request's own CI run."),
    );
    assert.ok(
      !md.includes("the archive holds"),
      "the reason is not on the record",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("results lookup: past a cap, or when GitHub fails it, the lookup reads nothing further and hands over its named reason", async (t) => {
  const { LOOKUP_REASONS } = await import("../src/results.js");
  const { dir, report } = waitingScenario(t);

  try {
    const cases: [string, ActionsState, string[]][] = [
      [
        LOOKUP_REASONS.runs,
        { runs: [apiRun()], totalRuns: 101, artifacts: {}, archives: {} },
        [`runs ${RESULTS_SHA} 100`],
      ],
      [
        LOOKUP_REASONS.attempts,
        {
          runs: [
            apiRun({ run_attempt: 60 }),
            apiRun({ id: 502, run_attempt: 41 }),
          ],
          artifacts: {},
          archives: {},
        },
        [`runs ${RESULTS_SHA} 100`],
      ],
      [
        LOOKUP_REASONS.artifacts,
        {
          runs: [apiRun()],
          artifacts: { 501: [apiArtifact()] },
          totalArtifacts: { 501: 101 },
          archives: { 9001: Buffer.from("never read") },
        },
        [`runs ${RESULTS_SHA} 100`, "artifacts 501 test-results 100"],
      ],
      [
        LOOKUP_REASONS.read,
        { runs: [apiRun()], artifacts: {}, archives: {}, fail: "runs" },
        [`runs ${RESULTS_SHA} 100`],
      ],
      [
        LOOKUP_REASONS.read,
        {
          runs: [apiRun({ run_attempt: 2 })],
          artifacts: {},
          archives: {},
          fail: "attempt",
        },
        [`runs ${RESULTS_SHA} 100`, "attempt 501/1"],
      ],
      [
        LOOKUP_REASONS.read,
        { runs: [apiRun()], artifacts: {}, archives: {}, fail: "artifacts" },
        [`runs ${RESULTS_SHA} 100`, "artifacts 501 test-results 100"],
      ],
      [
        LOOKUP_REASONS.download,
        {
          runs: [apiRun()],
          artifacts: { 501: [apiArtifact()] },
          archives: {},
          fail: "download",
        },
        [
          `runs ${RESULTS_SHA} 100`,
          "artifacts 501 test-results 100",
          "download 9001 zip",
        ],
      ],
    ];

    for (const [index, [reason, state, calls]] of cases.entries()) {
      const lookup = await runLookup(t, state);
      assert.deepEqual(lookup.calls, calls, reason);
      assert.deepEqual(
        lookup.handed,
        { workflow: "Tests", artifact: "test-results", reason },
        reason,
      );

      const json = reportJson(
        report("blocking", lookup.input!, `cap-${index}`),
      );

      assert.deepEqual(json.results, { readable: false, reason });
      assert.equal(json.waiting, true, reason);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("results lookup: binding decides from metadata, so an unfinished run, no artifact or an artifact declared over the cap is never downloaded", async (t) => {
  const { dir, report } = waitingScenario(t);

  try {
    // SAFETY: Each case pairs a literal ActionsState with its expected reason string.
    for (const [state, reason] of [
      [
        {
          runs: [apiRun({ status: "in_progress" })],
          artifacts: {},
          archives: {},
        },
        "no completed run of the test workflow for the head commit",
      ],
      [
        { runs: [], artifacts: {}, archives: {} },
        "no pull_request run of the test workflow",
      ],
      [
        { runs: [apiRun()], artifacts: { 501: [] }, archives: {} },
        "the run has no results artifact",
      ],
      [
        {
          runs: [apiRun()],
          artifacts: {
            501: [apiArtifact({ size_in_bytes: 10 * 1024 * 1024 + 1 })],
          },
          archives: { 9001: Buffer.from("never read") },
        },
        "the results artifact declares 10,485,761 bytes, more than the 10,485,760-byte cap",
      ],
    ] as [ActionsState, string][]) {
      const lookup = await runLookup(t, state);
      assert.equal(
        lookup.calls.some((call) => call.startsWith("download")),
        false,
        reason,
      );
      assert.equal(lookup.handed.archive, undefined);
      assert.equal(lookup.handed.repository, "acme/sessions");

      const json = reportJson(
        report(
          "blocking",
          lookup.input!,
          reason.slice(0, 20).replace(/\W/g, "-"),
        ),
      );

      assert.deepEqual(json.results, { readable: false, reason });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("results lookup: when results arrive the digest changes, so an approval of the waiting record does not carry over", async (t) => {
  await withLookupEnv(async () => {
    const { dir, report, payId, refundId } = waitingScenario(t);

    try {
      const h = harness(11, RESULTS_SHA);

      // 1. The tests are still running: the record waits.
      const running = await runLookup(t, {
        runs: [apiRun({ status: "in_progress" })],
        artifacts: {},
        archives: {},
      });

      const waitingDir = report("blocking", running.input!, "reopen-waiting");
      let gate = await h.runAction(waitingDir, "blocking");
      assert.equal(gate["waiting"], "true");
      assert.equal(h.latestStatus().state, "pending");
      // An approval bound to that record's digest.
      h.state.statuses.push({
        sha: RESULTS_SHA,
        context: "BehaviorProof",
        state: "success",
        description: `Approved by @ben · report:${digestOf(waitingDir)}`,
      });

      // 2. The tests finish and pass: a new digest, and the old approval
      // does not match it.
      const passed = resultsZip([
        { testId: payId, outcome: "passed" },
        { testId: refundId, outcome: "passed" },
      ]);

      const done = await runLookup(t, {
        runs: [apiRun()],
        artifacts: { 501: [apiArtifact({ size_in_bytes: passed.length })] },
        archives: { 9001: passed },
      });

      const arrivedDir = report("blocking", done.input!, "reopen-arrived");
      assert.notEqual(digestOf(arrivedDir), digestOf(waitingDir));
      gate = await h.runAction(arrivedDir, "blocking");
      assert.equal(gate["waiting"], "false");
      assert.equal(gate["approved"], "false");
      assert.equal(gate["green"], "false");
      assert.equal(h.latestStatus().state, "failure");
      assert.equal(
        h.latestStatus().description,
        "Behaviour changes need sign-off in the PR report",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("results lookup: capture-first and tests-first reach the same final record and status", async (t) => {
  await withLookupEnv(async () => {
    const { dir, report, payId, refundId } = waitingScenario(t);

    try {
      const passed = resultsZip([
        { testId: payId, outcome: "passed" },
        { testId: refundId, outcome: "passed" },
      ]);

      const finished: ActionsState = {
        runs: [apiRun()],
        artifacts: { 501: [apiArtifact({ size_in_bytes: passed.length })] },
        archives: { 9001: passed },
      };

      const running: ActionsState = {
        runs: [apiRun({ status: "in_progress" })],
        artifacts: {},
        archives: {},
      };

      const sequence = async (states: ActionsState[], label: string) => {
        const h = harness(11, RESULTS_SHA);
        let last = "";

        for (const [index, state] of states.entries()) {
          const lookup = await runLookup(t, state);
          last = report("blocking", lookup.input!, `${label}-${index}`);
          await h.runAction(last, "blocking");
        }

        return {
          json: readFileSync(path.join(last, "report.json"), "utf8"),
          md: readFileSync(path.join(last, "report.md"), "utf8"),
          record: h.record().body,
          status: h.latestStatus(),
        };
      };

      // Capture finishes first: its report run waits, then the test
      // workflow's report run reads the results.
      const captureFirst = await sequence([running, finished], "capture-first");
      // The tests finish first: both report runs see the finished results.
      const testsFirst = await sequence([finished, finished], "tests-first");
      assert.deepEqual(testsFirst, captureFirst);
      assert.equal(captureFirst.status.state, "failure");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// --- a pull request that changes its own test workflow ---
//
// Exact refs in a throwaway repository, the real capture, the action's lookup
// against the fake Actions API, the real report command with the exact refs,
// then the action's gate, upsert and status, and the approve workflow.
// Copied from .agents/ARCHITECTURE.md ("When a pull request changes its own
// test workflow").

const Q2_SENTENCE =
  "This pull request changes the workflow that produced its own test results.";

async function workflowEditScenario(
  t: TestContext,
  headFiles: Record<string, string>,
) {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-q2-e2e-"));
  git(repo, ["init", "-q"]);
  mkdirSync(path.join(repo, "e2e"), { recursive: true });
  mkdirSync(path.join(repo, ".behaviorproof"), { recursive: true });
  mkdirSync(path.join(repo, ".github/workflows"), { recursive: true });
  writeFileSync(path.join(repo, "e2e/sessions.spec.ts"), BASE_SPEC);
  const testId = extractTestFacts("e2e/sessions.spec.ts", BASE_SPEC)[0]!.id;
  writeFileSync(
    path.join(repo, ".behaviorproof/catalogue.json"),
    `${JSON.stringify([
      {
        key: "expired-session-refusal",
        feature: "Joining a session",
        given: "the selected session is expired",
        when: "the user attempts to join",
        then: ["entry is refused", "the reason is visible"],
        testIds: [testId],
      },
    ])}\n`,
  );
  writeFileSync(
    path.join(repo, ".github/workflows/tests.yml"),
    "name: Tests\non: pull_request\njobs: {}\n",
  );
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const baseSha = git(repo, ["rev-parse", "HEAD"]);

  for (const [file, content] of Object.entries(headFiles))
    writeFileSync(path.join(repo, file), content);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "head"]);
  const headSha = git(repo, ["rev-parse", "HEAD"]);
  const body = path.join(repo, "body.md");
  writeFileSync(body, UNDECLARED_BODY);
  const captureFile = path.join(repo, "capture.json");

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
    captureFile,
  ]);

  assert.equal(captured.status, 0, captured.stderr);

  const passed = uploadArtifactZip(
    "results.json",
    Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        commitSha: headSha,
        rows: [{ testId, outcome: "passed" }],
      }),
    ),
  );

  const lookup = await runLookup(
    t,
    {
      runs: [apiRun({ head_sha: headSha })],
      artifacts: { 501: [apiArtifact({ size_in_bytes: passed.length })] },
      archives: { 9001: passed },
    },
    undefined,
    headSha,
  );

  assert.equal(lookup.handed.archive, "results.zip");
  const outDir = path.join(repo, "report");

  const run = cli([
    "report",
    "--capture",
    captureFile,
    "--out",
    outDir,
    "--agent",
    "none",
    "--enforcement",
    "blocking",
    "--head-sha",
    headSha,
    "--run-url",
    "https://github.com/acme/sessions/actions/runs/1",
    "--results",
    lookup.input!,
    "--repository",
    repo,
    "--base",
    baseSha,
    "--head",
    headSha,
  ]);

  assert.ok(run.status === 0 || run.status === 1, run.stderr);

  return {
    repo,
    baseSha,
    headSha,
    outDir,
    captureFile,
    resultsInput: lookup.input!,
  };
}

/**
 * The report action's `report` step, run by bash as the runner would, with
 * its `${{ }}` expressions and `env:` block filled in.
 */
function runReportStep(
  cwd: string,
  values: Record<string, string>,
): SpawnSyncReturns<string> {
  return runBashStep("action.yml", "report", cwd, values);
}

test("report action: results read from a run without the action's ref inputs stop with a sentence naming those inputs, and with them the step reports", async (t) => {
  await withLookupEnv(async () => {
    const { repo, baseSha, headSha, captureFile, resultsInput } =
      await workflowEditScenario(t, { "README.md": "# Sessions\n" });

    try {
      const values = (refs: [string, string, string]) => ({
        "inputs.agent": "none",
        "inputs.enforcement": "blocking",
        "inputs.capture-file": captureFile,
        "inputs.openai-api-key": "",
        "inputs.model": "",
        "steps.context.outputs.head-sha": headSha,
        "steps.results.outputs.input": resultsInput,
        "inputs.repository-path": refs[0],
        "inputs.base-ref": refs[1],
        "inputs.head-ref": refs[2],
      });

      const stopped = runReportStep(repo, values(["", "", ""]));
      assert.equal(stopped.status, 2, stopped.stderr);
      assert.match(
        stopped.stderr,
        /^BehaviorProof error: Results read from a run need the report action's repository-path, base-ref and head-ref inputs to tell whether the pull request changes that run's workflow\.$/m,
      );
      assert.doesNotMatch(stopped.stderr, /--repository|--base|--head/);

      const reported = runReportStep(repo, values([repo, baseSha, headSha]));
      assert.equal(reported.status, 0, reported.stderr);
      assert.equal(
        reportJson(path.join(repo, "behaviorproof-report")).results
          .workflowChanged,
        false,
      );
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

test("dogfood: a pull request that edits the workflow that produced its own passing results waits for approval, and only an approval of that exact record turns it green", async (t) => {
  await withLookupEnv(async () => {
    const { repo, headSha, outDir } = await workflowEditScenario(t, {
      ".github/workflows/tests.yml":
        "name: Tests\non: pull_request\njobs: {}\n# grades itself now\n",
    });

    try {
      assert.equal(reportJson(outDir).results.workflowChanged, true);
      const h = harness(12, headSha);
      let gate = await h.runAction(outDir, "blocking");
      assert.equal(gate["review-required"], "true");
      assert.equal(gate["green"], "false");
      assert.equal(h.latestStatus().state, "failure");
      // A workflow file is not production code, so the status does not say
      // code changed.
      assert.equal(
        h.latestStatus().description,
        "No E2E proof changed. Sign-off needed in the PR report",
      );
      const record = h.record();
      assert.ok(record.body.includes(`\n> ${Q2_SENTENCE}\n`));
      assert.ok(!record.body.includes("code file changed"), record.body);
      assert.ok(record.body.includes("blocking: waiting for approval"));
      // An approval for another digest of this commit does not count.
      h.state.statuses.push({
        sha: headSha,
        context: "BehaviorProof",
        state: "success",
        description: "Approved by @ben · report:000000000000",
      });
      gate = await h.runAction(outDir, "blocking");
      assert.equal(gate["approved"], "false");
      assert.equal(gate["green"], "false");
      // The writer approves this exact record.
      h.tick(h.record());
      await h.runApprove(h.record().id, "ben");
      assert.equal(
        h.latestStatus().description,
        `Approved by @ben · report:${digestOf(outDir)}`,
      );
      gate = await h.runAction(outDir, "blocking");
      assert.equal(gate["approved"], "true");
      assert.equal(gate["green"], "true");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

test("dogfood: the same pull request without the workflow edit posts the one-line record and needs no review", async (t) => {
  await withLookupEnv(async () => {
    const { repo, headSha, outDir } = await workflowEditScenario(t, {
      "README.md": "# Sessions\n",
    });

    try {
      assert.equal(reportJson(outDir).results.workflowChanged, false);
      const h = harness(13, headSha);
      const gate = await h.runAction(outDir, "blocking");
      assert.equal(gate["review-required"], "false");
      assert.equal(gate["green"], "true");
      assert.ok(!h.record().body.includes(Q2_SENTENCE));
      assert.ok(
        h
          .record()
          .body.endsWith(
            'No production code or E2E changes. This matches the PR\'s "Behaviour change: none".\n\nChanged: docs, 1 file (`README.md`).',
          ),
        h.record().body,
      );
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

// --- Approval integrity (no self-approval, verified record) ---
//
// The record comment is human-editable, so an approval only counts when the
// report run's own artifact, reached through the commit status the report
// action set on this exact head, confirms the record. A writer cannot forge
// an approval by editing markers, ticking a stale record, or approving their
// own pull request. Copied from .agents/ARCHITECTURE.md ("The commit status")
// and ADR 0003/0010.

/** A declared, approvable PR in blocking mode, with its record posted. */
async function approvable(repo: string) {
  const { headSha, report } = scenario(repo, WIDENED_SPEC, DECLARED_BODY, [
    "entry is refused",
    "the reason is visible",
    "the user stays on the sessions page",
  ]);

  const h = harness(7, headSha);
  const outDir = report("blocking");
  await h.runAction(outDir, "blocking");
  const record = h.record();
  assert.match(record.body, /- \[ \] \*\*Approve catalogue changes\*\*/);

  return { h, headSha, outDir, report, record, digest: digestOf(outDir) };
}

test("approval integrity: the pull request author cannot approve or untick their own record", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    // The approver is also the author.
    h.state.prAuthor = "ben";
    const statuses = h.state.statuses.length;

    // The edit unticked a previously checked box.
    await h.runApprove(record.id, "ben", {
      bodyBefore: record.body.replace("- [ ] **Approve", "- [x] **Approve"),
    });
    assert.equal(h.state.statuses.length, statuses, "no untick status");

    // A tick by the author writes no success status and is reset.
    h.tick(record);
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statuses, "no approval status");
    assert.doesNotMatch(h.record().body, /_approved by @ben_/, "record left");
    assert.equal(
      h.state.comments.filter((c) =>
        /@ben — BehaviorProof approval cannot come from the pull request's author\. Nobody approves their own pull request\./.test(
          c.body,
        ),
      ).length,
      2,
      "the author is told why, once per edit",
    );
  });
});

test("approval integrity: a record comment from a different bot login is ignored silently", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    record.user = { login: "dependabot[bot]" };
    h.tick(record);
    const statuses = h.state.statuses.length;
    const comments = h.state.comments.length;
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statuses, "no status written");
    assert.equal(h.state.comments.length, comments, "no comment posted");
  });
});

test("approval integrity: removing the hard-failure marker and ticking a box does not approve", async () => {
  await withActionPath(async (repo) => {
    const { headSha, report } = scenario(repo, NARROWED_SPEC, UNDECLARED_BODY);
    const h = harness(8, headSha);
    const outDir = report("blocking");
    await h.runAction(outDir, "blocking");
    const record = h.record();
    assert.match(record.body, /behaviorproof-hard-failure/);
    // The writer deletes the hard-failure marker and adds a ticked box.
    record.body =
      record.body.replace("<!-- behaviorproof-hard-failure -->\n", "") +
      "\n- [x] **Approve catalogue changes**\n";
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statuses, "no status written");
    assert.ok(
      h.state.comments.some((c) =>
        /did not record this approval: the latest report for this commit no longer matches/.test(
          c.body,
        ),
      ),
      "the artifact still hard-fails, so the approval is refused",
    );
  });
});

test("approval integrity: removing the waiting marker and ticking a box does not approve", async (t) => {
  await withActionPath(async () => {
    const { dir, report } = waitingScenario(t);

    try {
      const h = harness(11, "d".repeat(40));
      const waitingDir = report("blocking", "absent.json");
      await h.runAction(waitingDir, "blocking");
      const record = h.record();
      assert.match(record.body, /behaviorproof-waiting/);
      record.body =
        record.body.replace("<!-- behaviorproof-waiting -->\n", "") +
        "\n- [x] **Approve catalogue changes**\n";
      const statuses = h.state.statuses.length;
      await h.runApprove(record.id, "ben");
      assert.equal(h.state.statuses.length, statuses, "no status written");
      assert.ok(
        h.state.comments.some((c) =>
          /did not record this approval: the latest report for this commit no longer matches/.test(
            c.body,
          ),
        ),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("approval integrity: a tampered digest marker does not approve", async () => {
  await withActionPath(async (repo) => {
    const { h, record, digest } = await approvable(repo);
    h.tick(record);
    // The writer rewrites the digest marker to one the artifact does not carry.
    const forged = digest === "000000000000" ? "111111111111" : "000000000000";
    record.body = record.body.replace(
      new RegExp(`behaviorproof-digest:${digest}`),
      `behaviorproof-digest:${forged}`,
    );
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statuses, "no status written");
    assert.ok(
      h.state.comments.some((c) =>
        /did not record this approval: the latest report for this commit no longer matches/.test(
          c.body,
        ),
      ),
    );
  });
});

test("approval integrity: a report artifact whose report.json no longer has the record's digest does not approve, even when its report.md does", async () => {
  await withActionPath(async (repo) => {
    const { h, record, digest } = await approvable(repo);
    h.tick(record);
    // The run's report.json changed, but its report.md still carries the
    // record's SHA and digest markers, and the JSON still has no hard
    // failure and no wait. Only the JSON's own digest can tell.
    const artifact = h.state.reportArtifacts[REPORT_RUN_ID]!;
    const raw = `${JSON.stringify({ ...reportJson(artifact), changed: 1 }, null, 2)}\n`;
    writeFileSync(path.join(artifact, "report.json"), raw);
    assert.notEqual(
      createHash("sha256").update(raw).digest("hex").slice(0, 12),
      digest,
    );
    assert.match(
      readFileSync(path.join(artifact, "report.md"), "utf8"),
      new RegExp(`<!-- behaviorproof-digest:${digest} -->`),
    );
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statuses, "no status written");
    assert.match(
      h.state.comments.at(-1)!.body,
      /@ben — BehaviorProof did not record this approval: the latest report for this commit no longer matches the record you approved\./,
    );
    assert.match(record.body, /- \[ \] \*\*Approve catalogue changes\*\*/);
    assert.doesNotMatch(record.body, /_approved by/);
  });
});

test("approval integrity: a stale record whose head has a newer report with a different digest does not approve", async () => {
  await withActionPath(async (repo) => {
    const { h, headSha, outDir, record, digest } = await approvable(repo);
    h.tick(record);
    // A newer report run for the same head produced a different report.json,
    // so its digest differs. It is the newest BehaviorProof status now.
    const staleDir = `${outDir}-restamped`;
    cpSync(outDir, staleDir, { recursive: true });
    const raw = `${JSON.stringify({ ...reportJson(outDir), restamp: 1 }, null, 2)}\n`;
    writeFileSync(path.join(staleDir, "report.json"), raw);
    const newer = createHash("sha256").update(raw).digest("hex").slice(0, 12);
    assert.notEqual(newer, digest);
    writeFileSync(
      path.join(staleDir, "report.md"),
      readFileSync(path.join(staleDir, "report.md"), "utf8").replace(
        new RegExp(`behaviorproof-digest:${digest}`),
        `behaviorproof-digest:${newer}`,
      ),
    );
    const newerRunId = REPORT_RUN_ID + 1;
    h.state.workflowRuns[newerRunId] = {
      ...h.state.workflowRuns[REPORT_RUN_ID]!,
      id: newerRunId,
    };
    h.state.reportArtifacts[newerRunId] = staleDir;
    h.state.statuses.push({
      sha: headSha,
      context: "BehaviorProof",
      state: "failure",
      description: "Behaviour changes need sign-off in the PR report",
      target_url: `${REPORT_RUN_URL.replace(String(REPORT_RUN_ID), String(newerRunId))}`,
      creator: { login: "github-actions[bot]" },
    });
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statuses, "no status written");
    assert.ok(
      h.state.comments.some((c) =>
        /did not record this approval: the latest report for this commit no longer matches/.test(
          c.body,
        ),
      ),
    );
  });
});

test("approval integrity: a commit status pointing at another workflow, repository, branch, or set by someone else is not trusted", async () => {
  for (const sabotage of [
    (h: ReturnType<typeof harness>) => {
      h.state.workflowRuns[REPORT_RUN_ID]!.path =
        ".github/workflows/release-tag.yml";
    },
    (h: ReturnType<typeof harness>) => {
      h.state.workflowRuns[REPORT_RUN_ID]!.repository.full_name =
        "evil/sessions";
    },
    (h: ReturnType<typeof harness>) => {
      h.state.workflowRuns[REPORT_RUN_ID]!.head_branch = "feature";
    },
    (h: ReturnType<typeof harness>) => {
      h.state.workflowRuns[REPORT_RUN_ID]!.event = "push";
    },
    (h: ReturnType<typeof harness>) => {
      h.state.workflowRuns[REPORT_RUN_ID]!.status = "in_progress";
    },
    (h: ReturnType<typeof harness>) => {
      h.state.workflowRuns[REPORT_RUN_ID]!.conclusion = "failure";
    },
    (h: ReturnType<typeof harness>) => {
      // The only BehaviorProof status with this run's URL was set by someone
      // other than the report bot.
      h.state.statuses = [
        {
          sha: h.state.headSha,
          context: "BehaviorProof",
          state: "success",
          description: "Approved by @mallory · report:deadbeefcafe",
          target_url: REPORT_RUN_URL,
          creator: { login: "mallory" },
        },
      ];
    },
  ]) {
    await withActionPath(async (repo) => {
      const { h, record } = await approvable(repo);
      h.tick(record);
      sabotage(h);

      const successes = () =>
        h.state.statuses.filter(
          (s) =>
            s.context === "BehaviorProof" &&
            /^Approved by @ben/.test(s.description),
        ).length;

      const before = successes();
      const statuses = h.state.statuses.length;
      await h.runApprove(record.id, "ben");
      assert.equal(successes(), before, "no approval status written");
      assert.equal(h.state.statuses.length, statuses, "no status written");
      assert.doesNotMatch(record.body, /_approved by/);
      assert.ok(
        h.state.comments.some((c) =>
          /did not record this approval: it could not confirm the report run/.test(
            c.body,
          ),
        ),
      );
    });
  }
});

test("approval integrity: a missing report artifact does not approve and says so", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    h.tick(record);
    // The run's artifact expired, so download-artifact finds nothing.
    delete h.state.reportArtifacts[REPORT_RUN_ID];
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, statuses, "no status written");
    assert.ok(
      h.state.comments.some((c) =>
        /did not record this approval: the report artifact for this commit is missing or expired/.test(
          c.body,
        ),
      ),
    );
  });
});

test("approval integrity: a head that moves between verify and record writes no status", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    h.tick(record);
    const statuses = h.state.statuses.length;
    const comments = h.state.comments.length;
    await h.runApprove(record.id, "ben", {
      afterVerify: () => {
        h.state.headSha = "f".repeat(40);
      },
    });
    assert.equal(h.state.statuses.length, statuses, "no status written");
    assert.equal(h.state.comments.length, comments, "no comment posted");
    assert.doesNotMatch(h.record().body, /_approved by @ben_/);
  });
});

test("approval integrity: the happy path writes the approval with the report run URL, and the gate reads it", async () => {
  await withActionPath(async (repo) => {
    const { h, headSha, outDir, record, digest } = await approvable(repo);
    h.tick(record);
    await h.runApprove(record.id, "ben");
    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      h.latestStatus().description,
      `Approved by @ben · report:${digest}`,
    );
    assert.equal(
      h.latestStatus().target_url,
      REPORT_RUN_URL,
      "the approval carries the report run URL",
    );
    assert.match(
      record.body,
      /Approve catalogue changes\*\* — _approved by @ben_/,
    );
    // The report action's gate still reads the approval for this exact record.
    const gate = await h.runAction(outDir, "blocking");
    assert.equal(gate["approved"], "true");
    assert.equal(gate["green"], "true");
    assert.equal(h.latestStatus().sha, headSha);
  });
});

test("approval integrity: a newer trusted status with no valid run URL never falls back to an older report", async () => {
  for (const targetUrl of [
    undefined,
    "",
    "https://github.com/other/sessions/actions/runs/901",
    `${REPORT_RUN_URL}/jobs/1`,
    `${REPORT_RUN_URL}?attempt=2`,
    `${REPORT_RUN_URL}#summary`,
  ]) {
    await withActionPath(async (repo) => {
      const { h, record } = await approvable(repo);
      const newer = { ...h.latestStatus() };

      if (targetUrl === undefined) delete newer.target_url;
      else newer.target_url = targetUrl;
      h.state.statuses.push(newer);
      h.tick(record);
      const statuses = h.state.statuses.length;
      await h.runApprove(record.id, "ben");
      assert.equal(h.state.statuses.length, statuses, "no approval status");
      assert.ok(
        h.state.comments.some((c) =>
          c.body.includes(
            "it could not confirm the report run for this commit",
          ),
        ),
        `refuse newest URL ${targetUrl}`,
      );
      assert.doesNotMatch(record.body, /_approved by/);
    });
  }
});

test("approval integrity: a record changed after verification cannot approve or untick", async () => {
  for (const change of [
    (body: string) =>
      body.replace(
        /behaviorproof-sha:[0-9a-f]{40}/,
        `behaviorproof-sha:${"f".repeat(40)}`,
      ),
    (body: string) =>
      body.replace(
        /behaviorproof-digest:[0-9a-f]{12}/,
        "behaviorproof-digest:000000000000",
      ),
    (body: string) => `${body}\n<!-- behaviorproof-hard-failure -->`,
    (body: string) => `${body}\n<!-- behaviorproof-waiting -->`,
    (body: string) => body.replace(/^.*Approve catalogue changes.*$/m, ""),
  ]) {
    for (const ticked of [true, false]) {
      await withActionPath(async (repo) => {
        const { h, record } = await approvable(repo);

        if (ticked) h.tick(record);
        const statuses = h.state.statuses.length;
        await h.runApprove(record.id, "ben", {
          ...(ticked
            ? {}
            : {
                bodyBefore: record.body.replace(
                  "- [ ] **Approve",
                  "- [x] **Approve",
                ),
              }),
          afterVerify: () => {
            record.body = change(record.body);
          },
        });
        assert.equal(h.state.statuses.length, statuses, "no status written");
        assert.ok(
          h.state.comments.some((c) =>
            c.body.includes(
              "the latest report for this commit no longer matches",
            ),
          ),
        );
        assert.doesNotMatch(record.body, /_approved by/);
      });
    }
  }
});

test("approval integrity: a newer report after verification keeps its decision", async () => {
  for (const targetUrl of [
    undefined,
    `${REPORT_RUN_URL.replace(String(REPORT_RUN_ID), "901")}`,
    "https://github.com/other/sessions/actions/runs/901",
  ]) {
    await withActionPath(async (repo) => {
      const { h, record } = await approvable(repo);
      h.tick(record);

      const newer: Status = {
        ...h.latestStatus(),
        state: "failure",
        description: "Behaviour coverage is incomplete and cannot be approved",
      };

      if (targetUrl === undefined) delete newer.target_url;
      else newer.target_url = targetUrl;
      const statuses = h.state.statuses.length;
      await h.runApprove(record.id, "ben", {
        afterVerify: () => {
          h.state.statuses.push(newer);
        },
      });
      assert.equal(
        h.state.statuses.length,
        statuses + 1,
        "only the newer report writes a status",
      );
      assert.equal(h.latestStatus(), newer);
      assert.ok(
        h.state.comments.some((c) =>
          c.body.includes(
            "the latest report for this commit no longer matches",
          ),
        ),
      );
      assert.doesNotMatch(record.body, /_approved by/);
    });
  }
});

test("approval integrity: an older tick cannot overwrite a newer untick or annotate its unchecked box", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    h.tick(record);
    await h.runApprove(record.id, "ben");
    assert.match(record.body, /_approved by @ben_/);
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "ben", {
      bodyBefore: record.body.replace("- [x] **Approve", "- [ ] **Approve"),
      afterVerify: async () => {
        record.body = record.body.replace("- [x] **Approve", "- [ ] **Approve");
        await h.runApprove(record.id, "ben");
        assert.equal(h.latestStatus().state, "failure");
      },
    });
    // The older tick's run sees a box its edit no longer shows, so it
    // writes nothing; the untick's own run already decided.
    assert.deepEqual(
      h.state.statuses.slice(statuses).map((s) => s.state),
      ["failure"],
    );
    assert.match(record.body, /- \[ \] \*\*Approve catalogue changes\*\*/);
    assert.doesNotMatch(record.body, /_approved by/);
  });
});

test("approval integrity: a tick after verification is decided by its own run, never by the untick before it", async () => {
  await withActionPath(async (repo) => {
    const { h, record, digest } = await approvable(repo);
    const unchecked = record.body;
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "ben", {
      bodyBefore: record.body.replace("- [ ] **Approve", "- [x] **Approve"),
      afterVerify: () => h.tick(record),
    });
    assert.equal(h.state.statuses.length, statuses, "the untick's run yields");
    assert.doesNotMatch(record.body, /_approved by/);
    await h.runApprove(record.id, "ben", { bodyBefore: unchecked });
    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      h.latestStatus().description,
      `Approved by @ben · report:${digest}`,
    );
    assert.match(
      record.body,
      /- \[x\] \*\*Approve catalogue changes\*\* — _approved by @ben_/,
    );
  });
});

test("approval integrity: a checked mark in an unchecked line's suffix is not approval", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    h.tick(record);
    const ticked = record.body;
    await h.runApprove(record.id, "ben", {
      afterVerify: () => {
        record.body = record.body.replace(
          "- [x] **Approve catalogue changes**",
          "- [ ] **Approve catalogue changes** — previous mark: [x]",
        );
      },
    });
    assert.equal(h.latestStatus().state, "failure");
    assert.doesNotMatch(record.body, /_approved by/);
    // The untick's own run reads the line as unchecked.
    await h.runApprove(record.id, "ben", { bodyBefore: ticked });
    assert.equal(h.latestStatus().state, "failure");
    assert.equal(
      h.latestStatus().description,
      "Behaviour changes need sign-off in the PR report",
    );
    assert.doesNotMatch(record.body, /_approved by/);
    assert.match(record.body, /- \[ \] \*\*Approve catalogue changes\*\*$/m);
  });
});

test("approval integrity: a failed or skipped download refuses retained files and separate approval runs use separate paths", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    h.tick(record);
    let retained = "";
    await h.runApprove(record.id, "ben", {
      afterDownload: (artifactPath) => {
        retained = artifactPath;
      },
    });
    assert.equal(h.latestStatus().state, "success");
    delete h.state.reportArtifacts[REPORT_RUN_ID];

    for (const downloadOutcome of ["failure", "skipped"] as const) {
      const statuses = h.state.statuses.length;
      const comments = h.state.comments.length;
      await h.runApprove(record.id, "ben", {
        bodyBefore: record.body.replace("- [x] **Approve", "- [ ] **Approve"),
        downloadOutcome,
        afterDownload: (artifactPath) => {
          assert.notEqual(
            artifactPath,
            retained,
            "approve runs use separate paths",
          );
          // Even readable files at the new path cannot rescue a failed download.
          cpSync(retained, artifactPath, { recursive: true });
        },
      });
      assert.equal(h.state.statuses.length, statuses, "no status written");
      assert.equal(h.state.comments.length, comments + 1);
      assert.match(
        h.state.comments.at(-1)!.body,
        /the report artifact for this commit is missing or expired/,
      );
    }
  });
});

test("approval integrity: the gate refuses a human-created approval even with the exact report digest", async () => {
  await withActionPath(async (repo) => {
    const { h, headSha, outDir, digest } = await approvable(repo);
    h.state.statuses.push({
      sha: headSha,
      context: "BehaviorProof",
      state: "success",
      description: `Approved by @${h.state.prAuthor} · report:${digest}`,
      target_url: REPORT_RUN_URL,
      creator: { login: h.state.prAuthor },
    });
    const gate = await h.runAction(outDir, "blocking");
    assert.equal(gate["approved"], "false");
    assert.equal(gate["green"], "false");
    assert.equal(h.latestStatus().state, "failure");
    assert.equal(
      h.latestStatus().description,
      "Behaviour changes need sign-off in the PR report · 1 needs a look",
    );
  });
});

test("approval integrity: a refused author or reader tick is reset and another writer's unrelated edit does nothing", async () => {
  for (const actor of ["author", "guest"]) {
    await withActionPath(async (repo) => {
      const { h, record } = await approvable(repo);
      h.state.permissions.author = "write";
      h.state.permissions.carol = "write";
      const before = record.body;
      const updates: string[] = [];
      const update = h.github.rest.issues.updateComment;
      h.github.rest.issues.updateComment = async (params) => {
        updates.push(params.body);

        return update(params);
      };

      h.tick(record);
      const statuses = h.state.statuses.length;
      await h.runApprove(record.id, actor, { bodyBefore: before });
      assert.equal(h.state.statuses.length, statuses);
      assert.deepEqual(updates, [before], "one update resets the refused tick");
      assert.equal(record.body, before);
      assert.doesNotMatch(record.body, /_approved by/);
      const comments = h.state.comments.length;
      record.body += "\nCarol edits another part of the record.";
      const edited = record.body;
      await h.runApprove(record.id, "carol", { bodyBefore: before });
      assert.equal(h.state.statuses.length, statuses);
      assert.equal(
        h.state.comments.length,
        comments,
        "unrelated edit is silent",
      );
      assert.equal(record.body, edited);
      assert.equal(updates.length, 1, "no annotation for an unrelated edit");
    });
  }
});

test("approval integrity: unchanged checked states and a missing previous body are ignored silently", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);

    for (const ticked of [false, true]) {
      if (ticked) h.tick(record);

      for (const bodyBefore of [record.body, null]) {
        const body = record.body;
        const statuses = h.state.statuses.length;
        const comments = h.state.comments.length;
        await h.runApprove(record.id, "ben", { bodyBefore });
        assert.equal(h.state.statuses.length, statuses);
        assert.equal(h.state.comments.length, comments);
        assert.equal(record.body, body);
      }
    }

    // Case and unrelated text do not change a checked box's state.
    const before = record.body;
    record.body =
      record.body.replace("- [x] **Approve", "- [X] **Approve") + "\nEdit";
    await h.runApprove(record.id, "ben", { bodyBefore: before });
    assert.equal(h.state.statuses.length, 1);
    assert.equal(h.state.comments.length, 1);
    assert.doesNotMatch(record.body, /_approved by/);
  });
});

test("approval integrity: a refused edit does not reset a box that has since changed", async () => {
  for (const ticked of [true, false]) {
    await withActionPath(async (repo) => {
      const { h, record } = await approvable(repo);
      const unchecked = record.body;
      h.tick(record);
      const checked = record.body;

      if (!ticked) record.body = unchecked;
      const permission = h.github.rest.repos.getCollaboratorPermissionLevel;
      h.github.rest.repos.getCollaboratorPermissionLevel = async (params) => {
        record.body = (ticked ? unchecked : checked) + "\nNew edit";

        return permission(params);
      };

      const updates: string[] = [];
      const update = h.github.rest.issues.updateComment;
      h.github.rest.issues.updateComment = async (params) => {
        updates.push(params.body);

        return update(params);
      };

      await h.runApprove(record.id, "guest", {
        bodyBefore: ticked ? unchecked : checked,
      });
      assert.equal(h.state.statuses.length, 1);
      assert.deepEqual(updates, []);
      assert.equal(record.body, (ticked ? unchecked : checked) + "\nNew edit");
    });
  }
});

test("approval integrity: a writer's untick is never credited with the author's tick that follows it", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    h.state.permissions.author = "write";
    h.state.permissions.carol = "write";
    const unchecked = record.body;
    // A ticked box that no approval stands behind, as after a tick that was
    // made before the report finished.
    h.tick(record);
    const ticked = record.body;
    const statuses = h.state.statuses.length;
    // Carol unticks. While her run downloads the artifact, the author ticks
    // again; the queue runs the author's job after hers.
    record.body = unchecked;
    await h.runApprove(record.id, "carol", {
      bodyBefore: ticked,
      afterVerify: () => {
        record.body = ticked;
      },
    });
    await h.runApprove(record.id, "author", { bodyBefore: unchecked });
    assert.equal(h.state.statuses.length, statuses, "no status written");
    assert.ok(
      !h.state.statuses.some((s) => /^Approved by @/.test(s.description)),
      "nobody is credited with an approval",
    );
    assert.equal(record.body, unchecked, "the author's tick is reset");
    assert.match(
      h.state.comments.at(-1)!.body,
      /approval cannot come from the pull request's author/,
    );
  });
});

test("approval integrity: a refused untick still takes a standing approval away, so the box and the status agree", async () => {
  for (const actor of ["author", "guest"]) {
    await withActionPath(async (repo) => {
      const { h, record } = await approvable(repo);
      h.state.permissions.author = "write";
      const unchecked = record.body;
      h.tick(record);
      await h.runApprove(record.id, "ben", { bodyBefore: unchecked });
      assert.match(h.latestStatus().description, /^Approved by @ben/);
      const approved = record.body;
      record.body = approved.replace("- [x] **Approve", "- [ ] **Approve");
      await h.runApprove(record.id, actor, { bodyBefore: approved });
      assert.equal(h.latestStatus().state, "failure");
      assert.equal(
        h.latestStatus().description,
        "Behaviour changes need sign-off in the PR report",
      );
      assert.equal(record.body, unchecked, "no approval note beside it");
      assert.match(h.state.comments.at(-1)!.body, new RegExp(`@${actor} — `));
    });
  }
});

test("approval integrity: an untick the queue dropped is not undone by a refused tick that leaves an approval standing beside a ticked box", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    const unchecked = record.body;
    // Ben's tick is recorded. Carol's untick is dropped from the queue for
    // the author's newer tick, which is refused.
    h.tick(record);
    await h.runApprove(record.id, "ben", { bodyBefore: unchecked });
    const approved = record.body;
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "author", {
      bodyBefore: approved.replace("- [x] **Approve", "- [ ] **Approve"),
    });
    // The ticked box and Ben's approval still agree, and Carol can untick
    // again.
    assert.equal(h.state.statuses.length, statuses);
    assert.match(h.latestStatus().description, /^Approved by @ben/);
    assert.equal(record.body, approved);
  });
});

test("approval integrity: a quick untick after the status write survives annotation and its queued run wins", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    const before = record.body;
    h.tick(record);
    const tickedBody = record.body;
    let untickedBody = "";
    const writeStatus = h.github.rest.repos.createCommitStatus;
    h.github.rest.repos.createCommitStatus = async (status) => {
      const result = await writeStatus(status);

      if (status.state === "success") {
        record.body = before + "\nThe writer unticked quickly.";
        untickedBody = record.body;
      }

      return result;
    };

    await h.runApprove(record.id, "ben", { bodyBefore: before });
    assert.equal(h.latestStatus().state, "success");
    assert.equal(
      record.body,
      untickedBody,
      "the older tick cannot overwrite the edit",
    );
    assert.doesNotMatch(record.body, /_approved by/);
    await h.runApprove(record.id, "ben", { bodyBefore: tickedBody });
    assert.equal(h.latestStatus().state, "failure");
    assert.equal(
      h.latestStatus().description,
      "Behaviour changes need sign-off in the PR report",
    );
    assert.match(record.body, /- \[ \] \*\*Approve catalogue changes\*\*/);
    assert.match(record.body, /The writer unticked quickly\.$/);
    assert.doesNotMatch(record.body, /_approved by/);
  });
});

test("approval integrity: the record step refuses a comment whose trusted author changed after verify", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    h.tick(record);
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "ben", {
      afterVerify: () => {
        record.user = { login: "other-app[bot]" };
      },
    });
    assert.equal(h.state.statuses.length, statuses);
    assert.doesNotMatch(record.body, /_approved by/);
    assert.match(
      h.state.comments.at(-1)!.body,
      /the latest report for this commit no longer matches/,
    );
  });
});

test("approval integrity: a sender whose login differs from the pull request author only in case is refused", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    h.state.prAuthor = "Ben";
    h.tick(record);
    await h.runApprove(record.id, "ben");
    assert.equal(h.state.statuses.length, 1);
    assert.match(
      h.state.comments.at(-1)!.body,
      /Nobody approves their own pull request\./,
    );
    assert.match(record.body, /- \[ \] \*\*Approve catalogue changes\*\*/);
    assert.doesNotMatch(record.body, /_approved by/);
  });
});

test("approval integrity: attempts of the same approval run download into separate directories", async () => {
  await withActionPath(async (repo) => {
    const { h, record } = await approvable(repo);
    const before = record.body;
    h.tick(record);
    let firstPath = "";
    await h.runApprove(record.id, "ben", {
      bodyBefore: before,
      runId: 2000,
      runAttempt: 1,
      afterDownload: (artifactPath) => {
        firstPath = artifactPath;
      },
    });
    assert.equal(h.latestStatus().state, "success");
    const statuses = h.state.statuses.length;
    await h.runApprove(record.id, "ben", {
      bodyBefore: before,
      runId: 2000,
      runAttempt: 2,
      downloadOutcome: "failure",
      afterDownload: (artifactPath) => {
        assert.notEqual(
          artifactPath,
          firstPath,
          "attempts cannot reuse a download",
        );
        cpSync(firstPath, artifactPath, { recursive: true });
      },
    });
    assert.equal(h.state.statuses.length, statuses);
    assert.match(
      h.state.comments.at(-1)!.body,
      /the report artifact for this commit is missing or expired/,
    );
  });
});

test("coverage arriving, changing, being refused or disappearing leaves the gate, the status and an approval exactly as without coverage", async (t) => {
  const fixture = coverageFixture();
  t.onTestFinished(fixture.dispose);
  fixture.capture.head.catalogue![0]!.feature += " review";
  writeFileSync(
    path.join(fixture.cwd, "capture.json"),
    JSON.stringify(fixture.capture),
  );
  const headSha = fixture.headSha;
  const control = harness(214, headSha);
  const withCov = harness(215, headSha);
  const previous = process.env.GITHUB_ACTION_PATH;
  process.env.GITHUB_ACTION_PATH = path.resolve(".");
  t.onTestFinished(() => {
    if (previous === undefined) delete process.env.GITHUB_ACTION_PATH;
    else process.env.GITHUB_ACTION_PATH = previous;
  });

  const baseline = renderCoverageFixture(fixture, undefined, "baseline", [
    "--enforcement",
    "blocking",
  ]);

  for (const h of [control, withCov]) {
    const before = await h.runAction(baseline.out, "blocking");
    assert.equal(before["hard-failure"], "false");
    assert.equal(before["review-required"], "true");
    h.tick(h.record());
    await h.runApprove(h.record().id, "ben");
    assert.match(h.latestStatus().description, /Approved by @ben/);
  }

  const digest = digestOf(baseline.out);

  for (const [index, evidence] of [
    fixture.evidence,
    { ...fixture.evidence, complete: false },
    { ...fixture.evidence, commitSha: "b".repeat(40) },
    undefined,
  ].entries()) {
    const resultControl = renderCoverageFixture(
      fixture,
      undefined,
      `control-${index}`,
      ["--enforcement", "blocking"],
    );

    const resultWithCov = renderCoverageFixture(
      fixture,
      evidence,
      `coverage-${index}`,
      ["--enforcement", "blocking"],
    );

    for (const result of [resultControl, resultWithCov]) {
      assert.equal(result.json, baseline.json);
      assert.equal(digestOf(result.out), digest);
    }

    assert.equal(digestOf(resultWithCov.out), digestOf(resultControl.out));
    const gateControl = await control.runAction(resultControl.out, "blocking");
    const gateWithCov = await withCov.runAction(resultWithCov.out, "blocking");
    assert.deepEqual(gateWithCov, gateControl);
    assert.deepEqual(
      {
        state: withCov.latestStatus().state,
        description: withCov.latestStatus().description,
      },
      {
        state: control.latestStatus().state,
        description: control.latestStatus().description,
      },
    );

    if (index === 0) {
      assert.equal(gateWithCov.approved, "true");
      assert.equal(gateWithCov.green, "true");
      assert.equal(
        withCov.latestStatus().description,
        `Approved by @ben · report:${digest}`,
      );
    }
    // Later reruns are compared with the control, not with a fixed value; the gate's own handling of an earlier rerun's status is out of scope here.
  }
});

test("coverage lookup downloads only the latest bound artifact and hands it to the real report", async (t) => {
  const fixture = coverageFixture();
  t.onTestFinished(fixture.dispose);
  const dir = tempDir(t, "behaviorproof-coverage-lookup-");
  const { zip } = await import("./hostile-zip.js");

  const bytes = zip([
    {
      name: "coverage.json",
      data: Buffer.from(JSON.stringify(fixture.evidence)),
    },
  ]);

  const vars = {
    GITHUB_ACTION_PATH: path.resolve("."),
    RUNNER_TEMP: dir,
    BEHAVIORPROOF_COVERAGE_WORKFLOW: "CI",
    BEHAVIORPROOF_COVERAGE_ARTIFACT: "fixture-coverage",
    BEHAVIORPROOF_HEAD_SHA: fixture.headSha,
  };

  const previous = Object.fromEntries(
    Object.keys(vars).map((key) => [key, process.env[key]]),
  );

  Object.assign(process.env, vars);
  t.onTestFinished(() => {
    for (const [key, value] of Object.entries(previous))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });

  const api = {
    id: 1,
    name: "CI",
    html_url: "https://github.com/acme/sessions/actions/runs/1",
    event: "pull_request",
    repository: { full_name: "acme/sessions" },
    head_sha: fixture.headSha,
    run_attempt: 2,
    status: "completed",
    run_started_at: "2026-10-22T11:00:00Z",
    path: ".github/workflows/ci.yml",
  };

  const core = fakeCore();

  const github = {
    rest: {
      actions: {
        listWorkflowRunsForRepo: async () => ({
          data: { total_count: 1, workflow_runs: [api] },
        }),
        getWorkflowRunAttempt: async () => ({
          data: {
            ...api,
            run_attempt: 1,
            run_started_at: "2026-10-22T10:00:00Z",
          },
        }),
        listWorkflowRunArtifacts: async () => ({
          data: {
            total_count: 2,
            artifacts: [
              {
                id: 10,
                name: "fixture-coverage",
                size_in_bytes: bytes.length,
                created_at: "2026-10-22T10:01:00Z",
                expired: false,
              },
              {
                id: 20,
                name: "fixture-coverage",
                size_in_bytes: bytes.length,
                created_at: "2026-10-22T11:01:00Z",
                expired: false,
              },
            ],
          },
        }),
        downloadArtifact: async (input: { artifact_id: number }) => {
          assert.equal(input.artifact_id, 20);

          return { data: bytes };
        },
      },
    },
  };

  await runScript(shippedScripts().coverage, {
    github,
    context: { repo: REPO },
    core,
  });
  const input = core.outputs.input!;
  const handed = JSON.parse(readFileSync(input, "utf8"));
  assert.equal(handed.archive, "coverage.zip");
  const out = path.join(fixture.cwd, "looked-up");

  const result = cli([
    "report",
    "--capture",
    path.join(fixture.cwd, "capture.json"),
    "--out",
    out,
    "--agent",
    "none",
    "--head-sha",
    fixture.headSha,
    "--coverage",
    input,
    "--repository",
    fixture.cwd,
    "--base",
    "main",
    "--head",
    "HEAD",
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.match(
    readFileSync(path.join(out, "report.md"), "utf8"),
    /\[run 1, attempt 2\]/,
  );
  assert.equal(
    JSON.parse(readFileSync(path.join(out, "coverage.json"), "utf8"))
      .artifactSha256,
    createHash("sha256").update(bytes).digest("hex"),
  );
});

const ownershipCases = [
  {
    name: "quote",
    title:
      "a user's comment that quotes the marker is never edited, and the bot's own record is",
  },
  {
    name: "surplus",
    title: "a user's comment with a surplus page marker is never deleted",
  },
  {
    name: "create",
    title:
      "with no record of its own the bot posts a new one, even when a user's comment holds the marker",
  },
  {
    name: "pages",
    title:
      "the bot's own pages are updated and its surplus pages deleted, as before",
  },
  {
    name: "duplicate",
    title:
      "of two own records for one page, the oldest is kept and the newer copy is deleted",
  },
  {
    name: "app",
    title:
      "with report-bot-login set to an App, only that App's comments count",
  },
];

for (const { name, title } of ownershipCases) {
  test(`report comment ownership: ${title}`, async () => {
    await withActionPath(async (repo) => {
      const { headSha, report } = scenario(repo, WIDENED_SPEC, DECLARED_BODY);
      const h = harness(7, headSha);

      if (name === "app") h.state.botLogin = "behaviorproof-app[bot]";

      const seed = (id: number, login: string, page = 1): Comment => ({
        id,
        issue_number: 7,
        user: { login },
        body: `${MARKER}\n<!-- behaviorproof-report-page:${page} --> old ${id}`,
      });

      if (name === "duplicate")
        h.state.comments.push(seed(3, h.state.botLogin));

      if (name !== "create") h.state.comments.push(seed(1, h.state.botLogin));

      const other = seed(
        2,
        name === "app" ? "github-actions[bot]" : "mallory",
        name === "surplus" ? 9 : 1,
      );

      if (name === "quote")
        other.body = `Quoting the bot: ${MARKER} please look`;

      if (["quote", "surplus", "create", "app"].includes(name))
        h.state.comments.push(other);

      if (name === "pages")
        h.state.comments.push(
          seed(2, h.state.botLogin, 2),
          seed(3, h.state.botLogin, 3),
        );
      const otherBody = other.body;
      const outDir = report("advisory");
      await h.runAction(outDir, "advisory");

      const expected = paginateReport(
        readFileSync(path.join(outDir, "report.md"), "utf8"),
      )[0];

      if (["quote", "surplus", "create", "app"].includes(name))
        assert.equal(h.state.comments.find((c) => c.id === 2)?.body, otherBody);

      if (name === "create") {
        const own = h.state.comments.filter(
          (c) => c.user?.login === h.state.botLogin,
        );

        assert.equal(own.length, 1);
        assert.equal(own[0]?.body, expected);
      } else
        assert.equal(h.state.comments.find((c) => c.id === 1)?.body, expected);

      if (name === "pages" || name === "duplicate")
        assert.deepEqual(
          h.state.comments.map((c) => c.id),
          [1],
        );

      if (name === "quote") assert.equal(h.state.comments.length, 2);
    });
  });
}

for (const configured of [
  "github-actions[bot]",
  "BehaviorProof-App[bot]",
  "",
]) {
  test(`report comment ownership: rejects configured login "${configured}" before leaving a record`, async () => {
    await withActionPath(async (repo) => {
      const { headSha, report } = scenario(repo, WIDENED_SPEC, DECLARED_BODY);
      const h = harness(7, headSha);
      h.state.botLogin = "behaviorproof-app[bot]";

      const other: Comment = {
        id: 2,
        issue_number: 7,
        user: { login: "mallory" },
        body: MARKER,
      };

      h.state.comments.push(other);
      const out = report("advisory");

      const message = configured
        ? `report-bot-login is "${configured}" but the github-token posts as "behaviorproof-app[bot]". Set report-bot-login to "behaviorproof-app[bot]".`
        : "report-bot-login is empty: set it to the login the github-token posts as.";

      for (let run = 0; run < 2; run++) {
        await assert.rejects(h.runAction(out, "advisory", configured), {
          message,
        });
        assert.deepEqual(h.state.comments, [other]);
      }
    });
  });
}

for (const [label, base, output, head = "HEAD"] of [
  [
    "double quote",
    'refs/remotes/origin/release"1',
    "behaviorproof-capture.json",
  ],
  [
    "shell syntax",
    "refs/remotes/origin/x$(touch${IFS}INJECTED)",
    "behaviorproof-capture.json",
  ],
  [
    "head shell syntax",
    "origin/main",
    "behaviorproof-capture.json",
    'bp/"$(touch${IFS}INJECTED)"',
  ],
  ["ordinary refs", "origin/main", "behaviorproof-capture.json"],
  ["output path", "origin/main", 'out dir/cap "$(touch INJECTED)".json'],
]) {
  test(`capture action: ${label} reaches capture unchanged and runs nothing`, (t) => {
    const cwd = tempDir(t, "action-inputs-");

    // This setup only proves that the name is a legal Git branch.
    if (label === "head shell syntax") {
      git(cwd, ["init", "-q"]);
      git(cwd, ["commit", "--allow-empty", "-m", "base"]);
      git(cwd, ["branch", head]);
      assert.equal(
        git(cwd, ["rev-parse", head]),
        git(cwd, ["rev-parse", "HEAD"]),
      );
    }

    mkdirSync(path.join(cwd, "bin"));
    const node = path.join(cwd, "bin/node");
    writeFileSync(
      node,
      `#!/usr/bin/env bash\nprintf '%s\\0' "$@" > "$NODE_ARGS"\n`,
    );
    chmodSync(node, 0o755);

    const result = runBashStep(
      "capture/action.yml",
      "capture",
      cwd,
      {
        "inputs.pr-body": "",
        "inputs.repository-path": cwd,
        "inputs.base-ref": base!,
        "inputs.head-ref": head,
        "inputs.output": output!,
      },
      {
        PATH: `${cwd}/bin:${process.env.PATH}`,
        NODE_ARGS: path.join(cwd, "args"),
        GITHUB_ACTION_PATH: path.resolve("capture"),
        GITHUB_WORKSPACE: "/ws",
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(path.join(cwd, "INJECTED")), false);
    assert.deepEqual(
      readFileSync(path.join(cwd, "args"), "utf8").split("\0").slice(0, -1),
      [
        `${path.resolve("capture")}/../bin/behaviorproof.mjs`,
        "capture",
        "--cwd",
        cwd,
        "--base",
        base,
        "--head",
        head,
        "--out",
        output,
      ],
    );
    assert.equal(
      readFileSync(path.join(cwd, "github-output"), "utf8"),
      `capture-file=/ws/${output}\n`,
    );
  });
}

test("report action: a status context with quotes is set as written", async (t) => {
  const repo = tempDir(t, "status-input-");
  const { headSha, report } = scenario(repo, WIDENED_SPEC, DECLARED_BODY);
  const h = harness(7, headSha);
  const context = 'Behaviour\'Proof "QA"';
  await withLookupEnv(() =>
    h.runAction(report("advisory"), "advisory", h.state.botLogin, context),
  );
  assert.equal(h.latestStatus().context, context);
});

test("report action: shell syntax in inputs runs nothing", (t) => {
  const cwd = tempDir(t, "report-input-");
  mkdirSync(path.join(cwd, "bin"));
  const node = path.join(cwd, "bin/node");
  writeFileSync(
    node,
    `#!/usr/bin/env bash\nprintf '%s\\0' "$@" > "$NODE_ARGS"\n`,
  );
  chmodSync(node, 0o755);
  const capture = `${cwd}/cap"$(touch INJECTED)/capture.json`;

  const values = {
    "inputs.agent": "none",
    "inputs.enforcement": "advisory",
    "inputs.capture-file": capture,
    "inputs.openai-api-key": "",
    "inputs.model": "",
    "inputs.repository-path": cwd,
    "inputs.base-ref": "main",
    "inputs.head-ref": "HEAD",
    "steps.results.outputs.input": "",
    "steps.context.outputs.head-sha": "a".repeat(40),
  };

  const env = {
    PATH: `${cwd}/bin:${process.env.PATH}`,
    NODE_ARGS: path.join(cwd, "args"),
  };

  const result = runBashStep("action.yml", "report", cwd, values, env);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(
    readFileSync(path.join(cwd, "args"), "utf8").split("\0").includes(capture),
  );

  for (const input of ["inputs.agent", "inputs.enforcement"]) {
    const rejected = runBashStep(
      "action.yml",
      "report",
      cwd,
      { ...values, [input]: 'x"; touch INJECTED; echo "' },
      env,
    );

    assert.equal(rejected.status, input === "inputs.enforcement" ? 2 : 0);

    if (input === "inputs.enforcement")
      assert.match(rejected.stderr, /must be/);
  }

  assert.equal(existsSync(path.join(cwd, "INJECTED")), false);
});
