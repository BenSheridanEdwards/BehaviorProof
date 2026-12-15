import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, type TestContext } from "vitest";

import { captureSuite } from "../src/capture.js";
import { compareSuite, renderComparison } from "../src/compare.js";
import { extractTestFacts } from "../src/extract.js";
import type { SpecComparison } from "../src/types.js";
import { tempDir } from "./temp-dir.js";

const SPEC_PATH = ".behaviorproof/specs/live-sessions.md";

const SUITE = `import { expect, test } from "@playwright/test";

test("shows the session list", async ({ page }) => {
  await page.goto("/sessions");
  await expect(page.getByRole("list", { name: "Sessions" })).toBeVisible();
});

test("shows an error page for a broken link", async ({ page }) => {
  await page.goto("/sessions/broken");
  await expect(page.getByRole("heading", { name: "Error" })).toBeVisible();
});

test("shows the session heading", async ({ page }) => {
  await page.goto("/sessions/live");
  await expect(
    page.getByRole("heading", { name: "Product review" }),
  ).toBeVisible();
});
`;

// One stated behaviour matching its accepted proof, one whose wording drifted,
// one nothing proves, and one unreadable bullet; plus one proven behaviour the
// spec never asked for. Every section of the document has something in it.
const SPEC = `# Live Sessions

## Behaviours

- \`session-list\`: Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible.
- \`broken-link\`: Given a session link is broken, when the user opens it, then an apology is shown.
- \`mute-toggle\`: Given the user is in a live session, when the user mutes the session, then the control offers to unmute.
- the product should feel fast.
`;

function cli(args: string[]): SpawnSyncReturns<string> {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", ...args],
    { cwd: path.resolve("."), encoding: "utf8" },
  );
}

// A repository with a suite, an accepted catalogue, and optionally a spec.
function repository(t: TestContext, options: { spec?: string }) {
  const repo = tempDir(t, "behaviorproof-compare-");

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8" });

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  mkdirSync(path.join(repo, "e2e"));
  mkdirSync(path.join(repo, ".behaviorproof/specs"), { recursive: true });
  writeFileSync(path.join(repo, "e2e/sessions.spec.ts"), SUITE);
  const facts = extractTestFacts("e2e/sessions.spec.ts", SUITE);
  writeFileSync(
    path.join(repo, ".behaviorproof/catalogue.json"),
    `${JSON.stringify(
      [
        {
          key: "session-list",
          feature: "Finding a session",
          given: "the user is signed in",
          when: "the user opens the sessions page",
          then: ["the list of sessions is visible"],
          testIds: [facts[0]!.id],
        },
        {
          key: "broken-link",
          feature: "Joining a session",
          given: "a session link is broken",
          when: "the user opens it",
          then: ["an error page is shown"],
          testIds: [facts[1]!.id],
        },
        {
          key: "session-heading",
          feature: "Finding a session",
          given: "the user opens the live session view",
          when: "the page loads",
          then: ["the session heading is visible"],
          testIds: [facts[2]!.id],
        },
      ],
      null,
      2,
    )}\n`,
  );
  git("add", "-A");
  git("commit", "-q", "-m", "suite and catalogue");
  const baseSha = git("rev-parse", "HEAD").trim();

  if (options.spec) {
    writeFileSync(path.join(repo, SPEC_PATH), options.spec);
    git("add", "-A");
    git("commit", "-q", "-m", "state the intent");
  }

  return { repo, baseSha, headSha: git("rev-parse", "HEAD").trim() };
}

test("compare writes the proven, unproven, and unstated lists from one ref", (t) => {
  const { repo, headSha } = repository(t, { spec: SPEC });
  const out = path.join(repo, "compare.md");

  const result = cli([
    "compare",
    "--cwd",
    repo,
    "--ref",
    headSha,
    "--out",
    out,
  ]);

  // Advisory everywhere: one behaviour is stated and unproven, and the
  // command still succeeds.
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /2\/3 stated behaviours proven/);
  assert.match(result.stdout, /67% spec coverage/);
  assert.match(result.stdout, /1 proven but not stated/);

  const document = readFileSync(out, "utf8");
  assert.match(document, /\*\*3 stated behaviours\*\* · 2 proven · 67%/);
  assert.match(document, /## Stated but not proven — 1/);
  assert.match(document, /## Proven but not stated — 1/);
  assert.match(document, /## Proven — 2/);
  assert.match(document, /## Wording has drifted — 1/);
  assert.match(document, /## Unread entries — 1/);
  // Each entry says which key it is and where to look.
  assert.match(document, /`mute-toggle` · `\.behaviorproof\/specs/);
  assert.match(document, /`session-heading` · no spec entry states it/);
  assert.match(
    document,
    /`e2e\/sessions\.spec\.ts:13` — "shows the session heading"/,
  );
  assert.match(document, /\*\*Stated:\*\* .*an apology is shown/);
  assert.match(document, /\*\*Proven:\*\* .*an error page is shown/);
});

test("compare and the record never disagree about the same ref", (t) => {
  const { repo, baseSha, headSha } = repository(t, { spec: SPEC });
  const prBodyFile = path.join(repo, "pr-body.md");
  writeFileSync(prBodyFile, "## Behaviour changes\n\nNone\n");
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
    prBodyFile,
    "--out",
    captureFile,
  ]);

  assert.equal(captured.status, 0, captured.stderr);

  const reported = cli([
    "report",
    "--capture",
    captureFile,
    "--out",
    path.join(repo, "report"),
    "--agent",
    "none",
  ]);

  assert.equal(reported.status, 0, reported.stderr);

  // SAFETY: The successful report command writes BehaviourReport, including its spec.
  const record = JSON.parse(
    readFileSync(path.join(repo, "report", "report.json"), "utf8"),
  ) as { spec?: SpecComparison };

  // The record reaches the comparison through a model-free assessment of a
  // diff; compare reaches it from the committed catalogue at one ref. Both
  // call compareSpec and both read proofVerifies, so the answers are equal.
  const terminal = compareSuite(captureSuite({ cwd: repo, ref: headSha }));
  assert.deepEqual(terminal.spec, record.spec);
});

test("compare answers a repository that states nothing", (t) => {
  const { repo, headSha } = repository(t, {});
  const out = path.join(repo, "compare.md");

  const result = cli([
    "compare",
    "--cwd",
    repo,
    "--ref",
    headSha,
    "--out",
    out,
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stdout,
    `BehaviorProof compare: no stated behaviours at ${headSha}, so no spec coverage → ${out}\n`,
  );
  assert.doesNotMatch(result.stdout, /%/);
  const document = readFileSync(out, "utf8");
  assert.match(document, /\*\*0 stated behaviours\*\*/);
  // Silence would look like a broken command, so the document says where a
  // spec would go. No proven behaviour becomes "not stated" on the strength
  // of a spec nobody wrote.
  assert.match(document, /states no behaviours/);
  assert.match(document, /\.behaviorproof\/specs\//);
  assert.doesNotMatch(document, /## Proven but not stated/);
});

test("compare names unconfigured Playwright imports before the absent spec note", () => {
  const markdown = renderComparison(
    compareSuite({
      ref: "HEAD",
      tests: [],
      unconfiguredImports: [{ library: "playwright", files: 2 }],
    }),
  );

  assert.ok(
    markdown.includes(
      "This comparison is advisory everywhere: it never changes a commit status.\n\n" +
        "2 test files import `playwright`, which `playwrightImports` does not list, so capture read no tests from them. Add `playwright` to `playwrightImports` in `.behaviorproof/config.json` to read them.\n\n" +
        "_This repository states no behaviours.",
    ),
    markdown,
  );
  assert.match(markdown, /\*\*0 stated behaviours\*\* · 0 proven/);
  assert.doesNotMatch(markdown, /%/);
});

test("compare keeps its empty document when no Playwright import is unconfigured", () => {
  assert.equal(
    renderComparison(compareSuite({ ref: "HEAD", tests: [] })),
    "# Spec comparison — `HEAD`\n\n" +
      "**0 stated behaviours** · 0 proven\n\n" +
      "Stated intent measured against the behaviour the suite proves. This comparison is advisory everywhere: it never changes a commit status.\n\n" +
      "_This repository states no behaviours. Add a Markdown file under `.behaviorproof/specs/` with a `## Behaviours` heading to say what the product is meant to do._\n\n" +
      "---\n" +
      "_Spec coverage is proven entries over stated entries. It is a fourth number, never blended into test readability, behaviour orientation, or mapping completeness._\n",
  );
});

test("compare shows zero coverage when a stated behaviour has no proof", (t) => {
  const { repo, headSha } = repository(t, {
    spec: "# Intent\n\n## Behaviours\n\n- `missing`: Given a user, when they act, then a result appears.\n",
  });

  const out = path.join(repo, "compare.md");

  const result = cli([
    "compare",
    "--cwd",
    repo,
    "--ref",
    headSha,
    "--out",
    out,
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /(?<!\d)0% spec coverage/);
  assert.match(readFileSync(out, "utf8"), /(?<!\d)0% spec coverage/);
});
