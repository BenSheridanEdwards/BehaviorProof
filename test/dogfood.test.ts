import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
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

import { extractTestFacts } from "../src/extract.js";
import { headingDisagreements } from "./heading-property.js";

const BASE_SPEC = `import { test, expect } from '@playwright/test';
import { SessionPage } from './helpers/session-page';

test('submits an expired session', async ({ page }) => {
  await page.goto('/sessions');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Refused')).toBeVisible();
});

test('rejects malformed session link', async ({ page }) => {
  await page.goto('/sessions/broken');
  await expect(page.getByText('Error')).toBeVisible();
});
`;

const HEAD_SPEC = `import { test, expect } from '@playwright/test';
import { SessionPage } from './helpers/session-page';

test('submits an expired session', async ({ page }) => {
  await page.goto('/sessions');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Refused')).toBeVisible();
  await expect(page.getByText('This session has expired')).toBeVisible();
});

test('resumes after reconnect', async ({ page }) => {
  await page.goto('/sessions/live');
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(page.getByText('Transcript')).toBeVisible();
});

for (const flavour of ['audio', 'video']) {
  test(\`joins a \${flavour} session\`, async ({ page }) => {
    await page.goto('/sessions');
    await expect(page.getByText('Joined')).toBeVisible();
  });
}
`;

const BASE_HELPER = `import { expect } from '@playwright/test';
export class SessionPage { url = '/sessions'; }
`;

const HEAD_HELPER = `import { expect } from '@playwright/test';
export class SessionPage { url = '/sessions'; timeout = 5_000; }
`;

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  }).trim();
}

function cli(args: string[]): SpawnSyncReturns<string> {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", ...args],
    { cwd: path.resolve("."), encoding: "utf8" },
  );
}

test("dogfood: a realistic PR produces the three-section English record end to end", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-dogfood-"));

  try {
    git(repo, ["init", "-q"]);
    mkdirSync(path.join(repo, "e2e/helpers"), { recursive: true });
    mkdirSync(path.join(repo, ".behaviorproof"), { recursive: true });
    writeFileSync(path.join(repo, "e2e/session.spec.ts"), BASE_SPEC);
    writeFileSync(path.join(repo, "e2e/helpers/session-page.ts"), BASE_HELPER);
    const baseFacts = extractTestFacts("e2e/session.spec.ts", BASE_SPEC);
    writeFileSync(
      path.join(repo, ".behaviorproof/catalogue.json"),
      `${JSON.stringify(
        [
          {
            key: "expired-session",
            feature: "Joining a session",
            given: "the selected session is expired",
            when: "the user attempts to join",
            then: ["entry is refused"],
            testIds: [baseFacts[0]!.id],
          },
          {
            key: "malformed-link",
            feature: "Joining a session",
            given: "a session link is malformed",
            when: "the user opens it",
            then: ["an error page is shown"],
            testIds: [baseFacts[1]!.id],
          },
        ],
        null,
        2,
      )}\n`,
    );
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-q", "-m", "base"]);
    const baseSha = git(repo, ["rev-parse", "HEAD"]);

    writeFileSync(path.join(repo, "e2e/session.spec.ts"), HEAD_SPEC);
    writeFileSync(path.join(repo, "e2e/helpers/session-page.ts"), HEAD_HELPER);
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-q", "-m", "head"]);
    const headSha = git(repo, ["rev-parse", "HEAD"]);

    const prBodyFile = path.join(repo, "pr-body.md");
    writeFileSync(prBodyFile, "## Behaviour changes\n\nNone\n");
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

    const outDir = path.join(repo, "report");

    const reportRun = cli([
      "report",
      "--capture",
      captureFile,
      "--out",
      outDir,
      "--agent",
      "none",
    ]);

    assert.equal(reportRun.status, 0, reportRun.stderr);

    const markdown = readFileSync(path.join(outDir, "report.md"), "utf8");
    // Every added test is headed by its own code-proven proof.
    assert.deepEqual(
      headingDisagreements(
        JSON.parse(readFileSync(path.join(outDir, "report.json"), "utf8")),
        markdown,
      ),
      [],
    );
    assert.match(markdown, /### ✅ New behaviours proven by E2E — 3/);
    assert.match(markdown, /"joins a audio session"/);
    assert.match(markdown, /"joins a video session"/);
    assert.match(markdown, /the "Transcript" text is visible/);
    assert.match(markdown, /### ⚠️ Behaviour intent changes — 1/);
    assert.match(
      markdown,
      /\*\*Was:\*\* Given the selected session is expired.*then entry is refused\./,
    );
    assert.match(markdown, /\*\*Now:\*\*.*This session has expired/);
    assert.match(markdown, /· \*\*undeclared\*\*/);
    assert.match(markdown, /### ❌ Behaviours no longer pinned — 1/);
    assert.match(markdown, /an error page is shown/);
    assert.match(markdown, /Test helpers changed — 1/);
    assert.match(markdown, /session-page\.ts/);
    assert.doesNotMatch(markdown, /could not be read statically/);

    const acceptRun = cli(["accept", "--report", outDir, "--cwd", repo]);
    assert.equal(acceptRun.status, 0, acceptRun.stderr);

    // SAFETY: The successful accept command writes catalogue entries with string keys.
    const accepted = JSON.parse(
      readFileSync(path.join(repo, ".behaviorproof/catalogue.json"), "utf8"),
    ) as { key: string }[];

    assert.ok(accepted.length >= 1);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// --- The core grid, end to end ---
// One realistic pull request against a small app with a committed reach map:
// code moves under one behaviour whose test does not (No/Yes), code and test
// move together under another (Yes/Yes), one test is renamed, one is tidied,
// and one changed file reaches no known behaviour.
const GRID_BASE_SPEC = `import { test, expect } from '@playwright/test';

test('shows the session list', async ({ page }) => {
  await page.goto('/sessions');
  await expect(page.getByRole('list', { name: 'Sessions' })).toBeVisible();
});

test('refuses to join an expired session', async ({ page }) => {
  await page.goto('/sessions');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Refused')).toBeVisible();
});

test('shows the heading', async ({ page }) => {
  await page.goto('/sessions/live');
  await expect(page.getByRole('heading', { name: 'Product review' })).toBeVisible();
});

test('shows an error page for a malformed session link', async ({ page }) => {
  await page.goto('/sessions/broken');
  await expect(page.getByText('Error')).toBeVisible();
});
`;

const GRID_HEAD_SPEC = `import { test, expect } from '@playwright/test';

test('shows the session list', async ({ page }) => {
  await page.goto('/sessions');
  await expect(page.getByRole('list', { name: 'Sessions' })).toBeVisible();
});

test('refuses to join an expired session', async ({ page }) => {
  await page.goto('/sessions');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Refused')).toBeVisible();
  await expect(page.getByText('This session has expired')).toBeVisible();
});

test('shows the live session heading', async ({ page }) => {
  await page.goto('/sessions/live');
  await expect(page.getByRole('heading', { name: 'Product review' })).toBeVisible();
});

test('shows an error page for a malformed session link', async ({ page }) => {
  await page.goto('/sessions/broken');
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Error')).toBeVisible();
});
`;

const GRID_REACH = {
  "app/list.mjs": ["session-list"],
  "app/expired.mjs": ["expired-session"],
  "app/live.mjs": ["live-heading"],
  "app/error.mjs": ["malformed-link"],
};

const GRID_BODY = `## Behaviour changes

- Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible.
`;

function gridRepo(repo: string) {
  git(repo, ["init", "-q"]);
  mkdirSync(path.join(repo, "e2e"), { recursive: true });
  mkdirSync(path.join(repo, "app"), { recursive: true });
  mkdirSync(path.join(repo, ".behaviorproof"), { recursive: true });
  writeFileSync(path.join(repo, "e2e/sessions.spec.ts"), GRID_BASE_SPEC);

  for (const file of ["list", "expired", "live", "error", "analytics"])
    writeFileSync(
      path.join(repo, `app/${file}.mjs`),
      `export const ${file} = 1;\n`,
    );
  writeFileSync(
    path.join(repo, ".behaviorproof/config.json"),
    `${JSON.stringify(
      {
        playwrightImports: ["@playwright/test"],
        ignore: [],
        reach: GRID_REACH,
      },
      null,
      2,
    )}\n`,
  );
  const facts = extractTestFacts("e2e/sessions.spec.ts", GRID_BASE_SPEC);

  const entry = (
    key: string,
    index: number,
    given: string,
    when: string,
    then: string[],
  ) => ({
    key,
    feature: "Live Sessions",
    given,
    when,
    then,
    testIds: [facts[index]!.id],
  });

  writeFileSync(
    path.join(repo, ".behaviorproof/catalogue.json"),
    `${JSON.stringify(
      [
        entry(
          "session-list",
          0,
          "the user is signed in",
          "the user opens the sessions page",
          ["the list of sessions is visible"],
        ),
        entry(
          "expired-session",
          1,
          "the selected session is expired",
          "the user attempts to join",
          ["entry is refused"],
        ),
        entry(
          "live-heading",
          2,
          "the user opens the live session view",
          "the page loads",
          ["the session heading is visible"],
        ),
        entry(
          "malformed-link",
          3,
          "a session link is malformed",
          "the user opens it",
          ["an error page is shown"],
        ),
      ],
      null,
      2,
    )}\n`,
  );
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const baseSha = git(repo, ["rev-parse", "HEAD"]);

  writeFileSync(path.join(repo, "e2e/sessions.spec.ts"), GRID_HEAD_SPEC);

  for (const file of ["list", "expired", "analytics"])
    writeFileSync(
      path.join(repo, `app/${file}.mjs`),
      `export const ${file} = 2;\n`,
    );
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "head"]);

  return { baseSha, headSha: git(repo, ["rev-parse", "HEAD"]) };
}

test("dogfood: one realistic PR exercises every row of the core grid and opens with the summary line", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-grid-"));

  try {
    const { baseSha, headSha } = gridRepo(repo);
    const prBodyFile = path.join(repo, "pr-body.md");
    writeFileSync(prBodyFile, GRID_BODY);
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

    const records: Record<string, { markdown: string; report: unknown }> = {};

    for (const enforcement of ["advisory", "blocking"]) {
      const outDir = path.join(repo, `report-${enforcement}`);

      const reportRun = cli([
        "report",
        "--capture",
        captureFile,
        "--out",
        outDir,
        "--agent",
        "none",
        "--enforcement",
        enforcement,
      ]);

      assert.ok(
        reportRun.status === 0 || reportRun.status === 1,
        reportRun.stderr,
      );
      records[enforcement] = {
        markdown: readFileSync(path.join(outDir, "report.md"), "utf8"),
        report: JSON.parse(
          readFileSync(path.join(outDir, "report.json"), "utf8"),
        ),
      };
      // Every added test is headed by its own code-proven proof.
      // SAFETY: This loop just read the report command's serialised BehaviourReport.
      assert.deepEqual(
        headingDisagreements(
          records[enforcement]!.report as Parameters<
            typeof headingDisagreements
          >[0],
          records[enforcement]!.markdown,
        ),
        [],
      );
    }

    const advisory = records.advisory!.markdown;
    const blocking = records.blocking!.markdown;

    // SAFETY: records.advisory holds the report command's serialised BehaviourReport.
    const report = records.advisory!.report as {
      reviewRequired: boolean;
      hardFailure: boolean;
    };

    // Detailed counts stay identical; the headline carries each mode.
    const SPAN =
      "**1 behaviour changed · 1 under changed code · 2 need a look · 1 renamed · 1 tidied · 1 changed file with no known behaviour**";

    assert.match(
      advisory,
      new RegExp(`^- \\*\\*Change counts:\\*\\* ${escape(SPAN)}$`, "m"),
    );
    assert.match(
      blocking,
      new RegExp(`^- \\*\\*Change counts:\\*\\* ${escape(SPAN)}$`, "m"),
    );
    assert.match(advisory, /^\*\*Behaviour changed: .*\*\* · advisory$/m);
    assert.match(
      blocking,
      /^\*\*Behaviour changed: .*\*\* · blocking: waiting for approval$/m,
    );

    // No/Yes: the product moved under the session list and its test did not.
    assert.ok(
      advisory.includes(
        "### 🛠️ Code changed under these behaviours — 1\n\n" +
          "- **Given** the user is signed in, **when** the user opens the sessions page, **then** the list of sessions is visible.\n" +
          "  The product moved and the test did not: `app/list.mjs`\n",
      ),
      advisory,
    );
    // Unmapped code is the section's last line.
    assert.match(
      advisory,
      /`session-list`<\/sub>\n- BehaviorProof can't yet link app code.*\n {2}- `app\/analytics\.mjs`\n/,
    );
    // Yes/Yes: the meaning change carries the also-changed line.
    assert.match(
      advisory,
      /\*\*"refuses to join an expired session"\*\* · widened · declared[\s\S]*? {2}- Code under this behaviour also changed: `app\/expired\.mjs`/,
    );
    // Quiet labels: renamed and tidied, with no undeclared badge.
    assert.match(
      advisory,
      /\*\*"shows the live session heading"\*\* · renamed · <sub>/,
    );
    assert.match(
      advisory,
      /\*\*"shows an error page for a malformed session link"\*\* · tidied · <sub>/,
    );
    assert.doesNotMatch(advisory, /\*\*undeclared\*\*/);
    // A behaviour whose code did not move is not listed (No/No).
    assert.doesNotMatch(
      advisory,
      /the session heading is visible\.\n {2}The product moved/,
    );

    // The grid changes no status: review is still needed for the test
    // changes, nothing is a hard failure, and blocking asks for sign-off.
    assert.equal(report.reviewRequired, true);
    assert.equal(report.hardFailure, false);
    assert.match(
      blocking,
      /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: waiting for approval$/m,
    );
    assert.match(blocking, /^- \[ \] \*\*Approve catalogue changes\*\*$/m);
    assert.doesNotMatch(advisory, /Approve catalogue changes/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

for (const change of ["reordered steps", "removed repeat"]) {
  test(`dogfood: ${change} is undeclared, shows Was and Now, and cannot be approved`, () => {
    const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-step-order-"));

    try {
      git(repo, ["init", "-q"]);
      mkdirSync(path.join(repo, "e2e"));
      mkdirSync(path.join(repo, ".behaviorproof"));
      const card = "  await page.getByLabel('Card').fill('4242');\n";

      const pay =
        "  await page.getByRole('button', { name: 'Pay' }).click();\n";

      const spec = `import { test, expect } from '@playwright/test';

test('pays by card', async ({ page }) => {
  await page.goto('/checkout');
${card}${pay}${change === "removed repeat" ? pay : ""}  await expect(page.getByText('Paid')).toBeVisible();
});
`;

      writeFileSync(path.join(repo, "e2e/payment.spec.ts"), spec);
      const [fact] = extractTestFacts("e2e/payment.spec.ts", spec);
      writeFileSync(
        path.join(repo, ".behaviorproof/catalogue.json"),
        JSON.stringify([
          {
            key: "card-payment",
            feature: "Checkout",
            given: "the user is at checkout",
            when: "the user fills the card and then pays",
            then: ["payment is confirmed"],
            testIds: [fact!.id],
          },
        ]),
      );
      git(repo, ["add", "-A"]);
      git(repo, ["commit", "-q", "-m", "base"]);
      const base = git(repo, ["rev-parse", "HEAD"]);
      writeFileSync(
        path.join(repo, "e2e/payment.spec.ts"),
        change === "removed repeat"
          ? spec.replace(pay + pay, pay)
          : spec.replace(card + pay, pay + card),
      );
      git(repo, ["add", "-A"]);
      git(repo, ["commit", "-q", "-m", "head"]);
      const head = git(repo, ["rev-parse", "HEAD"]);
      const body = path.join(repo, "pr-body.md");
      writeFileSync(body, "## Behaviour changes\n\nNone\n");
      const capture = path.join(repo, "capture.json");

      const captured = cli([
        "capture",
        "--cwd",
        repo,
        "--base",
        base,
        "--head",
        head,
        "--pr-body-file",
        body,
        "--out",
        capture,
      ]);

      assert.equal(captured.status, 0, captured.stderr);
      const out = path.join(repo, "report");

      const reported = cli([
        "report",
        "--capture",
        capture,
        "--out",
        out,
        "--agent",
        "none",
        "--enforcement",
        "blocking",
      ]);

      const markdown = readFileSync(path.join(out, "report.md"), "utf8");

      // SAFETY: This report covers modified journeys, whose change records have contracts.
      const report = JSON.parse(
        readFileSync(path.join(out, "report.json"), "utf8"),
      ) as {
        hardFailure: boolean;
        hardFailureReasons: string[];
        changeRecords: { contract: { verdict: string; summary: string } }[];
      };

      assert.equal(
        report.changeRecords[0]?.contract.verdict,
        "journey-changed",
      );
      assert.match(
        report.changeRecords[0]!.contract.summary,
        change === "removed repeat"
          ? /clicks the "Pay" button: written 2 times, now 1/
          : /same steps written in a different order/,
      );
      assert.equal(reported.status, 1, reported.stderr);
      assert.equal(report.hardFailure, true);
      assert.ok(
        report.hardFailureReasons.some((reason) =>
          reason.includes(
            "has no explicit matching intent in the PR description",
          ),
        ),
      );
      assert.match(markdown, /1 behaviour changed \(1 undeclared\)/);
      assert.match(markdown, /journey changed · \*\*undeclared\*\*/);
      assert.match(markdown, /\*\*Was:\*\*.*fills the card and then pays/);
      assert.match(markdown, /\*\*Now:\*\*.*the "Paid" text is visible/);

      if (change === "removed repeat") {
        assert.match(
          markdown,
          /~ written 2 times, now 1: clicks the "Pay" button/,
        );
        assert.match(
          markdown,
          /^ {2}- The written step counts changed; the asserted outcomes did not\.$/m,
        );
        assert.doesNotMatch(
          markdown,
          /no longer does|now does|same steps are written in a different order/,
        );
      } else {
        assert.match(
          markdown,
          /The same steps are written in a different order; the asserted outcomes did not change\./,
        );
      }

      assert.match(markdown, /blocking: cannot be approved until repaired/);
      assert.doesNotMatch(markdown, /tidied|Approve catalogue changes/);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
}

test("a repeated opening URL keeps main's derived Given and catalogue ID", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-repeat-given-"));

  try {
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["commit", "--allow-empty", "-qm", "base"]);
    mkdirSync(path.join(repo, "e2e"));
    writeFileSync(
      path.join(repo, "e2e/settings.spec.ts"),
      `import { test, expect } from '@playwright/test';
 test('a saved name survives a reload', async ({ page }) => {
   await page.goto('/settings');
   await page.getByLabel('Name').fill('Ada');
   await page.getByRole('button', { name: 'Save' }).click();
   await page.goto('/settings');
   await expect(page.getByLabel('Name')).toHaveValue('Ada');
 });`,
    );
    git(repo, ["checkout", "-qb", "feature"]);
    git(repo, ["add", "."]);
    git(repo, ["commit", "-qm", "head"]);
    const capture = path.join(repo, "capture.json");
    assert.equal(
      cli([
        "capture",
        "--cwd",
        repo,
        "--base",
        "main",
        "--head",
        "HEAD",
        "--out",
        capture,
      ]).status,
      0,
    );
    const out = path.join(repo, "report");

    const reported = cli([
      "report",
      "--capture",
      capture,
      "--out",
      out,
      "--agent",
      "none",
    ]);

    assert.equal(reported.status, 0, reported.stderr);

    const catalogue = JSON.parse(
      readFileSync(path.join(out, "catalogue.json"), "utf8"),
    );

    assert.equal(catalogue[0].given, 'the user starts at "/settings"');
    // Main CLI at c59cd33, with this exact spec path and title.
    assert.equal(catalogue[0].key, "bp-0b6fae9a");
    // Short enough that a secret scanner never reads it as an API key.
    assert.match(catalogue[0].key, /^bp-[0-9a-f]{8}$/);
    const record = readFileSync(path.join(out, "report.md"), "utf8");
    assert.match(record, /\*\*Given\*\* the user starts at "\/settings",/);
    // The caution names the missing catalogue once; the ID stays in report.json.
    assert.match(
      record,
      /The behaviour catalogue is missing or empty: 1 tested behaviour/,
    );

    const report = JSON.parse(
      readFileSync(path.join(out, "report.json"), "utf8"),
    );

    assert.equal(report.behaviours[0].id, "BP-0D571758");
    assert.doesNotMatch(record, /starts at "\/settings" \(2 times\)/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
