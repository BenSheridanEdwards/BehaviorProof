import { coverageCase, COVERAGE_HEAD } from "./coverage-case.js";
import { coverageView, readCoverageFile } from "../src/coverage.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

import { commitStatusDescription } from "../src/github-report.js";
import { renderReport, type ReportEnforcement } from "../src/report.js";
import type {
  BehaviourReport,
  ChangeRecord,
  CodeBehaviour,
  ContractDelta,
} from "../src/types.js";

// --- The summary line ---
// Every string below is copied from .agents/ARCHITECTURE.md ("The summary
// line"); the first test checks the doc still says exactly this.
const SEGMENTS = [
  [
    "new behaviours proven by E2E",
    "1 new behaviour proven by E2E",
    "2 new behaviours proven by E2E",
  ],
  ["behaviours changed", "1 behaviour changed", "2 behaviours changed"],
  ["under changed code", "1 under changed code", "2 under changed code"],
  ["need a look", "1 needs a look", "2 need a look"],
  ["renamed", "1 renamed", "2 renamed"],
  ["tidied", "1 tidied", "2 tidied"],
  ["behaviours unpinned", "1 behaviour unpinned", "2 behaviours unpinned"],
  ["test helpers changed", "1 test helper changed", "2 test helpers changed"],
  ["unmapped code", "1 app file changed", "2 app files changed"],
  [
    "tests that do not run",
    "1 test that does not run",
    "2 tests that do not run",
  ],
] as const;

// Segment 11 keeps its number but renders straight after segment 1.
const NOT_PINNED = [
  "new behaviours not pinned",
  "1 new behaviour not pinned",
  "2 new behaviours not pinned",
] as const;

// Segment 12 renders straight after segment 8.
const UNREAD = [
  "test files unread",
  "1 test file unread",
  "2 test files unread",
] as const;

// Segment 13 renders straight after segment 9.
const COMMENT_ONLY = [
  "comment-only code",
  "only comments or whitespace changed in 1 app file",
  "only comments or whitespace changed in 2 app files",
] as const;

// Segment 15 renders straight after segment 7 (#605).
const STILL_PINNED = [
  "deleted tests still pinned",
  "1 deleted test still pinned",
  "2 deleted tests still pinned",
] as const;

// Segment 16 renders straight after segment 15 (#620).
const PROVED_NOTHING = [
  "deleted tests that proved nothing",
  "1 deleted test that proved nothing",
  "2 deleted tests that proved nothing",
] as const;

// Segment 14 has no count and renders last (#605).
const HEAD_UNREAD = [
  "head tests not all read",
  "head tests not all read",
  "head tests not all read",
] as const;

const TABLE_ORDER = [
  [1, SEGMENTS[0]],
  [11, NOT_PINNED],
  ...SEGMENTS.slice(1, 7).map(
    (segment, index) => [index + 2, segment] as const,
  ),
  [15, STILL_PINNED],
  [16, PROVED_NOTHING],
  [8, SEGMENTS[7]],
  [12, UNREAD],
  [9, SEGMENTS[8]],
  [13, COMMENT_ONLY],
  [10, SEGMENTS[9]],
  [14, HEAD_UNREAD],
] as const;

const NOTHING = "No E2E tests or test helpers changed";
const ADVISORY = "advisory";
const REPAIR = "blocking: cannot be approved until repaired";
const WAITING = "blocking: waiting for approval";
const WAITING_RESULTS = "blocking: waiting for test results";
const NOTHING_TO_APPROVE = "blocking: nothing needs approval";

const TARGET =
  "**1 behaviour changed · 2 under changed code · 3 need a look · 1 renamed · 1 app file changed** · blocking: waiting for approval";

test("the summary strings are the ones the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  const section = architecture.slice(
    architecture.indexOf("### The summary line"),
  );

  const rows = section
    .split("\n")
    .filter((line) => /^\| \d+ /.test(line))
    .map((line) => line.split("|").map((cell) => cell.trim()));

  assert.equal(rows.length, TABLE_ORDER.length);
  TABLE_ORDER.forEach(([number, [name, one, many]], index) => {
    const row = rows[index]!;
    assert.equal(row[1], String(number));
    assert.equal(row[2], name);
    assert.equal(row[3], `\`${one}\``);
    assert.equal(row[4], `\`${many}\``);
  });
  assert.ok(section.includes(`\`${NOTHING}\``));
  assert.ok(section.includes(`- \`${ADVISORY}\``));
  assert.ok(section.includes(`- \`${REPAIR}\` when there is a hard failure.`));
  assert.ok(
    section.includes(
      `- \`${WAITING_RESULTS}\` when there is no hard failure and the`,
    ),
  );
  assert.ok(section.includes(`- \`${WAITING}\` when review is required`));
  assert.ok(section.includes(`- \`${NOTHING_TO_APPROVE}\` otherwise.`));
  assert.ok(section.includes(`\`${TARGET}\``));
});

// What policy would have written beside these records: each
// record's test change, in order, and for each added test a behaviour of its
// own whose evidence is that test's facts, as policy copies them from the
// capture. A test skipped in code is marked skipped, and a record with results
// is a test that needs them, as only such a record carries results. The
// behaviour's mapping and gap are what policy derives (partial, with its gap,
// when the proof was taken away; not proven yet while results are awaited),
// and the headings never read them.
function proofBeside(
  records: ChangeRecord[],
): Pick<BehaviourReport, "behaviours" | "gaps" | "testChanges"> {
  const testChanges = records.map((record, index) => ({
    path: record.path,
    status: record.status,
    testId: `t-${index}`,
    title: record.title,
  }));

  const behaviours: BehaviourReport["behaviours"] = [];
  const gaps: BehaviourReport["gaps"] = [];
  records.forEach((record, index) => {
    if (record.kind !== "test" || record.status !== "added") return;

    const tookProof =
      record.skipped !== undefined ||
      (record.results !== undefined &&
        !["passed", "no-results"].includes(record.results));

    const mapping = tookProof
      ? "partial"
      : record.results === "no-results"
        ? "not-proven-yet"
        : "complete";

    const key = `added-${index}`;
    // SAFETY: The fixture supplies required ReportBehaviour and TestFact fields.
    behaviours.push({
      key,
      feature: "Feature",
      given: "a test",
      when: "it runs",
      then: ["it works"],
      confidence: "high",
      change: "added",
      declaredInPr: true,
      rationale: "",
      mapping,
      id: `BP-${index}`,
      statement: record.now?.statement ?? "",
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
          ...(record.skipped ? { skipped: record.skipped } : {}),
          ...(record.results ? { needsResults: true } : {}),
        },
      ],
    } as BehaviourReport["behaviours"][number]);

    if (tookProof)
      gaps.push({
        severity: "high",
        description: `BP-${index} has no complete E2E proof (mapping: partial).`,
        behaviourKey: key,
        source: "capture",
      });
  });

  return { behaviours, gaps, testChanges };
}

function report(
  records: ChangeRecord[],
  overrides: Partial<BehaviourReport> = {},
): BehaviourReport {
  return {
    schemaVersion: 1,
    reviewRequired: records.length > 0,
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
      mappingCompleteness: 100,
    },
    ...proofBeside(records),
    changeRecords: records,
    intentReviews: [],
    unparsed: [],
    ...overrides,
  };
}

let serial = 0;

function next(): number {
  serial += 1;

  return serial;
}

function pinned(): ChangeRecord {
  const n = next();

  return {
    path: "e2e/a.spec.ts",
    line: n,
    status: "added",
    kind: "test",
    title: `pins ${n}`,
    now: {
      statement: `Given ${n}, when it runs, then it works.`,
      source: "assessment",
    },
    declared: true,
  };
}

function contract(verdict: ContractDelta["verdict"]): ContractDelta {
  return {
    verdict,
    titleChanged: verdict === "retitled",
    previousTitle: "old title",
    title: "new title",
    steps: { added: [], removed: [] },
    expectations: { added: [], removed: [] },
    assertions: { added: [], removed: [] },
    breaksContract: false,
    summary: "",
  };
}

function changed(
  verdict?: ContractDelta["verdict"],
  declared = true,
): ChangeRecord {
  const n = next();

  return {
    path: "e2e/b.spec.ts",
    line: n,
    status: "modified",
    kind: "test",
    title: `changes ${n}`,
    was: { statement: `Given ${n}, then was.`, source: "catalogue" },
    now: { statement: `Given ${n}, then now.`, source: "assessment" },
    declared,
    ...(declared ? {} : { intent: "undeclared-change" as const }),
    ...(verdict ? { contract: contract(verdict) } : {}),
  };
}

function unpinned(): ChangeRecord {
  const n = next();

  return {
    path: "e2e/c.spec.ts",
    status: "deleted",
    kind: "test",
    title: `unpins ${n}`,
    was: { statement: `Given ${n}, then gone.`, source: "catalogue" },
    declared: true,
    replacementFound: false,
  };
}

function support(): ChangeRecord {
  const n = next();

  return {
    path: `e2e/support/${n}.ts`,
    status: "modified",
    kind: "support",
    title: `Shared Playwright support code in e2e/support/${n}.ts`,
    declared: true,
  };
}

// An added test whose test results took no proof.
function notPinned(
  results: NonNullable<ChangeRecord["results"]> = "failed",
): ChangeRecord {
  return { ...pinned(), results };
}

// The one unparsed entry of a changed file named like a test that yields no
// test.
function unreadFile(): BehaviourReport["unparsed"][number] {
  return {
    path: `e2e/unread-${next()}.spec.ts`,
    line: 1,
    reason: "no test found in this test file, so capture read no tests from it",
    changed: true,
  };
}

function notRunning(): ChangeRecord {
  return { ...pinned(), skipped: "marked test.skip" };
}

function underCode(): CodeBehaviour {
  const n = next();

  return {
    key: `behaviour-${n}`,
    feature: "Feature",
    statement: `Given ${n}, when code moves, then it still works.`,
    paths: [`src/${n}.ts`],
    tests: [{ path: "e2e/d.spec.ts", line: n, title: `proves ${n}` }],
  };
}

function code(
  behaviours: CodeBehaviour[],
  unmapped: string[],
): NonNullable<BehaviourReport["code"]> {
  const paths = [...behaviours.flatMap((entry) => entry.paths), ...unmapped];

  return {
    changes: paths.map((path) => ({ path, status: "modified" as const })),
    reach: paths.map((path) => ({
      path,
      keys: behaviours.flatMap((entry) =>
        entry.paths.includes(path) ? [entry.key] : [],
      ),
    })),
    unmapped,
    reachUnknown: true,
    behaviours,
    unknownKeys: [],
  };
}

function unmappedFiles(total: number): string[] {
  return Array.from({ length: total }, () => `lib/${next()}.ts`);
}

function summaryOf(
  input: BehaviourReport,
  enforcement: ReportEnforcement = "advisory",
): string {
  const lines = renderReport(input, { enforcement }).split("\n");
  const heading = lines.findIndex((line) => line.startsWith("## 🧭"));
  assert.ok(heading >= 0, "a full record has a heading");
  assert.equal(lines[heading + 1], "");

  return lines[heading + 2]!;
}

test("a record matching the mock's inputs renders the mock line byte for byte", () => {
  const input = report([changed(), changed("retitled", false)], {
    code: code([underCode(), underCode()], unmappedFiles(1)),
  });

  assert.equal(summaryOf(input, "blocking"), TARGET);
});

// One builder per segment, in table order, so each can be asked for N.
const BUILDERS: ((total: number) => BehaviourReport)[] = [
  (total) => report(Array.from({ length: total }, pinned)),
  (total) => report(Array.from({ length: total }, () => changed("widened"))),
  (total) =>
    report([], {
      reviewRequired: false,
      code: code(Array.from({ length: total }, underCode), []),
    }),
  // Segment 4 is never alone: it is segments 2 and 3 added together.
  () => report([]),
  (total) => report(Array.from({ length: total }, () => changed("retitled"))),
  (total) => report(Array.from({ length: total }, () => changed("kept"))),
  (total) => report(Array.from({ length: total }, unpinned)),
  (total) => report(Array.from({ length: total }, support)),
  (total) =>
    report([], {
      reviewRequired: false,
      code: code([underCode()], unmappedFiles(total)),
    }),
  (total) =>
    report(
      Array.from({ length: total }, () => ({
        ...changed("retitled"),
        skipped: "marked test.skip",
      })),
    ),
];

// What each single-segment report adds besides the segment under test.
function expected(index: number, total: 1 | 2): string {
  const form = (segment: number, n: 1 | 2) => SEGMENTS[segment]![n];

  switch (index) {
    case 1:
      return `**${form(1, total)} · ${form(3, total)}** · advisory`;
    case 2:
      return `**${form(2, total)} · ${form(3, total)}** · advisory`;
    case 8:
      return `**${form(2, 1)} · ${form(3, 1)} · ${form(8, total)}** · advisory`;
    case 9:
      return `**${form(4, total)} · ${form(9, total)}** · advisory`;
    default:
      return `**${form(index, total)}** · advisory`;
  }
}

SEGMENTS.forEach(([name], index) => {
  if (index === 3) return;
  test(`segment ${index + 1} (${name}) has a singular and a plural form`, () => {
    assert.equal(summaryOf(BUILDERS[index]!(1)), expected(index, 1));
    assert.equal(summaryOf(BUILDERS[index]!(2)), expected(index, 2));
  });
});

test("segment 4 (need a look) adds behaviours changed and under changed code, in both forms", () => {
  const one = report([changed()]);
  assert.equal(
    summaryOf(one),
    `**${SEGMENTS[1][1]} · ${SEGMENTS[3][1]}** · advisory`,
  );
  const many = report([changed()], { code: code([underCode()], []) });
  assert.equal(
    summaryOf(many),
    `**${SEGMENTS[1][1]} · ${SEGMENTS[2][1]} · ${SEGMENTS[3][2]}** · advisory`,
  );
});

test("renamed and tidied never count as behaviours changed or as needing a look", () => {
  const input = report([changed("retitled"), changed("kept")]);
  assert.equal(summaryOf(input), "**1 renamed · 1 tidied** · advisory");
});

test("behaviours changed names how many are undeclared, and quiet labels are never undeclared", () => {
  const input = report([
    changed("widened", false),
    changed(undefined, true),
    changed("retitled", false),
  ]);

  assert.equal(
    summaryOf(input),
    "**2 behaviours changed (1 undeclared) · 2 need a look · 1 renamed** · advisory",
  );
});

test("every segment renders in the table's order whatever order the records arrive in", () => {
  const records = [
    notRunning(),
    support(),
    unpinned(),
    changed("kept"),
    changed("retitled"),
    changed("narrowed"),
    notPinned(),
    pinned(),
  ];

  const changedCode = code([underCode()], unmappedFiles(1));
  const unread = [unreadFile()];
  const input = report(records, { code: changedCode, unparsed: unread });

  const line =
    "**1 new behaviour proven by E2E · 2 new behaviours not pinned · 1 behaviour changed · 1 under changed code · 2 need a look · 1 renamed · 1 tidied · 1 behaviour unpinned · 1 test helper changed · 1 test file unread · 1 app file changed · 1 test that does not run** · advisory";

  assert.equal(summaryOf(input), line);
  assert.equal(
    summaryOf(
      report([...records].reverse(), { code: changedCode, unparsed: unread }),
    ),
    line,
  );
});

test("segment 11 (new behaviours not pinned) has a singular and a plural form, and counts only added tests that are not pinned", () => {
  for (const results of ["no-results", "failed", "timed-out"] as const) {
    assert.equal(
      summaryOf(report([notPinned(results)])),
      `**${NOT_PINNED[1]}** · advisory`,
    );
    assert.equal(
      summaryOf(report([notPinned(results), notPinned(results)])),
      `**${NOT_PINNED[2]}** · advisory`,
    );
  }

  // Did not run is also segment 10, as before.
  assert.equal(
    summaryOf(report([notPinned("did-not-run")])),
    `**${NOT_PINNED[1]} · ${SEGMENTS[9][1]}** · advisory`,
  );
  // Passed results, or a test that needs none, stay pinned.
  assert.equal(
    summaryOf(report([notPinned("passed"), pinned()])),
    `**${SEGMENTS[0][2]}** · advisory`,
  );
  assert.equal(
    summaryOf(report([notPinned("passed"), notPinned("failed")])),
    `**${SEGMENTS[0][1]} · ${NOT_PINNED[1]}** · advisory`,
  );

  // A test skipped in code is this segment whatever its results say, and
  // segment 10 still counts it.
  for (const results of [undefined, "passed", "no-results"] as const) {
    const skipped = { ...notRunning(), ...(results ? { results } : {}) };
    assert.equal(
      summaryOf(report([skipped])),
      `**${NOT_PINNED[1]} · ${SEGMENTS[9][1]}** · advisory`,
      String(results),
    );
  }

  assert.equal(
    summaryOf(report([notRunning(), pinned()])),
    `**${SEGMENTS[0][1]} · ${NOT_PINNED[1]} · ${SEGMENTS[9][1]}** · advisory`,
  );
});

test("segment 12 (test files unread) counts the changed test files capture read no tests from, in both forms, and an unread entry in an unchanged file is not one", () => {
  assert.equal(
    summaryOf(report([], { unparsed: [unreadFile()] })),
    `**${UNREAD[1]}** · advisory`,
  );
  assert.equal(
    summaryOf(report([], { unparsed: [unreadFile(), unreadFile()] })),
    `**${UNREAD[2]}** · advisory`,
  );

  // A changed test file that does not parse counts, though the suite
  // capture names its entry too.
  const broken = {
    path: "e2e/broken.spec.ts",
    line: 3,
    reason: "test file does not parse, so its tests cannot be read",
  };

  assert.equal(
    summaryOf(
      report([], {
        unparsed: [{ ...broken, changed: true, inSuite: true }],
      }),
    ),
    `**${UNREAD[1]}** · advisory`,
  );
  // The same entry in a file the pull request did not change adds nothing.
  assert.equal(
    summaryOf(report([], { unparsed: [broken] })),
    `**${NOTHING}** · advisory`,
  );
});

test("a full record with every segment at zero says nothing changed", () => {
  const input = report([], {
    reviewRequired: false,
    specChanges: [{ path: ".behaviorproof/specs/a.md", status: "modified" }],
  });

  assert.equal(summaryOf(input), `**${NOTHING}** · advisory`);
});

test("each mode tail renders for the status already computed", () => {
  const changedReport = report([changed()]);
  assert.equal(
    summaryOf(changedReport, "advisory"),
    "**1 behaviour changed · 1 needs a look** · advisory",
  );
  assert.equal(
    summaryOf(changedReport, "blocking"),
    `**1 behaviour changed · 1 needs a look** · ${WAITING}`,
  );

  const broken = report([changed(undefined, false)], {
    hardFailure: true,
    hardFailureReasons: ["Something is inconsistent."],
  });

  assert.equal(
    summaryOf(broken, "blocking"),
    `**1 behaviour changed (1 undeclared) · 1 needs a look** · ${REPAIR}`,
  );
  assert.equal(
    summaryOf(broken, "advisory"),
    `**1 behaviour changed (1 undeclared) · 1 needs a look** · ${ADVISORY}`,
  );

  const nothing = report([], {
    reviewRequired: false,
    specChanges: [{ path: ".behaviorproof/specs/a.md", status: "added" }],
  });

  assert.equal(
    summaryOf(nothing, "blocking"),
    `**${NOTHING}** · ${NOTHING_TO_APPROVE}`,
  );
});

test("waiting for test results sits after cannot be approved until repaired and before waiting for approval", () => {
  const waiting = report([notPinned("no-results")], { waiting: true });
  assert.equal(
    summaryOf(waiting, "blocking"),
    `**1 new behaviour not pinned** · ${WAITING_RESULTS}`,
  );
  assert.equal(
    summaryOf(waiting, "advisory"),
    `**1 new behaviour not pinned** · ${ADVISORY}`,
  );
  // A hard failure wins; the policy never sets both, but the tail's order
  // does not rely on that.
  assert.equal(
    summaryOf(
      report([pinned()], {
        waiting: true,
        hardFailure: true,
        hardFailureReasons: ["Something is inconsistent."],
      }),
      "blocking",
    ),
    `**1 new behaviour proven by E2E** · ${REPAIR}`,
  );
  assert.equal(
    summaryOf(report([pinned()]), "blocking"),
    `**1 new behaviour proven by E2E** · ${WAITING}`,
  );
});

test("the tail reads the computed status and never changes it", () => {
  const input = report([changed()], { code: code([underCode()], []) });
  const before = structuredClone(input);

  for (const enforcement of ["advisory", "blocking"] as const)
    renderReport(input, { enforcement });
  assert.deepEqual(input, before);
});

test("the one-line record still has no summary line", () => {
  const input = report([], {
    reviewRequired: false,
    code: code([], ["src/capture.ts"]),
  });

  const markdown = renderReport(input, { enforcement: "blocking" });
  assert.equal(
    markdown,
    "<!-- behaviorproof-report -->\nProduction code changed; no E2E proof changed. `src/capture.ts`.\nBehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)\n",
  );
});

// --- One place for the status ---
// Copied from .agents/ARCHITECTURE.md ("The heading").
const HEADING = "## 🧭 BehaviorProof";

test("the heading is the one the architecture writes down", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");
  const section = architecture.slice(architecture.indexOf("### The heading"));
  assert.ok(section.includes(`\`${HEADING}\``));
});

test("the heading states no status; the summary line's tail is the one place it is stated", () => {
  const cases: [BehaviourReport, ReportEnforcement, string][] = [
    [report([changed()]), "advisory", ADVISORY],
    [report([changed()]), "blocking", WAITING],
    [
      report([changed(undefined, false)], {
        hardFailure: true,
        hardFailureReasons: ["Something is inconsistent."],
      }),
      "blocking",
      REPAIR,
    ],
    [
      report([], {
        reviewRequired: false,
        specChanges: [{ path: ".behaviorproof/specs/a.md", status: "added" }],
      }),
      "blocking",
      NOTHING_TO_APPROVE,
    ],
  ];

  for (const [input, enforcement, tail] of cases) {
    const markdown = renderReport(input, { enforcement });

    const headings = markdown
      .split("\n")
      .filter((line) => line.startsWith("## "));

    assert.deepEqual(headings, [HEADING], tail);
    assert.ok(summaryOf(input, enforcement).endsWith(`** · ${tail}`), tail);
    assert.doesNotMatch(
      markdown,
      /review required|— blocked|— advisory|— no behaviour changes/,
      tail,
    );
  }
});

test("the commit status names the same need-a-look count as the summary line", () => {
  const needALook = (line: string) =>
    /(\d+ needs? a look)/.exec(line)?.[1] ?? "";

  const inputs = [
    report([changed()]),
    report([changed(), changed("widened")], {
      code: code([underCode()], unmappedFiles(1)),
    }),
    report([], {
      reviewRequired: false,
      code: code(Array.from({ length: 8 }, underCode), unmappedFiles(1)),
    }),
    report([changed("retitled"), changed("kept")]),
    report([pinned(), unpinned(), support()]),
  ];

  for (const input of inputs)
    for (const enforcement of ["advisory", "blocking"] as const) {
      const line = summaryOf(input, enforcement);

      const description = commitStatusDescription(input, {
        enforcement,
        approved: false,
        green: enforcement === "advisory" || !input.reviewRequired,
      });

      const count = needALook(line);
      assert.equal(needALook(description), count, `${line} → ${description}`);

      if (count)
        assert.ok(
          description.endsWith(` · ${count}`) ||
            description.endsWith(`: ${count}`),
          description,
        );
      assert.doesNotMatch(
        description,
        count ? /no behaviour changes/i : /needs? a look/,
        description,
      );
    }
});

// --- The section headings ---
const MAP_HEADING = "**Links between app code and behaviours changed**";

// Copied from .agents/ARCHITECTURE.md ("The section headings"), in order.
const HEADINGS = [
  "### ✅ New behaviours proven by E2E — N",
  "### ⭕ New behaviours not pinned — N",
  "### ⚠️ Behaviour intent changes — N",
  "### 🛠️ Code changed under these behaviours — N",
  "**Code changed:**",
  "### ❌ Behaviours no longer pinned — N",
  "### 🗑️ Deleted tests whose behaviour is still pinned — N",
  "### 🗑️ Deleted tests that proved nothing — N",
  "**Test helpers changed — N**",
  MAP_HEADING,
  "### 📋 Behaviours stated but not proven — N",
  "### 🧭 Assessment — N",
] as const;

const PINNED_HEADING = "### ✅ New behaviours proven by E2E";
const NOT_PINNED_HEADING = "### ⭕ New behaviours not pinned";

function headingsOf(markdown: string): string[] {
  return markdown
    .split("\n")
    .filter(
      (line) =>
        /^### |^\*\*[^*]+ — \d+\*\*$/.test(line) || line === MAP_HEADING,
    );
}

// The lines under one heading, up to the next heading.
function entriesUnder(markdown: string, heading: string): string {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => line.startsWith(heading));
  assert.ok(start >= 0, `${heading} is missing:\n${markdown}`);

  const end = lines.findIndex(
    (line, index) => index > start && /^(### |<details>$)/.test(line),
  );

  return lines.slice(start + 1, end).join("\n");
}

test("the section headings are the ones the architecture writes down, in its order", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  const section = architecture.slice(
    architecture.indexOf("### The section headings"),
    architecture.indexOf("### Quiet labels"),
  );

  let from = 0;

  for (const heading of HEADINGS) {
    const at = section.indexOf(`\`${heading}\``, from);
    assert.ok(at > from, `${heading} is not next in the list`);
    from = at;
  }

  assert.ok(
    section.includes(
      "A heading never says pinned for an entry that is not pinned.",
    ),
  );
  assert.ok(
    section.includes(
      "show undefined or pending steps go under **Behaviours stated but not proven**.",
    ),
  );
  assert.ok(
    section.includes(
      "The assessment never moves the heading (ADR 0002, ADR 0008).",
    ),
  );
  assert.ok(
    section.includes(
      "`### 🔁 Behaviour intent changes — N` when the description was read and\n   every entry under it is declared and its own test proves the change",
    ),
  );

  // Each record section renders under its listed heading, in that order.
  const all = report(
    [
      {
        ...unpinned(),
        stillProvenBy: { title: "still pins", path: "e2e/c.spec.ts", line: 9 },
      },
      unpinned(),
      { ...unpinned(), provedNothing: "skipped" },
      changed("widened"),
      notPinned("timed-out"),
      pinned(),
      support(),
    ],
    {
      code: {
        ...code([underCode()], []),
        mapChange: {
          added: [{ prefix: "src/links/", keys: ["broken-link"] }],
          removed: [],
          changed: [],
        },
      },
    },
  );

  // The map change renders its heading too, so a renamed heading fails here
  // unless the list above and the renderer agree.
  assert.deepEqual(headingsOf(renderReport(all)), [
    HEADINGS[0].replace("— N", "— 1"),
    HEADINGS[1].replace("— N", "— 1"),
    // Its one entry is declared, but no test facts prove it, so the section
    // keeps the warning sign.
    HEADINGS[2].replace("— N", "— 1"),
    HEADINGS[3].replace("— N", "— 1"),
    HEADINGS[5].replace("— N", "— 1"),
    HEADINGS[6].replace("— N", "— 1"),
    HEADINGS[7].replace("— N", "— 1"),
    HEADINGS[8].replace("— N", "— 1"),
    MAP_HEADING,
  ]);
});

test("an added test whose results took no proof is headed not pinned, with the entry it would have had under pinned", () => {
  for (const results of [
    "no-results",
    "failed",
    "timed-out",
    "did-not-run",
  ] as const) {
    const record = notPinned(results);

    const markdown = renderReport(report([record]), {
      enforcement: "blocking",
    });

    assert.ok(!markdown.includes(PINNED_HEADING), `${results}:\n${markdown}`);
    assert.ok(markdown.includes(`${NOT_PINNED_HEADING} — 1\n`), results);

    // Only the heading moves: the entry is byte for byte the one a passed
    // result renders, apart from the badge its outcome already carries.
    const passed = renderReport(
      report([{ ...record, results: "passed" as const }]),
      { enforcement: "blocking" },
    );

    // These reports carry no results block, so no results are set up.
    const badge =
      results === "no-results"
        ? " · Test results are not set up, so this cannot be proven"
        : " · Test results are from this pull request's own CI run.";

    assert.equal(
      entriesUnder(markdown, NOT_PINNED_HEADING),
      entriesUnder(passed, PINNED_HEADING).replace(
        " · Test results are from this pull request's own CI run.",
        badge,
      ),
    );
    // The accept line still renders: the entry is new wording.
    assert.ok(
      markdown.includes(
        "commit its `catalogue.json` as `.behaviorproof/catalogue.json`.",
      ),
      results,
    );
  }

  // Passed results, and a test that needs none, stay pinned.
  for (const record of [notPinned("passed"), pinned()]) {
    const markdown = renderReport(report([record]));
    assert.ok(markdown.includes(`${PINNED_HEADING} — 1\n`));
    assert.ok(!markdown.includes(NOT_PINNED_HEADING));
  }
});

test("a new test skipped in code is headed not pinned whatever its results say, with the entry it would have had under pinned", () => {
  for (const results of [undefined, "passed", "failed"] as const) {
    const record = {
      ...notRunning(),
      ...(results ? { results } : {}),
    };

    const markdown = renderReport(report([record]));
    assert.ok(!markdown.includes(PINNED_HEADING), `${results}:\n${markdown}`);
    assert.ok(markdown.includes(`${NOT_PINNED_HEADING} — 1\n`), results);
    // The entry keeps its badge and is the one it had under pinned.
    const entry = entriesUnder(markdown, NOT_PINNED_HEADING);
    assert.ok(entry.includes(" · **does not run** (marked test.skip)"));

    // The same entry running, with a passed result where it has one (the
    // same source sentence), is pinned.
    const running: ChangeRecord = {
      ...record,
      ...(results ? { results: "passed" as const } : {}),
    };

    delete running.skipped;
    const asPinned = renderReport(report([running]));
    assert.equal(
      entry,
      entriesUnder(asPinned, PINNED_HEADING).replace(
        `"${record.title}" · `,
        `"${record.title}" · **does not run** (marked test.skip) · `,
      ),
    );
    assert.ok(
      markdown.includes(
        "commit its `catalogue.json` as `.behaviorproof/catalogue.json`.",
      ),
    );
  }

  // Gallery state 7, recaptured with this code: its new test.fixme
  // test is headed and counted not pinned.
  const gallery = readFileSync("docs/proof/dogfood/07-skipped.md", "utf8");
  assert.ok(gallery.includes(`\n${NOT_PINNED_HEADING} — 1\n`));
  assert.ok(
    gallery.includes(
      "\n**1 new behaviour not pinned · 1 behaviour changed (1 undeclared) · 1 needs a look · 2 tests that do not run** · advisory\n",
    ),
  );
  assert.ok(!gallery.includes(PINNED_HEADING));

  // A changed test skipped in code is an intent change, as before.
  const changedSkipped = renderReport(
    report([{ ...changed("retitled"), skipped: "marked test.skip" }]),
  );

  assert.ok(!changedSkipped.includes(NOT_PINNED_HEADING));
  assert.ok(!changedSkipped.includes(PINNED_HEADING));
});

test("pinned and not-pinned entries split between the two headings, each counting only its own", () => {
  const markdown = renderReport(
    report([
      notPinned("failed"),
      pinned(),
      notPinned("passed"),
      notPinned("no-results"),
    ]),
  );

  assert.ok(markdown.includes(`${PINNED_HEADING} — 2\n`));
  assert.ok(markdown.includes(`${NOT_PINNED_HEADING} — 2\n`));
  assert.ok(
    markdown.indexOf(PINNED_HEADING) < markdown.indexOf(NOT_PINNED_HEADING),
  );
  assert.match(
    markdown,
    /^\*\*2 new behaviours proven by E2E · 2 new behaviours not pinned\*\* · advisory$/m,
  );
});

test("coverage's summary counts the entries shown while status keeps the reach-map count", () => {
  const scenario = coverageCase();

  const view = coverageView({
    ...scenario,
    coverage: readCoverageFile(
      Buffer.from(JSON.stringify(scenario.file)),
      COVERAGE_HEAD,
    ),
    changed: new Map([["app.js", { lines: [[2, 5]], deletionOnly: false }]]),
    workflow: "CI",
    artifact: "coverage",
  });

  const md = renderReport(scenario.report, { coverage: view });
  assert.match(md, /\*\*1 under changed code · 1 needs a look\*\*/);
  assert.match(md, /Code changed under these behaviours — 1/);
  assert.doesNotMatch(md, /`session-list`<\/sub>/);
  assert.equal(
    commitStatusDescription(scenario.report, {
      enforcement: "advisory",
      approved: false,
      green: true,
    }),
    "Advisory: 2 need a look",
  );
});
