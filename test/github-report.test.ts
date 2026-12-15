import { coverageCase } from "./coverage-case.js";
import { renderReport } from "../src/report.js";
import assert from "node:assert/strict";
import { test } from "vitest";
import { marked } from "marked";

import { readFileSync } from "node:fs";

import {
  commitStatusDescription,
  paginateReport,
} from "../src/github-report.js";
import type {
  BehaviourReport,
  CodeBehaviour,
  ChangeRecord,
} from "../src/types.js";

const sha = "0123456789012345678901234567890123456789";
const digest = "abcdef012345";

test("keeps a small BehaviorProof report in one approval-capable comment", () => {
  const report = `<!-- behaviorproof-report -->
<!-- behaviorproof-sha:${sha} -->
<!-- behaviorproof-digest:${digest} -->
## BehaviorProof

- [ ] **Approve catalogue changes**
`;

  const pages = paginateReport(report, 1_000);

  assert.equal(pages.length, 1);
  assert.match(pages[0]!, /<!-- behaviorproof-report -->/);
  assert.match(pages[0]!, /<!-- behaviorproof-report-page:1 -->/);
  assert.match(pages[0]!, new RegExp(`<!-- behaviorproof-sha:${sha} -->`));
  assert.match(
    pages[0]!,
    new RegExp(`<!-- behaviorproof-digest:${digest} -->`),
  );
  assert.match(pages[0]!, /Approve catalogue changes/);
});

test("paginates a large report without losing content or exact-SHA controls", () => {
  const content = Array.from(
    { length: 18 },
    (_, index) => `## Section ${index + 1}\n\n${"evidence ".repeat(45)}`,
  ).join("\n\n");

  const report = `<!-- behaviorproof-report -->
<!-- behaviorproof-hard-failure -->
<!-- behaviorproof-sha:${sha} -->
<!-- behaviorproof-digest:${digest} -->
${content}`;

  const pages = paginateReport(report, 1_200);

  assert.ok(pages.length > 1);

  for (const [index, page] of pages.entries()) {
    assert.ok(page.length <= 1_200, `page ${index + 1} exceeds the limit`);
    assert.match(page, /<!-- behaviorproof-report -->/);
    assert.match(
      page,
      new RegExp(`<!-- behaviorproof-report-page:${index + 1} -->`),
    );
    assert.match(page, /<!-- behaviorproof-hard-failure -->/);
    assert.match(page, new RegExp(`<!-- behaviorproof-sha:${sha} -->`));
    assert.match(page, new RegExp(`<!-- behaviorproof-digest:${digest} -->`));
    assert.match(page, new RegExp(`Page ${index + 1} of ${pages.length}`));
  }

  const recovered = pages
    .map((page) =>
      page
        .replace(/^<!-- behaviorproof-report -->\n/m, "")
        .replace(/^<!-- behaviorproof-report-page:\d+ -->\n/m, "")
        .replace(/^<!-- behaviorproof-hard-failure -->\n/m, "")
        .replace(/^<!-- behaviorproof-sha:[0-9a-f]{40} -->\n/m, "")
        .replace(/^<!-- behaviorproof-digest:[0-9a-f]{12} -->\n/m, "")
        .replace(/^> BehaviorProof report · Page \d+ of \d+\n\n/m, ""),
    )
    .join("\n\n");

  assert.equal(recovered, content);
});

test("splits a single oversized block on line boundaries", () => {
  const report = `<!-- behaviorproof-report -->\n${Array.from(
    { length: 40 },
    (_, index) => `- evidence line ${index + 1}`,
  ).join("\n")}`;

  const pages = paginateReport(report, 500);

  assert.ok(pages.length > 1);
  assert.ok(pages.every((page) => page.length <= 500));
  assert.equal(
    pages.reduce(
      (count, page) => count + (page.match(/^- evidence line/gm)?.length ?? 0),
      0,
    ),
    40,
  );
});

test("posts a one-line record as its markers and that line, with no page banner", () => {
  for (const line of [
    "Production code changed; no E2E proof changed. `src/old.ts` (moved to `docs/new.ts`).",
    "Production code changed; no E2E proof changed. `src/new.ts` (moved from `src/old.ts`).",
    "No production code or E2E changes.",
    "Production code changed; no E2E proof changed.",
    "Production code changed; no E2E proof changed. `src/capture.ts`.",
    "Production code changed; no E2E proof changed. `src/a.ts`, …and 2 more in `report.json`.",
  ]) {
    const report = `<!-- behaviorproof-report -->
<!-- behaviorproof-sha:${sha} -->
<!-- behaviorproof-digest:${digest} -->
${line}
`;

    assert.deepEqual(paginateReport(report), [
      `<!-- behaviorproof-report -->
<!-- behaviorproof-report-page:1 -->
<!-- behaviorproof-sha:${sha} -->
<!-- behaviorproof-digest:${digest} -->
${line}`,
    ]);
  }
});

test("a full record that fits on one page keeps its page banner", () => {
  for (const report of [
    `<!-- behaviorproof-report -->\n## 🧭 BehaviorProof\n\n**No E2E tests or test helpers changed** · advisory\n`,
    "<!-- behaviorproof-report -->\nProduction code changed; no E2E proof changed. `src/capture.ts`.\n\nMore detail.\n",
  ]) {
    const pages = paginateReport(report);

    assert.equal(pages.length, 1);
    assert.match(pages[0]!, /^> BehaviorProof report · Page 1 of 1$/m);
  }
});

// --- The commit status ---
// Copied from .agents/ARCHITECTURE.md ("The commit status").
const DESCRIPTION = {
  advisoryHard: "Advisory: behaviour findings need attention",
  advisoryReview: "Advisory: behaviour changes found",
  advisoryQuiet: "Advisory: no behaviour changes found",
  blockingHard: "Behaviour coverage is incomplete and cannot be approved",
  approved: "Behaviour changes approved",
  blockingQuiet: "No behaviour changes require review",
  signOff: "Behaviour changes need sign-off in the PR report",
  waiting: "Waiting for test results for this commit",
};

// When something needs a look, a description that would say nothing changed
// drops that phrase and keeps only the mode and the count. Copied from
// .agents/ARCHITECTURE.md ("The commit status").
const QUIET_LOOK = {
  advisory: ["Advisory: 1 needs a look", "Advisory: 2 need a look"],
  blocking: ["Blocking: 1 needs a look", "Blocking: 2 need a look"],
} as const;

test("the commit status descriptions are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  const section = architecture.slice(
    architecture.indexOf("### The commit status"),
  );

  for (const description of Object.values(DESCRIPTION))
    assert.ok(section.includes(`\`${description}\``), description);
  assert.ok(section.includes("` · 1 needs a look`"));
  assert.ok(section.includes("` · 2 need a look`"));

  for (const description of [...QUIET_LOOK.advisory, ...QUIET_LOOK.blocking])
    assert.ok(section.includes(`\`${description}\``), description);
});

test("a description that says nothing changed gives way to the count, in both forms", () => {
  for (const enforcement of ["advisory", "blocking"] as const) {
    const options = { enforcement, approved: false, green: true };
    const quiet = { hard: false, review: false };
    const [one, two] = QUIET_LOOK[enforcement];
    assert.equal(commitStatusDescription(statusReport(quiet, 1), options), one);
    assert.equal(commitStatusDescription(statusReport(quiet, 2), options), two);
    assert.equal(
      commitStatusDescription(statusReport(quiet, 0), options),
      enforcement === "advisory"
        ? DESCRIPTION.advisoryQuiet
        : DESCRIPTION.blockingQuiet,
    );
  }
});

function underCode(key: string): CodeBehaviour {
  return {
    key,
    feature: "Feature",
    statement: `Given ${key}, when code moves, then it still works.`,
    paths: [`src/${key}.ts`],
    tests: [{ path: "e2e/a.spec.ts", line: 1, title: key }],
  };
}

function statusReport(
  flags: { hard: boolean; review: boolean; waiting?: true },
  lookCount: number,
): BehaviourReport {
  const behaviours = Array.from({ length: lookCount }, (_, i) =>
    underCode(`b${i}`),
  );

  const paths = behaviours.flatMap((entry) => entry.paths);

  return {
    schemaVersion: 1,
    reviewRequired: flags.review,
    hardFailure: flags.hard,
    hardFailureReasons: flags.hard ? ["Something is inconsistent."] : [],
    summary: {
      behaviours: 0,
      complete: 0,
      partial: 0,
      missing: 0,
      changedTests: 0,
      behaviourOrientation: 100,
      testReadability: 100,
      mappingCompleteness: 100,
    },
    behaviours: [],
    gaps: [],
    testChanges: flags.review
      ? [{ path: "e2e/support.ts", status: "modified" }]
      : [],
    changeRecords: [],
    intentReviews: [],
    unparsed: [],
    ...(flags.waiting ? { waiting: true as const } : {}),
    ...(lookCount
      ? {
          code: {
            changes: paths.map((path) => ({
              path,
              status: "modified" as const,
            })),
            reach: behaviours.map((entry) => ({
              path: entry.paths[0]!,
              keys: [entry.key],
            })),
            unmapped: [],
            behaviours,
            unknownKeys: [],
          },
        }
      : {}),
  };
}

test("the commit status adds the summary line's need-a-look count and never changes the verdict", () => {
  // [enforcement, hard, review, approved, green, base description]
  const rows: [
    "advisory" | "blocking",
    boolean,
    boolean,
    boolean,
    boolean,
    string,
  ][] = [
    ["advisory", true, true, false, true, DESCRIPTION.advisoryHard],
    ["advisory", false, true, false, true, DESCRIPTION.advisoryReview],
    ["advisory", false, false, false, true, DESCRIPTION.advisoryQuiet],
    ["blocking", true, true, false, false, DESCRIPTION.blockingHard],
    ["blocking", false, true, false, false, DESCRIPTION.signOff],
    ["blocking", false, false, false, true, DESCRIPTION.blockingQuiet],
  ];

  for (const [enforcement, hard, review, approved, green, base] of rows) {
    const options = { enforcement, approved, green };

    const quiet =
      base === DESCRIPTION.advisoryQuiet || base === DESCRIPTION.blockingQuiet;

    const prefix = enforcement === "advisory" ? "Advisory" : "Blocking";
    assert.equal(
      commitStatusDescription(statusReport({ hard, review }, 0), options),
      base,
    );
    assert.equal(
      commitStatusDescription(statusReport({ hard, review }, 1), options),
      quiet ? `${prefix}: 1 needs a look` : `${base} · 1 needs a look`,
    );
    assert.equal(
      commitStatusDescription(statusReport({ hard, review }, 8), options),
      quiet ? `${prefix}: 8 need a look` : `${base} · 8 need a look`,
    );
  }

  // An approval covers the record a person signed off, count included.
  assert.equal(
    commitStatusDescription(statusReport({ hard: false, review: true }, 3), {
      enforcement: "blocking",
      approved: true,
      green: true,
    }),
    DESCRIPTION.approved,
  );
});

test("an approval the gate accepted is restated word for word, with no count, in blocking mode only", () => {
  const approval = "Approved by @ben · report:0123456789ab";
  const report = statusReport({ hard: false, review: true }, 3);

  const options = {
    enforcement: "blocking" as const,
    approved: true,
    green: true,
  };

  assert.equal(
    commitStatusDescription(report, { ...options, approval }),
    approval,
  );
  assert.equal(commitStatusDescription(report, options), DESCRIPTION.approved);
  assert.equal(
    commitStatusDescription(report, {
      ...options,
      enforcement: "advisory",
      approval,
    }),
    "Advisory: behaviour changes found · 3 need a look",
  );
  assert.equal(
    commitStatusDescription(statusReport({ hard: true, review: true }, 3), {
      ...options,
      approval,
    }),
    "Behaviour coverage is incomplete and cannot be approved · 3 need a look",
  );
  assert.equal(
    commitStatusDescription(
      statusReport({ hard: false, review: true, waiting: true }, 3),
      { ...options, approval },
    ),
    "Waiting for test results for this commit · 3 need a look",
  );
});

// --- Waiting for test results ---

test("a waiting report in blocking mode says it is waiting, with the need-a-look count, and an earlier approval does not change that", () => {
  const waiting = { hard: false, review: true, waiting: true as const };

  for (const approved of [false, true]) {
    const options = {
      enforcement: "blocking" as const,
      approved,
      green: false,
    };

    assert.equal(
      commitStatusDescription(statusReport(waiting, 0), options),
      DESCRIPTION.waiting,
    );
    // Copied from .agents/ARCHITECTURE.md ("The commit status").
    assert.equal(
      commitStatusDescription(statusReport(waiting, 1), options),
      "Waiting for test results for this commit · 1 needs a look",
    );
    assert.equal(
      commitStatusDescription(statusReport(waiting, 2), options),
      "Waiting for test results for this commit · 2 need a look",
    );
  }

  // Even a gate that called it green cannot make a waiting record approved.
  assert.equal(
    commitStatusDescription(statusReport(waiting, 0), {
      enforcement: "blocking",
      approved: true,
      green: true,
    }),
    DESCRIPTION.waiting,
  );
});

test("the waiting row's need-a-look forms are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  const section = architecture.slice(
    architecture.indexOf("### The commit status"),
  );

  for (const form of [
    "Waiting for test results for this commit · 1 needs a look",
    "Waiting for test results for this commit · 2 need a look",
  ])
    assert.ok(section.includes(`\`${form}\``), form);
  assert.match(
    section,
    /^\| blocking \| waiting for test results \| `Waiting for test results for this commit` *\|$/m,
  );
});

test("a hard failure wins over waiting, advisory mode never shows the waiting row, and a report that is not waiting reads as before", () => {
  for (const lookCount of [0, 1, 2]) {
    const hard = statusReport(
      { hard: true, review: true, waiting: true },
      lookCount,
    );

    assert.equal(
      commitStatusDescription(hard, {
        enforcement: "blocking",
        approved: false,
        green: false,
      }),
      commitStatusDescription(
        statusReport({ hard: true, review: true }, lookCount),
        { enforcement: "blocking", approved: false, green: false },
      ),
    );

    for (const review of [true, false]) {
      const options = {
        enforcement: "advisory" as const,
        approved: false,
        green: true,
      };

      assert.equal(
        commitStatusDescription(
          statusReport({ hard: false, review, waiting: true }, lookCount),
          options,
        ),
        commitStatusDescription(
          statusReport({ hard: false, review }, lookCount),
          options,
        ),
      );
    }
  }

  assert.equal(
    commitStatusDescription(
      statusReport({ hard: true, review: true, waiting: true }, 0),
      { enforcement: "blocking", approved: false, green: false },
    ),
    DESCRIPTION.blockingHard,
  );
});

test("rendering any coverage view leaves the commit status and its report unchanged", () => {
  for (const options of [{}, { complete: false }, { unavailable: true }]) {
    const { report, view } = coverageCase(options);
    const json = JSON.stringify(report);

    for (const enforcement of ["advisory", "blocking"] as const) {
      const statusOptions = { enforcement, approved: false, green: true };

      const expected =
        enforcement === "advisory"
          ? "Advisory: 2 need a look"
          : "Blocking: 2 need a look";

      assert.equal(commitStatusDescription(report, statusOptions), expected);
      renderReport(report, { coverage: view, enforcement });
      assert.equal(JSON.stringify(report), json);
      assert.equal(commitStatusDescription(report, statusOptions), expected);
    }
  }
});

test("code-only review status names unchanged E2E proof without changing any verdict", () => {
  const report = statusReport({ hard: false, review: true }, 0);
  report.testChanges = [];
  report.code = {
    changes: [
      { path: ".github/workflows/behaviorproof.yml", status: "modified" },
    ],
    reach: [],
    unmapped: [".github/workflows/behaviorproof.yml"],
    behaviours: [],
    unknownKeys: [],
  };
  const before = JSON.stringify(report);

  for (const [enforcement, green, expected] of [
    ["advisory", true, "Advisory: code changed; no E2E proof changed"],
    [
      "blocking",
      false,
      "Code changed; no E2E proof changed. Sign-off needed in the PR report",
    ],
  ] as const) {
    const options = { enforcement, green, approved: false };
    assert.equal(commitStatusDescription(report, options), expected);
    assert.equal(JSON.stringify(report), before);
    assert.equal(options.green, green);
    report.code.behaviours.push(underCode("reading"));
    assert.equal(
      commitStatusDescription(report, options),
      `${expected} · 1 needs a look`,
    );
    report.code.behaviours.pop();
  }

  report.hardFailure = true;
  assert.equal(
    commitStatusDescription(report, {
      enforcement: "advisory",
      green: true,
      approved: false,
    }),
    DESCRIPTION.advisoryHard,
  );
  report.hardFailure = false;
  report.waiting = true;
  assert.equal(
    commitStatusDescription(report, {
      enforcement: "blocking",
      green: false,
      approved: false,
    }),
    DESCRIPTION.waiting,
  );
  delete report.waiting;
  assert.equal(
    commitStatusDescription(report, {
      enforcement: "blocking",
      green: true,
      approved: true,
      approval: "Approved by @ben · report:abcdef012345",
    }),
    "Approved by @ben · report:abcdef012345",
  );
  report.testChanges = [{ path: "tests/e2e/support.py", status: "modified" }];
  assert.equal(
    commitStatusDescription(report, {
      enforcement: "advisory",
      green: true,
      approved: false,
    }),
    DESCRIPTION.advisoryReview,
  );
  report.testChanges = [
    {
      path: "tests/e2e/test_reading.py",
      status: "modified",
      testId: "reading",
    },
  ];
  assert.equal(
    commitStatusDescription(report, {
      enforcement: "blocking",
      green: false,
      approved: false,
    }),
    DESCRIPTION.signOff,
  );
});

test("catalogue and gap-only review statuses never invent changed production code", () => {
  const report = statusReport({ hard: false, review: true }, 0);
  report.testChanges = [];

  for (const code of [
    undefined,
    { changes: [], reach: [], unmapped: [], behaviours: [], unknownKeys: [] },
  ]) {
    if (code) report.code = code;
    else delete report.code;
    assert.equal(
      commitStatusDescription(report, {
        enforcement: "advisory",
        green: true,
        approved: false,
      }),
      "Advisory: no E2E proof changed; see the record",
    );
    assert.equal(
      commitStatusDescription(report, {
        enforcement: "blocking",
        green: false,
        approved: false,
      }),
      "No E2E proof changed. Sign-off needed in the PR report",
    );
    report.hardFailure = true;
    assert.equal(
      commitStatusDescription(report, {
        enforcement: "advisory",
        green: true,
        approved: false,
      }),
      DESCRIPTION.advisoryHard,
    );
    assert.equal(
      commitStatusDescription(report, {
        enforcement: "blocking",
        green: false,
        approved: false,
      }),
      DESCRIPTION.blockingHard,
    );
    report.hardFailure = false;
  }
});

test("a quoted details tag does not split the next test fold", () => {
  const fold =
    "<details><summary>Show test</summary>\n\n" +
    "x".repeat(90) +
    "\n\n</details>";

  const report = "<!-- behaviorproof-report -->\nquotes `<details>`\n\n" + fold;

  assert.ok(paginateReport(report, 400).some((page) => page.includes(fold)));
});

test("details tags in fenced source do not split the next test fold", () => {
  const source =
    "<details><summary>Show test</summary>\n\n````ts\n<details>Receipt</details>\n````\n\n</details>";

  const fold =
    "<details><summary>Show test</summary>\n\n" +
    "x".repeat(90) +
    "\n\n</details>";

  const pages = paginateReport(
    "<!-- behaviorproof-report -->\n" + source + "\n\n" + fold,
    400,
  );

  assert.ok(pages.some((page) => page.includes(source)));
  assert.ok(pages.some((page) => page.includes(fold)));
});

test("a same-line details fold leaves the next Show test fold whole", () => {
  const inline = "<details><summary>One</summary>One</details>";

  const fold =
    "<details><summary>Show test</summary>\n\n" +
    "x".repeat(90) +
    "\n\n</details>";

  const pages = paginateReport(inline + "\n\n" + fold, 400);

  assert.deepEqual(pages, [
    `<!-- behaviorproof-report -->\n<!-- behaviorproof-report-page:1 -->\n> BehaviorProof report · Page 1 of 2\n\n${inline}`,
    `<!-- behaviorproof-report -->\n<!-- behaviorproof-report-page:2 -->\n> BehaviorProof report · Page 2 of 2\n\n${fold}`,
  ]);
});

function paginationReport(records: ChangeRecord[]): BehaviourReport {
  return {
    schemaVersion: 1,
    reviewRequired: true,
    hardFailure: false,
    hardFailureReasons: [],
    summary: {
      behaviours: 0,
      complete: 0,
      partial: 0,
      missing: 0,
      changedTests: records.length,
      behaviourOrientation: 100,
      testReadability: 100,
      mappingCompleteness: 0,
    },
    behaviours: [],
    gaps: [],
    testChanges: [],
    changeRecords: records,
    intentReviews: [],
    unparsed: [],
  };
}

function paginationRecord(index: number, source: string): ChangeRecord {
  return {
    path: `e2e/orders${index}.spec.ts`,
    title: `shows order ${index}`,
    kind: "test",
    status: "added",
    declared: true,
    now: {
      source: "head-test",
      statement: `Given order ${index}, when it is paid, then it is saved.`,
    },
    source: { head: source },
  };
}

test("shown sources paginate with balanced fences and a live approval box", () => {
  const sources = Array.from({ length: 10 }, (_, i) =>
    Array.from(
      { length: 80 },
      (_, j) =>
        `await expect(page.getByText('order ${i} row ${j} ${"x".repeat(60)}')).toBeVisible();`,
    ).join("\n"),
  );

  const markdown = renderReport(
    paginationReport(sources.map((source, i) => paginationRecord(i, source))),
    {
      enforcement: "blocking",
      headSha: "a".repeat(40),
      digest: "b".repeat(12),
    },
  );

  assert.match(markdown, /Approve catalogue changes/);
  const pages = paginateReport(markdown);
  assert.ok(pages.length > 1);

  for (const page of pages) {
    assert.ok(page.length <= 60000);
    assert.equal((page.match(/^ {2}````/gm) ?? []).length % 2, 0);
    assert.equal(
      (page.match(/^ {2}<details>/gm) ?? []).length,
      (page.match(/^ {2}<\/details>/gm) ?? []).length,
    );
  }

  for (const source of sources)
    for (const line of source.split("\n"))
      assert.ok(pages.join("\n").includes(line));
  assertApprovalOnPages(pages);
});

test("a page break inside source ignores HTML and nested shorter fences", () => {
  const source = Array.from(
    { length: 40 },
    (_, i) =>
      `const value${i} = '</details><details> \`\`\` ${"x".repeat(30)}';`,
  ).join("\n");

  const markdown = renderReport(
    paginationReport([paginationRecord(0, source)]),
    {
      enforcement: "blocking",
      headSha: "a".repeat(40),
      digest: "b".repeat(12),
    },
  );

  const pages = paginateReport(markdown, 1200);
  assert.ok(pages.length > 2);

  for (const page of pages) {
    assert.ok(page.length <= 1200);
    assert.equal((page.match(/^ {2}````/gm) ?? []).length % 2, 0);
    assert.equal(
      (page.match(/^ {2}<details>/gm) ?? []).length,
      (page.match(/^ {2}<\/details>/gm) ?? []).length,
    );
  }

  for (const line of source.split("\n"))
    assert.ok(pages.join("\n").includes(line));
  assertApprovalOnPages(pages);
});

test("source lines wider than a page stay code after reopening", () => {
  const source = `const payload = '${"Q".repeat(5000)} <img src=x> END';`;

  const pages = paginateReport(
    renderReport(paginationReport([paginationRecord(0, source)]), {
      enforcement: "blocking",
      headSha: "a".repeat(40),
      digest: "b".repeat(12),
    }),
    1000,
  );

  assert.ok(pages.length > 3);
  assert.equal((pages.join("").match(/Q/g) ?? []).length, 5000);

  for (const page of pages) {
    assert.ok(page.length <= 1000);
    const html = marked.parse(page, { async: false });
    assert.doesNotMatch(html, /<img\b/i);

    if (page.includes("QQQ")) assert.match(html, /<pre><code/);
  }

  assertApprovalOnPages(pages);
});

test("hard-failure pages reserve their full controls and banner", () => {
  const data = paginationReport([
    paginationRecord(
      0,
      Array.from(
        { length: 40 },
        (_, i) => `const item${i} = '${"Z".repeat(60)}';`,
      ).join("\n"),
    ),
  ]);

  data.hardFailure = true;
  data.hardFailureReasons = ["Missing accepted proof."];

  const pages = paginateReport(
    renderReport(data, { headSha: "a".repeat(40), digest: "b".repeat(12) }),
    400,
  );

  assert.ok(pages.length > 2);
  assert.ok(pages.every((page) => page.length <= 400));
  assert.ok(
    pages.every((page) => page.includes("<!-- behaviorproof-hard-failure -->")),
  );
});

test("reopened details keep a blank separator before a source fence", () => {
  const source = Array.from(
    { length: 20 },
    (_, i) => `const row${i} = "<img src=x> ${"X".repeat(100)}";`,
  ).join("\n");

  for (let padding = 340; padding <= 380; padding += 1) {
    const data = paginationReport([
      paginationRecord(0, "// " + "A".repeat(padding)),
      paginationRecord(1, source),
    ]);

    const pages = paginateReport(
      renderReport(data, { enforcement: "blocking" }),
      1000,
    );

    assert.ok(pages.length > 1);

    for (const page of pages) {
      assert.ok(page.length <= 1000);
      const html = marked.parse(page, { async: false });
      assert.doesNotMatch(html, /<img\b/i, `padding ${padding}`);

      if (page.includes("const row")) assert.match(html, /<pre><code/);
    }

    assertApprovalOnPages(pages);
  }
});

const paginationOptions = {
  enforcement: "blocking",
  headSha: "a".repeat(40),
  digest: "b".repeat(12),
} as const;

test("a 59,735-character test diff entry stays whole on main's page", () => {
  const start = "test('updates an order', () => {\n  let v = 1;\n";
  const end = "\n  expect(v).toBe(1);\n});";

  const record: ChangeRecord = {
    ...paginationRecord(0, ""),
    status: "modified",
    was: {
      source: "base-test",
      statement: "Given order 0, when it is paid, then it is saved.",
    },
    source: {
      base: start + "  const description = '" + "a".repeat(19750) + "';" + end,
      head: start + "v;\n".repeat(6608) + end,
    },
  };

  // With the shorter BehaviorProof markers, the renderer keeps the entry whole on a page of these lengths, with
  // and without the hard-failure control.
  for (const [hardFailure, length] of [
    [false, 59_951],
    [true, 59_987],
  ] as const) {
    const data = paginationReport([record]);

    data.hardFailure = hardFailure;
    data.hardFailureReasons = hardFailure ? ["Missing accepted proof."] : [];
    const markdown = renderReport(data, paginationOptions);

    const entry = markdown.match(
      /^- \*\*"shows order 0"[\s\S]*?^ {2}<\/details>/m,
    )!;

    const pages = paginateReport(markdown, 60_000);

    assert.equal(entry[0].length, 59_735);
    assert.equal(pages.find((page) => page.includes(entry[0]))?.length, length);
    assert.ok(pages.every((page) => page.length <= 60_000));
  }
});

test("a long report with no fence or fold across a break keeps main's pages", () => {
  const records = Array.from({ length: 500 }, (_, i) => {
    const record = paginationRecord(i, "");

    delete record.source;

    return record;
  });

  const pages = paginateReport(
    renderReport(paginationReport(records), paginationOptions),
  );

  // With the shorter BehaviorProof markers, the renderer gives these page lengths for this report.
  assert.deepEqual(
    pages.map((page) => page.length),
    [342, 59_917, 7554],
  );

  for (const page of pages) assert.doesNotMatch(page, /^ {2}````/m);
});

test("ten script outcomes stay in one fold at a 980-character limit", () => {
  const record = paginationRecord(0, "");

  record.testKind = "script";
  record.facts = {
    kind: "script",
    id: "orders",
    path: record.path,
    title: "orders",
    line: 1,
    suite: [],
    interactions: [],
    assertions: [],
    semanticLocators: [],
    steps: [],
    orientation: { score: 100, deductions: [] },
    readability: { score: 100, deductions: [] },
    expectations: Array.from(
      { length: 10 },
      (_, i) => "outcome " + i + " " + "x".repeat(28),
    ),
  };

  const markdown = renderReport(paginationReport([record]), paginationOptions);

  const fold = markdown.match(
    /^ {2}<details><summary>All[\s\S]*?^ {2}<\/details>/m,
  )!;

  const pages = paginateReport(markdown, 980);

  assert.equal((fold[0].match(/outcome \d/g) ?? []).length, 10);
  assert.ok(pages.some((page) => page.includes(fold[0])));
  assert.ok(pages.every((page) => page.length <= 980));
});

test("long source lines keep every emoji whole at a 1,000-character limit", () => {
  const source = 'const expected = "' + "🚀".repeat(1201) + '";';

  const markdown = renderReport(
    paginationReport([paginationRecord(1, source)]),
    paginationOptions,
  );

  const pages = paginateReport(markdown, 1000);

  assert.ok(pages.length > 2);
  assert.ok(pages.every((page) => page.length <= 1000));
  assert.ok(pages.every((page) => !/\p{Surrogate}/u.test(page)));
  assert.equal(pages.join("").match(/🚀/gu)?.length, 1201);
});

test("a reopened fold keeps its separate summary line", () => {
  const summary = "<summary>Scores, suite, gaps, and agent actions</summary>";

  const rows = Array.from(
    { length: 24 },
    (_, i) => `- Score row ${i} ${"x".repeat(40)}`,
  );

  const markdown = [
    "<!-- behaviorproof-report -->",
    "<details>",
    summary,
    "",
    ...rows,
    "",
    "</details>",
  ].join("\n");

  const pages = paginateReport(markdown, 500);

  assert.ok(pages.length > 2);

  for (const page of pages) {
    assert.ok(page.length <= 500);
    assert.match(
      marked.parse(page, { async: false }),
      /<details>\n<summary>Scores, suite, gaps, and agent actions<\/summary>/,
    );
  }
});

function assertApprovalOnPages(pages: string[]): void {
  const approvalPages = pages.filter((page) =>
    /^- \[ \] \*\*Approve catalogue changes\*\*$/m.test(page),
  );

  assert.equal(approvalPages.length, 1);
  assertApprovalOutsideDetails(approvalPages[0]!);
}

function assertApprovalOutsideDetails(page: string): void {
  const html = marked.parse(page, { async: false });

  const tags =
    /<\/?details\b[^>]*>|<input\b[^>]*type="checkbox"[^>]*>\s*<strong>Approve catalogue changes<\/strong>/g;

  let depth = 0;
  let approvals = 0;

  for (const [tag] of html.matchAll(tags)) {
    if (tag.startsWith("<details")) depth++;
    else if (tag.startsWith("</details")) depth--;
    else {
      approvals++;
      assert.equal(depth, 0, "approval checkbox is inside a details block");
    }
  }

  assert.equal(approvals, 1);
}

test("the approval check rejects a labelled checkbox inside a fold", () => {
  const page =
    "<details>\n<summary>Scores</summary>\n\n- [ ] **Approve catalogue changes**\n\n</details>";

  assert.throws(
    () => assertApprovalOutsideDetails(page),
    /approval checkbox is inside a details block/,
  );
});

test("a script fold larger than a page keeps every outcome row, closed and reopened", () => {
  const summary = "<summary>All captured steps and outcomes</summary>";

  const rows = Array.from(
    { length: 12 },
    (_, i) => `  - outcome ${i} ${"x".repeat(40)}`,
  );

  const markdown = [
    "<!-- behaviorproof-report -->",
    "- Script",
    `  <details>${summary}`,
    "",
    ...rows,
    "",
    "  </details>",
  ].join("\n");

  const pages = paginateReport(markdown, 500);

  assert.ok(pages.length > 1);
  assert.doesNotMatch(pages.join("\n"), /report\.json/);

  for (const row of rows)
    assert.equal(pages.filter((page) => page.includes(row)).length, 1);

  for (const page of pages) {
    assert.ok(page.length <= 500);
    assert.equal(
      (page.match(/<details>/g) ?? []).length,
      (page.match(/<\/details>/g) ?? []).length,
    );
  }
});

test("a reopened context larger than the page budget still finishes with every emoji", () => {
  const summary = `<summary>${"S".repeat(73)}</summary>`;

  const markdown = [
    "<!-- behaviorproof-report -->",
    "<!-- behaviorproof-waiting -->",
    `<!-- behaviorproof-sha:${"a".repeat(40)} -->`,
    `<!-- behaviorproof-digest:${"b".repeat(12)} -->`,
    "- Script",
    `  <details>${summary}`,
    "",
    "  ````ts",
    `  const expected = "${"🚀".repeat(400)}";`,
    "  ````",
    "",
    "  </details>",
  ].join("\n");

  const pages = paginateReport(markdown, 400);

  assert.ok(pages.length > 1);
  assert.equal(pages.join("").match(/🚀/gu)?.length, 400);
  assert.ok(pages.every((page) => !/\p{Surrogate}/u.test(page)));
});

test("a long source line's continuation keeps its own leading spaces", () => {
  // Every fifth character is a letter, so some cut in each run lands
  // before spaces that the reopened fence must not strip.
  for (let pad = 0; pad < 5; pad += 1) {
    const source = `const t = '${"x".repeat(pad)}${"    a".repeat(400)}';`;

    const pages = paginateReport(
      renderReport(paginationReport([paginationRecord(0, source)]), {
        enforcement: "blocking",
      }),
      1000,
    );

    const code = pages
      .map((page) => marked.parse(page, { async: false }))
      .flatMap((html) => [...html.matchAll(/<code[^>]*>([\s\S]*?)<\/code>/g)])
      .map((match) => match[1]!.replace(/\n$/, ""))
      .join("");

    assert.ok(
      code.includes(source.replace(/'/g, "&#39;")),
      `pad ${pad}: the rendered code joins back into the exact source line`,
    );
  }
});

test("a larger reserve never cuts a fold's summary line", () => {
  const markdown = [
    "<!-- behaviorproof-report -->",
    "<!-- behaviorproof-waiting -->",
    `<!-- behaviorproof-sha:${sha} -->`,
    `<!-- behaviorproof-digest:${digest} -->`,
    "## BehaviorProof",
    "",
    "  <details><summary>Script code diff (up to 40 lines)</summary>",
    "",
    "  ```diff",
    `  + ${"s".repeat(500)}`,
    "  ```",
    "",
    "  </details>",
  ].join("\n");

  const pages = paginateReport(markdown, 400);

  for (const page of pages)
    for (const line of page.split("\n").filter((l) => l.includes("<summary>")))
      assert.match(
        line,
        /<summary>Script code diff \(up to 40 lines\)<\/summary>$/,
      );

  assert.equal((pages.join("").match(/s/g) ?? []).length >= 500, true);
});

test("a page cut never splits a visible character", () => {
  const markdown = [
    "<!-- behaviorproof-report -->",
    `<!-- behaviorproof-sha:${sha} -->`,
    `<!-- behaviorproof-digest:${digest} -->`,
    `${"a".repeat(148)}👍🏽 and the rest of the line ${"b".repeat(300)}`,
  ].join("\n");

  const pages = paginateReport(markdown, 400);

  assert.ok(pages.some((page) => page.includes("👍🏽")));

  for (const page of pages) assert.doesNotMatch(page, /👍(?!🏽)|(?<!👍)🏽/u);
});

test("a cut never invents a fence from prose", () => {
  const markdown = [
    "<!-- behaviorproof-report -->",
    `<!-- behaviorproof-sha:${sha} -->`,
    `<!-- behaviorproof-digest:${digest} -->`,
    `${"a".repeat(150)}~~~plain text and more prose ${"c".repeat(200)}`,
    "",
    "Some more prose that follows the long line.",
    "",
    "- [ ] **Approve catalogue changes**",
  ].join("\n");

  const pages = paginateReport(markdown, 400);
  const html = pages.map((page) => marked.parse(page, { async: false }));

  assert.ok(pages.length > 1);

  // The report has no fence, so no page renders a code block, and the
  // approval item stays a checkbox on whichever page holds it.
  for (const page of html) assert.doesNotMatch(page, /<pre>/);
  assert.match(html.join(""), /<input[^>]*type="checkbox"/);

  for (const page of pages) assert.doesNotMatch(page, /^~~~\s*$/m);
});

test("a fence that stays open across a blank line keeps its indent on continuations", () => {
  const markdown = [
    "<!-- behaviorproof-report -->",
    `<!-- behaviorproof-sha:${sha} -->`,
    `<!-- behaviorproof-digest:${digest} -->`,
    "  <details><summary>Show test</summary>",
    "",
    "  ````ts",
    "  // </details>",
    "",
    `  const value = '${"b".repeat(600)}';`,
    "  ````",
    "",
    "  </details>",
  ].join("\n");

  const pages = paginateReport(markdown, 400);

  for (const page of pages)
    for (const line of page.split("\n").filter((l) => l.includes("bbb")))
      assert.match(line, /^ {2}/, line.slice(0, 20));
});

test("a cut piece that would open a fence renders as text, unless indented as code", () => {
  const page = (line: string) =>
    paginateReport(
      [
        "<!-- behaviorproof-report -->",
        `<!-- behaviorproof-sha:${sha} -->`,
        `<!-- behaviorproof-digest:${digest} -->`,
        line,
      ].join("\n"),
      400,
    ).map((text) => marked.parse(text, { async: false }));

  // Inline code cut before its closing backticks stays visible text.
  const inline = page(`\`\`\`${"a".repeat(160)}\`\`\``);

  assert.doesNotMatch(inline.join(""), /<pre>/);
  assert.equal((inline.join("").match(/a/g) ?? []).length >= 160, true);

  // Four spaces already make an indented code block: no backslash added.
  const indented = page(`${"a".repeat(150)}    ~~~literal`);

  assert.doesNotMatch(indented.join(""), /\\~~~/);
});

test("an indented-code line that looks like a fence opens nothing on later pages", () => {
  const markdown = [
    "<!-- behaviorproof-report -->",
    `<!-- behaviorproof-sha:${sha} -->`,
    `<!-- behaviorproof-digest:${digest} -->`,
    "Prose before the indented code.",
    "",
    "    ~~~literal",
    "",
    ...Array.from(
      { length: 12 },
      (_, i) => `Paragraph ${i} ${"p".repeat(60)}.\n`,
    ),
    "- [ ] **Approve catalogue changes**",
  ].join("\n");

  const pages = paginateReport(markdown, 400);
  const html = pages.map((page) => marked.parse(page, { async: false }));

  assert.ok(pages.length > 2);
  // Four spaces make the line indented code, as on main: it is printed once
  // and no page reopens or closes a tilde fence around it.
  assert.equal(pages.join("\n").split("~~~literal").length - 1, 1);

  for (const page of pages) assert.doesNotMatch(page, /^ {0,3}~~~\s*$/m);

  assert.match(html.at(-1)!, /<input[^>]*type="checkbox"/);
});

test("a cut piece that keeps both ends of inline code stays inline code", () => {
  const pages = paginateReport(
    [
      "<!-- behaviorproof-report -->",
      `<!-- behaviorproof-sha:${sha} -->`,
      `<!-- behaviorproof-digest:${digest} -->`,
      `\`\`\`foo\`\`\` then prose ${"b".repeat(600)}`,
    ].join("\n"),
    400,
  );

  const html = pages
    .map((page) => marked.parse(page, { async: false }))
    .join("");

  assert.match(html, /<code>foo<\/code>/);
  assert.doesNotMatch(pages.join(""), /\\```/);
});

test("a fold summary too long to reopen keeps every page within the limit", () => {
  const markdown = [
    "<!-- behaviorproof-report -->",
    `<!-- behaviorproof-sha:${sha} -->`,
    `<!-- behaviorproof-digest:${digest} -->`,
    `<details><summary>${"s".repeat(35_000)}</summary>`,
    "",
    ...Array.from({ length: 85 }, () => `${"p".repeat(998)}\n`),
    "</details>",
  ].join("\n");

  const pages = paginateReport(markdown);

  assert.ok(pages.length > 1);

  for (const page of pages) assert.ok(page.length <= 60_000, `${page.length}`);
});

test("a cut inside a fence never lets a literal suffix close it", () => {
  const markdown = [
    "<!-- behaviorproof-report -->",
    `<!-- behaviorproof-sha:${sha} -->`,
    `<!-- behaviorproof-digest:${digest} -->`,
    "  ~~~",
    `  ${"a".repeat(148)}~~~`,
    "  ~~~",
    "",
    "- [ ] **Approve catalogue changes**",
  ].join("\n");

  const pages = paginateReport(markdown, 400);
  const html = pages.map((page) => marked.parse(page, { async: false }));

  assert.ok(pages.length > 1);

  // The box renders as a checkbox, outside every code block.
  assert.match(html.at(-1)!, /<input[^>]*type="checkbox"/);

  for (const page of html)
    assert.doesNotMatch(page, /<pre><code>[^<]*Approve catalogue changes/);
});

test("a cut inside a fence keeps characters whole and never leaves a closing run, even after spaces", () => {
  for (const body of [`${"a".repeat(148)}😀~~~`, `${" ".repeat(150)}~~~`]) {
    const markdown = [
      "<!-- behaviorproof-report -->",
      `<!-- behaviorproof-sha:${sha} -->`,
      `<!-- behaviorproof-digest:${digest} -->`,
      "  ~~~",
      body,
      "  ~~~",
      "",
      "- [ ] **Approve catalogue changes**",
    ].join("\n");

    const pages = paginateReport(markdown, 400);
    const html = pages.map((page) => marked.parse(page, { async: false }));

    assert.match(html.at(-1)!, /<input[^>]*type="checkbox"/, body.trim());

    for (const page of pages)
      assert.doesNotMatch(page, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  }
});

test("every page fits the limit with large controls or a character wider than a page", () => {
  const markdowns = [
    [
      "<!-- behaviorproof-report -->",
      "<!-- behaviorproof-hard-failure -->",
      `<!-- behaviorproof-sha:${sha} -->`,
      `<!-- behaviorproof-digest:${digest} -->`,
      `<details><summary>${"s".repeat(35_000)}</summary>`,
      "",
      "x".repeat(59_750),
      "",
      "</details>",
    ],
    [
      "<!-- behaviorproof-report -->",
      `<!-- behaviorproof-sha:${sha} -->`,
      `<!-- behaviorproof-digest:${digest} -->`,
      "  ````ts",
      `  a${"́".repeat(60_000)}`,
      "  ````",
    ],
  ];

  for (const markdown of markdowns)
    for (const page of paginateReport(markdown.join("\n")))
      assert.ok(page.length <= 60_000, `${page.length}`);
});

test("a cut that cannot keep a fence intact falls back to main's pages", () => {
  const page = (lines: string[]) =>
    paginateReport(
      [
        "<!-- behaviorproof-report -->",
        `<!-- behaviorproof-sha:${sha} -->`,
        `<!-- behaviorproof-digest:${digest} -->`,
        ...lines,
        "",
        "- [ ] **Approve catalogue changes**",
      ].join("\n"),
      400,
    );

  // Every cut through 1,300 tildes, or a piece of 150 tildes on its own,
  // would close the reopened fence, so no page reopens it: these are main's
  // pages.
  for (const line of [`x${"~".repeat(1_300)}`, `${"~".repeat(150)}x`])
    for (const text of page(["~~~", line, "~~~"]).slice(1))
      assert.doesNotMatch(text, /Page \d+ of \d+\n\n~~~\n/);

  // Main's pages keep main's text: no escape is added in the fallback.
  const fold = page([
    `<details><summary>${"s".repeat(160)}</summary>`,
    "",
    `${"a".repeat(150)}~~~word`,
    "",
    "</details>",
  ]);

  assert.doesNotMatch(fold.join("\n"), /\\~~~/);
  assert.match(fold.join("\n"), /^~~~word$/m);

  // A closing fence line cut across pages keeps the checkbox outside code.
  const closing = page(["  ~~~", "  code", `  ~~~${" ".repeat(160)}`]).map(
    (text) => marked.parse(text, { async: false }),
  );

  assert.match(closing.at(-1)!, /<input[^>]*type="checkbox"/);
});

test("a fence line with a non-breaking space after it does not close the fence", () => {
  const markdown = [
    "<!-- behaviorproof-report -->",
    `<!-- behaviorproof-sha:${sha} -->`,
    `<!-- behaviorproof-digest:${digest} -->`,
    "~~~",
    "~~~\u00a0",
    "~~~",
    "",
    ...Array.from({ length: 8 }, (_, i) => `Prose ${i} ${"p".repeat(60)}.\n`),
  ].join("\n");

  const pages = paginateReport(markdown, 400);

  assert.ok(pages.length > 1);

  // After the genuine closer, no page reopens a fence around the prose.
  for (const page of pages.slice(1))
    assert.doesNotMatch(
      marked.parse(page, { async: false }),
      /<pre><code>[^<]*Prose/,
    );
});

test("a fence whose info string holds U+2028 is reopened on the next page", () => {
  const pages = paginateReport(
    [
      "<!-- behaviorproof-report -->",
      `<!-- behaviorproof-sha:${sha} -->`,
      `<!-- behaviorproof-digest:${digest} -->`,
      "~~~ts x",
      ...Array.from({ length: 8 }, (_, i) => `code ${i} ${"c".repeat(60)}`),
      "~~~",
      "",
      "- [ ] **Approve catalogue changes**",
    ].join("\n"),
    400,
  ).map((page) => marked.parse(page, { async: false }));

  assert.ok(pages.length > 1);

  for (const page of pages.slice(1)) assert.doesNotMatch(page, /<p>code \d/);

  assert.match(pages.at(-1)!, /<li><input[^>]*type="checkbox"/);
});

test("a fold that opens and closes on one line is not carried to later pages", () => {
  const pages = paginateReport(
    [
      "<!-- behaviorproof-report -->",
      `<!-- behaviorproof-sha:${sha} -->`,
      `<!-- behaviorproof-digest:${digest} -->`,
      "<details><summary>Evidence</summary></details> tail",
      "",
      ...Array.from({ length: 8 }, (_, i) => `Prose ${i} ${"p".repeat(60)}.\n`),
    ].join("\n"),
    400,
  );

  assert.ok(pages.length > 1);
  assert.equal(pages.join("\n").match(/Evidence/g)?.length, 1);
  assert.doesNotMatch(pages.join("\n"), /<\/details>\n[^]*<\/details>/);
});

test("a line that opens two folds closes and reopens both at a page break", () => {
  const pages = paginateReport(
    [
      "<!-- behaviorproof-report -->",
      `<!-- behaviorproof-sha:${sha} -->`,
      `<!-- behaviorproof-digest:${digest} -->`,
      "<details><details><summary>Inner</summary>",
      "",
      ...Array.from({ length: 6 }, (_, i) => `Inner ${i} ${"p".repeat(60)}.\n`),
      "</details>",
      "",
      ...Array.from({ length: 6 }, (_, i) => `Outer ${i} ${"q".repeat(60)}.\n`),
      "</details>",
    ].join("\n"),
    400,
  );

  assert.ok(pages.length > 2);

  for (const page of pages)
    assert.equal(
      (page.match(/<details(?:>|\s)/g) ?? []).length,
      (page.match(/<\/details>/g) ?? []).length,
      page,
    );
});

test("a piece that stops opening a fence once shortened for its escape is not escaped", () => {
  const pages = paginateReport(
    [
      "<!-- behaviorproof-report -->",
      `<!-- behaviorproof-sha:${sha} -->`,
      `<!-- behaviorproof-digest:${digest} -->`,
      `${"x".repeat(150)}~~~${"́".repeat(147)}z`,
    ].join("\n"),
    400,
  );

  for (const page of pages) assert.doesNotMatch(page, /^ *\\~~$/m);
});

test("a fold finished earlier on its line is not reopened, and a sibling opened after a closer is", () => {
  const prose = (name: string) =>
    Array.from({ length: 6 }, (_, i) => `${name} ${i} ${"p".repeat(60)}.\n`);

  for (const [lines, repeated] of [
    [
      [
        "<details>Finished</details><details><summary>Current</summary>",
        "",
        ...prose("Current"),
        "</details>",
      ],
      "Finished",
    ],
    [
      [
        "<details><summary>Earlier</summary>",
        "",
        "</details><details><summary>Current</summary>",
        "",
        ...prose("Current"),
        "</details>",
      ],
      "Earlier",
    ],
  ] as const) {
    const pages = paginateReport(
      [
        "<!-- behaviorproof-report -->",
        `<!-- behaviorproof-sha:${sha} -->`,
        `<!-- behaviorproof-digest:${digest} -->`,
        ...lines,
      ].join("\n"),
      400,
    );

    assert.ok(pages.length > 2);
    assert.equal(pages.join("\n").match(new RegExp(repeated, "g"))?.length, 1);

    // Every continuation page reopens the current fold around its prose.
    for (const page of pages
      .slice(1)
      .filter((text) => text.includes("Current ")))
      assert.match(page, /<details><summary>Current<\/summary>[^]*Current \d/);
  }
});

test("a report of very many pages paginates without exceeding an argument limit", () => {
  const pages = paginateReport(
    [
      "<!-- behaviorproof-report -->",
      ...Array.from({ length: 130_000 }, (_, i) => `p${i} ${"a".repeat(70)}`),
    ].join("\n\n"),
    400,
  );

  assert.ok(pages.length > 125_000);
});
