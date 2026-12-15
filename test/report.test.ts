import { createHash } from "node:crypto";
import { runCheckedCase } from "./run-checked-case.js";
import { readFeature } from "../src/gherkin.js";
import { readResultsFile } from "../src/results.js";
import { proposedCatalogue } from "../src/proposed-catalogue.js";
import type { TestFact, CaptureArtifact } from "../src/types.js";
import type { TestResults } from "../src/fact-proof.js";
import { coverageCase } from "./coverage-case.js";
import { readdirSync } from "node:fs";
import { paginateReport } from "../src/github-report.js";
import { coverageView, readCoverageFile } from "../src/coverage.js";
import { COVERAGE_HEAD } from "./coverage-case.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";
import { marked } from "marked";

import { extractTests } from "../src/extract.js";
import { captureRepository } from "../src/capture.js";
import {
  statementFromFact,
  reviewDeterministically,
} from "../src/deterministic-reviewer.js";
import { fileList } from "../src/markdown.js";
import { MAX_GITHUB_CHANGES, parseCaptureArtifact } from "../src/artifact.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport, runtimeConfigNote } from "../src/report.js";
import type {
  AgentAssessment,
  BehaviourReport,
  ChangeRecord,
} from "../src/types.js";

// Capture reads these disposable Git objects without running their code.
function reportForRepoConfig(paths: string[]): BehaviourReport {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-config-"));

  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Config test",
        GIT_AUTHOR_EMAIL: "config@example.test",
        GIT_COMMITTER_NAME: "Config test",
        GIT_COMMITTER_EMAIL: "config@example.test",
      },
    }).trim();

  const write = (name: string, content: string) => {
    const target = path.join(cwd, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  };

  try {
    git("init", "--quiet");
    write(
      ".behaviorproof/config.json",
      readFileSync(".behaviorproof/config.json", "utf8"),
    );

    for (const name of paths) write(name, readFileSync(name, "utf8"));
    git("add", ".");
    const baseRef = git("commit-tree", git("write-tree"), "-m", "base");

    for (const name of paths) write(name, `${readFileSync(name, "utf8")}\n`);
    git("add", ".");

    const headRef = git(
      "commit-tree",
      git("write-tree"),
      "-p",
      baseRef,
      "-m",
      "head",
    );

    const capture = captureRepository({ cwd, baseRef, headRef, prBody: "" });

    return createBehaviourReport(capture, reviewDeterministically(capture));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test.each([
  {
    kind: "ignored",
    paths: [
      ".oxlintrc.json",
      ".oxlintrc.advisory.json",
      "eslint.config.js",
      "eslint.declarative.config.js",
      "biome.json",
      "vitest.config.ts",
      "commitlint.config.ts",
      "scripts/check-rules.ts",
    ],
    summary: /No production code or E2E changes\./,
  },
  {
    kind: "production",
    paths: ["tsconfig.json", "tsconfig.test.json", "tsconfig.fixture.json"],
    summary: /Production code changed; no E2E proof changed\./,
  },
  {
    kind: "support",
    paths: ["playwright.config.ts", "playwright.coverage.config.ts"],
    summary: /2 test helpers changed/,
  },
])(
  "the repo record treats $kind paths correctly",
  ({ kind, paths, summary }) => {
    const report = reportForRepoConfig(paths);
    const markdown = renderReport(report);

    assert.deepEqual(
      report.code?.changes.map((change) => change.path).sort() ?? [],
      kind === "production" ? [...paths].sort() : [],
    );
    assert.deepEqual(
      report.testChanges.map((change) => change.path).sort(),
      kind === "support" ? [...paths].sort() : [],
    );
    assert.match(markdown, summary);

    if (kind === "support") {
      for (const file of paths) assert.ok(markdown.includes(`\`${file}\``));
    }
  },
);

function baseReport(records: ChangeRecord[]): BehaviourReport {
  return {
    schemaVersion: 1,
    reviewRequired: records.length > 0,
    hardFailure: false,
    hardFailureReasons: [],
    summary: {
      behaviours: 2,
      complete: 1,
      partial: 1,
      missing: 0,
      changedTests: records.length,
      behaviourOrientation: 93,
      testReadability: 90,
      mappingCompleteness: 50,
    },
    behaviours: [
      {
        id: "BP-UNRELATED",
        key: "account-deletion",
        feature: "Account",
        given: "the user has an account",
        when: "the user deletes it",
        then: ["the account is removed"],
        statement:
          "Given the user has an account, when the user deletes it, then the account is removed.",
        mapping: "complete",
        confidence: "high",
        change: "unchanged",
        declaredInPr: false,
        testEvidence: [],
        rationale: "The account disappears.",
      },
    ],
    gaps: [],
    testChanges: [],
    changeRecords: records,
    intentReviews: [],
    unparsed: [],
  };
}

const pinnedRecord: ChangeRecord = {
  path: "e2e/session.spec.ts",
  line: 112,
  status: "added",
  kind: "test",
  title: "resumes after reconnect",
  now: {
    statement:
      "Given a listener loses connectivity, when connectivity returns, then the session resumes and later transcript content becomes visible.",
    source: "assessment",
  },
  declared: true,
  orientation: { score: 100, deductions: [] },
  readability: { score: 100, deductions: [] },
};

const changedRecord: ChangeRecord = {
  path: "e2e/session.spec.ts",
  line: 78,
  status: "modified",
  kind: "test",
  title: "submits an expired session",
  was: {
    statement:
      "Given the selected session is expired, when the user attempts to join, then entry is refused.",
    source: "catalogue",
  },
  now: {
    statement:
      "Given the selected session is expired, when the user attempts to join, then entry is refused and the reason is visible.",
    source: "assessment",
  },
  declared: false,
  intent: "undeclared-change",
  orientation: { score: 65, deductions: [] },
  readability: { score: 100, deductions: [] },
};

const deletedRecord: ChangeRecord = {
  path: "e2e/session.spec.ts",
  status: "deleted",
  kind: "test",
  title: "rejects malformed session link",
  was: {
    statement:
      "Given a session link is malformed, when the user opens it, then an error page is shown.",
    source: "catalogue",
  },
  declared: false,
  replacementFound: false,
};

// The report policy writes when the pinned record's test proves a behaviour of
// its own completely, with no gap: the test changes line up with the records,
// and the added one is evidence for a complete behaviour.
function provenReport(records: ChangeRecord[]): BehaviourReport {
  const report = baseReport(records);
  report.testChanges = records.map((record, index) => ({
    path: record.path,
    status: record.status,
    testId: `t-${index}`,
    title: record.title,
  }));
  records.forEach((record, index) => {
    if (record.status !== "added" || record.kind !== "test") return;
    report.behaviours.push({
      id: `BP-${index}`,
      key: `added-${index}`,
      feature: "Session",
      given: "a test",
      when: "it runs",
      then: ["it works"],
      statement: record.now?.statement ?? "",
      mapping: "complete",
      confidence: "high",
      change: "added",
      declaredInPr: true,
      testEvidence: [
        {
          id: `t-${index}`,
          path: record.path,
          line: record.line ?? 1,
          title: record.title,
          suite: [],
          interactions: ["click"],
          assertions: ["toBeVisible"],
          semanticLocators: [],
          steps: [],
          expectations: [],
          orientation: { score: 100, deductions: [] },
          readability: { score: 100, deductions: [] },
        },
      ],
      rationale: "",
    });
  });

  return report;
}

test("renders the three-section record without leaking unrelated behaviours", () => {
  const markdown = renderReport(
    provenReport([pinnedRecord, changedRecord, deletedRecord]),
    {
      enforcement: "advisory",
      headSha: "0123456789012345678901234567890123456789",
      digest: "abcdef012345",
    },
  );

  assert.match(markdown, /^## 🧭 BehaviorProof$/m);
  assert.match(markdown, /\*\* · advisory$/m);
  assert.match(markdown, /### ✅ New behaviours proven by E2E — 1/);
  assert.match(markdown, /\*\*when\*\* connectivity returns/);
  assert.match(
    markdown,
    /`e2e\/session\.spec\.ts:112` — "resumes after reconnect" · declared/,
  );
  assert.match(markdown, /### ⚠️ Behaviour intent changes — 1/);
  assert.match(
    markdown,
    /\*\*Was:\*\* Given the selected session is expired.*then entry is refused\./,
  );
  assert.match(
    markdown,
    /\*\*Now:\*\* Given the selected session is expired.*the reason is visible\./,
  );
  assert.match(
    markdown,
    /\*\*"submits an expired session"\*\* · \*\*undeclared\*\*/,
  );
  assert.match(
    markdown,
    /^\*\*1 new behaviour proven by E2E · 1 behaviour changed \(1 undeclared\) · 1 needs a look · 1 behaviour unpinned\*\* · advisory$/m,
  );
  assert.match(markdown, /_Undeclared: the PR description does not mention/);
  assert.match(markdown, /### ❌ Behaviours no longer pinned — 1/);
  assert.match(
    markdown,
    /The suite no longer proves: .*an error page is shown/,
  );
  assert.match(markdown, /no replacement test found/);

  assert.doesNotMatch(markdown, /deletes an account/);
  assert.doesNotMatch(markdown, /Given the user has an account/);
  assert.match(
    markdown,
    /<!-- behaviorproof-sha:0123456789012345678901234567890123456789 -->/,
  );
  assert.match(markdown, /<!-- behaviorproof-digest:abcdef012345 -->/);
});

test("keeps gaps collapsed and scores out of the comment", () => {
  const report = baseReport([changedRecord]);
  report.gaps = [
    {
      severity: "high",
      description: "The expired-session reason is not asserted visibly.",
      behaviourKey: "expired-session",
      source: "inferred",
    },
  ];
  const markdown = renderReport(report, { enforcement: "advisory" });

  const details = markdown.slice(markdown.indexOf("<details>"));
  assert.doesNotMatch(markdown, /\b\d+%/);
  assert.equal(report.changeRecords[0]!.orientation!.score, 65);
  assert.match(details, /not asserted visibly/);
  assert.match(details, /Action gaps/);
  const record = markdown.slice(0, markdown.indexOf("<details>"));
  assert.doesNotMatch(record, /% behaviour orientation/);
});

for (const total of [12, 13, 15]) {
  test(`says how many gaps the record hides past twelve (#550), total ${total}`, () => {
    const report = baseReport([changedRecord]);
    report.gaps = Array.from({ length: total }, (_, index) => ({
      severity: "medium",
      source: "declared",
      description: `Gap number ${index + 1}.`,
    }));
    report.gaps.push({
      severity: "medium",
      source: "inferred",
      behaviourKey: "account-deletion",
      description: "An untouched whole-suite gap.",
    });

    const markdown = renderReport(report);
    const lines = markdown.split("\n");
    const start = lines.indexOf(`- **${total} gaps:**`);
    assert.ok(start >= 0);
    assert.deepEqual(
      lines.slice(start + 1, start + 13),
      Array.from({ length: 12 }, (_, index) => `  - Gap number ${index + 1}.`),
    );
    assert.doesNotMatch(markdown, /Gap number 13\./);
    assert.doesNotMatch(markdown, /An untouched whole-suite gap/);
    assert.match(markdown, /Whole suite[^\n]*1 gap/);

    if (total > 12) {
      assert.equal(
        lines[start + 13],
        `  - …and ${total - 12} more in \`report.json\`.`,
      );
    } else {
      assert.doesNotMatch(markdown, /…and \d+ more in `report\.json`/);
    }
  });
}

for (const total of [12, 13, 20]) {
  test(`says how many unread spec entries the record hides past twelve (#550), total ${total}`, () => {
    const report = baseReport([changedRecord]);
    report.spec = {
      entries: 0,
      proven: 0,
      coverage: 0,
      unproven: [],
      unstated: [],
      proposals: [],
      unread: Array.from({ length: total }, (_, index) => ({
        path: ".behaviorproof/specs/sessions.md",
        line: index + 1,
        reason: `Unread entry ${index + 1}.`,
        text: `Spec entry ${index + 1}.`,
      })),
    };

    const markdown = renderReport(report);
    const lines = markdown.split("\n");
    const start = lines.indexOf("- **Unread spec entries:**");
    assert.ok(start >= 0);
    assert.deepEqual(
      lines.slice(start + 1, start + 13),
      Array.from(
        { length: 12 },
        (_, index) =>
          `  - \`.behaviorproof/specs/sessions.md:${index + 1}\` — Unread entry ${index + 1}.`,
      ),
    );
    assert.doesNotMatch(markdown, /Unread entry 13\./);

    if (total > 12) {
      assert.equal(
        lines[start + 13],
        `  - …and ${total - 12} more in \`report.json\`.`,
      );
    } else {
      assert.doesNotMatch(markdown, /…and \d+ more in `report\.json`/);
    }
  });
}

test("caps declared reviewer gaps that mention unread declarations", () => {
  const report = baseReport([changedRecord]);
  const description = `Reviewer says not Given/When/Then: ${"x".repeat(1500)}`;
  report.gaps = [{ severity: "medium", source: "declared", description }];

  const gap = renderReport(report)
    .split("\n")
    .find((line) => line.startsWith("  - Reviewer"));

  assert.equal(gap, `  - ${description.slice(0, 399)}…`);
});

test("bounds unread gap rendering even when its description exceeds policy quotes", () => {
  const report = baseReport([changedRecord]);
  const prefix = "1 line under Behaviour changes is not Given/When/Then: ";
  report.gaps = [
    {
      severity: "medium",
      source: "declared",
      description: `${prefix}\n\n\`[${"x".repeat(1500)}]\``,
    },
  ];

  const gap = renderReport(report)
    .split("\n")
    .find((line) => line.startsWith("  - 1 line"))!;

  assert.equal(gap.length, 1204);
  assert.ok(gap.endsWith("…`"), gap);
  assert.ok(gap.includes("`[x"), gap);
});

test("keeps code spans unescaped in quoted declarations in the gap list (#389)", () => {
  const report = baseReport([changedRecord]);
  report.gaps = [
    {
      severity: "medium",
      source: "declared",
      description:
        "PR-declared behaviour “a renamed file / the record renders `<new path>`” lacks complete E2E evidence.",
    },
    {
      severity: "medium",
      source: "declared",
      description: "Reviewer says `<code>` <b> stays escaped.",
    },
    {
      severity: "medium",
      source: "inferred",
      description: "PR-declared behaviour “an inferred `<gap>`” stays escaped.",
    },
  ];

  const gaps = renderReport(report)
    .split("\n")
    .filter((line) => / - (PR-declared|Reviewer)/.test(line));

  assert.deepEqual(gaps, [
    "  - PR-declared behaviour “a renamed file / the record renders `<new path>`” lacks complete E2E evidence.",
    "  - Reviewer says `<code>` \\<b\\> stays escaped.",
    "  - PR-declared behaviour “an inferred `<gap>`” stays escaped.",
  ]);
});

test("keeps exact-SHA approval available only in blocking mode", () => {
  const markdown = renderReport(baseReport([changedRecord]), {
    enforcement: "blocking",
  });

  assert.match(
    markdown,
    /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: waiting for approval$/m,
  );
  assert.match(markdown, /Approve catalogue changes/);
  assert.match(markdown, /\*\* · blocking: waiting for approval$/m);

  const advisory = renderReport(baseReport([changedRecord]), {
    enforcement: "advisory",
  });

  assert.doesNotMatch(advisory, /Approve catalogue changes/);
});

test("renders support-only changes without leaking unrelated tests", () => {
  const markdown = renderReport(
    baseReport([
      {
        path: "tests/fixtures/session.ts",
        status: "modified",
        kind: "support",
        title: "Shared Playwright support code in tests/fixtures/session.ts",
        declared: true,
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.match(markdown, /^\*\*1 test helper changed\*\* · advisory$/m);
  assert.match(markdown, /Test helpers changed — 1/);
  assert.match(
    markdown,
    /`tests\/fixtures\/session\.ts` \(modified\) · declared/,
  );
  // A support file is not a test, so no test section may list it.
  assert.doesNotMatch(
    markdown,
    /New behaviours proven by E2E|Behaviour intent changes|Behaviours no longer pinned/,
  );
  assert.doesNotMatch(markdown, /the user has an account/);
  assert.doesNotMatch(markdown, /Changed tests:|of behaviours mapped/);
});

test("counts changed tests apart from support files in the folded details", () => {
  const markdown = renderReport(
    baseReport([
      pinnedRecord,
      {
        path: "e2e/fixtures/session.ts",
        status: "modified",
        kind: "support",
        title: "Shared Playwright support code in e2e/fixtures/session.ts",
        declared: true,
      },
    ]),
  );

  assert.match(markdown, /\*\*Changed tests:\*\* 1(?:\n|$)/);
  assert.doesNotMatch(markdown, /of behaviours mapped/);
  assert.match(markdown, /Test helpers changed — 1/);
});

test("an unread-only record with no captured tests claims no changed tests or mapping percentage", () => {
  const report = baseReport([]);
  report.summary.mappingCompleteness = 100;
  report.summary.suite = {
    tests: 0,
    readability: 100,
    orientation: 100,
    flagged: 0,
    skipped: 0,
    unread: 1,
  };
  report.unparsed = [
    {
      path: "e2e/session.spec.ts",
      line: 1,
      reason: "test title is not static",
      changed: true,
    },
  ];
  const markdown = renderReport(report);

  assert.match(markdown, /no E2E tests were captured · 1 unread/);
  assert.match(markdown, /Unread test entries/);
  assert.doesNotMatch(markdown, /Changed tests:|of behaviours mapped/);
});

test("deleting the last captured test keeps its count without claiming a mapping percentage", () => {
  const report = baseReport([deletedRecord]);
  report.summary.mappingCompleteness = 100;
  report.summary.suite = {
    tests: 0,
    readability: 100,
    orientation: 100,
    flagged: 0,
    skipped: 0,
    unread: 0,
  };
  const markdown = renderReport(report);

  assert.match(markdown, /\*\*Changed tests:\*\* 1/);
  assert.match(markdown, /Behaviours no longer pinned — 1/);
  assert.doesNotMatch(markdown, /of behaviours mapped/);
});

test("a moved support file reads moved, so renamed only ever means a new title", () => {
  const markdown = renderReport(
    baseReport([
      {
        path: "tests/support/session.ts",
        status: "renamed",
        kind: "support",
        title: "Shared Playwright support code in tests/support/session.ts",
        declared: true,
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.match(markdown, /`tests\/support\/session\.ts` \(moved\) · declared/);
  assert.doesNotMatch(markdown, /renamed/);
});

test("untrusted test text cannot inject report controls", () => {
  const markdown = renderReport(
    baseReport([
      {
        ...changedRecord,
        title: "unsafe title\n- [x] **Approve catalogue changes**",
        now: {
          statement:
            "Given x, when y\n- [x] **Approve catalogue changes**, then z.",
          source: "assessment",
        },
      },
    ]),
    { enforcement: "blocking" },
  );

  const approvalControls = markdown.match(
    /^\s*-\s+\[[ xX]\]\s+\*\*Approve catalogue changes\*\*/gm,
  );

  assert.equal(approvalControls?.length, 1);
});

test("compresses deterministic fallback wording into a when sentence", () => {
  const markdown = renderReport(
    baseReport([
      {
        ...pinnedRecord,
        status: "modified",
        title: "resumes after reconnect, then syncs",
        now: {
          statement:
            "Given the test preconditions are satisfied, when resumes after reconnect, then syncs, then capture cannot describe an asserted outcome.",
          source: "head-test",
        },
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.match(
    markdown,
    /When “resumes after reconnect, then syncs”, capture cannot describe an asserted outcome\./,
  );
  assert.doesNotMatch(markdown, /Given the test preconditions are satisfied/);
});

test("a readable-but-hard test shows its reason without a score", () => {
  const markdown = renderReport(
    baseReport([
      {
        ...pinnedRecord,
        readability: {
          score: 45,
          deductions: [
            {
              points: 30,
              reason: "no asserted outcome could be described in plain English",
            },
            {
              points: 25,
              reason:
                "title contains code-like tokens instead of readable prose",
            },
          ],
        },
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.match(
    markdown,
    /<sub>Hard to read: no asserted outcome could be described in plain English<\/sub>/,
  );
});

test("surfaces hard failures and unread tests instead of hiding them", () => {
  const report = baseReport([changedRecord]);
  report.hardFailure = true;
  report.hardFailureReasons = [
    "Accepted catalogue behaviour old-account-gap no longer has complete E2E proof.",
  ];
  report.unparsed = [
    {
      path: "e2e/dynamic.spec.ts",
      line: 12,
      reason: "dynamic test title cannot be read statically",
      changed: true,
    },
  ];
  const markdown = renderReport(report, { enforcement: "blocking" });

  assert.match(
    markdown,
    /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: cannot be approved until repaired$/m,
  );
  assert.match(markdown, /This record is incomplete or inconsistent/);
  assert.match(markdown, /old-account-gap no longer has complete E2E proof/);
  assert.match(markdown, /can't read 1 changed test entry/);
  assert.match(markdown, /`e2e\/dynamic\.spec\.ts:12`/);
  assert.doesNotMatch(markdown, /Approve catalogue changes/);
});

test("shows the before/after contract check with the exact outcomes that changed", () => {
  const markdown = renderReport(
    baseReport([
      {
        ...changedRecord,
        contract: {
          verdict: "narrowed",
          titleChanged: false,
          previousTitle: "submits an expired session",
          title: "submits an expired session",
          steps: { added: [], removed: [] },
          expectations: {
            added: [],
            removed: ['the "Reason" text is visible'],
          },
          assertions: { added: [], removed: [] },
          breaksContract: true,
          summary:
            "The test now proves less under the same title: 1 asserted outcome no longer asserted.",
        },
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.match(
    markdown,
    /\*\*"submits an expired session"\*\* · narrowed · \*\*undeclared\*\*/,
  );
  assert.match(
    markdown,
    / {2}- − no longer proves: the "Reason" text is visible/,
  );
  assert.match(
    markdown,
    / {2}- The test proves less under the same title, and the pull request does not say so\./,
  );
  assert.doesNotMatch(markdown, /\\\+ now proves/);
});

test("collapses identical Was and Now wording and points at the contract check", () => {
  const markdown = renderReport(
    baseReport([
      {
        ...changedRecord,
        now: { statement: changedRecord.was!.statement, source: "head-test" },
        contract: {
          verdict: "kept",
          titleChanged: false,
          previousTitle: "submits an expired session",
          title: "submits an expired session",
          steps: { added: [], removed: [] },
          expectations: { added: [], removed: [] },
          assertions: { added: [], removed: [] },
          breaksContract: false,
          summary:
            "Captured steps and asserted outcomes are unchanged; only code the capture does not describe changed, so preservation is not proven.",
        },
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.match(
    markdown,
    / {2}- Given the selected session is expired.*_\(wording unchanged\)_/,
  );
  assert.doesNotMatch(markdown, /\*\*Now:\*\*/);
  assert.match(
    markdown,
    /\*\*"submits an expired session"\*\* · tidied · <sub>/,
  );
  assert.doesNotMatch(markdown, /undeclared/);
  assert.match(
    markdown,
    / {2}- Only code the capture does not read changed; preservation is not proven\./,
  );
  assert.doesNotMatch(markdown, /Breaks P8/);
});

test("a kept contract says when only a same-file helper changed", () => {
  const markdown = renderReport(
    baseReport([
      {
        ...changedRecord,
        now: { statement: changedRecord.was!.statement, source: "head-test" },
        contract: {
          verdict: "kept",
          titleChanged: false,
          previousTitle: "submits an expired session",
          title: "submits an expired session",
          steps: { added: [], removed: [] },
          expectations: { added: [], removed: [] },
          assertions: { added: [], removed: [] },
          breaksContract: false,
          helperChanged: true,
          summary:
            "Captured steps and asserted outcomes are unchanged; only a helper this test calls in its own file changed, in code the capture does not read, so preservation is not proven.",
        },
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.ok(
    markdown.includes(
      "  - Only a helper this test calls in its own file changed, in code the capture does not read; preservation is not proven.",
    ),
  );
  assert.match(
    markdown,
    /\*\*"submits an expired session"\*\* · tidied · <sub>/,
  );
  assert.doesNotMatch(markdown, /undeclared|Breaks P8/);
  assert.doesNotMatch(markdown, /Only code the capture does not read changed/);
});

test("caps contract diff lines and points at report.json for the rest", () => {
  const added = Array.from({ length: 9 }, (_, index) => `outcome ${index}`);

  const markdown = renderReport(
    baseReport([
      {
        ...changedRecord,
        contract: {
          verdict: "widened",
          titleChanged: false,
          previousTitle: "submits an expired session",
          title: "submits an expired session",
          steps: { added: [], removed: [] },
          expectations: { added, removed: [] },
          assertions: { added: [], removed: [] },
          breaksContract: false,
          summary:
            "The test now proves more under the same title: 9 asserted outcomes added.",
        },
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.equal(markdown.match(/- \\\+ now proves: outcome/g)?.length, 6);
  assert.match(markdown, /…and 3 more in `report\.json`/);
});

test("an added or removed step from a helper names the helper", () => {
  const markdown = renderReport(
    baseReport([
      {
        ...changedRecord,
        contract: {
          verdict: "journey-changed",
          titleChanged: false,
          previousTitle: changedRecord.title,
          title: changedRecord.title,
          steps: {
            added: ['clicks the "SHOW ALL" button', 'opens "/catalogue"'],
            removed: ['clicks the "Old preview" button'],
          },
          stepHelpers: {
            'clicks the "SHOW ALL" button': "waitForReady",
            'clicks the "Old preview" button': "old`helper|name",
          },
          expectations: { added: [], removed: [] },
          assertions: { added: [], removed: [] },
          breaksContract: false,
          summary:
            "The journey changed but the asserted outcomes are the same.",
        },
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.ok(
    markdown.includes(
      '  - \\+ now does: clicks the "SHOW ALL" button (in `waitForReady`)',
    ),
    markdown,
  );
  assert.ok(
    markdown.includes(
      '  - − no longer does: clicks the "Old preview" button (in `old\'helper\\|name`)',
    ),
    markdown,
  );
  assert.ok(markdown.includes('  - \\+ now does: opens "/catalogue"\n'));
});

test("step titles do not inherit helper annotations from object properties", () => {
  for (const stepHelpers of [
    undefined,
    { 'clicks the "SHOW ALL" button': "waitForReady" },
  ]) {
    const markdown = renderReport(
      baseReport([
        {
          ...changedRecord,
          contract: {
            verdict: "journey-changed",
            titleChanged: false,
            previousTitle: changedRecord.title,
            title: changedRecord.title,
            steps: {
              added: [
                "toString",
                "constructor",
                'clicks the "SHOW ALL" button',
              ],
              removed: ["__proto__"],
            },
            ...(stepHelpers ? { stepHelpers } : {}),
            expectations: { added: [], removed: [] },
            assertions: { added: [], removed: [] },
            breaksContract: false,
            summary:
              "The journey changed but the asserted outcomes are the same.",
          },
        },
      ]),
      { enforcement: "advisory" },
    );

    assert.ok(markdown.includes("  - \\+ now does: toString\n"), markdown);
    assert.ok(markdown.includes("  - \\+ now does: constructor\n"), markdown);
    assert.ok(
      markdown.includes("  - − no longer does: \\_\\_proto\\_\\_\n"),
      markdown,
    );
  }
});

test("caps written count lines at six and counts the rest in report.json", () => {
  const stepCountChanges = Array.from({ length: 8 }, (_, index) => ({
    step: `clicks the "Add ${index}" button`,
    before: 2,
    after: 1,
  }));

  const markdown = renderReport(
    baseReport([
      {
        ...changedRecord,
        contract: {
          verdict: "journey-changed",
          titleChanged: false,
          previousTitle: "submits an expired session",
          title: "submits an expired session",
          steps: { added: [], removed: [] },
          stepCountChanges,
          expectations: { added: [], removed: [] },
          assertions: { added: [], removed: [] },
          breaksContract: false,
          summary: `The journey changed (${stepCountChanges
            .map(({ step }) => `${step}: written 2 times, now 1`)
            .join("; ")}) but the asserted outcomes are the same.`,
        },
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.equal(markdown.match(/^ {2}- ~ written /gm)?.length, 6);
  assert.ok(
    markdown.includes(
      [
        '  - ~ written 2 times, now 1: clicks the "Add 0" button',
        '  - ~ written 2 times, now 1: clicks the "Add 1" button',
        '  - ~ written 2 times, now 1: clicks the "Add 2" button',
        '  - ~ written 2 times, now 1: clicks the "Add 3" button',
        '  - ~ written 2 times, now 1: clicks the "Add 4" button',
        '  - ~ written 2 times, now 1: clicks the "Add 5" button',
        "  - …and 2 more in `report.json`.",
        "  - The written step counts changed; the asserted outcomes did not.",
      ].join("\n"),
    ),
    markdown,
  );
  assert.doesNotMatch(markdown, /"Add [67]"/);
});

test("shows the whole-suite grade line in the collapsed details", () => {
  const report = baseReport([pinnedRecord]);
  report.summary.suite = {
    tests: 8,
    readability: 91,
    orientation: 97,
    flagged: 1,
    skipped: 0,
    unread: 2,
  };
  const markdown = renderReport(report, { enforcement: "advisory" });

  const details = markdown.slice(markdown.indexOf("<details>"));
  assert.match(
    details,
    /\*\*Whole suite:\*\* 8 tests · 2 unread — see `inventory\.md`/,
  );
});

test("the whole-suite line grades nothing it did not read: an empty suite and a suite where no test runs", () => {
  for (const [suite, line] of [
    [
      {
        tests: 0,
        readability: 100,
        orientation: 100,
        flagged: 0,
        skipped: 0,
        unread: 0,
      },
      "**Whole suite:** no E2E tests were captured — see `inventory.md`",
    ],
    [
      {
        tests: 0,
        readability: 100,
        orientation: 100,
        flagged: 0,
        skipped: 0,
        unread: 3,
      },
      "**Whole suite:** no E2E tests were captured · 3 unread — see `inventory.md`",
    ],
    [
      {
        tests: 2,
        readability: 100,
        orientation: 100,
        flagged: 0,
        skipped: 2,
        unread: 0,
      },
      "**Whole suite:** 2 tests · 2 not running, so none is graded — see `inventory.md`",
    ],
  ] as const) {
    const report = baseReport([pinnedRecord]);
    report.summary.suite = { ...suite };
    const markdown = renderReport(report, { enforcement: "advisory" });

    assert.ok(markdown.includes(`- ${line}\n`), markdown);
    assert.doesNotMatch(markdown, /\*\*Whole suite:\*\*[^\n]*readability/);
  }
});

// Copied from .agents/ARCHITECTURE.md ("The caution"). Support files are
// counted apart from changed tests.
test("the caution counts undeclared support files apart from changed tests", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");
  const section = architecture.slice(architecture.indexOf("### The caution"));

  for (const label of [
    "**1 changed test not declared in the PR description:**",
    "**2 test helpers not declared in the PR description:**",
  ])
    assert.ok(section.includes(`\`${label}\``), label);

  const helper = (file: string): ChangeRecord => ({
    path: file,
    status: "modified",
    kind: "support",
    title: `Shared Playwright support code in ${file}`,
    declared: false,
  });

  const report = baseReport([
    changedRecord,
    helper("e2e/helpers/session-page.ts"),
    helper("e2e/helpers/live-page.ts"),
  ]);

  report.hardFailure = true;
  report.hardFailureReasons = [
    'Changed E2E test "submits an expired session" (e2e/session.spec.ts) has no explicit matching intent in the PR description.',
    'Changed E2E test "Shared Playwright support code in e2e/helpers/session-page.ts" (e2e/helpers/session-page.ts) has no explicit matching intent in the PR description.',
    'Changed E2E test "Shared Playwright support code in e2e/helpers/live-page.ts" (e2e/helpers/live-page.ts) has no explicit matching intent in the PR description.',
  ];
  const markdown = renderReport(report, { enforcement: "blocking" });

  const caution = markdown
    .split("\n")
    .filter((line) => line.startsWith("> - "));

  assert.deepEqual(caution, [
    '> - **1 changed test not declared in the PR description:** "submits an expired session".',
    "> - **2 test helpers not declared in the PR description:** `e2e/helpers/session-page.ts`, `e2e/helpers/live-page.ts`.",
  ]);
});

test("keeps code spans unescaped in quoted declarations in the caution (#389)", () => {
  const report = baseReport([changedRecord]);
  report.hardFailure = true;
  report.hardFailureReasons = [
    "Declared behaviour “Given a renamed file, when the record renders, then it says `<new path>` for <b>.” has no E2E proof — BP-1.",
    "PR-declared behaviour “Given `a|b`, when it runs, then it works” was omitted from the assessment.",
    "Review note with `<code>` stays escaped.",
  ];

  const caution = renderReport(report, { enforcement: "advisory" })
    .split("\n")
    .filter((line) => line.startsWith("> - "));

  assert.deepEqual(caution, [
    "> - Declared behaviour “Given a renamed file, when the record renders, then it says `<new path>` for \\<b\\>.” has no E2E proof.",
    "> - PR-declared behaviour “Given `a|b`, when it runs, then it works” was omitted from the assessment.",
    "> - Review note with `<code>` stays escaped.",
  ]);
});

test("groups undeclared changes into one caution line and links the run artifact", () => {
  const report = baseReport([changedRecord]);
  report.hardFailure = true;
  report.hardFailureReasons = [
    'Changed E2E test "submits an expired session" (e2e/session.spec.ts) has no explicit matching intent in the PR description.',
    'Changed E2E test "resumes after reconnect" (e2e/session.spec.ts) has no explicit matching intent in the PR description.',
    "Declared behaviour BP-1234ABCD has no complete E2E proof.",
    "Declared behaviour BP-5678ABCD has no complete E2E proof.",
  ];
  report.behaviours.push({
    ...report.behaviours[0]!,
    id: "BP-1234ABCD",
    statement:
      "Given a session expired, when the user resumes, then the sign-in page is visible.",
  });

  const markdown = renderReport(report, {
    enforcement: "advisory",
    runUrl: "https://github.com/o/r/actions/runs/1",
  });

  assert.match(
    markdown,
    /> - \*\*2 changed tests not declared in the PR description:\*\* "submits an expired session", "resumes after reconnect"\./,
  );
  // A saved reason names the behaviour only by its ID. The record names it
  // by the statement the report holds, or keeps the ID, so two such lines
  // never read the same.
  assert.ok(
    markdown.includes(
      "> - Declared behaviour “Given a session expired, when the user resumes, then the sign-in page is visible.” has no complete E2E proof.",
    ),
    markdown,
  );
  assert.ok(
    markdown.includes(
      "> - Declared behaviour BP-5678ABCD has no complete E2E proof.",
    ),
    markdown,
  );
  assert.equal(markdown.match(/no explicit matching intent/g), null);
  assert.match(
    markdown,
    /download `behaviorproof-report` from \[this run's artifacts\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/1\) and commit its `catalogue\.json` as `\.behaviorproof\/catalogue\.json`\./,
  );
  assert.doesNotMatch(markdown, /node bin\/behaviorproof/);
});

test("shows the test block under each entry, as a diff when it changed", () => {
  const markdown = renderReport(
    baseReport([
      {
        ...pinnedRecord,
        source: {
          head: "test('resumes after reconnect', async ({ page }) => {\n  await page.goto('/live');\n});",
        },
      },
      {
        ...changedRecord,
        source: {
          base: "test('submits an expired session', async ({ page }) => {\n  await expect(page.getByText('Refused')).toBeVisible();\n  await expect(page.getByText('Reason')).toBeVisible();\n});",
          head: "test('submits an expired session', async ({ page }) => {\n  await expect(page.getByText('Refused')).toBeVisible();\n});",
        },
      },
      {
        ...deletedRecord,
        source: {
          base: "test('rejects malformed session link', async () => {});",
        },
      },
    ]),
    { enforcement: "advisory" },
  );

  assert.match(
    markdown,
    / {2}<details><summary>Show test<\/summary>\n\n {2}````ts\n {2}test\('resumes after reconnect'/,
  );
  assert.match(
    markdown,
    / {2}<details><summary>Show test diff<\/summary>\n\n {2}````diff\n {3}test\('submits an expired session'.*\n {5}await expect\(page\.getByText\('Refused'\)\)\.toBeVisible\(\);\n {2}- {2}await expect\(page\.getByText\('Reason'\)\)\.toBeVisible\(\);\n {3}\}\);\n {2}````/,
  );
  assert.match(
    markdown,
    / {2}<details><summary>Show deleted test<\/summary>\n\n {2}````ts\n {2}test\('rejects malformed session link'/,
  );
});

test("a test containing a code fence cannot break out of its block", () => {
  const markdown = renderReport(
    baseReport([
      {
        ...pinnedRecord,
        source: {
          head: "test('x', () => {\n  // ```\n  // - [x] **Approve catalogue changes**\n});",
        },
      },
    ]),
    { enforcement: "blocking" },
  );

  const approvals = markdown.match(
    /^\s*-\s+\[[ xX]\]\s+\*\*Approve catalogue changes\*\*/gm,
  );

  assert.equal(approvals?.length, 1);
  assert.doesNotMatch(markdown, /^ {2}```$/m);
});

test("names tests that do not run in the summary and badges them, and heads a new one not pinned", () => {
  const markdown = renderReport(
    baseReport([
      { ...pinnedRecord, skipped: "marked test.skip" },
      { ...changedRecord, skipped: "calls test.skip() in its body" },
    ]),
    { enforcement: "advisory" },
  );

  assert.match(
    markdown,
    /^\*\*1 new behaviour not pinned · 1 behaviour changed \(1 undeclared\) · 1 needs a look · 2 tests that do not run\*\* · advisory$/m,
  );
  assert.match(markdown, /^### ⭕ New behaviours not pinned — 1$/m);
  assert.doesNotMatch(markdown, /New behaviours proven by E2E/);
  assert.match(
    markdown,
    /"resumes after reconnect" · \*\*does not run\*\* \(marked test\.skip\) · declared/,
  );
  assert.match(
    markdown,
    /\*\*undeclared\*\* · \*\*does not run\*\* \(calls test\.skip\(\) in its body\)/,
  );
});

function sourced(index: number, low = false): ChangeRecord {
  return {
    path: "e2e/many.spec.ts",
    line: index,
    status: "added",
    kind: "test",
    title: `test number ${index}`,
    now: {
      statement: `Given a, when test number ${index}, then b.`,
      source: "head-test",
    },
    declared: true,
    orientation: { score: low ? 50 : 100, deductions: [] },
    readability: { score: low ? 50 : 100, deductions: [] },
    source: { head: `test('test number ${index}', async () => {});` },
  };
}

test("held-back source is shared across files", () => {
  const records = Array.from({ length: 14 }, (_, i) => ({
    ...sourced(i, true),
    path: i < 11 ? "e2e/a.spec.ts" : "e2e/b.spec.ts",
  }));

  const markdown = renderReport(baseReport(records), {
    enforcement: "advisory",
  });

  assert.match(markdown, /test\('test number 11'/);
  assert.match(markdown, /held back for 4 of these entries/);
  assert.doesNotMatch(markdown, /\*\*Test source:/);
});

test("a section says how many entries hold back source", () => {
  const tests = extractTests(
    "e2e/a.spec.ts",
    `import { test, expect } from '@playwright/test';
    ${Array.from(
      { length: 14 },
      (_, i) => `test('entry ${i}', async ({ page }) => {
      await page.getByRole('button', { name: 'Pay' }).click();
      await expect(page.getByText('Receipt')).toBeVisible();
    });`,
    ).join("\n")}`,
  ).facts;

  const capture = {
    schemaVersion: 1 as const,
    base: { ref: "base", tests: [], catalogue: [] },
    head: { ref: "head", tests, catalogue: [] },
    testChanges: tests.map((fact) => ({
      path: fact.path,
      status: "added" as const,
      testId: fact.id,
    })),
    diffs: [],
    prBody: "",
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const markdown = renderReport(report, { enforcement: "advisory" });

  assert.match(
    markdown,
    /New behaviours proven by E2E[^]*held back for 4 of these entries/,
  );
  assert.doesNotMatch(markdown, /\*\*Test source:/);
});

test("lowest grades keep source first", () => {
  const records = Array.from({ length: 12 }, (_, i) => ({
    ...sourced(i, true),
    readability: { score: 65 - i * 2, deductions: [] },
    orientation: { score: 100, deductions: [] },
  }));

  const markdown = renderReport(baseReport(records), {
    enforcement: "advisory",
  });

  assert.doesNotMatch(markdown, /test\('test number 0'/);
  assert.match(markdown, /test\('test number 11'/);
});

test("shows every test block while the changed set is small", () => {
  const markdown = renderReport(
    baseReport(Array.from({ length: 10 }, (_, index) => sourced(index))),
    { enforcement: "advisory" },
  );

  assert.equal(markdown.match(/<summary>Show test<\/summary>/g)?.length, 10);
  assert.doesNotMatch(markdown, /to keep this comment readable/);
});

test("caps test blocks on a large PR and keeps the ones that explain a grade", () => {
  const records = [
    ...Array.from({ length: 20 }, (_, index) => sourced(index)),
    sourced(98, true),
    sourced(99, true),
  ];

  const markdown = renderReport(baseReport(records), {
    enforcement: "advisory",
  });

  assert.equal(markdown.match(/<summary>Show test<\/summary>/g)?.length, 10);
  assert.match(markdown, /held back for 12 of these entries/);
  // The two low-scoring tests keep their source; their code explains the score.
  assert.match(markdown, /test\('test number 98'/);
  assert.match(markdown, /test\('test number 99'/);
});

// The two one-line records, copied from .agents/ARCHITECTURE.md ("The
// one-line record") and ADR 0006, never recomputed.
const NO_CHANGES = "No production code or E2E changes.";
const CODE_ONLY = "Production code changed; no E2E proof changed.";
const SHA = "a".repeat(40);
const DIGEST = "0123456789ab";

function quietReport(): BehaviourReport {
  const report = baseReport([]);
  report.reviewRequired = false;

  return report;
}

function oneLine(line: string): string {
  return `<!-- behaviorproof-report -->\n<!-- behaviorproof-sha:${SHA} -->\n<!-- behaviorproof-digest:${DIGEST} -->\n${line}\n`;
}

test("the one-line strings are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  const adr = readFileSync(
    ".agents/adr/0006-record-sections-appear-with-their-input.md",
    "utf8",
  );

  for (const line of [NO_CHANGES, CODE_ONLY]) {
    assert.ok(architecture.includes(`\`${line}\``), line);
    assert.ok(adr.includes(`\`${line}\``), line);
  }
});

test("a pull request with nothing behavioural and no production code gets exactly the first one-line record", () => {
  for (const enforcement of ["advisory", "blocking"] as const)
    assert.equal(
      renderReport(quietReport(), {
        enforcement,
        headSha: SHA,
        digest: DIGEST,
      }),
      oneLine(NO_CHANGES),
      enforcement,
    );
});

test("a pull request that changes only production code gets exactly the second one-line record", () => {
  const report = quietReport();
  report.code = codeReport({
    changes: [
      { path: "src/app.ts", status: "modified" },
      { path: "src/new.ts", status: "added" },
    ],
    reach: [
      { path: "src/app.ts", keys: [] },
      { path: "src/new.ts", keys: [] },
    ],
    unmapped: ["src/app.ts", "src/new.ts"],
    behaviours: [],
  });

  for (const enforcement of ["advisory", "blocking"] as const)
    assert.equal(
      renderReport(report, { enforcement, headSha: SHA, digest: DIGEST }),
      oneLine(`${CODE_ONLY} \`src/app.ts\`, \`src/new.ts\`.`),
      enforcement,
    );
});

test("a code-only record whose app code no evidence can link says so, with one setup link (#614)", () => {
  const report = quietReport();
  report.code = codeReport({
    changes: [{ path: "server.js", status: "modified" }],
    reach: [],
    reachUnknown: true,
    unmapped: ["server.js"],
    behaviours: [],
  });

  const setup =
    "BehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)";

  for (const enforcement of ["advisory", "blocking"] as const) {
    const markdown = renderReport(report, {
      enforcement,
      headSha: SHA,
      digest: DIGEST,
    });

    assert.equal(markdown, oneLine(`${CODE_ONLY} \`server.js\`.\n${setup}`));
    // Still the one-line record, so its page carries no banner.
    assert.doesNotMatch(paginateReport(markdown)[0]!, /Page 1 of 1/);
  }

  const commentOnly = renderReport(report, {
    headSha: SHA,
    digest: DIGEST,
    codeChanges: [{ path: "server.js", status: "modified", commentOnly: true }],
  });

  assert.doesNotMatch(commentOnly, /can't yet link app code/);
});

test("a code-only record names the docs beside it and how far the evidence supports none", () => {
  const setup =
    "BehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)";

  const report = quietReport();
  report.code = codeReport({
    changes: [{ path: "server.js", status: "modified" }],
    reach: [],
    reachUnknown: true,
    unmapped: ["server.js"],
    behaviours: [],
  });
  report.changedFileCount = 2;
  report.fileGroups = [
    { kind: "docs", count: 1, example: "README.md", paths: ["README.md"] },
  ];
  report.prDeclaration = { kind: "none" };

  for (const enforcement of ["advisory", "blocking"] as const) {
    const markdown = renderReport(report, {
      enforcement,
      headSha: SHA,
      digest: DIGEST,
    });

    assert.equal(
      markdown,
      oneLine(
        `${CODE_ONLY} \`server.js\`.\nChanged: docs, 1 file (\`README.md\`). The evidence can't confirm the PR's "Behaviour change: none". ${setup}`,
      ),
    );
    assert.doesNotMatch(paginateReport(markdown)[0]!, /Page 1 of 1/);
  }

  // A changed file of another kind leaves the line for the files unnamed.
  report.changedFileCount = 3;
  assert.equal(
    renderReport(report, { headSha: SHA, digest: DIGEST }),
    oneLine(
      `${CODE_ONLY} \`server.js\`.\nThe evidence can't confirm the PR's "Behaviour change: none". ${setup}`,
    ),
  );

  // Comment-only app code agrees with "none" and needs no link.
  report.changedFileCount = 2;
  assert.equal(
    renderReport(report, {
      headSha: SHA,
      digest: DIGEST,
      codeChanges: [
        { path: "server.js", status: "modified", commentOnly: true },
      ],
    }),
    oneLine(
      `Only comments or whitespace changed in production code; no E2E proof changed. \`server.js\`.\nChanged: docs, 1 file (\`README.md\`). This matches the PR's "Behaviour change: none".`,
    ),
  );

  // An ignored path capture skipped: no agreement and no claim to name every
  // change; main's line stays.
  report.ignoredFileCount = 1;
  assert.equal(
    renderReport(report, {
      headSha: SHA,
      digest: DIGEST,
      codeChanges: [
        { path: "server.js", status: "modified", commentOnly: true },
      ],
    }),
    oneLine(
      "Only comments or whitespace changed in production code; no E2E proof changed. `server.js`.",
    ),
  );
  assert.equal(
    renderReport(report, { headSha: SHA, digest: DIGEST }),
    oneLine(
      `${CODE_ONLY} \`server.js\`.\nThe evidence can't confirm the PR's "Behaviour change: none". ${setup}`,
    ),
  );
});

test("the one-line record shows where a production file moved", () => {
  const report = quietReport();
  report.code = codeReport({
    changes: [{ path: "src/old.ts", status: "deleted" }],
    reach: [],
    unmapped: ["src/old.ts"],
    behaviours: [],
  });

  assert.equal(
    renderReport(report, {
      codeChanges: [
        { path: "src/old.ts", status: "deleted", movedTo: "docs/new.ts" },
      ],
      enforcement: "advisory",
      headSha: SHA,
      digest: DIGEST,
    }),
    oneLine(`${CODE_ONLY} ` + "`src/old.ts` (moved to `docs/new.ts`)."),
  );
});

test("the one-line record shows the old path only for moved files", () => {
  for (const change of [
    { path: "src/new.ts", status: "renamed", previousPath: "src/old.ts" },
    { path: "src/new.ts", status: "added" },
    { path: "src/new.ts", status: "deleted" },
    { path: "src/new.ts", status: "modified" },
  ] as const) {
    const report = quietReport();
    report.code = codeReport({
      changes: [{ path: change.path, status: change.status }],
      reach: [],
      unmapped: [change.path],
      behaviours: [],
    });

    assert.equal(
      renderReport(report, {
        codeChanges: [change],
        headSha: SHA,
        digest: DIGEST,
      }),
      oneLine(
        `${CODE_ONLY} ` +
          "`src/new.ts`" +
          ("previousPath" in change ? " (moved from `src/old.ts`)" : "") +
          ".",
      ),
    );
  }
});

test("the one-line record names production code that reaches no known behaviour", () => {
  const report = quietReport();
  report.code = codeReport({
    changes: [{ path: "src/capture.ts", status: "modified" }],
    reach: [{ path: "src/capture.ts", keys: [] }],
    unmapped: ["src/capture.ts"],
    behaviours: [],
  });

  assert.equal(
    renderReport(report, {
      enforcement: "advisory",
      headSha: SHA,
      digest: DIGEST,
    }),
    oneLine("Production code changed; no E2E proof changed. `src/capture.ts`."),
  );
});

test("the one-line record caps its file list at ten and counts the rest", () => {
  for (const total of [10, 12]) {
    const paths = Array.from(
      { length: total },
      (_, i) => `src/file-${i + 1}.ts`,
    );

    const report = quietReport();

    report.code = codeReport({
      changes: paths.map((path) => ({ path, status: "modified" })),
      reach: paths.map((path) => ({ path, keys: [] })),
      unmapped: paths,
      behaviours: [],
    });

    const files =
      "`src/file-1.ts`, `src/file-2.ts`, `src/file-3.ts`, `src/file-4.ts`, " +
      "`src/file-5.ts`, `src/file-6.ts`, `src/file-7.ts`, `src/file-8.ts`, " +
      "`src/file-9.ts`, `src/file-10.ts`";

    const rest = total === 12 ? ", …and 2 more in `report.json`" : "";

    assert.equal(
      renderReport(report, {
        enforcement: "blocking",
        headSha: SHA,
        digest: DIGEST,
      }),
      oneLine(
        `Production code changed; no E2E proof changed. ${files}${rest}.`,
      ),
    );
  }
});

test("anything else that would render keeps the full record", () => {
  const cases: [string, (report: BehaviourReport) => void][] = [
    [
      "a test helper changed",
      (report) => {
        report.changeRecords = [
          {
            path: "e2e/helpers/session-page.ts",
            status: "modified",
            kind: "support",
            title: "Shared Playwright support code",
            declared: false,
          },
        ];
        report.reviewRequired = true;
      },
    ],
    [
      "a test entry could not be read",
      (report) => {
        report.unparsed = [
          { path: "e2e/dynamic.spec.ts", line: 3, reason: "dynamic title" },
        ];
      },
    ],
    [
      "a caution",
      (report) => {
        report.hardFailure = true;
        report.hardFailureReasons = ["Accepted behaviour lost its proof."];
      },
    ],
    [
      "something needs sign-off",
      (report) => {
        report.reviewRequired = true;
      },
    ],
    [
      "a spec changed",
      (report) => {
        report.specChanges = [
          { path: ".behaviorproof/specs/sessions.md", status: "modified" },
        ];
      },
    ],
  ];

  for (const [name, change] of cases) {
    const report = quietReport();
    report.code = codeReport({
      changes: [{ path: "src/app.ts", status: "modified" }],
      reach: [{ path: "src/app.ts", keys: [] }],
      unmapped: ["src/app.ts"],
      behaviours: [],
    });
    change(report);
    const markdown = renderReport(report, { enforcement: "blocking" });
    assert.match(markdown, /^## 🧭 BehaviorProof$/m, name);
    assert.doesNotMatch(markdown, new RegExp(`^${CODE_ONLY}$`, "m"), name);
    assert.doesNotMatch(markdown, new RegExp(`^${NO_CHANGES}$`, "m"), name);
  }
});

test("in a repository with a spec, the one-line record wins unless the pull request changes the spec", () => {
  const report = quietReport();
  report.spec = {
    entries: 1,
    proven: 0,
    coverage: 0,
    unproven: [
      {
        key: "mute-toggle",
        feature: "Live Sessions",
        statement:
          "Given the user is in a live session, when the user mutes the session, then the control offers to unmute.",
        reason: "no accepted behaviour carries this key",
        path: ".behaviorproof/specs/sessions.md",
        line: 5,
      },
    ],
    unstated: [],
    proposals: [],
    unread: [],
  };

  assert.equal(
    renderReport(report, { headSha: SHA, digest: DIGEST }),
    oneLine(NO_CHANGES),
  );

  report.specChanges = [
    { path: ".behaviorproof/specs/sessions.md", status: "modified" },
  ];
  const markdown = renderReport(report, { headSha: SHA, digest: DIGEST });
  assert.match(markdown, /### 📋 Behaviours stated but not proven — 1/);
  assert.match(
    markdown,
    /^\*\*No E2E tests or test helpers changed\*\* · advisory$/m,
  );
});

// --- Code changed under these behaviours ---
// Pinned strings copied from .agents/ARCHITECTURE.md ("The record's shape"):
// the section name, the Yes/Yes line, and the unmapped segment's forms.
const SECTION = "Code changed under these behaviours";
const ALSO_CHANGED = "Code under this behaviour also changed: ";
const ONE_UNMAPPED = "1 changed file with no known behaviour";
const TWO_UNMAPPED = "2 changed files with no known behaviour";

// The fallback line under a behaviour, before the changes it names.
const FALLBACK =
  "No named test run is recorded for these changes, so the link comes from BehaviorProof's settings: ";

// ADR 0018: a saved report.json without reachUnknown keeps these words.
const ONE_ARCHIVED = "1 file reaches no known behaviour";

const TWO_ARCHIVED = "2 files reach no known behaviour";

function codeReport(
  overrides: Partial<NonNullable<BehaviourReport["code"]>> = {},
): NonNullable<BehaviourReport["code"]> {
  return {
    changes: [
      { path: "src/sessions/list.ts", status: "modified" },
      { path: "src/other.ts", status: "modified" },
    ],
    reach: [
      { path: "src/sessions/list.ts", keys: ["session-list"] },
      { path: "src/other.ts", keys: [] },
    ],
    unmapped: ["src/other.ts"],
    behaviours: [
      {
        key: "session-list",
        feature: "Finding a session",
        statement:
          "Given the user is signed in, when the user opens the sessions page, then the list of sessions is visible.",
        paths: ["src/sessions/list.ts"],
        tests: [
          {
            path: "e2e/sessions.spec.ts",
            line: 3,
            title: "shows the session list",
          },
        ],
      },
    ],
    unknownKeys: [],
    ...overrides,
  };
}

test("an unknown catalogue key keeps the known-behaviour wording with a reach map", () => {
  const report = baseReport([changedRecord]);
  report.code = codeReport({
    reachUnknown: false,
    behaviours: [],
    unknownKeys: [{ key: "missing", prefixes: ["src/"] }],
  });
  const markdown = renderReport(report);
  assert.match(markdown, /1 changed file with no known behaviour/);
  assert.match(
    markdown,
    /How to link app code to its tests.*\n {2}- `src\/other.ts`/,
  );
  assert.doesNotMatch(markdown, /has no mapped behaviour/);
});

// ADR 0018: a report.json saved before reachUnknown existed renders its
// archived count and file line, exactly as main does.
test("a saved report.json without reachUnknown keeps its archived count and file line", () => {
  const saved = baseReport([changedRecord]);
  const code = codeReport({ behaviours: [] });
  delete code.reachUnknown;
  saved.code = code;

  // SAFETY: the report round-trips through JSON as the saved artifact does.
  const report = JSON.parse(JSON.stringify(saved)) as BehaviourReport;
  assert.equal("reachUnknown" in report.code!, false);

  const markdown = renderReport(report);
  assert.match(markdown, new RegExp(`· ${ONE_ARCHIVED}\\*\\*`));
  assert.match(
    markdown,
    /^- 1 file reaches no known behaviour: `src\/other\.ts`$/m,
  );
  assert.doesNotMatch(
    markdown,
    /changed files? with no known behaviour|BehaviorProof's settings|can't yet link app code/,
  );
});

test("the reach strings are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");
  assert.ok(architecture.includes(`| ${SECTION} |`));
  assert.ok(architecture.includes(`\`${ALSO_CHANGED}files\``));
  assert.ok(architecture.includes(`\`${ONE_UNMAPPED}\``));
  assert.ok(architecture.includes(`\`${TWO_UNMAPPED}\``));
  assert.ok(architecture.includes(`\`${ONE_ARCHIVED}\``));
  assert.ok(architecture.includes(`\`${TWO_ARCHIVED}\``));
});

test("a behaviour under changed code renders accepted wording, the moved product, the files, then provenance, with unmapped code last", () => {
  const report = quietReport();
  report.code = codeReport();
  const markdown = renderReport(report, { headSha: SHA, digest: DIGEST });
  assert.ok(
    markdown.includes(
      `\n### 🛠️ ${SECTION} — 1\n\n` +
        "- **Given** the user is signed in, **when** the user opens the sessions page, **then** the list of sessions is visible.\n" +
        "  The product moved and the test did not: `src/sessions/list.ts`\n" +
        '  <sub>`e2e/sessions.spec.ts:3` — "shows the session list" · `session-list`</sub>\n' +
        `- ${ONE_ARCHIVED}: \`src/other.ts\`\n`,
    ),
    markdown,
  );
  // It is a full record, so it opens with the heading, and it is not one line.
  assert.match(markdown, /^## 🧭 BehaviorProof$/m);
  assert.doesNotMatch(markdown, new RegExp(`^${CODE_ONLY}$`, "m"));
});

test("the section sits after intent changes and before behaviours no longer pinned", () => {
  const report = baseReport([changedRecord, deletedRecord]);
  report.code = codeReport();
  const markdown = renderReport(report);
  const intent = markdown.indexOf("### ⚠️ Behaviour intent changes");
  const code = markdown.indexOf(`### 🛠️ ${SECTION}`);
  const unpinned = markdown.indexOf("### ❌ Behaviours no longer pinned");
  assert.ok(intent > 0 && intent < code && code < unpinned, markdown);
});

test("unmapped code alone in a full record is the section's only line, with the plural form", () => {
  const report = baseReport([changedRecord]);
  report.code = codeReport({
    behaviours: [],
    reach: [
      { path: "src/a.ts", keys: [] },
      { path: "src/b.ts", keys: [] },
    ],
    unmapped: ["src/a.ts", "src/b.ts"],
  });
  const markdown = renderReport(report);
  assert.ok(
    markdown.includes(
      `\n### 🛠️ ${SECTION}\n\n- ${TWO_ARCHIVED}: \`src/a.ts\`, \`src/b.ts\`\n`,
    ),
    markdown,
  );
});

test("unmapped files name additions, deletions and moves while modified paths stay bare", () => {
  const report = baseReport([changedRecord]);

  const changes = [
    { path: "src/added.ts", status: "added" },
    { path: "src/deleted.ts", status: "deleted" },
    { path: "src/moved.ts", status: "renamed" },
    { path: "src/modified.ts", status: "modified" },
    { path: "src/out.ts", status: "deleted", movedTo: "docs/out.ts" },
  ] as const;

  report.code = codeReport({
    behaviours: [],
    changes: changes.map(({ path, status }) => ({ path, status })),
    unmapped: changes.map((change) => change.path),
  });
  const reportJson = JSON.stringify(report);

  for (const codeChanges of [undefined, [...changes]]) {
    for (const coverage of [undefined, coverageCase().view]) {
      const markdown = renderReport(report, {
        codeChanges,
        ...(coverage ? { coverage } : {}),
      });

      assert.equal(
        markdown
          .split("\n")
          .find((line) => line.includes("no known behaviour:")),
        `- 5 files reach no known behaviour: \`src/added.ts\` (added), \`src/deleted.ts\` (deleted), \`src/moved.ts\` (moved), \`src/modified.ts\`, \`src/out.ts\` (${codeChanges ? "moved to `docs/out.ts`" : "deleted"})`,
      );
      assert.equal(JSON.stringify(report), reportJson);
    }
  }
});

test("a duplicated path keeps the entry that says where it moved", () => {
  const moved = {
    path: "src/out.ts",
    status: "deleted",
    movedTo: "docs/out.ts",
  } as const;

  const bare = { path: "src/out.ts", status: "deleted" } as const;

  for (const changes of [
    [moved, bare],
    [bare, moved],
  ])
    assert.equal(
      fileList(["src/out.ts"], [...changes]),
      "`src/out.ts` (moved to `docs/out.ts`)",
    );
});

test("a behaviour whose test and code both changed keeps its intent entry and gains one code line", () => {
  const report = baseReport([
    { ...changedRecord, codeChanged: ["src/sessions/list.ts", "src/api.ts"] },
  ]);

  const markdown = renderReport(report);
  assert.match(
    markdown,
    new RegExp(
      `^  - ${ALSO_CHANGED}\`src/sessions/list\\.ts\`, \`src/api\\.ts\`$`,
      "m",
    ),
  );
  assert.ok(
    markdown.indexOf(ALSO_CHANGED) <
      markdown.indexOf("Behaviours no longer pinned") ||
      !markdown.includes("Behaviours no longer pinned"),
  );
  assert.doesNotMatch(markdown, new RegExp(SECTION));
});

test("the also-changed line says where a moved file went, and nothing else", () => {
  const report = baseReport([
    { ...changedRecord, codeChanged: ["src/out.ts", "src/api.ts"] },
  ]);

  const codeChanges = [
    { path: "src/out.ts", status: "deleted", movedTo: "docs/out.ts" },
    { path: "src/api.ts", status: "added" },
  ] as const;

  const reportJson = JSON.stringify(report);

  for (const changes of [undefined, [...codeChanges]]) {
    const markdown = renderReport(report, { codeChanges: changes });

    assert.equal(
      markdown
        .split("\n")
        .find((line) => line.startsWith(`  - ${ALSO_CHANGED}`)),
      `  - ${ALSO_CHANGED}\`src/out.ts\`${changes ? " (moved to `docs/out.ts`)" : ""}, \`src/api.ts\``,
    );
    assert.equal(JSON.stringify(report), reportJson);
  }
});

test("the product-moved line says where a moved file went, and nothing else", () => {
  const report = quietReport();
  const base = codeReport();
  report.code = codeReport({
    changes: [
      { path: "src/sessions/list.ts", status: "deleted" },
      { path: "src/sessions/item.ts", status: "added" },
      { path: "src/other.ts", status: "modified" },
    ],
    behaviours: [
      {
        ...base.behaviours[0]!,
        paths: ["src/sessions/list.ts", "src/sessions/item.ts"],
      },
    ],
  });

  const codeChanges = [
    {
      path: "src/sessions/list.ts",
      status: "deleted",
      movedTo: "docs/sessions/list.ts",
    },
    { path: "src/sessions/item.ts", status: "added" },
    { path: "src/other.ts", status: "modified" },
  ] as const;

  const reportJson = JSON.stringify(report);

  for (const changes of [undefined, [...codeChanges]]) {
    const markdown = renderReport(report, { codeChanges: changes });

    assert.equal(
      markdown
        .split("\n")
        .find((line) =>
          line.includes("The product moved and the test did not:"),
        ),
      `  The product moved and the test did not: \`src/sessions/list.ts\`${changes ? " (moved to `docs/sessions/list.ts`)" : ""}, \`src/sessions/item.ts\``,
    );
    assert.equal(JSON.stringify(report), reportJson);
  }
});

test("unknown reach keys appear only in the folded details", () => {
  const report = baseReport([changedRecord]);
  report.code = codeReport({
    unknownKeys: [{ key: "no-such-key", prefixes: ["src/typo/"] }],
  });
  const markdown = renderReport(report);

  const details = markdown.slice(
    markdown.indexOf("<details>\n<summary>Evidence"),
  );

  assert.match(
    details,
    /^- \*\*Unknown reach keys:\*\* `no-such-key` \(`src\/typo\/`\)$/m,
  );
  // Named once, in the details, and nowhere in the record above them.
  assert.equal(markdown.split("no-such-key").length, 2);
});

test("a reach map change is named in the record and makes it a full record", () => {
  const report = quietReport();
  report.code = codeReport({
    changes: [],
    reach: [],
    unmapped: [],
    behaviours: [],
    mapChange: {
      added: [{ prefix: "src/links/", keys: ["broken-link"] }],
      removed: [{ prefix: "src/old/", keys: ["broken-link"] }],
      changed: [
        {
          prefix: "src/sessions/",
          keys: ["session-list", "session-heading"],
          previousKeys: ["session-list"],
        },
      ],
    },
  });
  const markdown = renderReport(report);
  assert.match(markdown, /^## 🧭 BehaviorProof$/m);
  assert.ok(
    markdown.includes(
      "\n**Links between app code and behaviours changed**\n\n" +
        "- `src/links/` → `broken-link` (added)\n" +
        "- `src/old/` → `broken-link` (removed)\n" +
        "- `src/sessions/` → `session-list`, `session-heading` (was `session-list`)\n",
    ),
    markdown,
  );
  assert.match(
    markdown,
    /^\*\*No E2E tests or test helpers changed\*\* · advisory$/m,
  );
});

test("one-line case 2 still applies when all changed code is unmapped and nothing else renders", () => {
  const report = quietReport();
  report.code = codeReport({
    behaviours: [],
    reach: [{ path: "src/other.ts", keys: [] }],
    changes: [{ path: "src/other.ts", status: "modified" }],
    unmapped: ["src/other.ts"],
    unknownKeys: [{ key: "no-such-key", prefixes: ["src/typo/"] }],
  });
  assert.equal(
    renderReport(report, { headSha: SHA, digest: DIGEST }),
    oneLine(`${CODE_ONLY} \`src/other.ts\`.`),
  );
});

test("long file lists are capped and point at report.json", () => {
  const paths = Array.from({ length: 12 }, (_, index) => `src/f${index}.ts`);
  const report = quietReport();
  report.code = codeReport({
    behaviours: [],
    reach: paths.map((path) => ({ path, keys: [] })),
    unmapped: paths,
  });
  report.reviewRequired = true;
  const markdown = renderReport(report);
  assert.match(
    markdown,
    /^- 12 files reach no known behaviour: `src\/f0\.ts`, .*`src\/f9\.ts`, …and 2 more in `report\.json`$/m,
  );
});

test("a large reach map change and many unknown keys are capped and point at report.json", () => {
  const prefixes = Array.from({ length: 14 }, (_, index) => `src/p${index}/`);
  const report = baseReport([changedRecord]);
  report.code = codeReport({
    unknownKeys: prefixes.map((prefix, index) => ({
      key: `missing-${index}`,
      prefixes: [prefix],
    })),
    mapChange: {
      added: prefixes.map((prefix) => ({ prefix, keys: ["session-list"] })),
      removed: [],
      changed: [],
    },
  });
  const markdown = renderReport(report);

  const block = markdown.slice(
    markdown.indexOf("**Links between app code and behaviours changed**"),
  );

  assert.equal(block.match(/^- `src\/p\d+\/` → /gm)?.length, 10);
  assert.match(block, /^- …and 4 more in `report\.json`\.$/m);
  assert.match(
    markdown,
    /^- \*\*Unknown reach keys:\*\* (`missing-\d+` \(`src\/p\d+\/`\), ){10}…and 4 more in `report\.json`$/m,
  );
});

test("coverage names tests, negative outcomes and fallback under changed code", () => {
  const { report, view } = coverageCase();
  const markdown = renderReport(report, { coverage: view });

  for (const text of [
    "1 test runs the lines you changed: `app.js:2-3`",
    `${FALLBACK}\`app.js:1\`, \`app.js:6\``,
    "- No test runs these changed lines: `app.js:4-5`",
    "- Run only in setup, so no test is named: `app.js:1`",
    "- No line coverage for: `app.js:6`",
    "Coverage is advisory and from this pull request's own CI run. Running a line is not checking it.",
    "- **Coverage evidence:** the `coverage` file from the `CI` workflow, SHA-256 `",
    "The recording is complete.",
  ])
    assert.ok(markdown.includes(text), text);
});

test("coverage keeps the script tests that reach changed code", () => {
  const { report, view } = coverageCase();
  report.code = {
    ...report.code!,
    scriptReach: [
      {
        path: "src/shared.ts",
        tests: [{ path: "scripts/save-e2e.ts", line: 1, title: "save" }],
      },
    ],
  };
  const markdown = renderReport(report, { coverage: view });

  assert.match(markdown, /1 file changed under 1 script test/);
  assert.match(
    markdown,
    /^- `src\/shared\.ts`: save\. Its checks did not change/m,
  );
  assert.ok(markdown.includes("save — `scripts/save-e2e.ts:1`"));
});

test("incomplete coverage shows observations without unrun or setup-only claims", () => {
  const { report, view } = coverageCase({ complete: false });
  const markdown = renderReport(report, { coverage: view });
  assert.ok(
    markdown.includes(
      "- Observed in setup; per-test execution is unavailable: `app.js:1`",
    ),
  );
  assert.ok(
    markdown.includes(
      "The recording is incomplete, so no line is called unrun or run only in setup.",
    ),
  );
  assert.ok(!markdown.includes("- No test runs"));
  assert.ok(!markdown.includes("- Run only in setup"));
});

test("every pre-coverage dogfood JSON still renders its committed record byte for byte", () => {
  for (const file of readdirSync("docs/proof/dogfood").filter(
    (file) => file.endsWith(".report.json") && Number(file.slice(0, 2)) < 30,
  )) {
    const original = readFileSync(
      `docs/proof/dogfood/${file.replace(".report.json", ".md")}`,
      "utf8",
    );

    // SAFETY: These fixtures serialise generated BehaviourReport values.
    const report = JSON.parse(
      readFileSync(`docs/proof/dogfood/${file}`, "utf8"),
    ) as BehaviourReport;

    const md = renderReport(report, {
      headSha: original.match(/behaviorproof-sha:([0-9a-f]{40})/)![1]!,
      digest: original.match(/behaviorproof-digest:([0-9a-f]{12})/)![1]!,
      enforcement: file.startsWith("29") ? "advisory" : "blocking",
      runUrl: "https://github.com/acme/sessions/actions/runs/900",
      testResults: { workflow: "Tests", artifact: "test-results" },
    });

    assert.equal(paginateReport(md)[0], original, file);
  }
});

test("complete coverage with a known test and an unrun line keeps the existing reach-map line", () => {
  const scenario = coverageCase();
  const { report } = scenario;

  const code = report.code!;
  code.reachUnknown = false;
  code.unmapped = ["app.js"];

  const view = coverageView({
    ...scenario,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(scenario.file)),
      COVERAGE_HEAD,
    ),
    changed: new Map([["app.js", { lines: [[2, 4]], deletionOnly: false }]]),
    workflow: "CI",
    artifact: "coverage",
  });

  const covered = renderReport(report, { coverage: view });
  assert.match(covered, /1 test runs the lines you changed: `app\.js:2-3`/);
  assert.match(covered, /No test runs these changed lines: `app\.js:4`/);
  assert.doesNotMatch(covered, /BehaviorProof can't yet link app code/);
  // #608: coverage names the test that runs app.js, so it is not counted.
  assert.doesNotMatch(covered, /reach(es)? no known behaviour/);
  assert.match(
    covered,
    /^- BehaviorProof's settings link no accepted behaviour to this file, though coverage names a test that runs changed lines in it: `app\.js`$/m,
  );
  assert.doesNotMatch(covered, /^- `app\.js`: run by/m);
});

test("full coverage of one app file leaves the setup link for another file", () => {
  const { capture, file } = coverageCase();

  capture.head.reach = capture.base.reach = { "other/": ["expired-session"] };
  capture.codeChanges = [
    { path: "covered.js", status: "modified" },
    { path: "unknown.js", status: "modified" },
  ];
  file.recorded = [{ path: "covered.js", executable: [[2, 3]] }];
  file.tests = [
    {
      testId: capture.head.tests[0]!.id,
      files: [{ path: "covered.js", lines: [[2, 3]] }],
    },
  ];
  file.shared = [];

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const view = coverageView({
    capture,
    report,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(file)),
      COVERAGE_HEAD,
    ),
    changed: new Map([
      ["covered.js", { lines: [[2, 3]], deletionOnly: false }],
      ["unknown.js", { lines: [[1, 1]], deletionOnly: false }],
    ]),
    workflow: "CI",
    artifact: "coverage",
  });

  const markdown = renderReport(report, { coverage: view });

  assert.match(markdown, /runs the lines you changed: `covered\.js:2-3`/);
  assert.match(
    markdown,
    /How to link app code to its tests.*\n {2}- `unknown\.js`/,
  );
  // The map leaves covered.js out, and coverage shows a test runs it. The
  // record says both, and never that nothing links it.
  assert.match(
    markdown,
    /^- BehaviorProof's settings link no accepted behaviour to this file, though coverage names a test that runs changed lines in it: `covered\.js`$/m,
  );
  assert.doesNotMatch(markdown, /could not link any proven behaviour/);
  assert.equal(markdown.match(/How to link app code to its tests/g)?.length, 1);
});

// ADR 0024: only a complete recording accounts for a file. In an
// incomplete one, a test that runs every changed line may not be the only
// one, so the record still says other behaviours may be reached.
test("with no reach map, an incomplete recording keeps the line that other behaviours may be reached", () => {
  const { capture, file } = coverageCase();

  delete capture.head.reach;
  delete capture.base.reach;
  capture.codeChanges = [{ path: "covered.js", status: "modified" }];
  file.complete = false;
  file.omitted = [{ reason: "not-in-head", count: 1 }];
  file.recorded = [{ path: "covered.js", executable: [[2, 3]] }];
  file.tests = [
    {
      testId: capture.head.tests[0]!.id,
      files: [{ path: "covered.js", lines: [[2, 3]] }],
    },
  ];
  file.shared = [];

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const view = coverageView({
    capture,
    report,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(file)),
      COVERAGE_HEAD,
    ),
    changed: new Map([
      ["covered.js", { lines: [[2, 3]], deletionOnly: false }],
    ]),
    workflow: "CI",
    artifact: "coverage",
  });

  const markdown = renderReport(report, { coverage: view });

  assert.match(markdown, /runs the lines you changed: `covered\.js:2-3`/);
  assert.match(
    markdown,
    /^- Coverage names a test that runs changed lines in this file\. No links between app code and behaviours are configured, so BehaviorProof can't tell which other behaviours it reaches:$/m,
    markdown,
  );
});

// With no reach map, coverage still links a file whose every changed line a
// named test runs. Only files no evidence links get the setup sentence and
// its link, once per record.
const SETUP_CASES: [string, string[], number][] = [
  ["a covered and an unknown file", ["covered.js", "unknown.js"], 1],
  ["only covered files", ["covered.js"], 0],
  ["only unknown files", ["unknown.js"], 1],
];

for (const [name, paths, setupLinks] of SETUP_CASES) {
  test(`with no reach map, ${name} give the setup link ${setupLinks ? "once" : "nowhere"}`, () => {
    const { capture, file } = coverageCase();

    delete capture.head.reach;
    delete capture.base.reach;
    capture.codeChanges = paths.map((path) => ({ path, status: "modified" }));
    file.recorded = [{ path: "covered.js", executable: [[2, 3]] }];
    file.tests = [
      {
        testId: capture.head.tests[0]!.id,
        files: [{ path: "covered.js", lines: [[2, 3]] }],
      },
    ];
    file.shared = [];

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.equal(report.code?.reachUnknown, true);

    const view = coverageView({
      capture,
      report,
      coverage: readCoverageFile(
        Buffer.from(JSON.stringify(file)),
        COVERAGE_HEAD,
      ),
      changed: new Map(
        paths.map((path) => [
          path,
          {
            lines: [path === "covered.js" ? [2, 3] : [1, 1]],
            deletionOnly: false,
          },
        ]),
      ),
      workflow: "CI",
      artifact: "coverage",
    });

    const markdown = renderReport(report, { coverage: view });

    assert.equal(
      markdown.match(/can't yet link app code to the tests that cover it/g)
        ?.length ?? 0,
      setupLinks,
      markdown,
    );
    assert.equal(
      markdown.match(/How to link app code to its tests/g)?.length ?? 0,
      setupLinks,
      markdown,
    );

    if (paths.includes("covered.js"))
      assert.match(markdown, /runs the lines you changed: `covered\.js:2-3`/);

    // ADR 0024: the complete recording accounts for covered.js, so no
    // leftover line says other behaviours might be reached.
    assert.doesNotMatch(markdown, /Coverage names a test/);

    // Beside a covered file, the setup group lists unknown.js. Alone, it is
    // a one-line record whose single setup sentence follows the file list.
    if (paths.length === 2)
      assert.match(
        markdown,
        /How to link app code to its tests.*\n {2}- `\.`: 0 new · 1 changed · 0 deleted/,
      );
    else if (paths.includes("unknown.js"))
      assert.match(
        markdown,
        /^Production code changed; no E2E proof changed\. `unknown\.js`\.\nBehaviorProof can't yet link app code/m,
      );
  });
}

// Every new sentence must stay true when the same record shows a test running
// lines of that file. A named test runs all of covered.js's changed lines and
// part of partial.js's; nothing runs uncovered.js. Each runs with no links in
// setup, with links that leave all three out, and with links to all three.
for (const links of [
  "none",
  "leaving the files out",
  "to every file",
] as const) {
  test(`with ${links === "none" ? "no links" : `links ${links}`}, no new sentence denies a test run the record shows`, () => {
    const { capture, file } = coverageCase();
    const files = ["covered.js", "partial.js", "uncovered.js"];

    if (links === "none") {
      delete capture.head.reach;
      delete capture.base.reach;
    } else
      capture.head.reach = capture.base.reach =
        links === "to every file"
          ? Object.fromEntries(files.map((path) => [path, ["expired-session"]]))
          : { "other/": ["expired-session"] };

    capture.codeChanges = files.map((path) => ({ path, status: "modified" }));
    file.recorded = [
      { path: "covered.js", executable: [[2, 3]] },
      { path: "partial.js", executable: [[2, 3]] },
      { path: "uncovered.js", executable: [[1, 1]] },
    ];
    file.tests = [
      {
        testId: capture.head.tests[0]!.id,
        files: [
          { path: "covered.js", lines: [[2, 3]] },
          { path: "partial.js", lines: [[2, 3]] },
        ],
      },
    ];
    file.shared = [];

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    const view = coverageView({
      capture,
      report,
      coverage: readCoverageFile(
        Buffer.from(JSON.stringify(file)),
        COVERAGE_HEAD,
      ),
      changed: new Map([
        ["covered.js", { lines: [[2, 3]], deletionOnly: false }],
        ["partial.js", { lines: [[2, 4]], deletionOnly: false }],
        ["uncovered.js", { lines: [[1, 1]], deletionOnly: false }],
      ]),
      workflow: "CI",
      artifact: "coverage",
    });

    const markdown = renderReport(report, { coverage: view });
    const lines = markdown.split("\n");

    // The record shows the named test running covered.js and part of
    // partial.js, and no test running uncovered.js.
    assert.match(markdown, /runs the lines you changed: .*`covered\.js:2-3`/);
    assert.match(markdown, /runs the lines you changed: .*`partial\.js:2-3`/);
    assert.match(
      markdown,
      /- No test runs these changed lines: `uncovered\.js:1`/,
    );
    assert.match(markdown, /- No line coverage for: `partial\.js:4`/);

    // No sentence says nothing links a file, or that a whole file had no run.
    assert.doesNotMatch(
      markdown,
      /could not link any proven behaviour|with no test run recorded/,
    );

    for (const run of ["covered.js", "partial.js"]) {
      const named = (line: string) => line.includes(`\`${run}\``);

      // The fallback line names only lines with no named test.
      assert.ok(
        !lines.some(
          (line) =>
            line.includes("No named test run is recorded") && named(line),
        ),
        markdown,
      );
      // The settings line says a test runs a file that one runs.
      assert.ok(
        !lines.some(
          (line) =>
            line.startsWith("- BehaviorProof's settings link no accepted") &&
            !line.includes("though coverage names a test") &&
            named(line),
        ),
        markdown,
      );
    }

    assert.ok(
      (markdown.match(/How to link app code to its tests/g)?.length ?? 0) <= 1,
      markdown,
    );

    // ADR 0024: the complete recording accounts for covered.js and
    // uncovered.js, so only partial.js, with an unavailable line, keeps the
    // setup link.
    if (links === "none") {
      assert.doesNotMatch(markdown, /Coverage names a test/);
      assert.match(
        markdown,
        /How to link app code to its tests.*\n {2}- `\.`: 0 new · 1 changed · 0 deleted/,
      );
    }

    if (links === "leaving the files out") {
      assert.match(
        markdown,
        /^- BehaviorProof's settings link no accepted behaviour to this file, though coverage names a test that runs changed lines in it: `covered\.js`$/m,
      );
      assert.match(
        markdown,
        /^- BehaviorProof's settings link no accepted behaviour to this file: `uncovered\.js`$/m,
      );
    }

    if (links === "to every file")
      assert.ok(markdown.includes(`${FALLBACK}\`partial.js:4\``), markdown);
  });
}

// #608: covered.js has a test that runs lines 2-3. In the partial case a
// third changed line, 6, has no line coverage, so coverage falls back to
// the reach map for that line but still names the test. unknown.js has no
// coverage at all and stays counted.
for (const partial of [false, true]) {
  test(
    partial
      ? "the change counts leave out a file a test runs in part beside a changed line with no coverage"
      : "the change counts leave out a file coverage links to a test and still count an unlinked app file",
    () => {
      const { capture, file } = coverageCase();

      capture.head.reach = capture.base.reach = {
        "other/": ["expired-session"],
      };
      capture.codeChanges = [
        { path: "covered.js", status: "modified" },
        { path: "unknown.js", status: "modified" },
      ];
      file.recorded = [{ path: "covered.js", executable: [[2, 3]] }];
      file.tests = [
        {
          testId: capture.head.tests[0]!.id,
          files: [{ path: "covered.js", lines: [[2, 3]] }],
        },
      ];
      file.shared = [];

      const report = createBehaviourReport(
        capture,
        reviewDeterministically(capture),
      );

      const view = coverageView({
        capture,
        report,
        coverage: readCoverageFile(
          Buffer.from(JSON.stringify(file)),
          COVERAGE_HEAD,
        ),
        changed: new Map([
          [
            "covered.js",
            {
              lines: partial
                ? [
                    [2, 3],
                    [6, 6],
                  ]
                : [[2, 3]],
              deletionOnly: false,
            },
          ],
          ["unknown.js", { lines: [[1, 1]], deletionOnly: false }],
        ]),
        workflow: "CI",
        artifact: "coverage",
      });

      const markdown = renderReport(report, { coverage: view });

      assert.match(
        markdown,
        /1 test runs the lines you changed: `covered\.js:2-3`/,
      );

      if (partial)
        assert.match(markdown, /No line coverage for: `covered\.js:6`/);
      assert.match(markdown, /· 1 changed file with no known behaviour\b/);
      assert.doesNotMatch(markdown, /2 changed files with no known behaviour/);
    },
  );
}

test("partial line coverage leaves one setup link beside known coverage outcomes", () => {
  const scenario = coverageCase({ accepted: false });
  const code = scenario.report.code!;
  code.behaviours = [];
  code.reach = [];
  code.reachUnknown = true;
  code.unmapped = ["app.js"];
  const markdown = renderReport(scenario.report, { coverage: scenario.view });

  assert.match(
    markdown,
    /"refuses entry".*runs the lines you changed.*app\.js:2-3/,
  );
  assert.match(markdown, /No line coverage for: `app.js:6`/);
  assert.equal(markdown.match(/How to link app code to its tests/g)?.length, 1);
});

for (const deletionOnly of [true, false]) {
  test(
    deletionOnly
      ? "a covered edit beside a deleted hunk keeps the changed file under setup"
      : "an added accepted test leaves the existing reach-map line in place",
    () => {
      const scenario = coverageCase();
      const { capture } = scenario;
      const fact = capture.head.tests[0]!;
      capture.testChanges = [
        {
          path: fact.path,
          testId: fact.id,
          title: fact.title,
          status: "added",
        },
      ];
      capture.head.reach = { "other/": ["expired-session"] };
      capture.base.reach = capture.head.reach;

      const report = createBehaviourReport(
        capture,
        reviewDeterministically(capture),
      );

      const view = coverageView({
        ...scenario,
        report,
        coverage: readCoverageFile(
          Buffer.from(JSON.stringify(scenario.file)),
          COVERAGE_HEAD,
        ),
        changed: new Map([["app.js", { lines: [[2, 3]], deletionOnly }]]),
        workflow: "CI",
        artifact: "coverage",
      });

      const markdown = renderReport(report, { coverage: view });

      if (deletionOnly)
        assert.match(
          markdown,
          /How to link app code to its tests.*\n {2}- `app\.js`/,
        );
      else {
        // #608: coverage named the test that runs app.js, so the counts do
        // not say the file reaches no known behaviour.
        assert.doesNotMatch(markdown, /reach(es)? no known behaviour/);
        assert.match(
          markdown,
          /^- BehaviorProof's settings link no accepted behaviour to this file, though coverage names a test that runs changed lines in it: `app\.js`$/m,
        );
        assert.doesNotMatch(markdown, /^- `app\.js`: run by/m);
        assert.doesNotMatch(markdown, /How to link app code to its tests/);
      }
    },
  );
}

// #607: a capture from a build before #451 lists a changed workflow under
// codeChanges. The report reads the saved JSON the way the CLI does.
function olderWorkflowRecord(
  reach: Record<string, string[]>,
  appFiles: string[] = [],
) {
  const { capture } = coverageCase();
  capture.head.reach = capture.base.reach = reach;
  capture.codeChanges = [
    ...appFiles.map((path) => ({ path, status: "modified" as const })),
    { path: ".github/workflows/tests.yml", status: "modified" },
  ];

  const read = parseCaptureArtifact(JSON.parse(JSON.stringify(capture)));

  const report = createBehaviourReport(read, reviewDeterministically(read));

  return {
    report,
    markdown: renderReport(report, { codeChanges: read.codeChanges }),
  };
}

test("an older capture's workflow-only code list reads as CI, not production code", () => {
  const { report, markdown } = olderWorkflowRecord({});

  assert.doesNotMatch(markdown, /Production code changed/);
  assert.doesNotMatch(markdown, /Code changed/);
  assert.match(
    markdown,
    /^\*\*Files under `\.github\/` changed:\*\* `\.github\/workflows\/tests\.yml`$/m,
  );
  assert.equal(report.code, undefined);
  assert.deepEqual(report.githubChanges, [
    { path: ".github/workflows/tests.yml", status: "modified" },
  ]);
});

test("an older capture's workflow under a reach-map prefix is not code under a behaviour", () => {
  const { markdown } = olderWorkflowRecord({ ".github/": ["expired-session"] });

  assert.doesNotMatch(markdown, /The product moved and the test did not/);
  assert.doesNotMatch(markdown, /Code changed under these behaviours/);
  assert.match(
    markdown,
    /^\*\*Files under `\.github\/` changed:\*\* `\.github\/workflows\/tests\.yml`$/m,
  );
});

test("an older capture's app file beside a workflow still reads as production code", () => {
  const { markdown } = olderWorkflowRecord(
    { ".github/": ["expired-session"], "app.js": ["expired-session"] },
    ["app.js"],
  );

  assert.match(markdown, /^### 🛠️ Code changed under these behaviours — 1$/m);
  assert.match(
    markdown,
    /^ {2}The product moved and the test did not: `app\.js`$/m,
  );
  assert.match(
    markdown,
    /^\*\*Files under `\.github\/` changed:\*\* `\.github\/workflows\/tests\.yml`$/m,
  );
});

test("an older capture's app file with no reach map is still production code", () => {
  const { markdown } = olderWorkflowRecord({}, ["app.js"]);
  const code = markdown.split("**Files under")[0]!;

  assert.match(code, /^### 🛠️ Code changed under these behaviours$/m);
  assert.match(
    code,
    /How to link app code to its tests.*\n {2}- `\.`: 0 new · 1 changed · 0 deleted$/m,
  );
  assert.match(markdown, /\*\*Change counts:\*\* \*\*1 app file changed\*\*/);
  assert.doesNotMatch(code, /tests\.yml/);
  assert.match(
    markdown,
    /^\*\*Files under `\.github\/` changed:\*\* `\.github\/workflows\/tests\.yml`$/m,
  );
});

test("an older capture's code list splits into app code and .github/ files in order", () => {
  const { capture } = coverageCase();
  capture.codeChanges = [
    { path: "a.js", status: "modified" },
    { path: ".github/workflows/one.yml", status: "added" },
    { path: "b.js", status: "deleted" },
    { path: ".github/workflows/two.yml", status: "modified" },
    { path: "c.js", status: "added" },
  ];
  capture.githubChanges = [
    { path: ".github/workflows/two.yml", status: "modified" },
  ];

  const read = parseCaptureArtifact(JSON.parse(JSON.stringify(capture)));

  assert.deepEqual(
    read.codeChanges?.map(({ path }) => path),
    ["a.js", "b.js", "c.js"],
  );
  assert.deepEqual(read.githubChanges, [
    { path: ".github/workflows/two.yml", status: "modified" },
    { path: ".github/workflows/one.yml", status: "added" },
  ]);
});

test("an older capture with more .github/ files than the list holds keeps the cap and says so", () => {
  const { capture } = coverageCase();
  capture.codeChanges = Array.from(
    { length: MAX_GITHUB_CHANGES + 1 },
    (_, i) => ({
      path: `.github/workflows/w${i}.yml`,
      status: "modified" as const,
    }),
  );

  const read = parseCaptureArtifact(JSON.parse(JSON.stringify(capture)));
  const again = parseCaptureArtifact(JSON.parse(JSON.stringify(read)));

  assert.equal(read.githubChanges?.length, MAX_GITHUB_CHANGES);
  assert.equal(read.codeChanges, undefined);
  assert.deepEqual(read.overCaps, [
    {
      list: "githubChanges",
      found: MAX_GITHUB_CHANGES + 1,
      cap: MAX_GITHUB_CHANGES,
    },
  ]);
  assert.deepEqual(again, read);

  const markdown = renderReport(
    createBehaviourReport(read, reviewDeterministically(read)),
    { codeChanges: read.codeChanges },
  );

  assert.match(
    markdown,
    /This pull request changes 20,001 files under \.github\/, more than the record's cap of 20,000/,
  );
});

// Parses a capture, writes it out and parses it again, as a second reader
// of the report's input would.
function readTwice(capture: CaptureArtifact) {
  const read = parseCaptureArtifact(JSON.parse(JSON.stringify(capture)));

  return {
    read,
    again: parseCaptureArtifact(JSON.parse(JSON.stringify(read))),
  };
}

const workflowPaths = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => ({
    path: `.github/workflows/w${from + i}.yml`,
    status: "modified" as const,
  }));

test("a workflow the capture already counted as cut from the .github/ list is counted once", () => {
  const { capture } = coverageCase();
  // Capture listed the first 20,000 of 20,001 workflows and counted the
  // cut one; the older code list names that same cut workflow.
  capture.githubChanges = workflowPaths(0, MAX_GITHUB_CHANGES);
  capture.overCaps = [
    {
      list: "githubChanges",
      found: MAX_GITHUB_CHANGES + 1,
      cap: MAX_GITHUB_CHANGES,
    },
  ];
  capture.codeChanges = workflowPaths(
    MAX_GITHUB_CHANGES,
    MAX_GITHUB_CHANGES + 1,
  );

  const { read, again } = readTwice(capture);

  assert.deepEqual(read.overCaps, [
    {
      list: "githubChanges",
      found: MAX_GITHUB_CHANGES + 1,
      cap: MAX_GITHUB_CHANGES,
    },
  ]);
  assert.equal(read.githubChanges?.length, MAX_GITHUB_CHANGES);
  assert.equal(read.codeChanges, undefined);
  assert.deepEqual(again, read);
});

test("a full over-cap list takes the .github/ cut in its existing entry and never grows", () => {
  const { capture } = coverageCase();
  const filler = { list: "specChanges" as const, found: 2, cap: 1 };
  const earlier = { list: "githubChanges" as const, found: 5, cap: 4 };

  capture.overCaps = [
    ...Array.from({ length: 50 }, () => filler),
    earlier,
    ...Array.from({ length: 49 }, () => filler),
  ];
  capture.githubChanges = workflowPaths(0, 4);
  capture.codeChanges = workflowPaths(4, MAX_GITHUB_CHANGES + 1);

  const { read, again } = readTwice(capture);

  assert.equal(read.overCaps?.length, 100);
  assert.deepEqual(read.overCaps?.[50], {
    list: "githubChanges",
    found: MAX_GITHUB_CHANGES + 1,
    cap: MAX_GITHUB_CHANGES,
  });
  assert.deepEqual(again, read);
});

test("a full over-cap list with no .github/ entry still parses after the cut", () => {
  const { capture } = coverageCase();
  const filler = { list: "specChanges" as const, found: 2, cap: 1 };

  capture.overCaps = Array.from({ length: 100 }, () => filler);
  capture.codeChanges = workflowPaths(0, MAX_GITHUB_CHANGES + 1);

  const { read, again } = readTwice(capture);

  assert.equal(read.githubChanges?.length, MAX_GITHUB_CHANGES);
  assert.equal(read.overCaps?.length, 100);
  assert.deepEqual(again, read);
});

test("a legacy workflow outside the unmapped list does not suppress app setup", () => {
  const report = appFilesReport();
  const workflow = ".github/workflows/tests.yml";
  report.code!.changes = [{ path: workflow, status: "modified" }];
  report.code!.unmapped = ["src/app.ts"];
  const markdown = renderReport(report);

  assert.match(markdown, /^### 🛠️ Code changed under these behaviours$/m);
  assert.match(
    markdown,
    /How to link app code to its tests.*\n {2}- `src`: 0 new · 1 changed · 0 deleted/,
  );
  assert.doesNotMatch(markdown, /.github\/workflows/);
});

test("with no reach map, complete coverage showing no test ran the file says so and needs no setup link", () => {
  const scenario = coverageCase({ accepted: false });
  const code = scenario.report.code!;
  code.behaviours = [];
  code.reach = [];
  code.reachUnknown = true;
  code.unmapped = ["app.js"];
  scenario.file.tests = [];
  scenario.file.shared = [];

  const view = coverageView({
    ...scenario,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(scenario.file)),
      COVERAGE_HEAD,
    ),
    changed: new Map([["app.js", { lines: [[2, 3]], deletionOnly: false }]]),
    workflow: "CI",
    artifact: "coverage",
  });

  const markdown = renderReport(scenario.report, { coverage: view });

  assert.match(markdown, /- No test runs these changed lines: `app.js:2-3`/);
  // ADR 0024: the complete recording accounts for every changed line.
  assert.doesNotMatch(markdown, /can't yet link app code/);
});

test("with a reach map, complete coverage showing no test ran the file keeps main's line", () => {
  const scenario = coverageCase({ accepted: false });
  const code = scenario.report.code!;
  code.behaviours = [];
  code.reach = [];
  code.reachUnknown = false;
  code.unmapped = ["app.js"];
  scenario.file.tests = [];
  scenario.file.shared = [];

  const view = coverageView({
    ...scenario,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(scenario.file)),
      COVERAGE_HEAD,
    ),
    changed: new Map([["app.js", { lines: [[2, 3]], deletionOnly: false }]]),
    workflow: "CI",
    artifact: "coverage",
  });

  const markdown = renderReport(scenario.report, { coverage: view });

  assert.match(markdown, /- No test runs these changed lines: `app.js:2-3`/);
  assert.match(
    markdown,
    /^- BehaviorProof's settings link no accepted behaviour to this file: `app\.js`$/m,
  );
  assert.doesNotMatch(markdown, /can't yet link app code/);
});

test("coverage can expand a code-only record but never collapse a full one", () => {
  const scenario = coverageCase();

  const report = {
    ...scenario.report,
    code: {
      ...scenario.report.code!,
      behaviours: [],
      reach: [],
      unmapped: ["app.js"],
    },
  };

  assert.match(
    renderReport(report),
    /Production code changed; no E2E proof changed\./,
  );
  assert.match(
    renderReport(report, { coverage: scenario.view }),
    /## 🧭 BehaviorProof/,
  );
  const unavailable = coverageCase({ unavailable: true });
  assert.match(
    renderReport(report, { coverage: unavailable.view }),
    /Production code changed; no E2E proof changed\./,
  );
  assert.match(
    renderReport(scenario.report, { coverage: unavailable.view }),
    /## 🧭 BehaviorProof/,
  );
});

test("readable coverage with every changed line unavailable keeps a full record and report JSON", () => {
  const { report, view } = coverageCase({ unavailable: true });
  const reportJson = JSON.stringify(report);
  assert.equal(view.output.read, true);
  assert.equal(view.hasOutcomes, false);
  assert.deepEqual(view.output.paths[0]?.unavailable, [[6, 6]]);
  assert.match(renderReport(report), /^## 🧭 BehaviorProof$/m);

  const markdown = renderReport(report, { coverage: view });
  assert.match(markdown, /^## 🧭 BehaviorProof$/m);
  assert.ok(markdown.includes(`${FALLBACK}\`app.js\``), markdown);
  assert.match(markdown, /- No line coverage for: `app.js`/);
  assert.match(
    markdown,
    /Coverage is advisory and from this pull request's own CI run/,
  );
  assert.match(markdown, /\*\*Coverage evidence:\*\* the `coverage` file/);
  assert.equal(JSON.stringify(report), reportJson);
});

test("coverage names an unaccepted test and renders the intent change's own ranges", () => {
  const unaccepted = coverageCase({ accepted: false });
  assert.ok(
    renderReport(unaccepted.report, { coverage: unaccepted.view }).includes(
      '- "refuses entry" (`e2e/sessions.spec.ts:2`) runs the lines you changed but backs no accepted behaviour: `app.js:2-3`',
    ),
  );
  const changed = coverageCase({ changed: true });
  const md = renderReport(changed.report, { coverage: changed.view });
  assert.ok(
    md.includes("  - This test runs the lines you changed: `app.js:2-3`"),
  );
  // A named test ran lines 2-3, so the line names only the changed lines
  // with no named test, never the whole file.
  assert.ok(md.includes(`  - ${FALLBACK}\`app.js:1\`, \`app.js:6\``), md);
  assert.ok(!md.includes(`${FALLBACK}\`app.js\``), md);
  assert.ok(!md.includes("Code under this behaviour also changed:"));
});

test("coverage counts only tests that ran changed lines and bounds every list by coverage.json", () => {
  const scenario = coverageCase();
  const first = scenario.capture.head.catalogue![0]!;
  first.testIds.push(scenario.capture.head.tests[1]!.id);
  scenario.capture.head.catalogue = scenario.capture.head.catalogue!.slice(
    0,
    1,
  );
  // SAFETY: Each callback below creates exactly two numeric line bounds.
  scenario.file.tests = scenario.capture.head.tests
    .map((test) => ({
      testId: test.id,
      files: [
        {
          path: "app.js",
          lines: Array.from(
            { length: 12 },
            (_, i) => [2 * i + 1, 2 * i + 1] as [number, number],
          ),
        },
      ],
    }))
    .sort((a, b) => (a.testId < b.testId ? -1 : 1));

  const view = coverageView({
    ...scenario,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(scenario.file)),
      COVERAGE_HEAD,
    ),
    changed: new Map([["app.js", { lines: [[1, 23]], deletionOnly: false }]]),
    workflow: "CI",
    artifact: "coverage",
  });

  const md = renderReport(scenario.report, { coverage: view });
  assert.match(md, /2 tests run the lines you changed:/);
  assert.match(md, /…and 2 more in `coverage.json`/);
  assert.match(md, /"refuses entry" and 1 more/);
});

test("a deleted production path has no head coverage and keeps its reach links", () => {
  const scenario = coverageCase();
  scenario.capture.codeChanges![0]!.status = "deleted";
  scenario.report.code!.changes[0]!.status = "deleted";

  const view = coverageView({
    ...scenario,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(scenario.file)),
      COVERAGE_HEAD,
    ),
    changed: new Map(),
    workflow: "CI",
    artifact: "coverage",
  });

  const md = renderReport(scenario.report, { coverage: view });
  assert.ok(md.includes(`${FALLBACK}\`app.js\``), md);
  assert.match(md, /- No line coverage for: `app.js`/);
  assert.doesNotMatch(md, /- No test runs|^- Run only in setup/m);
});

test("the record bounds tests with no accepted behaviour and points to coverage.json", () => {
  const { report, view } = coverageCase({ accepted: false });
  const test = view.unaccepted[0]!;
  view.unaccepted = Array.from({ length: 12 }, (_, index) => ({
    ...test,
    title: `runs journey ${index + 1}`,
  }));
  const md = renderReport(report, { coverage: view });
  assert.equal(md.match(/backs no accepted behaviour:/g)?.length, 10);
  assert.match(md, /- …and 2 more tests in `coverage.json`\./);
  assert.doesNotMatch(md, /runs journey 11|runs journey 12/);
});

test("an intent change with no matching execution or fallback has no code line", () => {
  const scenario = coverageCase({ changed: true });
  scenario.file.tests = [];
  scenario.file.shared = [];

  const view = coverageView({
    ...scenario,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(scenario.file)),
      COVERAGE_HEAD,
    ),
    changed: new Map([["app.js", { lines: [[2, 3]], deletionOnly: false }]]),
    workflow: "CI",
    artifact: "coverage",
  });

  const md = renderReport(scenario.report, { coverage: view });
  assert.doesNotMatch(
    md,
    / {2}- This test runs| {2}- No named test run|Code under this behaviour also changed/,
  );
  assert.match(md, /- No test runs these changed lines: `app.js:2-3`/);
});

test("connects an unmatched declaration to an undeclared changed test (#409)", () => {
  const report = baseReport([changedRecord]);
  report.hardFailure = true;
  report.hardFailureReasons = [
    'Changed E2E test "submits an expired session" (e2e/session.spec.ts) has no explicit matching intent in the PR description.',
    "Declared behaviour “Given a toast, when capture runs, then text ends with an ellipsis.” has no E2E proof — BP-1.",
  ];
  const markdown = renderReport(report, { enforcement: "advisory" });
  assert.match(
    markdown,
    /A declaration may not have matched the undeclared changed test/,
  );
  assert.match(
    markdown,
    /at least 55% of its distinct key words.*suite names?, title, steps and outcomes/,
  );
  assert.match(
    markdown,
    /Reuse the test's title words, or commit a catalogue entry with the same wording/,
  );
});

test("omits the declaration hint for an undeclared test alone (#409)", () => {
  const report = baseReport([changedRecord]);
  report.hardFailureReasons = [
    'Changed E2E test "submits an expired session" (e2e/session.spec.ts) has no explicit matching intent in the PR description.',
  ];
  assert.doesNotMatch(
    renderReport(report),
    /A declaration may not have matched the undeclared changed test/,
  );
});

test("omits the declaration hint for an unproven declaration alone (#409)", () => {
  const report = baseReport([changedRecord]);
  report.hardFailureReasons = [
    "Declared behaviour “Given a toast, when capture runs, then text ends with an ellipsis.” has no E2E proof — BP-1.",
  ];
  assert.doesNotMatch(
    renderReport(report),
    /A declaration may not have matched the undeclared changed test/,
  );
});

test("omits the declaration hint for quoted proof text in another reason (#409)", () => {
  const report = baseReport([changedRecord]);
  report.hardFailureReasons = [
    'Changed E2E test "submits an expired session" (e2e/session.spec.ts) has no explicit matching intent in the PR description.',
    'Analysis failed for "has no E2E proof".',
  ];
  assert.doesNotMatch(
    renderReport(report),
    /A declaration may not have matched the undeclared changed test/,
  );
});

test("untouched gaps stay in JSON and are counted without an action box", () => {
  const report = baseReport([changedRecord]);
  report.gaps = [
    {
      severity: "low",
      source: "inferred",
      behaviourKey: "account-deletion",
      description: "Standing suite debt",
    },
  ];
  const before = JSON.stringify(report);
  const markdown = renderReport(report, { enforcement: "advisory" });
  assert.doesNotMatch(markdown, /Standing suite debt|Action gaps/);
  assert.match(markdown, /1 gap in tests this PR does not change/);
  assert.equal(JSON.stringify(report), before);
});

test("declared gaps remain visible beside untouched suite debt", () => {
  const report = baseReport([changedRecord]);
  report.gaps = [
    {
      severity: "low",
      source: "inferred",
      behaviourKey: "account-deletion",
      description: "Standing suite debt",
    },
    {
      severity: "high",
      source: "declared",
      description: "Own declaration gap",
    },
  ];
  const markdown = renderReport(report, { enforcement: "advisory" });
  assert.match(markdown, /Own declaration gap/);
  assert.match(markdown, /Action gaps/);
  assert.match(markdown, /\*\*1 gap:\*\*/);
  assert.doesNotMatch(markdown, /Standing suite debt/);
});

test("no changed test omits changed-test scores even with a populated suite", () => {
  const report = baseReport([]);
  report.reviewRequired = true;
  report.summary.suite = {
    tests: 1,
    readability: 100,
    orientation: 100,
    flagged: 0,
    skipped: 0,
    unread: 0,
  };
  assert.doesNotMatch(renderReport(report), /\*\*Changed tests:/);
});

test.each([
  "reached",
  "declared",
  "changed",
  "evidence",
  "previous",
  "unknown",
])("a %s inferred gap remains actionable", (scope) => {
  const report = provenReport([pinnedRecord]);
  const behaviour = report.behaviours[1]!;
  behaviour.change = "unchanged";
  behaviour.declaredInPr = false;
  report.testChanges = [];

  if (scope === "reached")
    report.code = {
      changes: [],
      reach: [],
      unmapped: [],
      unknownKeys: [],
      behaviours: [
        {
          key: behaviour.key,
          feature: behaviour.feature,
          statement: behaviour.statement,
          paths: ["src/app.ts"],
          tests: [],
        },
      ],
    };

  if (scope === "declared") behaviour.declaredInPr = true;

  if (scope === "changed") behaviour.change = "added";

  if (scope === "evidence" || scope === "previous")
    report.testChanges = [
      {
        path: pinnedRecord.path,
        status: "modified",
        testId: scope === "evidence" ? "t-0" : "renamed",
        ...(scope === "previous" ? { previousTestId: "t-0" } : {}),
        title: pinnedRecord.title,
      },
    ];
  report.gaps = [
    {
      severity: "high",
      source: "inferred",
      behaviourKey: scope === "unknown" ? "unknown-key" : behaviour.key,
      description: "Current pull request gap",
    },
  ];
  assert.match(renderReport(report), /Current pull request gap/);
  assert.match(renderReport(report), /Action gaps/);
});

test.each([false, true])(
  "unread-count gaps follow changed unread entries: %s",
  (changed) => {
    const report = baseReport([changedRecord]);
    report.unparsed = [
      {
        path: "e2e/dynamic.spec.ts",
        line: 1,
        ...(changed ? { changed: true as const } : {}),
        reason: "dynamic title",
      },
    ];
    report.gaps = [
      {
        severity: "low",
        source: "capture",
        description: "Capture could not read 1 test entry",
      },
    ];
    assert.equal(renderReport(report).includes("Action gaps"), changed);
  },
);

test("a record says nothing about unread entries in files the pull request does not change", () => {
  const report = baseReport([changedRecord]);
  report.unparsed = Array.from({ length: 9 }, (_, line) => ({
    path: "old.spec.ts",
    line: line + 1,
    reason: "dynamic title",
  }));
  report.summary.suite = {
    tests: 0,
    readability: 100,
    orientation: 100,
    flagged: 0,
    skipped: 0,
    unread: 9,
  };
  const markdown = renderReport(report);
  assert.doesNotMatch(markdown, /under-count|Unread test entries/);
  assert.match(markdown, /9 unread/);
});

test("a record names a changed unread entry next to the warning", () => {
  const report = baseReport([changedRecord]);
  report.unparsed = [
    ...extractTests(
      "tests/monitoring-renderer.test.ts",
      // Put the dynamic title at line 904.
      "\n".repeat(902) +
        "import { test } from '@playwright/test';\ntest(`case ${name}`, async ({ page }) => {});",
    ).unparsed.map((entry) => ({ ...entry, changed: true as const })),
    { path: "old.spec.ts", line: 1, reason: "dynamic title" },
    { path: "other.spec.ts", line: 1, reason: "dynamic title" },
  ];
  const markdown = renderReport(report);
  assert.match(markdown, /can't read 1 changed test entry/);
  assert.match(markdown, /monitoring-renderer.test.ts:904/);
  assert.match(markdown, /dynamic test title cannot be read statically/);
  assert.doesNotMatch(markdown, /`old.spec.ts:1`|`other.spec.ts:1`/);
});

test("untouched node:assert tests stay in suite debt without a catalogue", () => {
  const tests = extractTests(
    "e2e/board.spec.ts",
    `import assert from 'node:assert/strict';
  import { test } from '@playwright/test';
  test('refresh shows a computed result', async ({ page }) => {
    await page.getByRole('button', { name: 'Refresh' }).click();
    const result = await page.evaluate(() => ({ ready: true }));
    assert.deepEqual(result, { ready: true });
  });`,
  ).facts;

  const capture = {
    schemaVersion: 1 as const,
    base: { ref: "base", tests: [] },
    head: { ref: "head", tests },
    testChanges: [],
    diffs: [],
    prBody: "",
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const markdown = renderReport(report);

  assert.doesNotMatch(markdown, /node:assert|Action gaps/);
  assert.match(markdown, /1 gap in tests this PR does not change/);
  assert.match(report.gaps[0]?.description ?? "", /BehaviorProof can't read/);
});

test("a deleted agent-assessed behaviour keeps its inferred gap in the PR", () => {
  const fact = extractTests(
    "e2e/receipt.spec.ts",
    `import { test, expect } from '@playwright/test';
  test('payment shows a receipt', async ({ page }) => {
    await page.getByRole('button', { name: 'Pay' }).click();
    await expect(page.getByText('Receipt')).toBeVisible();
  });`,
  ).facts[0]!;

  const entry = {
    key: "receipt",
    feature: "Payment",
    given: "checkout is open",
    when: "the user pays",
    then: ["the receipt is visible"],
    testIds: [fact.id],
  };

  const capture = {
    schemaVersion: 1 as const,
    base: { ref: "base", tests: [fact], catalogue: [entry] },
    head: { ref: "head", tests: [], catalogue: [entry] },
    testChanges: [
      { path: fact.path, status: "deleted" as const, testId: fact.id },
    ],
    diffs: [],
    prBody: "## Behaviour changes\n\nNone",
  };

  const report = createBehaviourReport(capture, {
    behaviours: [
      {
        ...entry,
        baseTestIds: [fact.id],
        testIds: [],
        mapping: "missing",
        confidence: "high",
        change: "removed",
        declaredInPr: false,
        rationale: "The test was deleted.",
      },
    ],
    gaps: [],
    intentReviews: [],
  });

  const markdown = renderReport(report);

  assert.match(
    markdown,
    /lost its proof: the test that proved it was deleted and nothing replaces it/,
  );
  assert.match(markdown, /Action gaps/);
  assert.doesNotMatch(markdown, /gap in tests this PR does not change/);
});

function unbuiltReport(
  status: "added" | "modified" | "untouched",
  spec = false,
  declared = true,
) {
  const scenario = (event: string) =>
    readFeature(
      "features/payment.feature",
      `Feature: Payments
  @key:payment
  Scenario: pays by card
    Given a customer at checkout
    When the customer pays
    Then a ${event} event is emitted
`,
    ).facts[0]!;

  const baseFact = scenario("PaymentCompleted");
  const fact = status === "modified" ? scenario("PaymentRefused") : baseFact;

  const entry = { key: "payment", ...fact.wording!, testIds: [fact.id] };

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: status === "added" ? [] : [baseFact],
      catalogue: status === "untouched" ? [entry] : [],
    },
    head: {
      ref: "HEAD",
      tests: [fact],
      catalogue: status === "untouched" ? [entry] : [],
      specs: spec
        ? [{ ...entry, path: ".behaviorproof/specs/payment.md", line: 1 }]
        : [],
    },
    testChanges:
      status === "untouched"
        ? []
        : [{ path: fact.path, status, testId: fact.id, title: fact.title }],
    prBody:
      declared && status !== "untouched"
        ? `## Behaviour changes\n\n- Given ${entry.given}, when ${entry.when}, then ${entry.then[0]}.`
        : "",
    diffs: [],
  };

  const commitSha = "a".repeat(40);
  const rows = [{ testId: fact.id, outcome: "unbuilt" }];
  const file = { schemaVersion: 1, commitSha, rows };
  const results = readResultsFile(Buffer.from(JSON.stringify(file)), commitSha);

  assert.equal(results.readable, true);

  const assessment = reviewDeterministically(capture);

  const report = createBehaviourReport(capture, assessment, results);

  return { report, capture, text: renderReport(report) };
}

test("an added unbuilt scenario is stated, not proven, and adds no hard failure and no gap", () => {
  for (const status of ["added", "modified"] as const)
    for (const spec of [false, true]) {
      const { report, text } = unbuiltReport(status, spec);
      assert.equal(report.hardFailure, false);
      assert.deepEqual(report.gaps, []);
      assert.doesNotMatch(text, /No E2E tests/);
      assert.doesNotMatch(
        text,
        /behaviorproof-waiting|New behaviours not pinned/,
      );
      assert.equal(
        text.split("### 📋 Behaviours stated but not proven — 1").length - 1,
        1,
      );

      if (status === "modified")
        for (const expected of [
          // Declared, but its undefined steps prove nothing yet.
          /### ⚠️ Behaviour intent changes — 1/,
          /\*\*Was:\*\*.*PaymentCompleted/,
          /\*\*Now:\*\*.*PaymentRefused/,
          /no longer proves: a PaymentCompleted/,
          /now proves: a PaymentRefused/,
          /Show test diff/,
          /- {2}Then a PaymentCompleted/,
          /\+ {2}Then a PaymentRefused/,
        ])
          assert.match(text, expected);

      // A declared change names no rule number.
      if (status === "modified") assert.doesNotMatch(text, /P8/);
      assert.equal(report.behaviours[0]?.mapping, "partial");
    }
});

test("an accepted untouched scenario that becomes unbuilt has lost its proof", () => {
  const { report } = unbuiltReport("untouched");
  assert.equal(report.hardFailure, true);
  assert.ok(
    report.hardFailureReasons.includes(
      "Accepted catalogue behaviour payment no longer has complete E2E proof.",
    ),
  );
});

test("the proposed catalogue never adds an unbuilt scenario", () => {
  const { report, capture } = unbuiltReport("added");
  assert.deepEqual(proposedCatalogue(report, capture), []);
});

function didNotRunReport(
  baseThens: string[],
  headThens: string[],
  review: (
    capture: CaptureArtifact,
    results: TestResults,
  ) => AgentAssessment = reviewDeterministically,
) {
  const scenario = (thens: string[]) =>
    readFeature(
      "features/payment.feature",
      `Feature: Payments
  @key:payment
  Scenario: pays by card
    Given a customer at checkout
    When the customer pays
${thens.map((then, index) => `    ${index ? "And" : "Then"} ${then}`).join("\n")}
`,
    ).facts[0]!;

  const base = scenario(baseThens);
  const head = scenario(headThens);

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [base] },
    head: { ref: "HEAD", tests: [head] },
    testChanges: [
      {
        path: head.path,
        status: "modified",
        testId: head.id,
        title: head.title,
      },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const commitSha = "a".repeat(40);

  const rows = [
    {
      testId: head.id,
      outcome: "did-not-run",
      steps: [{ line: 7, keyword: "Then", outcome: "failed" }],
    },
  ];

  const file = { schemaVersion: 1, commitSha, rows };
  const results = readResultsFile(Buffer.from(JSON.stringify(file)), commitSha);

  assert.equal(results.readable, true);

  // As the CLI does, the reviewer reads the results policy reads.
  const report = createBehaviourReport(
    capture,
    review(capture, results),
    results,
  );

  return { report, text: renderReport(report) };
}

const completed = "a PaymentCompleted event is emitted";
const receipt = "a ReceiptSent event is emitted";

test.each([
  // Only a lost Then breaks the contract, so only it adds the undeclared tail.
  ["gains a Then", [completed], [completed, receipt], ""],
  [
    "loses a Then",
    [completed, receipt],
    [completed],
    ", and the pull request does not say so",
  ],
] as const)(
  "a Cucumber scenario whose results say it did not run %s and claims no proof",
  (_name, baseThens, headThens, tail) => {
    const { report, text } = didNotRunReport([...baseThens], [...headThens]);

    // report.json stores the same verdict and summary the comment shows.
    const archived: BehaviourReport = JSON.parse(JSON.stringify(report));
    const contract = archived.changeRecords[0]?.contract;

    assert.equal(contract?.verdict, "changed");
    assert.equal(
      contract?.summary,
      "The test did not run, so its changed checks prove nothing under the same title.",
    );

    // So does the deterministic review's rationale (#653).
    assert.deepEqual(
      archived.intentReviews.map((review) => review.rationale),
      [
        "Contract changed: The test did not run, so its changed checks prove nothing under the same title. A deterministic scan cannot prove whether this changed test preserves or changes user behaviour.",
      ],
    );

    assert.match(text, /### ⚠️ Behaviour intent changes — 1/);
    assert.match(
      text,
      /- \*\*"pays by card"\*\* · changed · \*\*undeclared\*\*/,
    );
    assert.match(text, /`features\/payment\.feature:3` · did not run<\/sub>/);
    assert.ok(
      text.includes(
        `\n  - The test did not run, so its changed checks prove nothing under the same title${tail}.\n`,
      ),
      text,
    );
    assert.doesNotMatch(
      text,
      /now proves|no longer proves|proves more|proves less|P8/,
    );
  },
);

test("a model's rationale for a test whose results say it did not run stays as the model wrote it (#653)", () => {
  // Framed like the deterministic rationale, but written by a model.
  const modelRationale =
    "Contract widened: the model reads a receipt check added to the payment. A deterministic scan cannot prove whether this changed test preserves or changes user behaviour.";

  const { report } = didNotRunReport(
    [completed],
    [completed, receipt],
    (capture, results) => {
      const assessment = reviewDeterministically(capture, results);

      return {
        ...assessment,
        // A model's review has no source: the model's schema is strict, so
        // it rejects a response that carries one.
        intentReviews: assessment.intentReviews.map(
          ({ path, testId, classification, prMatches }) => ({
            path,
            testId,
            classification,
            prMatches,
            rationale: modelRationale,
          }),
        ),
      };
    },
  );

  const archived: BehaviourReport = JSON.parse(JSON.stringify(report));

  assert.deepEqual(
    archived.intentReviews.map((review) => review.rationale),
    [modelRationale],
  );
  assert.equal(archived.changeRecords[0]?.contract?.verdict, "changed");
});

test.each([
  ["passed as it is", (review: AgentAssessment) => review],
  [
    "passed through structuredClone",
    (review: AgentAssessment) => structuredClone(review),
  ],
  [
    "read back from JSON",
    (review: AgentAssessment): AgentAssessment =>
      JSON.parse(JSON.stringify(review)),
  ],
] as const)(
  "the deterministic rationale matches a did-not-run verdict when the review was made without results and %s (#653)",
  (_name, copy) => {
    // The public call pattern: the caller reviews the capture without the
    // results, may copy the review, then gives policy the results.
    const { report } = didNotRunReport(
      [completed],
      [completed, receipt],
      (capture) => copy(reviewDeterministically(capture)),
    );

    const archived: BehaviourReport = JSON.parse(JSON.stringify(report));

    assert.equal(archived.changeRecords[0]?.contract?.verdict, "changed");
    assert.deepEqual(
      archived.intentReviews.map((review) => review.rationale),
      [
        "Contract changed: The test did not run, so its changed checks prove nothing under the same title. A deterministic scan cannot prove whether this changed test preserves or changes user behaviour.",
      ],
    );
  },
);

test("an unbuilt result keeps an unrelated missing-intent failure", () => {
  for (const status of ["added", "modified"] as const) {
    const { report, text } = unbuiltReport(status, false, false);
    assert.equal(report.hardFailure, true);
    assert.ok(
      report.hardFailureReasons.some((reason) =>
        reason.includes("has no explicit matching intent"),
      ),
    );

    if (status === "modified") {
      assert.match(text, /\*\*undeclared\*\*/);
      assert.match(text, /_Undeclared: the PR description/);
    }
  }
});

test("an unbuilt record without a matching behaviour stays visible", () => {
  const { report } = unbuiltReport("added");
  report.behaviours = [];
  assert.match(renderReport(report), /### ⭕ New behaviours not pinned — 1/);
  assert.match(renderReport(report), /PaymentCompleted/);
});

test.each([
  [
    "a declared behaviour with no E2E proof is named without its ID",
    "Declared behaviour “Given a guest, when paying, then sign in.” has no E2E proof — BP-1234ABCD (agent: BP-9876ABCD).",
    "has no E2E proof.",
  ],
  [
    "a saved caution quotes the PR description without a catalogue ID",
    "Declared behaviour “Given a guest, when paying, then sign in.” has no E2E proof. A test checks the opposite — BP-1234ABCD. The PR says: “manual check”.",
    "A test checks the opposite. The PR says: “manual check”.",
  ],
  [
    "the catalogue-acceptance line names no ID",
    "Please accept the regenerated catalogue to add BP-1234ABCD.",
    "Please accept the new behaviour wording.",
  ],
])("%s", (_title, reason, expected) => {
  const report = baseReport([]);
  report.hardFailure = true;
  report.hardFailureReasons = [reason];
  const markdown = renderReport(report, { enforcement: "blocking" });
  assert.ok(markdown.includes(expected!));
  assert.doesNotMatch(
    markdown.replace(/<details>[^]*?<\/details>/g, ""),
    /BP-/,
  );
  assert.ok(JSON.stringify(report).includes(reason!));
});

test("mismatched declaration evidence names the statement in the caution and JSON", () => {
  const fact = extractTests(
    "e2e/sample.spec.ts",
    `import { test, expect } from '@playwright/test';
 test('opens receipt', async ({ page }) => { await page.getByRole('button', {name: 'Pay'}).click(); await expect(page.getByText('Receipt')).toBeVisible(); });`,
  ).facts[0]!;

  const entry = {
    key: "archive",
    feature: "Archive",
    given: "a session exists",
    when: "the user archives it",
    then: ["the session disappears"],
    testIds: [fact.id],
  };

  const statement =
    "Given a session exists, when the user archives it, then the session disappears.";

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "base", tests: [fact], catalogue: [entry] },
    head: { ref: "head", tests: [fact], catalogue: [] },
    testChanges: [],
    diffs: [],
    prBody: `## Behaviour changes\n\n- ${statementFromFact(fact)}\n- ${statement}`,
  };

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  const reason = `Declared behaviour “${statement}” is mapped to E2E evidence that does not match its wording.`;
  assert.ok(
    report.hardFailureReasons.includes(reason),
    JSON.stringify(report.hardFailureReasons),
  );
  assert.ok(
    renderReport(report).includes(
      `Declared behaviour “${statement}” has an E2E test linked to it, but the test does not match the wording.`,
    ),
  );
  assert.doesNotMatch(renderReport(report), /BP-/);
  assert.ok(JSON.stringify(report).includes(reason));
});

const acceptanceReason =
  'Test "joins" (`e2e/session.spec.ts:1`) has no accepted catalogue entry; accept the regenerated catalogue to add BP-12345678.';

const joins = {
  id: "BP-12345678",
  title: "joins",
  path: "e2e/session.spec.ts",
  line: 1,
};

test.each(["advisory", "blocking"] as const)(
  "%s catalogue acceptance says the record failed, why, and what clears it",
  (enforcement) => {
    const report = provenReport([pinnedRecord]);
    report.hardFailure = true;
    report.hardFailureReasons = [acceptanceReason];
    report.uncatalogued = [joins];
    const before = JSON.stringify(report);
    const markdown = renderReport(report, { enforcement });
    assert.doesNotMatch(markdown, /\[!CAUTION\]/);

    assert.ok(
      markdown.includes(
        `\nThis record failed because 1 tested behaviour is missing from the catalogue: "joins" (\`e2e/session.spec.ts\`). To clear it${enforcement === "blocking" ? " before approval" : ""}, accept its wording (how: see the details below).\n\n<details>`,
      ),
      markdown,
    );
    assert.doesNotMatch(markdown, /after merge/i);
    assert.match(markdown, /<!-- behaviorproof-hard-failure -->/);
    assert.equal(JSON.stringify(report), before);
    assert.equal(JSON.parse(before).hardFailureReasons[0], acceptanceReason);
  },
);

test("catalogue acceptance in a PR that changes the catalogue asks for it in this PR", () => {
  const report = provenReport([pinnedRecord]);
  report.hardFailure = true;
  report.hardFailureReasons = [acceptanceReason];
  report.uncatalogued = [joins];
  report.catalogueChange = {
    added: ["session-start"],
    changed: [],
    removed: [],
  };
  const markdown = renderReport(report);
  assert.ok(
    markdown.includes(
      '\nThis record failed because 1 tested behaviour is missing from this PR\'s catalogue: "joins" (`e2e/session.spec.ts`). To clear it, accept its wording in this PR (how: see the details below).\n',
    ),
    markdown,
  );
});

test("catalogue acceptance names three tests and counts the rest", () => {
  const report = provenReport([pinnedRecord]);
  report.hardFailure = true;
  report.hardFailureReasons = [
    '5 tested behaviours have no accepted catalogue entry ("a", "b", "c" and 2 more); accept the regenerated catalogue to add them.',
  ];
  report.uncatalogued = ["a", "b", "c", "d", "e"].map((title, line) => ({
    id: `BP-0000000${line}`,
    title,
    path: "e2e/session.spec.ts",
    line,
  }));
  assert.match(
    renderReport(report),
    /\nThis record failed because 5 tested behaviours are missing from the catalogue: "a" \(`e2e\/session\.spec\.ts`\), "b" \(`e2e\/session\.spec\.ts`\), "c" \(`e2e\/session\.spec\.ts`\) and 2 more\. To clear it, accept their wordings \(how/,
  );
});

test.each([
  ["advisory", ""],
  ["blocking", " before approval"],
] as const)(
  "%s: a declared behaviour without E2E proof keeps its caution, and the acceptance line clears only the catalogue failure",
  (enforcement, timing) => {
    const report = provenReport([pinnedRecord]);
    report.hardFailure = true;
    report.hardFailureReasons = [
      acceptanceReason,
      'Declared behaviour "opens settings" has no E2E proof — BP-87654321.',
    ];
    const markdown = renderReport(report, { enforcement });
    assert.match(markdown, /\[!CAUTION\]/);
    assert.match(markdown, /opens settings/);
    assert.doesNotMatch(markdown, /accept the regenerated catalogue/);
    assert.ok(
      markdown.includes(
        `\nThis record also failed because 1 tested behaviour is missing from the catalogue. To clear the catalogue failure${timing}, accept its wording (how: see the details below).\n`,
      ),
      markdown,
    );
    assert.doesNotMatch(markdown, /To clear it\b/);
  },
);

test.each(["advisory", "blocking"] as const)(
  "%s: a lost accepted behaviour beside acceptance keeps its caution, and the acceptance line clears only the catalogue failure",
  (enforcement) => {
    const report = acceptanceReport([["joins", "e2e/session.spec.ts", 1]]);
    report.hardFailureReasons.push(
      "Accepted catalogue behaviour session-start references E2E test ID(s) that no longer exist: e2e/session.spec.ts::abc.",
    );
    const markdown = renderReport(report, { enforcement });
    assert.match(markdown, /\[!CAUTION\]/);
    assert.match(markdown, /no longer exist/);
    assert.match(
      markdown,
      /\nThis record also failed because 1 tested behaviour is missing from the catalogue: "joins" \(`e2e\/session\.spec\.ts`\)\. To clear the catalogue failure(?: before approval)?, accept its wording \(how/,
    );
    assert.doesNotMatch(markdown, /To clear it\b/);
  },
);

test("grouped acceptance counts wordings while an absent catalogue stays a caution", () => {
  const report = provenReport([pinnedRecord]);
  report.hardFailure = true;
  report.hardFailureReasons = [
    '5 tested behaviours have no accepted catalogue entry ("joins" and 4 more); accept the regenerated catalogue to add them.',
    "The catalogue is missing. Commit .behaviorproof/catalogue.json.",
  ];
  const markdown = renderReport(report);
  assert.match(
    markdown,
    /This record also failed because 5 tested behaviours are missing from the catalogue\. To clear the catalogue failure, accept their wordings \(how/,
  );
  assert.match(markdown, /\[!CAUTION\]/);
  assert.match(markdown, /The catalogue is missing/);
  assert.doesNotMatch(markdown, /accept the regenerated catalogue/);
});

// Neighbouring cases for the acceptance sentence: the opposite direction,
// both sides of the catalogue, each form of the input, and what main
// already got right.
function acceptanceReport(
  titles: [title: string, file: string, line?: number][],
): BehaviourReport {
  const report = provenReport([pinnedRecord]);
  report.hardFailure = true;
  report.uncatalogued = titles.map(([title, file, line], index) => ({
    id: `BP-${String(index).padStart(8, "0")}`,
    title,
    path: file,
    line: line ?? index + 1,
  }));
  report.hardFailureReasons = report.uncatalogued.map(
    ({ title, path: file, id }) =>
      `Test "${title}" (${file}) has no accepted catalogue entry; accept the regenerated catalogue to add ${id}.`,
  );

  return report;
}

test("an accepted entry whose test is gone stays in the caution, not the acceptance sentence", () => {
  const report = provenReport([pinnedRecord]);
  report.hardFailure = true;
  report.hardFailureReasons = [
    "Accepted catalogue behaviour session-start references E2E test ID(s) that no longer exist: e2e/session.spec.ts::abc.",
  ];
  const markdown = renderReport(report);
  assert.match(markdown, /\[!CAUTION\]/);
  assert.match(markdown, /references E2E test ID\(s\) that no longer exist/);
  assert.doesNotMatch(markdown, /This record (?:also )?failed because/);
  assert.doesNotMatch(markdown, /after merge/i);
});

test("a catalogue the PR removed stays a caution with no acceptance sentence", () => {
  const report = provenReport([pinnedRecord]);
  report.hardFailure = true;
  report.catalogueChange = { added: [], changed: [], removed: ["a", "b"] };
  report.hardFailureReasons = [
    "The accepted behaviour catalogue was removed or emptied by this pull request: 2 tested behaviours have no entry. Restore .behaviorproof/catalogue.json, or commit the one generated by this report.",
  ];
  const markdown = renderReport(report);
  assert.match(markdown, /\[!CAUTION\]/);
  assert.match(markdown, /removed or emptied by this pull request/);
  assert.doesNotMatch(markdown, /This record (?:also )?failed because/);
});

test("a catalogue change that only needs approval does not say the record failed", () => {
  const report = provenReport([pinnedRecord]);
  report.reviewRequired = true;
  report.catalogueChange = {
    added: ["session-start"],
    changed: [],
    removed: [],
  };
  const markdown = renderReport(report, { enforcement: "blocking" });
  assert.match(markdown, /\*\*Approve catalogue changes\*\*/);
  assert.doesNotMatch(markdown, /behaviorproof-hard-failure|failed because/);
});

test("exactly three missing tests are all named, with no count of more", () => {
  const markdown = renderReport(
    acceptanceReport([
      ["joins", "e2e/a.spec.ts"],
      ["leaves", "e2e/b.spec.ts"],
      ["joins", "e2e/c.spec.ts"],
    ]),
  );

  assert.ok(
    markdown.includes(
      '\nThis record failed because 3 tested behaviours are missing from the catalogue: "joins" (`e2e/a.spec.ts`), "leaves" (`e2e/b.spec.ts`) and "joins" (`e2e/c.spec.ts`). To clear it, accept their wordings (how: see the details below).\n',
    ),
    markdown,
  );
});

test("one test that proves two missing behaviours is named once", () => {
  const report = acceptanceReport([
    ["joins", "e2e/a.spec.ts", 4],
    ["joins", "e2e/a.spec.ts", 4],
  ]);

  assert.match(
    renderReport(report),
    /\nThis record failed because 2 tested behaviours are missing from the catalogue: "joins" \(`e2e\/a\.spec\.ts`\)\. To clear it/,
  );
});

test("two tests with the same title in the same file are both named, by line", () => {
  const markdown = renderReport(
    acceptanceReport([
      ["opens", "e2e/a.spec.ts", 12],
      ["opens", "e2e/a.spec.ts", 27],
    ]),
  );

  assert.ok(
    markdown.includes(
      '\nThis record failed because 2 tested behaviours are missing from the catalogue: "opens" (`e2e/a.spec.ts:12`) and "opens" (`e2e/a.spec.ts:27`). To clear it,',
    ),
    markdown,
  );
});

test("same-title tests among the first three get lines, and the rest are counted as distinct tests", () => {
  const markdown = renderReport(
    acceptanceReport([
      ["opens", "e2e/a.spec.ts", 12],
      ["opens", "e2e/a.spec.ts", 27],
      ["closes", "e2e/b.spec.ts", 3],
      ["opens", "e2e/a.spec.ts", 40],
      ["saves", "e2e/c.spec.ts", 5],
      ["saves", "e2e/c.spec.ts", 5],
    ]),
  );

  // Six behaviours, five distinct tests: three named and 2 more.
  assert.ok(
    markdown.includes(
      '\nThis record failed because 6 tested behaviours are missing from the catalogue: "opens" (`e2e/a.spec.ts:12`), "opens" (`e2e/a.spec.ts:27`), "closes" (`e2e/b.spec.ts`) and 2 more. To clear it,',
    ),
    markdown,
  );
});

test("a named test that shares its title and file only with a test in the rest still gets its line", () => {
  const markdown = renderReport(
    acceptanceReport([
      ["opens", "e2e/a.spec.ts", 12],
      ["closes", "e2e/b.spec.ts", 3],
      ["saves", "e2e/c.spec.ts", 5],
      ["opens", "e2e/a.spec.ts", 40],
    ]),
  );

  assert.ok(
    markdown.includes(
      ': "opens" (`e2e/a.spec.ts:12`), "closes" (`e2e/b.spec.ts`), "saves" (`e2e/c.spec.ts`) and 1 more. To clear it,',
    ),
    markdown,
  );
});

test("titles that read the same once cut to the shown length get lines", () => {
  const long = "opens ".repeat(30);

  const markdown = renderReport(
    acceptanceReport([
      [`${long}first`, "e2e/a.spec.ts", 12],
      [`${long}second`, "e2e/a.spec.ts", 27],
    ]),
  );

  assert.match(markdown, /\(`e2e\/a\.spec\.ts:12`\) and "/);
  assert.match(markdown, /\(`e2e\/a\.spec\.ts:27`\)\. To clear it,/);
});

// #668: each missing test is the test ID the gate captured with it, never a
// test found in the assessment, and labels are told apart as a reader sees
// them once rendered. These reports show no behaviour for the missing tests,
// as an assessment that grouped them differently would.
const testId = (file: string, hash: string) =>
  `${file}::${hash.padStart(12, "0")}`;

function identifiedReport(
  tests: [title: string, file: string, line: number, hash: string][],
): BehaviourReport {
  const report = acceptanceReport(
    tests.map(([title, file, line]) => [title, file, line]),
  );

  const uncatalogued = report.uncatalogued!.map((entry, index) => {
    const [, file, , hash] = tests[index]!;

    return { ...entry, testId: testId(file, hash) };
  });

  report.uncatalogued = uncatalogued;

  return report;
}

const sentence = (report: BehaviourReport) => {
  const markdown = renderReport(report);

  const line = markdown
    .split("\n")
    .find((text) => / failed because \d/.test(text));

  assert.ok(line, markdown);

  return line;
};

test("two tests that share title, path and line are both named, by the test IDs the gate captured", () => {
  const line = sentence(
    identifiedReport([
      ["opens", "e2e/a.spec.ts", 2, "a1"],
      ["opens", "e2e/a.spec.ts", 2, "b2"],
    ]),
  );

  assert.ok(
    line.includes(
      ': "opens" (`e2e/a.spec.ts:2`, test `0000000000a1`) and "opens" (`e2e/a.spec.ts:2`, test `0000000000b2`). To clear it,',
    ),
    line,
  );
});

// What a reader sees of a record line: marked renders it as GitHub does,
// then the browser decodes the few character references these tests use. A
// name no entity has stays as written. Code stays marked as code.
const DECODED = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["copy", "©"],
  ["nbsp", " "],
]);

function shown(markdown: string): string {
  return String(marked.parseInline(markdown))
    .replaceAll("<code>", "⟨")
    .replaceAll("</code>", "⟩")
    .replace(/<[^>]+>/g, "")
    .replace(
      /&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g,
      (whole, name: string) =>
        name.startsWith("#")
          ? String.fromCodePoint(
              /^#x/i.test(name)
                ? Number.parseInt(name.slice(2), 16)
                : Number.parseInt(name.slice(1), 10),
            )
          : (DECODED.get(name) ?? whole),
    )
    .replace(/\s+/g, " ");
}

// The two labels the sentence names, as written and as a reader sees them.
const twoLabels = (line: string) => {
  const list = line.slice(line.indexOf(": ") + 2, line.indexOf(". To clear"));
  const labels = list.split(/ and (?=")/);

  assert.equal(labels.length, 2, line);

  return labels;
};

test.each([
  ["an entity and its character", "A &amp; B", "A & B", "A \\&amp; B", false],
  [
    "a less-than entity and the escaped character",
    "A &lt; B",
    "A < B",
    "A \\&lt; B",
    false,
  ],
  [
    "a decimal reference and its character",
    "A &#38; B",
    "A & B",
    "A \\&#38; B",
    false,
  ],
  [
    "a hex reference and its character",
    "A &#x26; B",
    "A & B",
    "A \\&#x26; B",
    false,
  ],
  [
    "a named reference past the common ones",
    "A &copy; B",
    "A © B",
    "A \\&copy; B",
    false,
  ],
  [
    "a name no entity has and its escaped form",
    "A &bogus; B",
    "A &amp;bogus; B",
    "A \\&bogus; B",
    false,
  ],
  [
    "a tab reference and a space",
    "opens&#9;menu",
    "opens menu",
    "opens\\&#9;menu",
    false,
  ],
  [
    "a no-break space and a space",
    "opens&nbsp;menu",
    "opens menu",
    "opens\\&nbsp;menu",
    false,
  ],
  [
    "a bare ampersand and the word and",
    "fish & chips",
    "fish and chips",
    "fish & chips",
    false,
  ],
  ["two spaces and one", "opens  menu", "opens menu", "opens menu", true],
  ["a stray backtick and an escaped one", "A ` B", "A \\` B", "A \\` B", true],
  [
    "code in one and in two backticks",
    "opens `menu`",
    "opens ``menu``",
    "opens `menu`",
    true,
  ],
  [
    "a backslash before a star and a star",
    "A \\* B",
    "A * B",
    "A \\\\\\* B",
    false,
  ],
  [
    "an entity in code and in prose",
    "opens `&amp;`",
    "opens &amp;",
    "opens `&amp;`",
    false,
  ],
  [
    "an entity in code and its character in code",
    "opens `&amp;`",
    "opens `&`",
    "opens `&amp;`",
    false,
  ],
  [
    "code and the same words as prose",
    "opens `menu`",
    "opens menu",
    "opens `menu`",
    false,
  ],
] as const)(
  "titles that differ by %s are told apart as a reader sees them",
  (_, first, second, written, same) => {
    const line = sentence(
      identifiedReport([
        [first, "e2e/a.spec.ts", 2, "a1"],
        [second, "e2e/a.spec.ts", 5, "b2"],
      ]),
    );

    const [one, two] = twoLabels(line);

    // The first title is written exactly so, and the two never read the same.
    assert.ok(one!.startsWith(`"${written}" (`), line);
    assert.notEqual(shown(one!), shown(two!), line);

    // Only titles that read the same need their lines.
    const [at, other] = same
      ? ["`e2e/a.spec.ts:2`", "`e2e/a.spec.ts:5`"]
      : ["`e2e/a.spec.ts`", "`e2e/a.spec.ts`"];

    assert.ok(one!.endsWith(` (${at})`), line);
    assert.ok(two!.endsWith(` (${other})`), line);
  },
);

test("two titles cut right after an ampersand read the same and gain lines", () => {
  const start = "x".repeat(118);

  const line = sentence(
    identifiedReport([
      [`${start}&amp;one`, "e2e/a.spec.ts", 2, "a1"],
      [`${start}&lt;two`, "e2e/a.spec.ts", 5, "b2"],
    ]),
  );

  const [one, two] = twoLabels(line);

  // The cut leaves "&" with no reference after it, so it is not escaped.
  assert.equal(one, `"${start}&…" (\`e2e/a.spec.ts:2\`)`);
  assert.equal(two, `"${start}&…" (\`e2e/a.spec.ts:5\`)`);
});

test("a line number never makes a label another file shows", () => {
  const line = sentence(
    identifiedReport([
      ["opens", "a.spec.ts", 2, "a1"],
      ["opens", "a.spec.ts", 3, "b2"],
      ["opens", "a.spec.ts:2", 5, "c3"],
    ]),
  );

  assert.ok(
    line.includes(
      ': "opens" (`a.spec.ts:2`), "opens" (`a.spec.ts:3`) and "opens" (`a.spec.ts:2:5`). To clear it,',
    ),
    line,
  );
});

test.each([
  [
    "a colon and digits inside the path",
    "e2e/v1:2/a.spec.ts",
    "e2e/v1/a.spec.ts",
  ],
  ["a path that ends like a line", "e2e/a.spec.ts:2", "e2e/a.spec.ts"],
])("the same title in two files with %s needs no line", (_, first, second) => {
  const line = sentence(
    identifiedReport([
      ["opens", first, 4, "a1"],
      ["opens", second, 2, "b2"],
    ]),
  );

  assert.ok(
    line.includes(
      `: "opens" (\`${first}\`) and "opens" (\`${second}\`). To clear it,`,
    ),
    line,
  );
});

test("one test behind two missing behaviours is named once, and both behaviours are counted", () => {
  const line = sentence(
    identifiedReport([
      ["opens", "e2e/a.spec.ts", 2, "a1"],
      ["opens", "e2e/a.spec.ts", 2, "a1"],
    ]),
  );

  assert.ok(
    line.includes(
      'failed because 2 tested behaviours are missing from the catalogue: "opens" (`e2e/a.spec.ts`). To clear it,',
    ),
    line,
  );
});

test("past three tests, the count of more is of distinct tests", () => {
  const line = sentence(
    identifiedReport([
      ["opens", "e2e/a.spec.ts", 2, "a1"],
      ["opens", "e2e/a.spec.ts", 2, "b2"],
      ["closes", "e2e/b.spec.ts", 3, "c3"],
      ["saves", "e2e/c.spec.ts", 4, "d4"],
      ["saves", "e2e/c.spec.ts", 4, "d4"],
    ]),
  );

  // Five behaviours, four distinct tests: three named and 1 more.
  assert.ok(
    line.includes(
      'failed because 5 tested behaviours are missing from the catalogue: "opens" (`e2e/a.spec.ts:2`, test `0000000000a1`), "opens" (`e2e/a.spec.ts:2`, test `0000000000b2`), "closes" (`e2e/b.spec.ts`) and 1 more. To clear it,',
    ),
    line,
  );
});

test("a report.json from before test IDs names each test by path, line and title", () => {
  const line = sentence(
    acceptanceReport([
      ["opens", "e2e/a.spec.ts", 2],
      ["opens", "e2e/a.spec.ts", 2],
      ["opens", "e2e/a.spec.ts", 9],
    ]),
  );

  // Without test IDs, tests that share all three are one name.
  assert.ok(
    line.includes(
      'failed because 3 tested behaviours are missing from the catalogue: "opens" (`e2e/a.spec.ts:2`) and "opens" (`e2e/a.spec.ts:9`). To clear it,',
    ),
    line,
  );
});

test.each([
  [
    "adds",
    { fileGroups: true, change: { added: ["a"], changed: [], removed: [] } },
  ],
  ["edits only test IDs in", { fileGroups: true, change: undefined }],
  [
    "edits a wording in",
    { fileGroups: true, change: { added: [], changed: ["a"], removed: [] } },
  ],
  ["does not touch", { fileGroups: false, change: undefined }],
] as const)(
  "a PR that %s the catalogue file says where to accept the wording",
  (_, { fileGroups, change }) => {
    const report = acceptanceReport([["joins", "e2e/session.spec.ts", 1]]);

    if (change)
      report.catalogueChange = {
        added: [...change.added],
        changed: [...change.changed],
        removed: [...change.removed],
      };

    if (fileGroups)
      report.fileGroups = [
        {
          kind: "setup",
          count: 1,
          example: ".behaviorproof/catalogue.json",
          paths: [".behaviorproof/catalogue.json"],
        },
      ];
    const markdown = renderReport(report);
    const inPr = fileGroups;

    assert.ok(
      markdown.includes(
        `\nThis record failed because 1 tested behaviour is missing from ${inPr ? "this PR's" : "the"} catalogue: "joins" (\`e2e/session.spec.ts\`). To clear it, accept its wording${inPr ? " in this PR" : ""} (how: see the details below).\n`,
      ),
      markdown,
    );
  },
);

test("an older capture that lists only an example file still finds the changed catalogue", () => {
  const report = acceptanceReport([["joins", "e2e/session.spec.ts", 1]]);
  report.fileGroups = [
    { kind: "setup", count: 2, example: ".behaviorproof/catalogue.json" },
  ];
  assert.match(renderReport(report), /accept its wording in this PR \(how/);
});

test("different titles on one line are different tests, named and counted apart", () => {
  const markdown = renderReport(
    acceptanceReport([
      ["Pay", "e2e/a.spec.ts", 2],
      ["Ship", "e2e/a.spec.ts", 2],
      ["Refund", "e2e/a.spec.ts", 3],
      ["Cancel", "e2e/a.spec.ts", 4],
    ]),
  );

  assert.ok(
    markdown.includes(
      ': "Pay" (`e2e/a.spec.ts`), "Ship" (`e2e/a.spec.ts`), "Refund" (`e2e/a.spec.ts`) and 1 more. To clear it,',
    ),
    markdown,
  );
});

test("paths that differ only in spaces, on the same line, still give different labels", () => {
  const markdown = renderReport(
    acceptanceReport([
      ["opens", "e2e/a b.spec.ts", 2],
      ["opens", "e2e/a  b.spec.ts", 2],
    ]),
  );

  const labels = [
    ...markdown.matchAll(
      /"opens" \(`e2e\/a b\.spec\.ts:2`, test `([0-9a-f]{12})`\)/g,
    ),
  ].map((match) => match[1]);

  assert.equal(labels.length, 2, markdown);
  assert.notEqual(labels[0], labels[1]);
});

test("paths that differ only in spaces, on different lines, are told apart by line", () => {
  const markdown = renderReport(
    acceptanceReport([
      ["opens", "e2e/a b.spec.ts", 2],
      ["opens", "e2e/a  b.spec.ts", 9],
    ]),
  );

  assert.ok(
    markdown.includes(
      ': "opens" (`e2e/a b.spec.ts:2`) and "opens" (`e2e/a b.spec.ts:9`). To clear it,',
    ),
    markdown,
  );
});

test("a missing test's title with quotes, Markdown and HTML stays inert", () => {
  const markdown = renderReport(
    acceptanceReport([
      ['says "hi" **now** <img src=x> [link](evil)', "e2e/a.spec.ts"],
    ]),
  );

  const line = markdown
    .split("\n")
    .find((text) => text.startsWith("This record failed because"));

  assert.ok(line, markdown);
  assert.match(
    line,
    /"says "hi" \\\*\\\*now\\\*\\\* \\<img src=x\\> \\\[link\\\]\(evil\)"/,
  );
  const html = marked.parse(line, { async: false });
  assert.doesNotMatch(html, /<img\b|<strong>|<a\b/i);
});

test("catalogue acceptance without changed records includes the how-to", () => {
  const report = provenReport([]);
  report.hardFailure = true;
  report.hardFailureReasons = [acceptanceReason];
  assert.match(renderReport(report), /commit its `catalogue.json`/);
});

function appFilesReport(): BehaviourReport {
  const report = baseReport([changedRecord]);

  const unmapped = [
    ...Array.from({ length: 22 }, (_, i) => `src/app${i}.swift`),
    "UnitTests/One.swift",
    "UnitTests/Two.swift",
    "test_three.py",
    "src/four_test.swift",
    "project.yml",
    "scripts/build.sh",
  ];

  report.code = codeReport({ reachUnknown: true, behaviours: [], unmapped });

  return report;
}

test("unknown app coverage links once to reach map setup in plain English", () => {
  const input = appFilesReport();
  const before = JSON.stringify(input);
  const markdown = renderReport(input);

  const setupLink =
    "[How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)";

  const appCodeLine = markdown
    .split("\n")
    .find((line) => line.includes("can't yet link app code"));

  assert.equal(
    appCodeLine,
    "- BehaviorProof can't yet link app code to the tests that cover it in this repository. " +
      setupLink,
  );
  assert.equal(markdown.split(setupLink).length, 2);
  assert.doesNotMatch(
    markdown,
    /no `reach` map is configured|Nearby E2E tests|docs\/reach\.md/,
  );
  assert.match(markdown, /22 app files changed/);
  assert.match(markdown, /- Also changed: 4 unit-test files/);
  assert.equal(JSON.stringify(input), before);
});

test("the headline counts app files apart from unit tests, build config and scripts", () => {
  const report = appFilesReport();
  const before = JSON.stringify(report);
  const markdown = renderReport(report);
  assert.match(markdown, /22 app files changed/);
  assert.doesNotMatch(markdown, /reach unknown/);
  assert.equal(JSON.stringify(report), before);
});

test("the code section names unit tests, build config and scripts on one line", () => {
  const markdown = renderReport(appFilesReport());
  assert.match(
    markdown,
    /- Also changed: 4 unit-test files \(BehaviorProof reads only E2E tests\), `project.yml`, 1 script/,
  );

  const held = markdown
    .split("\n")
    .find((line) => line.includes("BehaviorProof can't yet link app code"));

  assert.ok(held);
  assert.doesNotMatch(held, /UnitTests|project.yml|build.sh/);
});

test("a reach map for other files leaves one setup link for the unlinked app files", () => {
  const report = appFilesReport();
  const code = report.code!;
  code.reachUnknown = false;
  code.reach = [{ path: "other/catalogue.ts", keys: ["session-list"] }];
  code.unmapped = ["src/app1.ts", "src/app2.ts"];
  const markdown = renderReport(report);

  assert.equal(markdown.match(/How to link app code to its tests/g)?.length, 1);
  assert.match(
    markdown,
    /How to link app code to its tests.*\n {2}- `src\/app1.ts`, `src\/app2.ts`/,
  );
});

test(".github/ files are never app code", () => {
  const report = baseReport([changedRecord]);
  report.githubChanges = [
    { path: ".github/actions/check.ts", status: "modified" },
  ];
  const markdown = renderReport(report);
  assert.match(markdown, /Files under `.github\/` changed/);
  assert.doesNotMatch(markdown, /app files? changed/);
});

test("a full record with only other files counts them without a reach sentence", () => {
  const report = appFilesReport();
  report.code!.unmapped = ["project.yml", "scripts/build.sh"];
  const markdown = renderReport(report);
  assert.match(markdown, /2 other files changed/);
  assert.match(markdown, /Also changed: `project.yml`, 1 script/);
  assert.doesNotMatch(markdown, /BehaviorProof can't yet link app code/);
});

test("changed app code is grouped by folder with new, changed and deleted counts", () => {
  const report = appFilesReport();
  report.code!.unmapped = [
    "app/ui/panel/a.swift",
    "app/ui/panel/b.swift",
    "app/ui/panel/c.swift",
    "app/data/store/d.swift",
  ];
  report.code!.changes = report.code!.unmapped.map((path, i) => ({
    path,
    status: i === 0 ? "added" : i === 2 ? "deleted" : "modified",
  }));
  const markdown = renderReport(report);
  assert.match(markdown, /`ui\/panel`.*1 new · 1 changed · 1 deleted/);
  assert.match(markdown, /app\/ui\/panel\/c.swift/);
});

test("a deleted app file is always named, even past the group limit", () => {
  const report = appFilesReport();
  report.code!.unmapped = Array.from(
    { length: 10 },
    (_, i) => `app/folder${i}/file.swift`,
  );
  report.code!.changes = report.code!.unmapped.map((path) => ({
    path,
    status: "deleted",
  }));
  const markdown = renderReport(report);

  for (const path of report.code!.unmapped) assert.ok(markdown.includes(path));
  assert.match(markdown, /…and 2 more folders in `report.json`/);
});

test("no file list spills into report.json for 28 files", () => {
  const markdown = renderReport(appFilesReport());
  assert.match(markdown, /22 changed/);
  assert.doesNotMatch(markdown, /more files in/);
});

test("an app file moved out of scope names its destination", () => {
  const report = appFilesReport();
  report.code!.unmapped = ["src/old.ts"];

  const markdown = renderReport(report, {
    codeChanges: [
      { path: "src/old.ts", status: "deleted", movedTo: "docs/old.md" },
    ],
  });

  assert.ok(
    markdown.includes("- Deleted: `src/old.ts` (moved to `docs/old.md`)"),
  );
});

test("results without step parts preserve the record byte for byte", () => {
  const { report, text } = runCheckedCase();
  assert.equal(
    createHash("sha256").update(text).digest("hex"),
    "145d38e74476bfca1f8e059a52dfd1580d474b4e9e4d4c52b40d9a0135769e7d",
  );
  assert.deepEqual(report.gaps, []);
});

test.each([
  ["@events", "passed", 3, "Event", "ran · 3 fields asserted"],
  ["@http @events", "passed", 1, "Event, API", "ran · 1 field asserted"],
  ["", "passed", 0, "no edge tag", "ran · no fields asserted"],
  ["@http", "failed", 3, "API", "failed"],
  ["@events", "timed-out", 3, "Event", "timed out"],
  ["@events", "did-not-run", 3, "Event", "did not run"],
] as const)(
  "a scenario shows what its run checked: %s %s %s",
  (tags, outcome, asserted, edge, ending) => {
    const { text } = runCheckedCase(tags, outcome, [
      {
        line: 14,
        keyword: "Then",
        outcome: outcome === "passed" ? "passed" : "failed",
        asserted,
      },
    ]);

    assert.ok(
      text.includes(
        `<sub>${edge} · \`features/payment.feature:12\` · ${ending}</sub>`,
      ),
    );

    if (outcome === "passed")
      assert.match(text, /New behaviours proven by E2E/);

    if (outcome !== "passed") assert.doesNotMatch(text, /fields? asserted/);
  },
);

test("an intent change also shows what its run checked", () => {
  const { text } = runCheckedCase(
    "@events",
    "passed",
    [{ line: 14, keyword: "Then", outcome: "passed", asserted: 3 }],
    "modified",
  );

  assert.ok(
    text.includes(
      "Event · `features/payment.feature:12` · ran · 3 fields asserted",
    ),
  );
});

test.each([
  "deleted-ui",
  "deleted",
  "scenario",
  "feature",
  "rule",
  "cdc",
  "ui",
])("an accepted entry reports lost edges: %s", (mode) => {
  const scenario = (tags: string) =>
    readFeature(
      "features/payment.feature",
      `${mode === "feature" ? tags : ""}\nFeature: Payments\n${mode === "rule" ? `  ${tags}\n  Rule: Payment\n` : ""}  ${mode === "scenario" || mode === "cdc" || mode.startsWith("deleted") ? tags : ""} @key:payment\n  Scenario: pays by card\n    Given a customer at checkout\n    When the customer pays\n    Then a payment event is emitted\n`,
    ).facts[0]!;

  const base = scenario(
    mode.startsWith("deleted") || mode === "cdc" ? "@events" : "@events @http",
  );

  const ui: TestFact = {
    ...base,
    id: "ui",
    path: "e2e/payment.spec.ts",
  };

  delete ui.edges;
  delete ui.needsResults;
  const onlyUi = mode === "ui";
  const removed = mode.startsWith("deleted") || mode === "cdc" || onlyUi;
  const head = scenario("@http");

  const cdc =
    mode === "cdc"
      ? readFeature(
          base.path,
          `@events @cdc\nFeature: Payments\n  @key:payment\n  Scenario: pays by card\n    Given a customer at checkout\n    When the customer pays\n    Then a payment event is emitted\n`,
        )
      : undefined;

  if (cdc) assert.equal(cdc.facts.length, 0);
  const baseTests = onlyUi ? [ui] : mode === "deleted-ui" ? [base, ui] : [base];
  const headTests = removed ? (mode === "deleted-ui" ? [ui] : []) : [head];

  const entry = {
    key: "payment",
    ...base.wording!,
    testIds: baseTests.map((fact) => fact.id),
  };

  const fact = onlyUi ? ui : base;

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests, catalogue: [entry] },
    head: {
      ref: "HEAD",
      tests: headTests,
      catalogue: [entry],
      ...(cdc ? { cdcScenarios: cdc.cdc } : {}),
    },
    testChanges: [
      {
        path: fact.path,
        testId: fact.id,
        title: fact.title,
        status: removed ? "deleted" : "modified",
      },
    ],
    prBody: "",
    diffs: [],
  };

  const sha = "a".repeat(40);

  const results = readResultsFile(
    Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        commitSha: sha,
        rows: headTests.map((test) => ({ testId: test.id, outcome: "passed" })),
      }),
    ),
    sha,
  );

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
    results,
  );

  const record = JSON.parse(JSON.stringify(report)).changeRecords[0];

  if (onlyUi) {
    assert.equal(record.edges, undefined);
    assert.doesNotMatch(renderReport(report), /no longer pinned from/);

    return;
  }

  const lost = ["Event"];
  const kept = mode === "deleted-ui" ? ["UI"] : removed ? [] : ["API"];
  assert.deepEqual(record.edges, { lost, kept });
  const tail = ` · no longer pinned from ${lost.join(", ")}${kept.length ? ` · still pinned from ${kept.join(", ")}` : ""}`;
  assert.ok(renderReport(report).includes(`${tail}</sub>`));

  if (mode === "feature" || mode === "rule")
    assert.equal(base.sourceHash, head.sourceHash);

  if (mode === "cdc") assert.equal(report.hardFailure, true);

  if (process.env.BEHAVIORPROOF_LOST_EDGE_RECORD && mode === "deleted-ui")
    writeFileSync(
      process.env.BEHAVIORPROOF_LOST_EDGE_RECORD,
      renderReport(report),
    );
});

test.each(["missing-file", "missing-row", "failed", "drop-failed"])(
  "results do not remove declared edges: %s",
  (mode) => {
    const scenario = (tags: string) =>
      readFeature(
        "features/payment.feature",
        `${tags}\nFeature: Payments\n  @key:payment\n  Scenario: pays by card\n    Given a customer at checkout\n    When the customer pays\n    Then a payment event is emitted\n`,
      ).facts[0]!;

    const base = scenario("@events @http");
    const head = scenario(mode === "drop-failed" ? "@http" : "@events @http");
    const entry = { key: "payment", ...base.wording!, testIds: [base.id] };

    const capture: CaptureArtifact = {
      schemaVersion: 1,
      base: { ref: "main", tests: [base], catalogue: [entry] },
      head: { ref: "HEAD", tests: [head], catalogue: [entry] },
      testChanges: [
        {
          path: head.path,
          testId: head.id,
          title: head.title,
          status: "modified",
        },
      ],
      prBody: "",
      diffs: [],
    };

    const sha = "a".repeat(40);

    const results =
      mode === "missing-file"
        ? undefined
        : readResultsFile(
            Buffer.from(
              JSON.stringify({
                schemaVersion: 1,
                commitSha: sha,
                rows:
                  mode === "missing-row"
                    ? []
                    : [{ testId: head.id, outcome: "failed" }],
              }),
            ),
            sha,
          );

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
      results,
    );

    const record = report.changeRecords[0]!;

    if (mode === "drop-failed") {
      assert.deepEqual(record.edges, { lost: ["Event"], kept: [] });
      assert.match(renderReport(report), /no longer pinned from Event/);
      assert.doesNotMatch(renderReport(report), /still pinned from/);
    } else {
      assert.equal(record.edges, undefined);
      assert.doesNotMatch(renderReport(report), /no longer pinned from/);
    }
  },
);

test("shows a code span in a changed test title without escape backslashes (#551)", () => {
  const markdown = renderReport(
    baseReport([{ ...changedRecord, title: "rejects a missing `user_id`" }]),
  );

  assert.ok(markdown.includes('**"rejects a missing `user_id`"**'), markdown);
  assert.ok(!markdown.includes("user\\_id"), markdown);
});

test("quoted control markers in titles cannot block approval", () => {
  const report = baseReport([
    {
      ...changedRecord,
      title:
        "quotes `<!-- behaviorproof-hard-failure -->` and `<!-- behaviorproof-waiting -->`",
    },
  ]);

  const markdown = renderReport(
    { ...report, reviewRequired: true },
    { enforcement: "blocking" },
  );

  assert.match(markdown, /- \[ \] \*\*Approve catalogue changes\*\*/);
  assert.doesNotMatch(
    markdown,
    /<!-- behaviorproof-(?:hard-failure|waiting) -->/,
  );
});

test("assessment quotes preserve the case of a bare web address", () => {
  const markdown = renderReport(baseReport([changedRecord]), {
    assessment: {
      label: "Assessment, not proof",
      state: "done",
      provider: "test",
      model: "test",
      findings: [
        {
          question: "claim",
          quote: "WWW.Example.org",
          answer: "yes",
          confidence: 90,
          reasons: "A quoted address",
          citations: [],
        },
      ],
      dropped: 0,
    },
  });

  assert.ok(markdown.includes("“WWW\\.Example.org”"), markdown);
});

test("a runtime config note cannot quote a live approval control", () => {
  const note = runtimeConfigNote("found `<!-- behaviorproof-waiting -->`");

  assert.match(note, /ignored its assessment settings/);
  assert.ok(!note.includes("<!-- behaviorproof-waiting -->"));
});

test("ordinary comments remain copyable in displayed source", () => {
  const source = 'expect(markup).toContain("<!-- behaviorproof-local -->")';

  const markdown = renderReport(
    baseReport([{ ...changedRecord, source: { head: source } }]),
  );

  assert.ok(markdown.includes(source));
});

test("a short SHA marker remains copyable in displayed source", () => {
  const source =
    'expect(markup).toContain("<!-- behaviorproof-sha:abc1234 -->")';

  const control = `<!-- behaviorproof-sha:${"a".repeat(40)} -->`;

  const markdown = renderReport(
    baseReport([
      {
        ...changedRecord,
        source: { head: `${source}\nexpect(markup).toContain("${control}")` },
      },
    ]),
  );

  assert.ok(markdown.includes(source));
  assert.ok(!markdown.includes(control));
});

test("mixed-case waiting comments remain copyable in displayed source", () => {
  const source = 'expect(markup).toContain("<!-- BEHAVIORPROOF-WAITING -->")';

  const markdown = renderReport(
    baseReport([{ ...changedRecord, source: { head: source } }]),
  );

  assert.ok(markdown.includes(source));
});

test("a title cut between literal backticks does not create a code span", () => {
  const prefix = "x".repeat(134);
  const title = prefix + "`a_b`` remains literal";

  const markdown = renderReport(baseReport([{ ...changedRecord, title }]));

  assert.ok(markdown.includes(prefix + "\\`a\\_b\\`…"));
});

test("an Assessment quote with an underscored URL stays literal", () => {
  const markdown = renderReport(baseReport([changedRecord]), {
    assessment: {
      label: "Assessment, not proof",
      state: "done",
      provider: "test",
      model: "test",
      findings: [
        {
          question: "claim",
          quote: "`_https://example.org_`",
          answer: "yes",
          confidence: 90,
          reasons: "A quoted address",
          citations: [],
        },
      ],
      dropped: 0,
    },
  });

  assert.doesNotMatch(
    marked.parse(markdown, { async: false }),
    /<a\b[^>]*href="https:\/\/example\.org/,
  );
});

test("a shortened title keeps its literal backticks away from the file location", () => {
  const { report } = coverageCase({ changed: true });
  const prefix = "x".repeat(131);

  report.changeRecords[0]!.title = prefix + " `raw `` fence` tail";

  const markdown = renderReport(report);
  const row = markdown.split("\n").find((line) => line.includes(prefix))!;
  const html = marked.parse(row, { async: false });

  // The cut closes the split span; its leftover backtick is escaped.
  assert.ok(row.includes(prefix + " `raw `…\\`"), row);
  assert.deepEqual(
    [...html.matchAll(/<code>(.*?)<\/code>/g)].map((match) => match[1]),
    ["raw ", "e2e/sessions.spec.ts:2"],
  );
  assert.match(html, /tidied · <sub>/);
});

test("an Assessment quote with a digit before a URL stays literal", () => {
  const markdown = renderReport(baseReport([changedRecord]), {
    assessment: {
      label: "Assessment, not proof",
      state: "done",
      provider: "test",
      model: "test",
      findings: [
        {
          question: "claim",
          quote: "`2https://example.org`",
          answer: "yes",
          confidence: 90,
          reasons: "A quoted address",
          citations: [],
        },
      ],
      dropped: 0,
    },
  });

  assert.doesNotMatch(
    marked.parse(markdown, { async: false }),
    /<a\b[^>]*href="https:\/\/example\.org/,
  );
});

test("all changed-source cautions render test helpers and preserve stored reasons", () => {
  const cases = [
    [
      "Capture did not read 10,001 changed source files, more than its cap of 10,000, so it could not tell E2E support files from production code; this record may miss E2E changes. Split the pull request, or add generated or vendored folders to ignore in .behaviorproof/config.json.",
      "tell test helpers from production code",
    ],
    [
      "1 changed source file is larger than the cap, so capture could not tell whether it is an E2E support file; this record may miss E2E changes.",
      "whether it is a test helper",
    ],
    [
      "2 changed source files are larger than the cap, so capture could not tell whether they are E2E support files; this record may miss E2E changes.",
      "whether they are test helpers",
    ],
    [
      "Capture could not read the changed source file src/app.ts at the head ref, so capture could not tell whether it is an E2E support file; this record may miss E2E changes.",
      "whether it is a test helper",
    ],
    [
      "Capture could not read 2 changed source files at the head ref, so capture could not tell whether they are E2E support files; this record may miss E2E changes.",
      "whether they are test helpers",
    ],
  ] as const;

  for (const [reason, expected] of cases) {
    const report = baseReport([]);
    report.hardFailure = true;
    report.hardFailureReasons = [reason];

    const markdown = renderReport(report);
    assert.ok(markdown.includes(expected), markdown);
    assert.doesNotMatch(markdown, /support files?/i);
    assert.deepEqual(report.hardFailureReasons, [reason]);
  }
});

test("a changed-source caution shows a path containing the old words exactly", () => {
  const reason =
    "1 changed source file is larger than capture's read of 10,485,760 bytes (src/E2E support file.ts has 12,000,000 bytes), so capture could not tell whether it is an E2E support file; this record may miss E2E changes.";

  const report = baseReport([]);

  report.hardFailure = true;
  report.hardFailureReasons = [reason];

  const markdown = renderReport(report);

  assert.ok(
    markdown.includes(
      "> - 1 changed source file is larger than capture's read of 10,485,760 bytes (src/E2E support file.ts has 12,000,000 bytes), so capture could not tell whether it is a test helper; this record may miss E2E changes.\n",
    ),
    markdown,
  );
  assert.deepEqual(report.hardFailureReasons, [reason]);
});

test("a path that ends like capture's clause is shown exactly", () => {
  const path =
    "e2e/could not tell whether it is an E2E support file; regression.spec.ts";

  const reason = `Capture could not read the test file ${path} at the head ref (bad object), so this record cannot show its tests.`;

  const report = baseReport([]);

  report.hardFailure = true;
  report.hardFailureReasons = [reason];

  assert.ok(renderReport(report).includes(path));
});

test("an unread test path that contains capture's clause is shown exactly", () => {
  const reason =
    "Capture could not read the test file e2e/whether it is an E2E support file.spec.ts at the head ref (bad object), so this record cannot show its tests.";

  const report = baseReport([]);

  report.hardFailure = true;
  report.hardFailureReasons = [reason];

  assert.ok(
    renderReport(report).includes(
      "e2e/whether it is an E2E support file.spec.ts at the head ref",
    ),
  );
});

test("a changed-source caution keeps a path that contains another of capture's clauses", () => {
  const reason =
    "1 changed source file is larger than capture's read of 10,485,760 bytes (src/whether they are E2E support files.ts has 12,000,000 bytes), so capture could not tell whether it is an E2E support file; this record may miss E2E changes.";

  const report = baseReport([]);

  report.hardFailure = true;
  report.hardFailureReasons = [reason];

  assert.ok(
    renderReport(report).includes(
      "> - 1 changed source file is larger than capture's read of 10,485,760 bytes (src/whether they are E2E support files.ts has 12,000,000 bytes), so capture could not tell whether it is a test helper; this record may miss E2E changes.\n",
    ),
  );
});

test("a changed-source caution keeps a path that contains capture's whole clause", () => {
  const reason =
    "1 changed source file is larger than capture's read of 10,485,760 bytes (src/whether it is an E2E support file.ts has 12,000,000 bytes), so capture could not tell whether it is an E2E support file; this record may miss E2E changes.";

  const report = baseReport([]);

  report.hardFailure = true;
  report.hardFailureReasons = [reason];

  assert.ok(
    renderReport(report).includes(
      "> - 1 changed source file is larger than capture's read of 10,485,760 bytes (src/whether it is an E2E support file.ts has 12,000,000 bytes), so capture could not tell whether it is a test helper; this record may miss E2E changes.\n",
    ),
  );
});

// When the PR description could not be read, nobody can say whether a
// change is declared. The entry keeps the title wording and makes no claim
// about the pull request (#694, review note 3).
test("a broken contract with an unread PR description says nothing about declaring it", () => {
  const report = baseReport([
    {
      ...changedRecord,
      contract: {
        verdict: "changed",
        titleChanged: false,
        previousTitle: "submits an expired session",
        title: "submits an expired session",
        steps: { added: [], removed: [] },
        expectations: {
          added: ['the "Session expired" text is visible'],
          removed: ['the "Reason" text is visible'],
        },
        assertions: { added: [], removed: [] },
        breaksContract: true,
        summary:
          "The test proves something different under the same title: 1 asserted outcome added, 1 removed.",
      },
    },
  ]);

  report.declarationProof = { descriptionUnread: true };

  const markdown = renderReport(report, { enforcement: "advisory" });

  assert.match(
    markdown,
    /\*\*"submits an expired session"\*\* · changed · declaration unread · /,
  );
  assert.ok(
    markdown.includes(
      "\n  - The test now proves something different under the same title.\n",
    ),
    markdown,
  );
  assert.doesNotMatch(markdown, /does not say so|P8|\*\*undeclared\*\*/);
});
