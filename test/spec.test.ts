import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import {
  existsSync,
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
import {
  compareSpec,
  parseSpecDocument,
  type ProvenBehaviour,
} from "../src/spec.js";
import type { CaptureArtifact } from "../src/types.js";

const SPEC_PATH = ".behaviorproof/specs/live-sessions.md";

test("reads every keyed Given/When/Then entry under the Behaviours heading", () => {
  const document = parseSpecDocument(
    SPEC_PATH,
    `# Live Sessions

Narrative prose states nothing on its own.

## Behaviours

- \`session-list\`: Given the user is signed in, when the user opens the sessions page, then the list is visible.
- \`wrapped\`: Given the user is signed in,
  when the user opens a session,
  then the session opens and the transcript is visible.

## Notes

- \`after-the-section\`: Given a, when b, then c.
`,
  );

  assert.deepEqual(
    document.entries.map((entry) => entry.key),
    ["session-list", "wrapped"],
    "an entry under a later heading is not a behaviour",
  );
  assert.deepEqual(document.unread, []);
  const [first, wrapped] = document.entries;
  assert.equal(first!.feature, "Live Sessions");
  assert.equal(first!.path, SPEC_PATH);
  assert.equal(first!.line, 7);
  assert.equal(first!.given, "the user is signed in");
  assert.equal(first!.when, "the user opens the sessions page");
  assert.deepEqual(first!.then, ["the list is visible"]);
  // A wrapped bullet is one entry, not a lost one.
  assert.equal(wrapped!.when, "the user opens a session");
  assert.deepEqual(wrapped!.then, [
    "the session opens",
    "the transcript is visible",
  ]);
});

test("reports an unreadable entry instead of dropping it", () => {
  const document = parseSpecDocument(
    SPEC_PATH,
    `# Messy

## Behaviours

- \`ok\`: Given a signed-in user, when the user waits, then the page settles.
- no key at all: Given a signed-in user, when the user waits, then the page settles.
- \`ok\`: Given a signed-in user, when the user waits, then something else happens.
- \`Not A Key!\`: Given a signed-in user, when the user waits, then the page settles.
- \`prose\`: The product should feel fast.
`,
  );

  assert.deepEqual(
    document.entries.map((entry) => entry.key),
    ["ok"],
  );
  assert.deepEqual(
    document.unread.map((entry) => entry.line),
    [6, 7, 8, 9],
  );
  assert.match(document.unread[0]!.reason, /`key`: prefix/);
  assert.match(document.unread[1]!.reason, /stated more than once/);
  assert.match(document.unread[2]!.reason, /not a plain key/);
  assert.match(document.unread[3]!.reason, /Given …, when …, then …/);
});

test("an author's note under an entry is not a behaviour and not an error", () => {
  const document = parseSpecDocument(
    SPEC_PATH,
    `# Live Sessions

## Behaviours

- \`session-list\`: Given the user is signed in, when the user opens the sessions page, then the list is visible.
  - Ordered by start time; paging comes later.
- \`mute-toggle\`: Given a live session, when the user mutes it, then the control offers to unmute.
`,
  );

  assert.deepEqual(
    document.entries.map((item) => item.key),
    ["session-list", "mute-toggle"],
  );
  assert.deepEqual(document.entries[0]!.then, ["the list is visible"]);
  assert.deepEqual(document.unread, []);
});

test("a document with no Behaviours heading states nothing and reports nothing", () => {
  const document = parseSpecDocument(
    ".behaviorproof/specs/readme.md",
    "# How we write specs\n\nPut behaviours under a Behaviours heading.\n",
  );

  assert.deepEqual(document.entries, []);
  assert.deepEqual(document.unread, []);
});

test("names the feature after the document title, or its file when it has none", () => {
  const titled = parseSpecDocument(
    SPEC_PATH,
    "# Live Sessions\n\n## Behaviours\n\n- `a`: Given a, when b, then c.\n",
  );

  const untitled = parseSpecDocument(
    SPEC_PATH,
    "## Behaviours\n\n- `a`: Given a, when b, then c.\n",
  );

  assert.equal(titled.entries[0]!.feature, "Live Sessions");
  assert.equal(untitled.entries[0]!.feature, "live-sessions");
});

const entry = (key: string, then: string) => ({
  key,
  feature: "Live Sessions",
  given: "the user is signed in",
  when: "the user opens the sessions page",
  then: [then],
  path: SPEC_PATH,
  line: 8,
});

const behaviour = (
  key: string,
  then: string,
  complete = true,
): ProvenBehaviour => ({
  key,
  feature: "Live Sessions",
  statement: `Given the user is signed in, when the user opens the sessions page, then ${then}.`,
  complete,
  tests: [{ path: "e2e/sessions.spec.ts", line: 5, title: "shows the list" }],
});

test("joins stated intent to proven behaviour on the key", () => {
  const comparison = compareSpec(
    [
      entry("session-list", "the list is visible"),
      entry("broken-link", "an apology is shown"),
      entry("mute-toggle", "the control offers to unmute"),
    ],
    [],
    [
      behaviour("session-list", "the list is visible"),
      behaviour("broken-link", "an error page is shown"),
      behaviour("session-heading", "the heading is visible"),
    ],
  );

  assert.equal(comparison.entries, 3);
  assert.equal(comparison.proven, 2);
  assert.equal(comparison.coverage, 67);
  assert.deepEqual(
    comparison.unproven.map((item) => item.key),
    ["mute-toggle"],
    "a stated behaviour no accepted key carries is not proven",
  );
  assert.deepEqual(
    comparison.unstated.map((item) => item.key),
    ["session-heading"],
    "a proven behaviour no entry states is reported the other way round",
  );
  assert.deepEqual(comparison.unstated[0]!.tests, [
    { path: "e2e/sessions.spec.ts", line: 5, title: "shows the list" },
  ]);
  // Same key, different words: a person decides which wording wins.
  assert.deepEqual(comparison.proposals, [
    {
      key: "broken-link",
      path: SPEC_PATH,
      stated:
        "Given the user is signed in, when the user opens the sessions page, then an apology is shown.",
      proven:
        "Given the user is signed in, when the user opens the sessions page, then an error page is shown.",
    },
  ]);
});

test("an accepted key whose proof is incomplete leaves its entry unproven", () => {
  const comparison = compareSpec(
    [entry("session-list", "the list is visible")],
    [],
    [behaviour("session-list", "the list is visible", false)],
  );

  assert.equal(comparison.proven, 0);
  assert.equal(comparison.coverage, 0);
  assert.match(comparison.unproven[0]!.reason, /proof is incomplete/);
  assert.deepEqual(
    comparison.unstated,
    [],
    "an incomplete key is not unstated",
  );
});

test("a spec that states nothing readable cannot make proven behaviour unstated", () => {
  const comparison = compareSpec(
    [],
    [{ path: SPEC_PATH, line: 7, reason: "not a sentence", text: "- nope" }],
    [behaviour("session-list", "the list is visible")],
  );

  assert.deepEqual(comparison.unstated, []);
  assert.deepEqual(comparison.unproven, []);
  assert.equal(comparison.unread.length, 1);
});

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
// one nothing proves; and one proven behaviour the spec never asked for.
const SPEC = `# Live Sessions

## Behaviours

- \`session-list\`: Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible.
- \`broken-link\`: Given a session link is broken, when the user opens it, then an apology is shown.
- \`mute-toggle\`: Given the user is in a live session, when the user mutes the session, then the control offers to unmute.
`;

function cli(args: string[]): SpawnSyncReturns<string> {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", ...args],
    { cwd: path.resolve("."), encoding: "utf8" },
  );
}

test("end to end: the record reports stated versus proven and changes no status", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-spec-"));

  try {
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: repo, encoding: "utf8" });

    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.com");
    mkdirSync(path.join(repo, "e2e"));
    mkdirSync(path.join(repo, ".behaviorproof/specs"), { recursive: true });
    writeFileSync(path.join(repo, "e2e/sessions.spec.ts"), SUITE);
    const facts = extractTestFacts("e2e/sessions.spec.ts", SUITE);

    const accepted = [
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
    ];

    writeFileSync(
      path.join(repo, ".behaviorproof/catalogue.json"),
      `${JSON.stringify(accepted, null, 2)}\n`,
    );
    git("add", "-A");
    git("commit", "-q", "-m", "suite and catalogue");
    const baseSha = git("rev-parse", "HEAD").trim();
    // The head commit states the intent. No test changes: the comparison is
    // a question about the head state, not about the diff.
    writeFileSync(path.join(repo, SPEC_PATH), SPEC);
    git("add", "-A");
    git("commit", "-q", "-m", "state the intent");
    const headSha = git("rev-parse", "HEAD").trim();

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

    // Read from the repository: every entry, with its key and its place.
    // SAFETY: The successful capture command wrote this CaptureArtifact JSON.
    const capture = JSON.parse(
      readFileSync(captureFile, "utf8"),
    ) as CaptureArtifact;

    assert.deepEqual(
      (capture.head.specs ?? []).map((item) => item.key),
      ["session-list", "broken-link", "mute-toggle"],
    );
    assert.equal(capture.head.specs![0]!.path, SPEC_PATH);
    assert.equal(capture.head.specs![0]!.line, 5);
    assert.equal(
      capture.base.specs,
      undefined,
      "the base spec is never needed, so it is never read",
    );

    // The same capture with nothing stated, so the spec's whole effect on the
    // report can be measured.
    const withoutSpec = path.join(repo, "capture-no-spec.json");
    delete capture.head.specs;
    delete capture.head.unreadSpecs;
    writeFileSync(withoutSpec, JSON.stringify(capture, null, 2));

    const run = (file: string, out: string) => {
      const result = cli([
        "report",
        "--capture",
        file,
        "--out",
        path.join(repo, out),
        "--agent",
        "none",
        "--enforcement",
        "blocking",
      ]);

      assert.ok(
        result.status === 0 || result.status === 1,
        `report exited ${result.status}: ${result.stderr}`,
      );

      // SAFETY: The completed report command wrote these spec counts and entries.
      return {
        code: result.status,
        json: JSON.parse(
          readFileSync(path.join(repo, out, "report.json"), "utf8"),
        ) as {
          reviewRequired: boolean;
          hardFailure: boolean;
          spec?: {
            entries: number;
            proven: number;
            coverage: number;
            unproven: { key: string }[];
            unstated: { key: string }[];
            proposals: { key: string }[];
          };
        },
        markdown: readFileSync(path.join(repo, out, "report.md"), "utf8"),
        out: path.join(repo, out),
      };
    };

    const stated = run(captureFile, "report");
    const silent = run(withoutSpec, "report-no-spec");

    // Proven, unproven, unstated, and the fourth number.
    const spec = stated.json.spec!;
    assert.equal(spec.entries, 3);
    assert.equal(spec.proven, 2);
    assert.equal(spec.coverage, 67);
    assert.deepEqual(
      spec.unproven.map((item) => item.key),
      ["mute-toggle"],
    );
    assert.deepEqual(
      spec.unstated.map((item) => item.key),
      ["session-heading"],
    );
    assert.deepEqual(
      spec.proposals.map((item) => item.key),
      ["broken-link"],
    );

    assert.match(
      stated.markdown,
      /### 📋 Behaviours stated but not proven — 1/,
    );
    assert.match(
      stated.markdown,
      /\*\*Given\*\* the user is in a live session, \*\*when\*\* the user mutes the session, \*\*then\*\* the control offers to unmute\./,
    );
    assert.match(stated.markdown, /`mute-toggle`/);
    assert.match(
      stated.markdown,
      /\*\*Behaviours proven but not stated — 1\*\*/,
    );
    assert.match(stated.markdown, /"shows the session heading"/);
    assert.match(
      stated.markdown,
      /\*\*Spec:\*\* 2 of 3 stated behaviours proven · 67% spec coverage · 1 proven behaviour not stated/,
    );
    assert.doesNotMatch(
      stated.markdown,
      /session-list/,
      "a proven, stated behaviour has nothing to report",
    );

    assert.deepEqual(stated.markdown.match(/\b\d+%/g), ["67%"]);

    // The proposed spec change sits beside the proposed catalogue.
    const proposed = readFileSync(
      path.join(stated.out, "spec-changes.md"),
      "utf8",
    );

    assert.match(proposed, /`broken-link`/);
    assert.match(proposed, /\*\*Stated:\*\*.*an apology is shown\./);
    assert.match(proposed, /\*\*Proven:\*\*.*an error page is shown\./);
    assert.equal(existsSync(path.join(stated.out, "catalogue.json")), true);

    // Nothing stated: the record is what it was before the spec layer.
    assert.equal(silent.json.spec, undefined);
    assert.equal(existsSync(path.join(silent.out, "spec-changes.md")), false);
    assert.doesNotMatch(silent.markdown, /stated but not proven/);
    assert.doesNotMatch(silent.markdown, /spec coverage/);

    // The comparison changes no status: the two runs agree on every gate.
    delete stated.json["spec"];
    assert.deepEqual(
      stated.json,
      silent.json,
      "a spec must change nothing but its own section",
    );
    assert.equal(stated.code, silent.code);
    assert.equal(stated.json["reviewRequired"], false);
    assert.equal(stated.json["hardFailure"], false);
    assert.equal(stated.code, 0, "an unproven behaviour cannot fail a PR");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("end to end: in a repository with a spec, a quiet PR gets the one-line record and a spec change gets the spec sections", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "behaviorproof-spec-quiet-"));

  try {
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.com");
    mkdirSync(path.join(repo, "e2e"));
    mkdirSync(path.join(repo, "docs"));
    mkdirSync(path.join(repo, ".behaviorproof/specs"), { recursive: true });
    writeFileSync(path.join(repo, "e2e/sessions.spec.ts"), SUITE);
    writeFileSync(path.join(repo, SPEC_PATH), SPEC);
    writeFileSync(path.join(repo, "docs/guide.md"), "# Guide\n");
    const facts = extractTestFacts("e2e/sessions.spec.ts", SUITE);
    writeFileSync(
      path.join(repo, ".behaviorproof/catalogue.json"),
      `${JSON.stringify(
        [
          ["session-list", "the list of sessions is visible"],
          ["broken-link", "an error page is shown"],
          ["session-heading", "the session heading is visible"],
        ].map(([key, then], index) => ({
          key,
          feature: "Live Sessions",
          given: "the user is signed in",
          when: "the user opens the page",
          then: [then],
          testIds: [facts[index]!.id],
        })),
        null,
        2,
      )}\n`,
    );
    git("add", "-A");
    git("commit", "-q", "-m", "suite and spec");
    const base = git("rev-parse", "HEAD");

    const recordFor = (name: string) => {
      const head = git("rev-parse", "HEAD");
      const captureFile = path.join(repo, `${name}.json`);

      const captured = cli([
        "capture",
        "--cwd",
        repo,
        "--base",
        base,
        "--head",
        head,
        "--out",
        captureFile,
      ]);

      assert.equal(captured.status, 0, captured.stderr);
      const out = path.join(repo, name);

      const reported = cli([
        "report",
        "--capture",
        captureFile,
        "--out",
        out,
        "--agent",
        "none",
      ]);

      assert.equal(reported.status, 0, reported.stderr);

      return readFileSync(path.join(out, "report.md"), "utf8");
    };

    writeFileSync(path.join(repo, "docs/guide.md"), "# Guide\n\nMore.\n");
    git("commit", "-q", "-am", "docs only");
    const quiet = recordFor("quiet");
    // Copied from .agents/ARCHITECTURE.md ("The one-line record").
    assert.match(quiet, /^No production code or E2E changes\.$/m);
    assert.match(quiet, /^Changed: docs, 1 file \(`docs\/guide\.md`\)\.$/m);
    assert.doesNotMatch(quiet, /stated but not proven|## 🧭/);

    writeFileSync(
      path.join(repo, SPEC_PATH),
      SPEC.replace("an apology is shown", "an error page is shown"),
    );
    git("commit", "-q", "-am", "change the spec");
    const changed = recordFor("changed");
    assert.match(changed, /### 📋 Behaviours stated but not proven — /);
    assert.doesNotMatch(changed, /^No production code or E2E changes\.$/m);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("spec comparison lists unstated mixed-case keys by character code", () => {
  const result = compareSpec(
    [entry("stated", "the list is visible")],
    [],
    [
      behaviour("apple", "visible"),
      behaviour("Zebra", "visible"),
      behaviour("zeta", "visible"),
    ],
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(result)).unstated.map(
      (item: { key: string }) => item.key,
    ),
    ["Zebra", "apple", "zeta"],
  );
});
