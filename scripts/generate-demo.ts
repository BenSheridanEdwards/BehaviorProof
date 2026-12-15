import { marked } from "marked";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { renderInventory } from "../src/inventory.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact, CatalogueEntry } from "../src/types.js";

const OUT = path.resolve("docs/proof/demo-report");
const check = process.argv.includes("--check");
const screenshot = process.argv.includes("--screenshot");

// The demo is a real PR shape driven through the real pipeline: one added
// test, one deleted test, and three modified tests that exercise the contract
// check — one widened (an assertion added), one tidied (the kept verdict:
// only uncaptured code changed), and one narrowed (an assertion removed under the same title).
// One unchanged low-quality test stays in both refs so the inventory shows
// what a graded suite looks like.
const BASE_SPEC = `import { test, expect } from '@playwright/test';

test('submits an expired session', async ({ page }) => {
  await page.goto('/sessions');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Refused')).toBeVisible();
});

test('rejects malformed session link', async ({ page }) => {
  await page.goto('/sessions/broken');
  await expect(page.getByText('Error')).toBeVisible();
});

test('shows the session list', async ({ page }) => {
  await page.goto('/sessions');
  await expect(page.getByRole('list', { name: 'Sessions' })).toBeVisible();
});

test('hides the join button for guests', async ({ page }) => {
  await page.goto('/sessions/guest');
  await expect(page.getByRole('button', { name: 'Join' })).toBeHidden();
  await expect(page.getByText('Sign in to join')).toBeVisible();
});
test('chk_list_v2', async ({ page }) => {
  await page.locator('#sessions > li').first().click();
  await page.waitForTimeout(500);
  await expect(await page.locator('#sessions > li').count()).toBeGreaterThan(0);
});
`;

const HEAD_SPEC = `import { test, expect } from '@playwright/test';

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

test('shows the session list', async ({ page }) => {
  await page.goto('/sessions');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('list', { name: 'Sessions' })).toBeVisible();
});

test('hides the join button for guests', async ({ page }) => {
  await page.goto('/sessions/guest');
  await expect(page.getByRole('button', { name: 'Join' })).toBeHidden();
});
test('chk_list_v2', async ({ page }) => {
  await page.locator('#sessions > li').first().click();
  await page.waitForTimeout(500);
  await expect(await page.locator('#sessions > li').count()).toBeGreaterThan(0);
});
`;

const baseTests = extractTestFacts("e2e/session.spec.ts", BASE_SPEC);
const headTests = extractTestFacts("e2e/session.spec.ts", HEAD_SPEC);

const byTitle = (facts: typeof baseTests, title: string) => {
  const fact = facts.find((candidate) => candidate.title === title);

  if (!fact) throw new Error(`Demo test "${title}" was not captured.`);

  return fact;
};

const baseExpired = byTitle(baseTests, "submits an expired session");
const baseMalformed = byTitle(baseTests, "rejects malformed session link");
const baseList = byTitle(baseTests, "shows the session list");
const baseGuest = byTitle(baseTests, "hides the join button for guests");
const baseLegacy = byTitle(baseTests, "chk_list_v2");
const headExpired = byTitle(headTests, "submits an expired session");
const headReconnect = byTitle(headTests, "resumes after reconnect");
const headList = byTitle(headTests, "shows the session list");
const headGuest = byTitle(headTests, "hides the join button for guests");
const headLegacy = byTitle(headTests, "chk_list_v2");

const expiredBaseEntry: CatalogueEntry = {
  key: "expired-session",
  feature: "Joining a session",
  given: "the selected session is expired",
  when: "the user attempts to join",
  then: ["entry is refused"],
  testIds: [baseExpired.id],
};

const malformedEntry: CatalogueEntry = {
  key: "malformed-link",
  feature: "Joining a session",
  given: "a session link is malformed",
  when: "the user opens it",
  then: ["an error page is shown"],
  testIds: [baseMalformed.id],
};

const listEntry: CatalogueEntry = {
  key: "session-list",
  feature: "Finding a session",
  given: "the user is signed in",
  when: "the user opens the sessions page",
  then: ["the list of sessions is visible"],
  testIds: [baseList.id],
};

const guestEntry: CatalogueEntry = {
  key: "guest-join-hidden",
  feature: "Joining a session",
  given: "the visitor is a guest",
  when: "the visitor opens a session",
  then: ["the join button is hidden", "a sign-in prompt is visible"],
  testIds: [baseGuest.id],
};

const legacyEntry: CatalogueEntry = {
  key: "legacy-session-count",
  feature: "Finding a session",
  given: "sessions exist",
  when: "the user opens the sessions page",
  then: ["at least one session is listed"],
  testIds: [baseLegacy.id],
};

const expiredHeadEntry: CatalogueEntry = {
  ...expiredBaseEntry,
  then: ["entry is refused", "the reason is visible to the user"],
  testIds: [headExpired.id],
};

const reconnectEntry: CatalogueEntry = {
  key: "listener-reconnect",
  feature: "Session resilience",
  given: "a listener loses connectivity during a live session",
  when: "connectivity returns",
  then: ["the session resumes", "later transcript content becomes visible"],
  testIds: [headReconnect.id],
};

const capture: CaptureArtifact = {
  schemaVersion: 1,
  base: {
    ref: "origin/main",
    tests: baseTests,
    catalogue: [
      expiredBaseEntry,
      malformedEntry,
      listEntry,
      guestEntry,
      legacyEntry,
    ],
  },
  head: {
    ref: "HEAD",
    tests: headTests,
    catalogue: [
      expiredHeadEntry,
      reconnectEntry,
      { ...listEntry, testIds: [headList.id] },
      { ...guestEntry, testIds: [headGuest.id] },
      { ...legacyEntry, testIds: [headLegacy.id] },
    ],
  },
  testChanges: [
    {
      path: "e2e/session.spec.ts",
      status: "added",
      testId: headReconnect.id,
      title: headReconnect.title,
    },
    {
      path: "e2e/session.spec.ts",
      status: "modified",
      testId: headExpired.id,
      previousTestId: baseExpired.id,
      title: headExpired.title,
      previousTitle: baseExpired.title,
    },
    {
      path: "e2e/session.spec.ts",
      status: "modified",
      testId: headList.id,
      previousTestId: baseList.id,
      title: headList.title,
      previousTitle: baseList.title,
    },
    {
      path: "e2e/session.spec.ts",
      status: "modified",
      testId: headGuest.id,
      previousTestId: baseGuest.id,
      title: headGuest.title,
      previousTitle: baseGuest.title,
    },
    {
      path: "e2e/session.spec.ts",
      status: "deleted",
      testId: baseMalformed.id,
      title: baseMalformed.title,
    },
  ],
  prBody: "## Behaviour changes\n\nNone",
  diffs: [],
};

const report = createBehaviourReport(capture, reviewDeterministically(capture));
const json = `${JSON.stringify(report, null, 2)}\n`;

const markdown = renderReport(report, {
  headSha: "0123456789012345678901234567890123456789",
  digest: createHash("sha256").update(json).digest("hex").slice(0, 12),
});

const inventory = renderInventory(capture.head);

const headline = markdown.split("\n").find((line) => line.startsWith("**"));

if (!headline) throw new Error("Demo record has no headline.");

const summaryHtml = marked.parseInline(headline, { async: false });

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>BehaviorProof report</title><style>
:root{font-family:Inter,ui-sans-serif,system-ui,-apple-system,sans-serif;color:#171522;background:#f4f1eb}
*{box-sizing:border-box}body{margin:0;padding:44px}.shell{max-width:980px;margin:auto;background:#fff;border:1px solid #d9d4ca;border-radius:20px;overflow:hidden;box-shadow:0 24px 70px #2b253218}
header{padding:28px 36px 22px;border-bottom:1px solid #e6e1d8;display:flex;justify-content:space-between;gap:30px;background:#fcfbf8}.eyebrow{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#6f6879;font-weight:750}.title{font-size:30px;line-height:1.05;margin:7px 0 8px;letter-spacing:-.035em}.status{align-self:flex-start;border:1px solid #8b7fd0;color:#5135b2;background:#f1eefc;padding:8px 12px;border-radius:999px;font-size:12px;font-weight:750;text-transform:uppercase;letter-spacing:.05em}.meta{color:#6f6879;font-size:13px}
main{padding:24px 36px 30px}.advisory{padding:12px 15px;background:#f1eefc;border:1px solid #d9d1f5;border-radius:10px;font-size:13.5px;line-height:1.4;margin-bottom:20px}
section{margin-bottom:22px}h2{font-size:15px;margin:0 0 10px;display:flex;align-items:center;gap:8px}.count{font-size:12px;color:#6f6879;font-weight:600}
.entry{border:1px solid #e4dfd6;border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.5;margin-bottom:10px;background:#fdfcfa}
.entry .statement b{color:#5135b2}.prov{display:block;margin-top:6px;font:11.5px ui-monospace,SFMono-Regular,monospace;color:#6f6879}
.was-now{margin:8px 0 0;padding:0;list-style:none}.was-now li{padding:5px 0;border-top:1px dashed #ece7de;font-size:13.5px}.was-now li:first-child{border-top:0}
.label{display:inline-block;width:86px;font-weight:750;font-size:12px;color:#6f6879;text-transform:uppercase;letter-spacing:.04em}.drift{color:#9d2828;font-weight:750}
.diff{margin:0;padding:0;list-style:none;font:12.5px ui-monospace,SFMono-Regular,monospace}.diff li{padding:1px 0;border:0}.diff .minus{color:#9d2828}.diff .plus{color:#2f7a48}
.verdict{font-weight:750}.verdict.bad{color:#9d2828}.verdict.ok{color:#2f7a48}.verdict.warn{color:#9a6b00}
.lost{border-left:3px solid #c24747;background:#fdf4f2}.new{border-left:3px solid #3f9d61;background:#f4faf5}.changedcard{border-left:3px solid #d4a017;background:#fdfaf0}
.src{margin:8px 0 4px}.src summary{font-size:12px;color:#6f6879;cursor:pointer}.src pre{margin:6px 0 0;padding:10px 12px;background:#f6f4ef;border:1px solid #e4dfd6;border-radius:8px;font:12px ui-monospace,SFMono-Regular,monospace;line-height:1.45;overflow:auto}
.foot{margin:16px 0 0;color:#81798a;font-size:12px;border-top:1px solid #ece8e0;padding-top:14px}
</style></head><body><div class="shell"><header><div><div class="eyebrow">Behaviour record</div><h1 class="title">BehaviorProof</h1><div class="meta">What this PR pins, changes, and unpins — proven by its E2E tests</div></div><div class="status">Advisory</div></header><main>
<div class="advisory">${summaryHtml}</div>
<section><h2>✅ New behaviours proven by E2E <span class="count">1</span></h2>
<div class="entry new"><span class="statement"><b>Given</b> a listener loses connectivity during a live session, <b>when</b> connectivity returns, <b>then</b> the session resumes and later transcript content becomes visible.</span>
<span class="prov">e2e/session.spec.ts:10 — "resumes after reconnect"</span></div></section>
<section><h2>⚠️ Behaviour intent changes <span class="count">3</span></h2>
<div class="entry changedcard"><span class="statement"><strong>"submits an expired session"</strong> · <span class="verdict warn">widened</span> · <span class="drift">undeclared</span></span>
<ul class="was-now"><li><span class="label">Was</span> Given the selected session is expired, when the user attempts to join, then entry is refused.</li>
<li><span class="label">Now</span> Given the selected session is expired, when the user attempts to join, then entry is refused <b>and the reason is visible to the user</b>.</li>
<li><ul class="diff"><li class="plus">+ now proves: the "This session has expired" text is visible</li></ul></li>
<li>The test now proves more under the same title.</li></ul>
<span class="prov">e2e/session.spec.ts:3</span></div>
<div class="entry changedcard"><span class="statement"><strong>"shows the session list"</strong> · <span class="verdict ok">tidied</span></span>
<ul class="was-now"><li>Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible. <i>(wording unchanged)</i></li>
<li>Only code the capture does not read changed; preservation is not proven.</li></ul>
<span class="prov">e2e/session.spec.ts:16</span></div>
<div class="entry changedcard"><span class="statement"><strong>"hides the join button for guests"</strong> · <span class="verdict bad">narrowed</span> · <span class="drift">undeclared</span></span>
<ul class="was-now"><li><span class="label">Was</span> Given the visitor is a guest, when the visitor opens a session, then the join button is hidden and a sign-in prompt is visible.</li>
<li><span class="label">Now</span> Given the user starts at "/sessions/guest", when hides the join button for guests, then the "Join" button is hidden.</li>
<li><ul class="diff"><li class="minus">− no longer proves: the "Sign in to join" text is visible</li></ul></li>
<li>The test proves less under the same title, and the pull request does not say so.</li></ul>
<details class="src" open><summary>Show test diff</summary><pre> test('hides the join button for guests', async ({ page }) => {
   await page.goto('/sessions/guest');
   await expect(page.getByRole('button', { name: 'Join' })).toBeHidden();
<span class="minus">-  await expect(page.getByText('Sign in to join')).toBeVisible();</span>
 });</pre></details>
<span class="prov">e2e/session.spec.ts:22</span></div></section>
<section><h2>❌ Behaviours no longer pinned <span class="count">1</span></h2>
<div class="entry lost"><span class="statement">The suite no longer proves: <b>given</b> a session link is malformed, <b>when</b> the user opens it, <b>then</b> an error page is shown.</span>
<span class="prov">deleted "rejects malformed session link" · no replacement test found</span></div></section>
<p class="foot"><i>Undeclared: the PR description does not mention the change. If intended, declare it under “Behaviour changes”; if not, the test has drifted.</i><br>Evidence and next steps are folded below the record. Full evidence: report.json and inventory.md.</p>
</main></div></body></html>`;

const files = new Map([
  ["report.md", markdown],
  ["report.json", json],
  ["report.html", html],
  ["inventory.md", inventory],
]);

mkdirSync(OUT, { recursive: true });

if (check) {
  const stale = [...files].filter(
    ([name, value]) =>
      !existsSync(path.join(OUT, name)) ||
      readFileSync(path.join(OUT, name), "utf8") !== value,
  );

  if (stale.length) {
    throw new Error(
      `Demo proof is stale: ${stale.map(([name]) => name).join(", ")}`,
    );
  }

  process.stdout.write("BehaviorProof demo proof is current.\n");
} else {
  for (const [name, value] of files) writeFileSync(path.join(OUT, name), value);
  process.stdout.write(`BehaviorProof demo written to ${OUT}.\n`);
}

if (screenshot) {
  // Override with BEHAVIORPROOF_CHROME on Linux/CI (for example a
  // Playwright-installed Chromium); the default is the macOS Chrome binary.
  const chrome =
    process.env.BEHAVIORPROOF_CHROME ??
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

  const result = spawnSync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      "--window-size=1280,1620",
      `--screenshot=${path.join(OUT, "behaviorproof-report.png")}`,
      `file://${path.join(OUT, "report.html")}`,
    ],
    { encoding: "utf8" },
  );

  if (result.status !== 0)
    throw new Error(result.stderr || "Chrome screenshot failed.");
  process.stdout.write("BehaviorProof report screenshot captured.\n");
}
