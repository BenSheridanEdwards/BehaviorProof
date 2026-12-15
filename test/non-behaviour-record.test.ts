import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { marked } from "marked";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type TestContext } from "vitest";
import { CAPTURE_LIMITS, captureRepository } from "../src/capture.js";
import { parseCaptureArtifact } from "../src/artifact.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import type { CoverageView } from "../src/coverage.js";
import { renderReport } from "../src/report.js";
import {
  commitStatusDescription,
  paginateReport,
} from "../src/github-report.js";
import { tempDir } from "./temp-dir.js";
import { git } from "./action-harness.js";

const source = `import {test,expect} from '@playwright/test';
test('pays for an order', async ({page}) => {
 await page.goto('/orders'); await page.getByRole('button',{name:'Pay'}).click();
 await expect(page.getByText('Paid')).toBeVisible();
});`;

const debt = `\ntest('opens another order', async () => {});\ntest(dynamicTitle, async () => {});\n`;

function put(repo: string, file: string, text: string) {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
}

function commit(repo: string) {
  git(repo, ["add", "."]);
  git(repo, ["commit", "-qm", "fixture"]);

  return git(repo, ["rev-parse", "HEAD"]);
}

function fixture(
  t: TestContext,
  withDebt = false,
  extra = withDebt ? debt : "",
) {
  const repo = tempDir(t, "bp-compact-record-");
  git(repo, ["init", "-q"]);
  put(repo, "e2e/orders.spec.ts", source + extra);
  const fact = extractTestFacts("e2e/orders.spec.ts", source)[0]!;

  const catalogue = [
    {
      key: "paid-order",
      feature: "Checkout",
      given: "an order is open",
      when: "the user pays",
      then: ["the order is paid"],
      testIds: [fact.id],
    },
  ];

  put(repo, ".behaviorproof/catalogue.json", JSON.stringify(catalogue));
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"] }),
  );
  const base = commit(repo);

  return { repo, base, catalogue };
}

function record(
  repo: string,
  base: string,
  body = "## Behaviour changes\n\nNone. No app behaviour change.",
  limits = CAPTURE_LIMITS,
) {
  const capture = captureRepository(
    {
      cwd: repo,
      baseRef: base,
      headRef: "HEAD",
      prBody: body,
    },
    limits,
  );

  const parsed = parseCaptureArtifact(JSON.parse(JSON.stringify(capture)));
  const report = createBehaviourReport(parsed, reviewDeterministically(parsed));

  return { capture: parsed, report };
}

test("CI docs and setup changes keep the full record when blocking waits on existing gaps (#617)", (t) => {
  const { repo, base } = fixture(t, true);
  put(repo, ".github/workflows/ci.yml", "name: CI\non: pull_request\n");
  put(repo, "docs/guide.md", "# Guide\n");
  put(repo, "docs/quality.md", "# Checks\n");
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      assessment: { enabled: false },
    }),
  );
  commit(repo);
  const { capture, report } = record(repo, base);
  assert.deepEqual(capture.fileGroups, [
    {
      kind: "setup",
      count: 1,
      example: ".behaviorproof/config.json",
      paths: [".behaviorproof/config.json"],
    },
    {
      kind: "ci",
      count: 1,
      example: ".github/workflows/ci.yml",
      paths: [".github/workflows/ci.yml"],
    },
    {
      kind: "docs",
      count: 2,
      example: "docs/guide.md",
      paths: ["docs/guide.md", "docs/quality.md"],
    },
  ]);
  assert.equal(capture.changedFileCount, 4);
  assert.equal(report.hardFailure, false);
  assert.equal(report.reviewRequired, true);
  assert.ok(report.gaps.length > 0);
  assert.ok(report.unparsed.some((entry) => !entry.changed));
  const json = JSON.stringify(report);

  const options = { headSha: "a".repeat(40), digest: "b".repeat(12) };

  const markdown = renderReport(report, {
    ...options,
    enforcement: "blocking",
  });

  // Blocking waits on gaps in tests this PR does not change, so the record
  // keeps its details, which say why, around the approval box.
  assert.match(markdown, /<details>/);
  assert.match(markdown, /^- \[ \] \*\*Approve catalogue changes\*\*$/m);
  assert.doesNotMatch(markdown, /^Changed: /m);
  assert.equal(JSON.stringify(report), json);

  // Advisory mode asks for no approval, so it keeps the short record.
  const advisory = renderReport(report, {
    ...options,
    enforcement: "advisory",
  });

  assert.match(advisory, /No production code or E2E changes\./);
  assert.match(advisory, /This matches the PR's "Behaviour change: none"\./);
  assert.match(advisory, /CI, 1 file/);
  assert.match(advisory, /docs, 2 files/);
  assert.match(advisory, /BehaviorProof setup, 1 file/);
  assert.doesNotMatch(advisory, /<details>|Approve catalogue changes/);
  const pages = paginateReport(advisory);
  assert.equal(pages.length, 1);
  assert.doesNotMatch(pages[0]!, /Page 1 of 1/);
  const withoutGroups = { ...capture };
  delete withoutGroups.fileGroups;
  delete withoutGroups.changedFileCount;

  const before = createBehaviourReport(
    withoutGroups,
    reviewDeterministically(withoutGroups),
  );

  assert.equal(before.reviewRequired, true);
  assert.equal(before.hardFailure, false);
});

test("catalogue additions get counted while their approval trigger stays active", (t) => {
  const { repo, base, catalogue } = fixture(t);
  put(
    repo,
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      ...catalogue,
      { ...catalogue[0]!, key: "paid-order-alias" },
    ]),
  );
  commit(repo);
  const { report } = record(repo, base);
  assert.equal(report.reviewRequired, true);
  assert.equal(report.hardFailure, false);
  const markdown = renderReport(report, { enforcement: "blocking" });
  assert.match(markdown, /1 accepted behaviour added/);
  assert.doesNotMatch(markdown, /<details>/);
  assert.match(markdown, /Approve catalogue changes/);
  const advisory = renderReport(report, { enforcement: "advisory" });
  assert.doesNotMatch(advisory, /Approve catalogue changes/);
  assert.ok(
    advisory
      .replace(/<!--.*?-->\n/g, "")
      .trim()
      .split("\n")
      .filter(Boolean).length <= 2,
  );
});

test("a catalogue addition beside existing gaps keeps the full record, which says why (#617)", (t) => {
  const { repo, base, catalogue } = fixture(t, true);
  put(
    repo,
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      ...catalogue,
      { ...catalogue[0]!, key: "paid-order-alias" },
    ]),
  );
  commit(repo);
  const { report } = record(repo, base);
  assert.equal(report.reviewRequired, true);
  assert.ok(report.gaps.length > 0);
  const markdown = renderReport(report, { enforcement: "blocking" });

  // The box sits under details that say what else blocking waits for.
  assert.match(markdown, /\*\*Accepted behaviours:\*\* 1 added/);
  assert.match(markdown, /2 gaps in tests this PR does not change/);
  assert.match(markdown, /1 unread/);
  assert.match(markdown, /^- \[ \] \*\*Approve catalogue changes\*\*$/m);
  assert.doesNotMatch(markdown, /^No production code or E2E changes/m);

  // Advisory mode asks for nothing, so the short record stays.
  assert.match(
    renderReport(report, { enforcement: "advisory" }),
    /^No production code or E2E changes\./m,
  );
});

test("a catalogue addition beside a sign-off gap and no unread entry keeps the full record (#617)", (t) => {
  const { repo, base, catalogue } = fixture(
    t,
    false,
    "\ntest('opens another order', async () => {});\n",
  );

  put(
    repo,
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      ...catalogue,
      { ...catalogue[0]!, key: "paid-order-alias" },
    ]),
  );
  commit(repo);
  const { report } = record(repo, base);

  assert.equal(report.unparsed.length, 0);
  assert.ok((report.signOffGaps ?? 0) > 0);
  const markdown = renderReport(report, { enforcement: "blocking" });

  assert.doesNotMatch(markdown, /^No production code or E2E changes/m);
  assert.match(markdown, /gaps? in tests this PR does not change/);
  assert.match(markdown, /^- \[ \] \*\*Approve catalogue changes\*\*$/m);
  assert.match(
    renderReport(report, { enforcement: "advisory" }),
    /^No production code or E2E changes\./m,
  );
});

test("a model's gap beside a catalogue addition keeps the short record, as on main (#617)", (t) => {
  const { repo, base, catalogue } = fixture(t);
  put(
    repo,
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      ...catalogue,
      { ...catalogue[0]!, key: "paid-order-alias" },
    ]),
  );
  commit(repo);
  const { capture } = record(repo, base);
  const assessment = reviewDeterministically(capture);

  // An assessment's gap on a test the PR does not change never asks for
  // sign-off, so the catalogue addition alone explains the box.
  const report = createBehaviourReport(capture, {
    ...assessment,
    gaps: [
      ...assessment.gaps,
      {
        severity: "medium",
        description: "The paid order is never checked after a refresh.",
        source: "inferred",
        behaviourKey: assessment.behaviours[0]!.key,
      },
    ],
  });

  assert.equal(report.reviewRequired, true);
  assert.equal(report.behaviours[0]!.change, "unchanged");
  assert.ok(report.gaps.length > 0);
  assert.equal(report.signOffGaps, undefined);
  const markdown = renderReport(report, { enforcement: "blocking" });

  assert.match(markdown, /^No production code or E2E changes/m);
  assert.match(markdown, /^- \[ \] \*\*Approve catalogue changes\*\*$/m);
  assert.doesNotMatch(markdown, /<details>/);
});

test("catalogue removal and missing accepted proof keep their full records and gates", (t) => {
  for (const change of ["catalogue", "proof"]) {
    const { repo, base } = fixture(t);

    if (change === "catalogue")
      put(repo, ".behaviorproof/catalogue.json", "[]");
    else
      put(
        repo,
        "e2e/orders.spec.ts",
        `import {test} from '@playwright/test';${debt}`,
      );
    commit(repo);
    const { report } = record(repo, base);
    assert.equal(report.reviewRequired, true);
    const markdown = renderReport(report, { enforcement: "blocking" });
    assert.doesNotMatch(markdown, /No production code or E2E changes/);
    assert.match(markdown, /<details>/);

    if (change === "catalogue") assert.match(markdown, /1 removed/);
    else {
      assert.equal(report.hardFailure, true);
      assert.match(markdown, /behaviorproof-hard-failure/);
      assert.doesNotMatch(markdown, /\*\*Approve catalogue changes\*\*/);
    }
  }
});

test("a none declaration with a changed E2E contract still reports its disagreement", (t) => {
  const { repo, base } = fixture(t);
  put(
    repo,
    "e2e/orders.spec.ts",
    source.replace("'Paid'", "'Payment refused'"),
  );
  commit(repo);
  const { report } = record(repo, base);
  assert.equal(report.noBehaviourChangeDeclared, true);
  const markdown = renderReport(report);
  assert.doesNotMatch(markdown, /This matches the PR's/);
  assert.match(markdown, /which says no behaviour changes/);
  assert.match(markdown, /not declared|does not mention/);
});

test("catalogue wording counts stay visible with their review requirement", (t) => {
  const { repo, base, catalogue } = fixture(t);
  put(
    repo,
    ".behaviorproof/catalogue.json",
    JSON.stringify([{ ...catalogue[0]!, given: "an order is ready" }]),
  );
  commit(repo);
  const { report } = record(repo, base);
  assert.equal(report.reviewRequired, true);
  assert.equal(report.hardFailure, false);
  const markdown = renderReport(report, { enforcement: "blocking" });
  assert.match(markdown, /1 accepted wording changed/);
  assert.doesNotMatch(markdown, /<details>/);
  assert.match(markdown, /Approve catalogue changes/);
});

test("changed file group metadata stays optional bounded and strict", () => {
  const minimal = {
    schemaVersion: 1,
    base: { ref: "base", tests: [] },
    head: { ref: "head", tests: [] },
    testChanges: [],
    prBody: "",
    diffs: [],
  };

  assert.equal(parseCaptureArtifact(minimal).fileGroups, undefined);
  const valid = { kind: "ci", count: 2, example: ".github/workflows/ci.yml" };
  assert.deepEqual(
    parseCaptureArtifact({ ...minimal, fileGroups: [valid] }).fileGroups,
    [valid],
  );

  for (const groups of [
    [],
    [valid, valid],
    [{ ...valid, count: 0 }],
    [{ ...valid, count: 1, paths: [valid.example, ".github/other.yml"] }],
    [{ ...valid, paths: [valid.example] }],
    [{ ...valid, count: Number.MAX_SAFE_INTEGER + 1 }],
    [{ ...valid, kind: "unknown" }],
    [{ ...valid, extra: true }],
    [{ ...valid, example: "" }],
  ])
    assert.throws(() =>
      parseCaptureArtifact({ ...minimal, fileGroups: groups }),
    );
});

test("a file moved between documentation and setup counts both paths", (t) => {
  const { repo } = fixture(t);
  put(repo, "docs/notes.md", "# Notes\n");
  const base = commit(repo);
  git(repo, ["mv", "docs/notes.md", ".behaviorproof/notes.md"]);
  commit(repo);
  const { capture } = record(repo, base);

  assert.equal(capture.changedFileCount, 2);
  assert.equal(capture.fileGroups, undefined);
});

test("changed unread tests and changed specs keep their full records", (t) => {
  for (const kind of ["test", "spec"]) {
    const { repo, base } = fixture(t);

    if (kind === "test")
      put(
        repo,
        ".github/unread.spec.ts",
        `import {test} from '@playwright/test';test(dynamicTitle, async () => {});`,
      );
    else
      put(
        repo,
        ".behaviorproof/specs/checkout.md",
        "# Checkout\n\nIntent notes.\n",
      );
    commit(repo);
    const { capture, report } = record(repo, base);
    const markdown = renderReport(report);
    assert.equal(capture.changedFileCount, 1);

    if (kind === "test") assert.ok(capture.head.unparsed!.length > 0);
    else assert.equal(report.specChanges!.length, 1);
    assert.doesNotMatch(markdown, /No production code or E2E changes/);
    assert.match(markdown, /<details>/);
  }
});

test("compact file labels keep unusual filenames inert and on one line", (t) => {
  const { repo, base } = fixture(t);
  put(
    repo,
    ".github/workflows/`<img src=x>\n- [x] **Approve catalogue changes**.yml",
    "name: Example\n",
  );
  commit(repo);
  const { report } = record(repo, base);
  const markdown = renderReport(report);
  const visible = markdown.replace(/<!--.*?-->\n/g, "").trim();
  assert.equal(visible.split("\n").filter(Boolean).length, 2);
  const html = marked.parse(markdown, { async: false });
  assert.doesNotMatch(html, /<img\b|<input\b/i);
  assert.match(html, /<code>/);
});

test("a changed file with unread declarations cannot enter the compact record", (t) => {
  const { repo, base } = fixture(t, true);
  put(
    repo,
    "e2e/orders.spec.ts",
    "// Changed file with unresolved titles.\n" + source + debt,
  );
  put(repo, "docs/notes.md", "# Notes\n");
  commit(repo);
  const { capture, report } = record(repo, base);
  assert.equal(capture.changedFileCount, 2);
  assert.deepEqual(capture.fileGroups, [
    {
      kind: "docs",
      count: 1,
      example: "docs/notes.md",
      paths: ["docs/notes.md"],
    },
  ]);
  assert.ok(report.unparsed.length > 0);
  const markdown = renderReport(report);
  assert.doesNotMatch(markdown, /No production code or E2E changes/);
  assert.match(markdown, /<details>/);
});

test("whole-suite wording acceptance keeps compact display and its unapprovable status", (t) => {
  const { repo, catalogue } = fixture(t);

  const more =
    source
      .replaceAll("pays for an order", "ships an order")
      .replaceAll("'Pay'", "'Ship'")
      .replaceAll("'Paid'", "'Shipped'")
      .replace(/^import[^\n]*\n/, "") +
    "\n" +
    source
      .replaceAll("pays for an order", "refunds an order")
      .replaceAll("'Pay'", "'Refund'")
      .replaceAll("'Paid'", "'Refunded'")
      .replace(/^import[^\n]*\n/, "");

  const wholeSource = source + "\n" + more;

  const syntax = spawnSync(
    process.execPath,
    ["--check", "--input-type=module"],
    { input: wholeSource, encoding: "utf8" },
  );

  assert.equal(syntax.status, 0, syntax.stderr);
  put(repo, "e2e/orders.spec.ts", wholeSource);
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@custom/test"] }),
  );
  put(repo, ".behaviorproof/catalogue.json", "[]");
  const base = commit(repo);
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"] }),
  );
  put(repo, ".github/workflows/behaviorproof.yml", "name: BehaviorProof");
  put(repo, "docs/ci-runners.md", "# Runners");
  put(repo, "docs/quality-gates.md", "# Gates");
  put(
    repo,
    ".behaviorproof/catalogue.json",
    JSON.stringify(
      Array.from({ length: 170 }, (_, index) => ({
        ...catalogue[0]!,
        key: `paid-${index}`,
      })),
    ),
  );
  commit(repo);
  const { capture, report } = record(repo, base);
  assert.equal(capture.testChanges.length, 0);
  // #619: dropping `@custom/test` narrows which tests capture reads, so the
  // short record no longer agrees with "none".
  assert.equal(capture.narrowedTestScope, true);
  assert.equal(report.uncatalogued!.length, 2);
  assert.equal(report.hardFailure, true);
  assert.equal(report.reviewRequired, true);
  const json = JSON.stringify(report);

  for (const enforcement of ["advisory", "blocking"] as const) {
    const markdown = renderReport(report, {
      enforcement,
      headSha: "a".repeat(40),
      digest: "b".repeat(12),
    });

    assert.ok(
      markdown.includes(
        "No production code or E2E changes. The setup change narrows which tests BehaviorProof reads, so the record can't confirm the PR's \"Behaviour change: none\".\n\n" +
          "Changed: BehaviorProof setup, 2 files (`.behaviorproof/catalogue.json` with 170 accepted behaviours added, `.behaviorproof/config.json`); CI, 1 file (`.github/workflows/behaviorproof.yml`); docs, 2 files (`docs/ci-runners.md`, `docs/quality-gates.md`). " +
          'This record failed because 2 tested behaviours are missing from this PR\'s catalogue: "ships an order" (`e2e/orders.spec.ts`) and "refunds an order" (`e2e/orders.spec.ts`). ' +
          `To clear it${enforcement === "blocking" ? " before approval" : ""}, accept their wordings in this PR: commit the catalogue this run generated.`,
      ),
      markdown,
    );
    // The catalogue is in this PR, so its acceptance cannot wait for merge.
    assert.doesNotMatch(markdown, /after merge/i);
    assert.equal(
      (marked.parse(markdown, { async: false }).match(/<p>/g) ?? []).length,
      2,
    );
    assert.match(markdown, /behaviorproof-hard-failure/);
    assert.doesNotMatch(
      markdown,
      /<details>|\*\*Approve catalogue changes\*\*/,
    );
    assert.equal(
      markdown
        .replace(/<!--.*?-->\n/g, "")
        .trim()
        .split("\n")
        .filter(Boolean).length,
      2,
    );
  }

  assert.match(
    commitStatusDescription(report, {
      enforcement: "blocking",
      approved: false,
      green: false,
    }),
    /cannot be approved/,
  );
  assert.equal(JSON.stringify(report), json);
});

test('switching Cucumber off does not agree with "Behaviour change: none" (#619)', (t) => {
  const { repo } = fixture(t);
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"], cucumber: true }),
  );
  put(
    repo,
    "features/orders.feature",
    `Feature: Orders
  Scenario: Pay for an order
    Given an order is open
    When the customer pays
    Then the order is paid
`,
  );
  const base = commit(repo);
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      cucumber: false,
    }),
  );
  commit(repo);
  const { capture, report } = record(repo, base);
  assert.equal(capture.narrowedTestScope, true);
  assert.equal(capture.testChanges.length, 0);

  for (const enforcement of ["advisory", "blocking"] as const) {
    const markdown = renderReport(report, { enforcement });

    const visible = markdown
      .replace(/<!--.*?-->\n/g, "")
      .trim()
      .split("\n")
      .filter(Boolean);

    assert.deepEqual(
      visible,
      [
        "No production code or E2E changes. The setup change narrows which tests BehaviorProof reads, so the record can't confirm the PR's \"Behaviour change: none\".",
        "Changed: BehaviorProof setup, 1 file (`.behaviorproof/config.json`).",
      ],
      markdown,
    );
  }
});

test('a docs-only capture from an older build cannot confirm "Behaviour change: none" (#619)', (t) => {
  const { repo, base } = fixture(t);
  put(repo, "README.md", "# Orders");
  commit(repo);
  const { capture, report } = record(repo, base);
  const heading = (markdown: string) => markdown.split("\n")[1];

  assert.equal(
    heading(renderReport(report)),
    'No production code or E2E changes. This matches the PR\'s "Behaviour change: none".',
  );

  // Captures from before `changedE2EFile` cannot say whether an E2E file
  // changed, and they changed no setup, so the record names no setup change.
  const { changedE2EFile, ...older } = capture;
  assert.equal(changedE2EFile, false);
  const parsed = parseCaptureArtifact(older);

  const markdown = renderReport(
    createBehaviourReport(parsed, reviewDeterministically(parsed)),
  );

  assert.equal(
    heading(markdown),
    "No production code or E2E changes. The evidence can't confirm the PR's \"Behaviour change: none\".",
    markdown,
  );
});

test('switching Cucumber off beside a comment-only app edit does not agree with "Behaviour change: none" (#619)', (t) => {
  const { repo } = fixture(t);
  put(repo, "src/total.js", "export const total = 1;\n");
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"], cucumber: true }),
  );
  put(
    repo,
    "features/orders.feature",
    `Feature: Orders
  Scenario: Pay for an order
    Given an order is open
    When the customer pays
    Then the order is paid
`,
  );
  const base = commit(repo);
  put(repo, "src/total.js", "// The order total.\nexport const total = 1;\n");
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      cucumber: false,
    }),
  );
  commit(repo);
  const { capture, report } = record(repo, base);
  assert.equal(capture.narrowedTestScope, true);

  const markdown = renderReport(report, {
    codeChanges: capture.codeChanges,
  });

  assert.deepEqual(
    markdown
      .replace(/<!--.*?-->\n/g, "")
      .trim()
      .split("\n")
      .filter(Boolean),
    [
      "Only comments or whitespace changed in production code; no E2E proof changed. `src/total.js`.",
      "Changed: BehaviorProof setup, 1 file (`.behaviorproof/config.json`). The setup change narrows which tests BehaviorProof reads, so the record can't confirm the PR's \"Behaviour change: none\".",
    ],
    markdown,
  );
});

test('switching Cucumber off beside a file of another kind does not leave "Behaviour change: none" unanswered (#619)', (t) => {
  const { repo } = fixture(t);
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"], cucumber: true }),
  );
  put(
    repo,
    "features/orders.feature",
    `Feature: Orders
  Scenario: Pay for an order
    Given an order is open
    When the customer pays
    Then the order is paid
`,
  );
  put(repo, "test/total.test.ts", "export {};\n");
  const base = commit(repo);
  put(repo, "test/total.test.ts", "export {};\n// The order total.\n");
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      cucumber: false,
    }),
  );
  commit(repo);
  const { capture, report } = record(repo, base);
  assert.equal(capture.narrowedTestScope, true);
  assert.ok(capture.fileGroups?.some(({ kind }) => kind === "other"));

  const markdown = renderReport(report, {
    codeChanges: capture.codeChanges,
  });

  assert.deepEqual(
    markdown
      .replace(/<!--.*?-->\n/g, "")
      .trim()
      .split("\n")
      .filter(Boolean),
    [
      "No production code or E2E changes.",
      "The setup change narrows which tests BehaviorProof reads, so the record can't confirm the PR's \"Behaviour change: none\".",
    ],
    markdown,
  );
});

test('an older capture with a reformatted config cannot confirm "Behaviour change: none" and names no cause (#619)', (t) => {
  const { repo, base } = fixture(t);
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"] }, null, 2),
  );
  commit(repo);
  const { capture } = record(repo, base);
  assert.equal(capture.narrowedTestScope, undefined);
  const { changedE2EFile, ...older } = capture;
  assert.equal(changedE2EFile, false);
  const parsed = parseCaptureArtifact(older);

  const markdown = renderReport(
    createBehaviourReport(parsed, reviewDeterministically(parsed)),
  );

  assert.equal(
    markdown.split("\n")[1],
    "No production code or E2E changes. The evidence can't confirm the PR's \"Behaviour change: none\".",
    markdown,
  );
});

test("an entirely unread suite keeps its warning on docs-only changes", (t) => {
  const { repo } = fixture(t);
  git(repo, ["rm", "e2e/orders.spec.ts"]);
  put(repo, ".behaviorproof/catalogue.json", "[]");
  put(repo, "scripts/checkout-e2e.ts", "console.log('done');");
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      scripts: ["scripts/*-e2e.ts"],
    }),
  );
  const base = commit(repo);
  put(repo, "docs/guide.md", "# Guide\n");
  commit(repo);
  const { capture, report } = record(repo, base);
  assert.equal(capture.changedFileCount, 1);
  assert.equal(capture.head.tests.length, 0);
  assert.ok(capture.head.unparsed!.length > 0);

  const markdown = renderReport(report);
  assert.doesNotMatch(markdown, /No production code or E2E changes/);
  assert.match(markdown, /no E2E tests were captured/);

  const legacy = { ...capture };
  delete legacy.changedFileCount;
  delete legacy.fileGroups;

  const before = createBehaviourReport(legacy, reviewDeterministically(legacy));
  assert.equal(report.reviewRequired, before.reviewRequired);
  assert.equal(report.hardFailure, before.hardFailure);
});

test("a CI file moved out of CI does not get a compact CI group", (t) => {
  const { repo } = fixture(t);
  put(repo, ".github/checks.js", "console.log('check');");
  const base = commit(repo);
  mkdirSync(path.join(repo, "unit"));
  git(repo, ["mv", ".github/checks.js", "unit/checks.test.js"]);
  commit(repo);
  const { report } = record(repo, base);
  assert.doesNotMatch(renderReport(report), /^Changed: CI/m);
});

test.for([
  ["@key:other-order", "is tagged @key:"],
  ["@key:first @key:second", "has more than one @key:"],
] as const)(
  "an existing Cucumber key warning (%s) remains visible as a PR gap",
  ([tags, warning], t) => {
    const { repo, catalogue } = fixture(t);
    put(repo, ".behaviorproof/config.json", '{"cucumber":true}');
    put(
      repo,
      "features/orders.feature",
      `Feature: Orders
  ${tags}
  Scenario: an order is paid
    Given an order is open
    When the user pays
    Then the order is paid
`,
    );
    const withFeature = commit(repo);
    const { capture } = record(repo, withFeature);

    const fact = capture.head.tests.find(
      (entry) => entry.path === "features/orders.feature",
    )!;

    put(
      repo,
      ".behaviorproof/catalogue.json",
      JSON.stringify([
        ...catalogue,
        { ...catalogue[0]!, key: "accepted-order", testIds: [fact.id] },
      ]),
    );
    const base = commit(repo);
    put(repo, "README.md", "# Orders");
    commit(repo);
    const { report } = record(repo, base);
    assert.ok(report.gaps.some((gap) => gap.description.includes(warning)));
    assert.equal(report.hardFailure, false);
    assert.equal(report.reviewRequired, false);
    const markdown = renderReport(report);
    assert.match(markdown, /<details>/);
    assert.ok(markdown.includes(warning));
    assert.doesNotMatch(markdown, /This matches the PR's/);
  },
);

test("the compact file list stops after ten paths and keeps the rest in JSON", (t) => {
  const { repo, base } = fixture(t);

  for (const suffix of "abcdefghijkl") {
    put(repo, `docs/${suffix}.md`, "# Guide\n");
  }

  commit(repo);

  const { report } = record(repo, base);
  const markdown = renderReport(report);

  assert.match(markdown, /docs, 12 files \(`docs\/a.md`/);
  assert.match(markdown, /`docs\/j.md`, …and 2 more in `report.json`\)/);
  assert.doesNotMatch(markdown, /`docs\/[kl].md`/);
  assert.deepEqual(report.fileGroups?.[0]?.paths?.slice(10), [
    "docs/k.md",
    "docs/l.md",
  ]);
});

test.for([true, false])(
  "ignored paths prevent a compact agreement even with docs: %s",
  (withDocs, t) => {
    const { repo } = fixture(t);
    put(repo, ".behaviorproof/config.json", '{"ignore":["vendor/"]}');
    const base = commit(repo);
    put(repo, "vendor/runtime.js", "export const runtime = 1;");

    if (withDocs) put(repo, "README.md", "# Orders");

    commit(repo);

    const { capture, report } = record(repo, base, withDocs ? undefined : "");
    const markdown = renderReport(report);

    assert.equal(capture.ignoredFileCount, 1);
    assert.equal(
      markdown,
      "<!-- behaviorproof-report -->\nNo production code or E2E changes.\n",
    );
  },
);

test("unmapped production code alongside a workflow uses main's rendering", (t) => {
  const { repo, base } = fixture(t);
  put(repo, ".github/workflows/ci.yml", "changed");
  put(repo, "src/app.js", "export const price = 15;");
  commit(repo);

  const { report } = record(repo, base);
  assert.equal(
    renderReport(report),
    renderReport({ ...report, fileGroups: [] }),
  );
});

// ADR 0006, 2026-12-06: the code-only record's second line names the docs.
test("unmapped production code alongside README.md names the docs on its second line", (t) => {
  const { repo, base } = fixture(t);
  put(repo, "README.md", "changed");
  put(repo, "src/app.js", "export const price = 15;");
  commit(repo);

  const { report } = record(repo, base);
  const markdown = renderReport(report);

  assert.match(
    markdown,
    /^Production code changed; no E2E proof changed\. `src\/app\.js`\.\nChanged: docs, 1 file \(`README\.md`\)\. /m,
  );
  assert.equal(
    markdown.replace(/\nChanged: docs, 1 file \(`README\.md`\)\. /, "\n"),
    renderReport({ ...report, fileGroups: [] }),
  );
});

function cucumberOrders(repo: string) {
  put(repo, ".behaviorproof/config.json", '{"cucumber":true}');
  put(
    repo,
    "features/orders.feature",
    `Feature: Orders
  @key:paid
  Scenario: Pay for an order
    Given an order is open
    When the customer pays
    Then the order is paid

  @key:shipped
  Scenario: Ship an order
    Given an order is ready
    When the customer ships it
    Then the order is shipped
`,
  );
}

test("swapping accepted catalogue owners keeps the new tag warnings visible", (t) => {
  const { repo, catalogue } = fixture(t);
  cucumberOrders(repo);
  const setup = commit(repo);
  const facts = record(repo, setup).capture.head.tests;

  const paid = facts.find((fact) => fact.keyTag === "paid")!;
  const shipped = facts.find((fact) => fact.keyTag === "shipped")!;

  const entries = [
    ...catalogue,
    { ...catalogue[0]!, key: "paid", testIds: [paid.id] },
    { ...catalogue[0]!, key: "shipped", testIds: [shipped.id] },
  ];

  put(repo, ".behaviorproof/catalogue.json", JSON.stringify(entries));
  const base = commit(repo);
  entries[1]!.testIds = [shipped.id];
  entries[2]!.testIds = [paid.id];
  put(repo, ".behaviorproof/catalogue.json", JSON.stringify(entries));
  commit(repo);

  const markdown = renderReport(record(repo, base).report, {
    enforcement: "blocking",
  });

  assert.match(
    markdown,
    /is tagged @key:paid, but the accepted entry shipped holds it/,
  );
  assert.match(
    markdown,
    /is tagged @key:shipped, but the accepted entry paid holds it/,
  );
  assert.doesNotMatch(markdown, /This matches the PR's/);
});

test("a changed Cucumber scenario's duplicate tag warning is a PR gap", (t) => {
  const { repo } = fixture(t);
  put(repo, ".behaviorproof/config.json", '{"cucumber":true}');

  const feature = (tags: string, outcome: string) => `Feature: Orders
  ${tags}
  Scenario: Pay for an order
    Given an order is open
    When the customer pays
    Then ${outcome}
`;

  put(
    repo,
    "features/orders.feature",
    feature("@key:paid @key:checkout", "the order is paid"),
  );
  const base = commit(repo);
  put(
    repo,
    "features/orders.feature",
    feature("@key:paid @key:refunded", "the order is refunded"),
  );
  commit(repo);

  const markdown = renderReport(record(repo, base).report);

  assert.match(markdown, /has more than one @key: tag/);
});

test.for([
  ["README.md", "docs"],
  [".github/workflows/ci.yml", "CI"],
] as const)(
  "a unit test prevents compact grouping alongside %s",
  ([file], t) => {
    const { repo, base } = fixture(t);
    put(repo, file, "changed");
    put(repo, "unit/orders.test.js", "console.log('unit');");
    commit(repo);

    const markdown = renderReport(record(repo, base).report);

    assert.doesNotMatch(markdown, /Changed:|This matches the PR's/);
  },
);

test("an ignored path over capture's text limit still prevents agreement", (t) => {
  const { repo } = fixture(t);
  put(repo, ".behaviorproof/config.json", '{"ignore":["vendor/"]}');

  const base = commit(repo);
  put(repo, `vendor/${"a".repeat(180)}/${"b".repeat(180)}.js`, "ignored");
  put(repo, "README.md", "# Orders");
  commit(repo);

  const { report } = record(repo, base, undefined, {
    ...CAPTURE_LIMITS,
    text: 300,
  });

  const markdown = renderReport(report);

  assert.equal(report.ignoredFileCount, 1);
  assert.doesNotMatch(markdown, /This matches the PR's/);
});

test("mixed unmapped app code and CI keep the full record with a suite gap", (t) => {
  const { repo, base } = fixture(t);
  put(repo, "src/app.js", "export const price = 15;");
  put(repo, ".github/workflows/ci.yml", "name: CI");
  commit(repo);

  const { report } = record(repo, base);
  const accepted = report.behaviours.find(({ key }) => key === "paid-order")!;
  report.gaps = [
    {
      severity: "low",
      description: "Existing suite gap",
      behaviourKey: accepted.key,
      source: "inferred",
    },
  ];

  report.reviewRequired = true;
  const markdown = renderReport(report, { enforcement: "blocking" });

  assert.match(markdown, /Files under `\.github\/` changed/);
  assert.match(markdown, /1 gap in tests this PR does not change/);
  assert.match(markdown, /<details>/);
  assert.match(markdown, /Approve catalogue changes/);
});

test("two tests sharing one unaccepted wording count as one wording", (t) => {
  const { repo } = fixture(t);
  put(repo, ".behaviorproof/config.json", '{"cucumber":true}');
  put(
    repo,
    "features/shipping.feature",
    `Feature: Orders
  @key:ship-order
  Scenario: Ship a local order
    Given a local order is ready
    When the customer ships it
    Then the order is shipped

  @key:ship-order
  Scenario: Ship a remote order
    Given a remote order is ready
    When the customer ships it
    Then the order is shipped
`,
  );
  const base = commit(repo);
  put(repo, "README.md", "# Orders");
  commit(repo);

  const { capture } = record(repo, base);

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
    {
      readable: true,
      rows: capture.head.tests.map(({ id }) => ({
        testId: id,
        outcome: "passed" as const,
      })),
    },
  );

  assert.equal(report.uncatalogued?.length, 1);
  assert.equal(report.hardFailure, true);

  // The PR leaves the catalogue alone, so the record names no PR catalogue
  // and asks for no commit to this PR.
  assert.match(
    renderReport(report),
    /\. This record failed because 1 tested behaviour is missing from the catalogue: "Ship a (?:local|remote) order" \(`features\/shipping\.feature`\)\. To clear it, accept its wording: commit the catalogue this run generated\.$/m,
  );
});

test("a workflow moved under an ignore prefix stays visible as deleted", (t) => {
  const { repo } = fixture(t);
  put(repo, ".behaviorproof/config.json", '{"ignore":["vendor/"]}');
  put(repo, ".github/workflows/test.yml", "name: Tests");
  const base = commit(repo);
  mkdirSync(path.join(repo, "vendor"));
  git(repo, ["mv", ".github/workflows/test.yml", "vendor/test.yml"]);
  commit(repo);

  const { capture, report } = record(repo, base);
  const markdown = renderReport(report);

  assert.match(markdown, /`\.github\/workflows\/test.yml` \(deleted\)/);
  assert.equal(capture.changedFileCount, 1);
  assert.equal(capture.ignoredFileCount, 1);
  assert.doesNotMatch(markdown, /changed files were outside capture's scope/);
});

test("a feature-level tag change with no scenario changes still appears as an E2E file", (t) => {
  const { repo } = fixture(t);
  put(repo, ".behaviorproof/config.json", '{"cucumber":true}');

  const feature = `@smoke
Feature: Orders
  Scenario: Pay for an order
    Given an order is open
    When the customer pays
    Then the order is paid
`;

  put(repo, "features/orders.feature", feature);
  const base = commit(repo);
  put(repo, "features/orders.feature", feature.replace("@smoke", "@nightly"));
  commit(repo);

  const { capture, report } = record(repo, base);
  const markdown = renderReport(report);

  assert.deepEqual(capture.testChanges, []);
  assert.match(markdown, /E2E files changed[^\n]*`features\/orders.feature`/);
  assert.doesNotMatch(
    markdown,
    /No production code or E2E changes|No E2E tests or (?:support files|test helpers) changed|This matches the PR's|other, 1 file/,
  );
});

test("unmapped production code next to CI keeps main's reason", (t) => {
  const { repo, base } = fixture(t);
  put(repo, "src/pay.ts", "export const total = 12;");
  put(repo, ".github/workflows/test.yml", "name: Tests");
  commit(repo);

  const markdown = renderReport(record(repo, base).report);

  assert.match(markdown, /Files under `\.github\/` changed/);
  assert.match(
    markdown,
    /BehaviorProof can't yet link app code to the tests that cover it in this repository\./,
  );
  assert.match(markdown, /<details>/);
});

test("review: a captured Playwright test under docs/e2e gets the full test record", (t) => {
  const testPath = "e2e/checkout.spec.ts";
  const docPath = `docs/${testPath}`;

  const before = source
    .replace("pays for an order", "confirms payment")
    .replace("'Paid'", "'Payment accepted'");

  const after = before.replace("Payment accepted", "Payment declined");

  const reportFor = (file: string) => {
    const { repo } = fixture(t);
    put(repo, file, before);
    const base = commit(repo);
    put(repo, file, after);
    commit(repo);

    return record(repo, base).report;
  };

  const expected = renderReport(reportFor(testPath)).replaceAll(
    testPath,
    docPath,
  );

  const markdown = renderReport(reportFor(docPath));

  assert.match(expected, /Payment declined/);
  assert.equal(markdown, expected);
});

test("review: two wordings backed by one test still require two acceptances", (t) => {
  const { repo, base } = fixture(t);
  put(repo, "README.md", "# Orders");
  commit(repo);

  const { report } = record(repo, base);
  report.hardFailure = true;
  report.reviewRequired = true;
  Object.assign(report, { unacceptedTestCount: 1 });
  report.hardFailureReasons = ["BP-A1", "BP-A2"].map(
    (id) =>
      `Test "pays for an order" (e2e/orders.spec.ts) has no accepted catalogue entry; accept the regenerated catalogue to add ${id}.`,
  );

  // Hand-built reasons carry no uncatalogued list, so no test is named.
  assert.match(
    renderReport(report),
    /\. This record failed because 2 tested behaviours are missing from the catalogue\. To clear it, accept their wordings: commit the catalogue this run generated\.$/m,
  );
});

// #665 review: "in this PR" follows the changed catalogue file, not only a
// changed wording, and the short record clears only the catalogue failure.
function catalogueEditFixture(t: TestContext) {
  const repo = tempDir(t, "bp-catalogue-edit-");
  git(repo, ["init", "-q"]);

  const twice = source
    .replace(/^import[^\n]*\n/, "")
    .replace("pays for an order", "pays for an order again");

  const ships = source
    .replace(/^import[^\n]*\n/, "")
    .replaceAll("pays for an order", "ships an order")
    .replaceAll("'Pay'", "'Ship'")
    .replaceAll("'Paid'", "'Shipped'");

  const file = source + "\n" + twice + "\n" + ships;
  put(repo, "e2e/orders.spec.ts", file);
  const [pay, again] = extractTestFacts("e2e/orders.spec.ts", file);

  const entry = {
    key: "paid-order",
    feature: "Checkout",
    given: "an order is open",
    when: "the user pays",
    then: ["the order is paid"],
    testIds: [pay!.id, again!.id],
  };

  put(repo, ".behaviorproof/catalogue.json", JSON.stringify([entry]));
  put(
    repo,
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"] }),
  );
  const base = commit(repo);

  return { repo, base, entry, ids: [pay!.id, again!.id] };
}

test.for([
  ["edits only test IDs in", "ids"],
  ["edits a wording in", "wording"],
] as const)(
  "a PR that %s the catalogue asks for the missing wording in this PR",
  ([, edit], t) => {
    const { repo, base, entry, ids } = catalogueEditFixture(t);

    const head =
      edit === "ids"
        ? { ...entry, testIds: [ids[1], ids[0]] }
        : { ...entry, then: ["the order is marked paid"] };

    put(repo, ".behaviorproof/catalogue.json", JSON.stringify([head]));
    commit(repo);
    const { report } = record(repo, base);
    assert.equal(report.hardFailure, true);
    assert.equal(report.uncatalogued?.length, 2);
    assert.equal(report.catalogueChange === undefined, edit === "ids");
    const markdown = renderReport(report);
    assert.match(markdown, /No production code or E2E changes/);

    assert.ok(
      markdown.includes(
        'This record failed because 2 tested behaviours are missing from this PR\'s catalogue: "pays for an order again" (`e2e/orders.spec.ts`) and "ships an order" (`e2e/orders.spec.ts`). To clear it, accept their wordings in this PR: commit the catalogue this run generated.',
      ),
      markdown,
    );
  },
);

test.for(["advisory", "blocking"] as const)(
  "%s: a short record with a second hard failure becomes the full record and clears only the catalogue failure",
  (enforcement, t) => {
    const { repo, base } = fixture(t);
    put(repo, "README.md", "# Orders");
    commit(repo);
    const { report } = record(repo, base);
    report.hardFailure = true;
    report.uncatalogued = [
      {
        id: "BP-A1",
        title: "pays for an order",
        path: "e2e/orders.spec.ts",
        line: 2,
      },
    ];
    report.hardFailureReasons = [
      'Test "pays for an order" (e2e/orders.spec.ts) has no accepted catalogue entry; accept the regenerated catalogue to add BP-A1.',
    ];

    const alone = renderReport(report, { enforcement });
    assert.match(alone, /No production code or E2E changes/);
    assert.match(
      alone,
      /\. To clear it(?: before approval)?, accept its wording: commit/,
    );

    report.hardFailureReasons.push(
      "Accepted catalogue behaviour paid-order references E2E test ID(s) that no longer exist: e2e/orders.spec.ts::gone.",
    );
    const both = renderReport(report, { enforcement });
    assert.doesNotMatch(both, /No production code or E2E changes/);
    assert.match(both, /\[!CAUTION\]/);
    assert.match(
      both,
      /\nThis record also failed because 1 tested behaviour is missing from the catalogue: "pays for an order" \(`e2e\/orders\.spec\.ts`\)\. To clear the catalogue failure(?: before approval)?, accept its wording \(how: see the details below\)\./,
    );
  },
);

// #665 review round 2: a missing test is its captured test ID. Different
// tests never share a label, and one test is named once.
const oneLine = (title: string, button: string, result: string) =>
  `test('${title}', async ({page}) => { await page.goto('/orders'); await page.getByRole('button',{name:'${button}'}).click(); await expect(page.getByText('${result}')).toBeVisible(); });`;

const playwrightImport = "import {test,expect} from '@playwright/test';\n";

function pendingRecord(t: TestContext, files: Record<string, string>) {
  const { repo } = fixture(t);

  for (const [file, text] of Object.entries(files)) put(repo, file, text);

  const base = commit(repo);
  put(repo, "README.md", "# Orders");
  commit(repo);

  return record(repo, base);
}

function acceptanceLine(markdown: string): string {
  const line = markdown
    .split("\n")
    .find((text) => / failed because \d/.test(text));

  assert.ok(line, markdown);

  return line.slice(line.indexOf("This record "));
}

function namedLabels(line: string): string[] {
  const list = line.slice(line.indexOf(": ") + 2, line.indexOf(". To clear"));

  return list.replace(/ and \d+ more$/, "").split(/, (?=")| and (?=")/);
}

test("two tests on one line are both named and counted past three", (t) => {
  const { report } = pendingRecord(t, {
    "e2e/more.spec.ts":
      playwrightImport +
      `${oneLine("Pay", "Pay", "Paid")} ${oneLine("Ship", "Ship", "Shipped")}\n` +
      `${oneLine("Refund", "Refund", "Refunded")}\n` +
      `${oneLine("Cancel", "Cancel", "Cancelled")}\n`,
  });

  assert.equal(new Set(report.uncatalogued?.map(({ id }) => id)).size, 4);
  const line = acceptanceLine(renderReport(report));
  assert.match(
    line,
    /^This record failed because 4 tested behaviours are missing from the catalogue: /,
  );
  assert.match(line, / and 1 more\. To clear it,/);
  const labels = namedLabels(line);
  assert.equal(labels.length, 3, line);
  assert.equal(new Set(labels).size, 3, line);
  // Different titles on one line need no line number to tell them apart.
  assert.doesNotMatch(line, /more\.spec\.ts:/);
});

test("same title in two files whose paths read the same once shown gets lines and test IDs", (t) => {
  const test = playwrightImport + oneLine("opens", "Open", "Opened") + "\n";

  const { report } = pendingRecord(t, {
    "e2e/a b.spec.ts": test,
    "e2e/a  b.spec.ts": test,
  });

  const ids = report.behaviours.flatMap((behaviour) =>
    behaviour.testEvidence
      .filter(({ title }) => title === "opens")
      .map(({ id }) => id.slice(id.indexOf("::") + 2, id.indexOf("::") + 14)),
  );

  assert.equal(new Set(ids).size, 2);
  const line = acceptanceLine(renderReport(report));
  const labels = namedLabels(line);
  assert.equal(labels.length, 2, line);
  assert.equal(new Set(labels).size, 2, line);

  for (const id of ids)
    assert.ok(
      labels.some((label) =>
        label.startsWith('"opens" (`e2e/a b.spec.ts:2`, test `' + id + "`)"),
      ),
      line,
    );
});

test("same title in one file on different lines gets lines only", (t) => {
  const { report } = pendingRecord(t, {
    "e2e/open.spec.ts":
      playwrightImport +
      `test.describe('menu', () => { ${oneLine("opens", "Menu", "Menu open")} });\n` +
      `test.describe('tray', () => { ${oneLine("opens", "Tray", "Tray open")} });\n`,
  });

  const line = acceptanceLine(renderReport(report));
  assert.match(
    line,
    /: "opens" \(`e2e\/open\.spec\.ts:2`\) and "opens" \(`e2e\/open\.spec\.ts:3`\)\. To clear /,
  );
});

// #668: the sentence names the tests the gate found, each by the test ID the
// gate captured with it. Whatever behaviours a model assessment shows, it
// never changes which tests are named or how they are told apart. Two
// "opens" tests share title, path and line: different suites on line 2.
const sameLine = {
  "e2e/open.spec.ts":
    playwrightImport +
    `test.describe('menu', () => { ${oneLine("opens", "Menu", "Menu open")} }); test.describe('tray', () => { ${oneLine("opens", "Tray", "Tray open")} });\n`,
};

type Assessment = ReturnType<typeof reviewDeterministically>;

type Change = (
  assessment: Assessment,
  opens: string[],
  pays: string,
) => Assessment;

function assessedRecord(t: TestContext, change: Change) {
  const { capture } = pendingRecord(t, sameLine);

  const idOf = (title: string) =>
    capture.head.tests
      .filter((test) => test.title === title)
      .map(({ id }) => id);

  const opens = idOf("opens");
  assert.equal(opens.length, 2);

  const report = createBehaviourReport(
    capture,
    change(
      reviewDeterministically(capture),
      opens,
      idOf("pays for an order")[0]!,
    ),
  );

  return { report, opens };
}

// The assessment's behaviours, less those proven by these tests.
const without = (assessment: Assessment, ids: string[]) =>
  assessment.behaviours.filter(
    ({ testIds }) => !testIds.some((id) => ids.includes(id)),
  );

// One assessed behaviour proven by these tests, worded as the first one's.
const grouped = (assessment: Assessment, ids: string[]) => ({
  ...assessment.behaviours.find(({ testIds }) => testIds.includes(ids[0]!))!,
  key: "opens-a-panel",
  testIds: ids,
});

const assessments: [string, Change][] = [
  ["no model assessment", (assessment) => assessment],
  [
    "a complete assessment in another order",
    (assessment) => ({
      ...assessment,
      behaviours: [...assessment.behaviours].reverse(),
    }),
  ],
  [
    "an assessment that leaves both of them out",
    (assessment, opens) => ({
      ...assessment,
      behaviours: without(assessment, opens),
    }),
  ],
  [
    "an assessment that shows one of them only beside another test",
    (assessment, opens, pays) => ({
      ...assessment,
      behaviours: [
        ...without(assessment, [opens[0]!, pays]),
        grouped(assessment, [opens[0]!, pays]),
      ],
    }),
  ],
  [
    "an assessment that shows both of them as one behaviour",
    (assessment, opens) => ({
      ...assessment,
      behaviours: [...without(assessment, opens), grouped(assessment, opens)],
    }),
  ],
  [
    "an assessment with a behaviour the gate does not have",
    (assessment, opens) => ({
      ...assessment,
      behaviours: [
        ...assessment.behaviours,
        { ...grouped(assessment, [opens[0]!]), given: "the menu is shut" },
      ],
    }),
  ],
];

test.for(assessments)(
  "two tests on one line with one title are named by their own test IDs with %s",
  ([, change], t) => {
    const { report, opens } = assessedRecord(t, change);

    assert.deepEqual(
      report.uncatalogued?.map(({ title }) => title),
      ["opens", "opens"],
    );

    // Two same-title tests in one file also leave a base test unpaired, a
    // separate failure, so the sentence says "also".
    const line = acceptanceLine(renderReport(report));
    assert.match(
      line,
      /^This record also failed because 2 tested behaviours are missing from the catalogue: /,
    );

    assert.deepEqual(
      namedLabels(line),
      opens.map(
        (id) =>
          `"opens" (\`e2e/open.spec.ts:2\`, test \`${id.slice(id.indexOf("::") + 2)}\`)`,
      ),
    );
  },
);

// #668: a title is shown as the test wrote it, so a character reference in
// it is escaped rather than decoded. Every list of titles benefits, such as
// the caution's undeclared tests.
test("the caution never shows two undeclared tests the same way when one title has a character reference", (t) => {
  const { repo, base } = fixture(t);

  put(
    repo,
    "e2e/b.spec.ts",
    playwrightImport +
      `${oneLine("saves A &amp; B", "Save", "Saved both")}\n` +
      `${oneLine("saves A & B", "Store", "Stored both")}\n`,
  );

  commit(repo);

  const markdown = renderReport(
    record(
      repo,
      base,
      "## Behaviour changes\n\n- Given the app is open, when the user opens a panel, then it opens.",
    ).report,
  );

  const listed = markdown
    .split("\n")
    .find((line) => line.includes("changed tests not declared"));

  assert.ok(listed, markdown);
  assert.ok(listed.endsWith(' "saves A \\&amp; B", "saves A & B".'), listed);
  assert.match(
    String(marked.parseInline(listed)),
    /&quot;saves A &amp;amp; B&quot;, &quot;saves A &amp; B&quot;\.$/,
  );
});

test("review: app code and CI preserve main's unknown reach key and mapping", (t) => {
  const { repo } = fixture(t);
  put(
    repo,
    ".behaviorproof/config.json",
    '{"reach":{"src/pay.ts":["missing-key"]}}',
  );
  put(repo, "src/pay.ts", "export const total = 12;");
  const base = commit(repo);
  put(repo, "src/pay.ts", "export const total = 15;");
  put(repo, ".github/workflows/test.yml", "name: Tests");
  commit(repo);

  expect(renderReport(record(repo, base).report)).toMatchInlineSnapshot(`
    "<!-- behaviorproof-report -->
    ## 🧭 BehaviorProof

    **Behaviour change is not established.** · advisory

    ### 🛠️ Code changed under these behaviours

    - BehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)
      - \`src/pay.ts\`

    **Files under \`.github/\` changed:** \`.github/workflows/test.yml\` (added)

    <details>
    <summary>Evidence and next steps</summary>

    - **Change counts:** **1 changed file with no known behaviour**
    - **Whole suite:** 1 test — see \`inventory.md\`
    - **Unknown reach keys:** \`missing-key\` (\`src/pay.ts\`)

    </details>

    ---
    _Only changed E2E tests are shown. Full evidence: \`report.json\` and \`inventory.md\`._
    "
  `);
});

test("review: a changed catalogue read under an ignored prefix stays in scope", (t) => {
  const { repo, catalogue } = fixture(t);
  put(repo, ".behaviorproof/config.json", '{"ignore":[".behaviorproof/"]}');
  const base = commit(repo);
  put(
    repo,
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      ...catalogue,
      { ...catalogue[0]!, key: "paid-order-alias" },
    ]),
  );
  commit(repo);

  const { capture, report } = record(repo, base);
  const markdown = renderReport(report);

  assert.equal(capture.changedFileCount, 1);
  assert.equal(capture.ignoredFileCount, undefined);
  assert.match(markdown, /1 accepted behaviour added/);
  assert.doesNotMatch(markdown, /ignored file was not checked/);
});

test("review: deleting an app file alongside CI retains main's deletion label", (t) => {
  const { repo } = fixture(t);
  put(repo, "src/pay.ts", "export const total = 12;");
  const base = commit(repo);
  git(repo, ["rm", "src/pay.ts"]);
  put(repo, ".github/workflows/test.yml", "name: Tests");
  commit(repo);

  expect(renderReport(record(repo, base).report)).toMatchInlineSnapshot(`
    "<!-- behaviorproof-report -->
    ## 🧭 BehaviorProof

    **Behaviour change is not established.** · advisory

    ### 🛠️ Code changed under these behaviours

    - BehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)
      - \`src\`: 0 new · 0 changed · 1 deleted
      - Deleted: \`src/pay.ts\`

    **Files under \`.github/\` changed:** \`.github/workflows/test.yml\` (added)

    <details>
    <summary>Evidence and next steps</summary>

    - **Change counts:** **1 app file changed**
    - **Whole suite:** 1 test — see \`inventory.md\`

    </details>

    ---
    _Only changed E2E tests are shown. Full evidence: \`report.json\` and \`inventory.md\`._
    "
  `);
});

test("review: moving a workflow to disabled retains main's move label", (t) => {
  const { repo } = fixture(t);
  put(repo, ".github/workflows/test.yml", "name: Tests");
  const base = commit(repo);
  mkdirSync(path.join(repo, ".github/disabled"));
  git(repo, ["mv", ".github/workflows/test.yml", ".github/disabled/test.yml"]);
  commit(repo);

  expect(renderReport(record(repo, base).report)).toMatchInlineSnapshot(`
    "<!-- behaviorproof-report -->
    ## 🧭 BehaviorProof

    **The E2E evidence shows no behaviour change, which agrees with the PR’s declaration of none.** · advisory

    **Files under \`.github/\` changed:** \`.github/disabled/test.yml\` (moved)

    <details>
    <summary>Evidence and next steps</summary>

    - **Change counts:** **No E2E tests or test helpers changed**
    - **Whole suite:** 1 test — see \`inventory.md\`

    </details>

    ---
    _Only changed E2E tests are shown. Full evidence: \`report.json\` and \`inventory.md\`._
    "
  `);
});

test("review: expired coverage beside app code and CI retains main's refusal reason", (t) => {
  const { repo, base } = fixture(t);
  put(repo, "src/pay.ts", "export const total = 12;");
  put(repo, ".github/workflows/test.yml", "name: Tests");
  commit(repo);

  const coverage: CoverageView = {
    output: {
      schemaVersion: 1,
      workflow: "CI",
      artifact: "coverage",
      paths: [],
      read: false,
      reason: "the artifact has expired",
    },
    behaviours: [],
    unaccepted: [],
    tests: new Map(),
    intent: new Map(),
    hasOutcomes: false,
  };

  expect(
    renderReport(record(repo, base).report, { coverage }),
  ).toMatchInlineSnapshot(`
    "<!-- behaviorproof-report -->
    ## 🧭 BehaviorProof

    **Behaviour change is not established.** · advisory

    ### 🛠️ Code changed under these behaviours

    - BehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)
      - \`src\`: 1 new · 0 changed · 0 deleted

    **Files under \`.github/\` changed:** \`.github/workflows/test.yml\` (added)

    <details>
    <summary>Evidence and next steps</summary>

    - **Change counts:** **1 app file changed**
    - **Coverage evidence:** not read: the artifact has expired. Every changed path keeps the reach map.
    - **Whole suite:** 1 test — see \`inventory.md\`

    </details>

    ---
    _Only changed E2E tests are shown. Full evidence: \`report.json\` and \`inventory.md\`._
    "
  `);
});
