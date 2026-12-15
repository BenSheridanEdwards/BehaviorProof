import { runCheckedCase } from "./run-checked-case.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { marked } from "marked";

import { overCapReason, refusalReason } from "../src/caps.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type {
  AgentAssessment,
  CaptureArtifact,
  OverCap,
  Refusal,
} from "../src/types.js";

// The comment words capture's clauses with "test helper"; report.json keeps
// the stored sentence. Written out here so a wording change in the record
// fails these tests instead of moving with them.
const SHOWN_CLAUSES = [
  [
    "The reach map in .behaviorproof/config.json at the head ref is past its caps (reach has more than 1000 prefixes), so capture left it out and this record cannot place changed code under behaviours.",
    "The PR's .behaviorproof/config.json exceeds the limit for links between app code and behaviours (the file has more than 1000 prefixes). BehaviorProof skipped those links, so this record can't show which behaviours the changed code is under.",
  ],
  ["whether it is an E2E support file;", "whether it is a test helper;"],
  ["whether they are E2E support files;", "whether they are test helpers;"],
  [
    "tell E2E support files from production code;",
    "tell test helpers from production code;",
  ],
] as const;

function shownSentence(sentence: string): string {
  return SHOWN_CLAUSES.reduce(
    (text, [stored, shown]) => text.replace(stored, shown),
    sentence,
  );
}

const capture: CaptureArtifact = {
  schemaVersion: 1,
  base: { ref: "main", tests: [] },
  head: { ref: "HEAD", tests: [] },
  testChanges: [{ path: "tests/session.spec.ts", status: "modified" }],
  prBody: "## Behaviour changes\n\nNone",
  diffs: [],
};

test("an assessment cannot hide removed-literal findings or turn them into hard failures", () => {
  const tests = extractTestFacts(
    "e2e/refusal.spec.ts",
    `import { test, expect } from "@playwright/test";
test("refuses without a field", async ({ page }) => {
  await page.getByRole("button", { name: "Dictate" }).click();
  await expect(page.getByRole("alert")).toContainText("Choose a delivery slot");
});`,
  );

  const catalogue = [
    {
      key: "refusal",
      feature: "Dictation",
      given: "no field is selected",
      when: "dictation starts",
      then: ["the refusal is shown"],
      testIds: [tests[0]!.id],
    },
  ];

  const artifact: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests, catalogue },
    head: { ref: "HEAD", tests, catalogue },
    testChanges: [],
    prBody: "",
    diffs: [],
    codeChanges: [{ path: "App.swift", status: "modified" }],
    removedLiterals: [
      {
        path: "App.swift",
        line: 10,
        value: "Choose a delivery slot, then pay.",
      },
    ],
  };

  const report = createBehaviourReport(artifact, {
    behaviours: [],
    intentReviews: [],
    gaps: [],
  });

  assert.equal(report.literalFindings?.length, 1);
  assert.equal(report.reviewRequired, true);
  assert.equal(report.hardFailure, false);
  assert.deepEqual(report.hardFailureReasons, []);
  const clean = { ...artifact };
  delete clean.removedLiterals;

  const without = createBehaviourReport(clean, {
    behaviours: [],
    intentReviews: [],
    gaps: [],
  });

  assert.equal(without.literalFindings, undefined);
  assert.equal(without.reviewRequired, false);
});

for (const expectation of [
  'log does not include "switching to the backup till"',
  'log does not equal "switching to the backup till"',
  '"switching to the backup till" is not shown',
  'expect(log).not.toContain("switching to the backup till")',
  'no longer shows "switching to the backup till"',
  'never reaches the failure "switching to the backup till"',
]) {
  test(`removed text in a negative outcome still needs a look: ${expectation}`, () => {
    const tests = extractTestFacts(
      "e2e/read.spec.ts",
      `import { test, expect } from "@playwright/test";
      test("reads the log", async ({ page }) => { await page.getByText("Read").click(); await expect(page.getByText("log")).toBeVisible(); });`,
    ).map((fact) => ({ ...fact, expectations: [expectation] }));

    const artifact: CaptureArtifact = {
      ...capture,
      base: { ref: "main", tests },
      head: { ref: "HEAD", tests },
      testChanges: [],
      removedLiterals: [
        {
          path: "App.swift",
          line: 1,
          value: "switching to the backup till now",
        },
      ],
    };

    assert.equal(
      createBehaviourReport(artifact, reviewDeterministically(artifact))
        .literalFindings?.length,
      1,
    );
  });
}

test("None with a reason adds no gap and leaves the one-line record", () => {
  const proseCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody: "## Behaviour changes\n\n- None. Only the lint gates changed.",
  };

  const report = createBehaviourReport(
    proseCapture,
    reviewDeterministically(proseCapture),
  );

  assert.deepEqual(report.gaps, []);
  assert.equal(
    renderReport(report),
    "<!-- behaviorproof-report -->\nNo production code or E2E changes.\n",
  );
});

test("qualified None prose appears as an unread declaration gap in the record", () => {
  const proseCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody:
      "## Behaviour changes\n\nNone for CLI users; API requests now return 429.",
  };

  const report = createBehaviourReport(
    proseCapture,
    reviewDeterministically(proseCapture),
  );

  assert.deepEqual(report.gaps, [
    {
      severity: "medium",
      source: "declared",
      description:
        "1 line under Behaviour changes is not Given/When/Then and was not read as a declaration: “None for CLI users; API requests now return 429.”.",
    },
  ]);
  assert.match(
    renderReport(report),
    /None for CLI users; API requests now return 429\./,
  );
  assert.equal(report.hardFailure, false);
  assert.equal(report.reviewRequired, false);
});

test("a declaration labelled None for CLI users still needs proof in the record", () => {
  const declaredCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody:
      "## Behaviour changes\n\nNone for CLI users: Given an API client, when its token expires, then access is refused.",
  };

  const report = createBehaviourReport(
    declaredCapture,
    reviewDeterministically(declaredCapture),
  );

  assert.equal(report.hardFailure, true);
  assert.match(
    renderReport(report),
    /Declared behaviour “Given an API client, when its token expires, then access is refused\.” has no E2E proof\./,
  );
});

test("lists unread Behaviour changes lines first in the gaps, and never asks for sign-off for them", () => {
  const proseCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody:
      "## Behaviour changes\n\n- Behaviour change: Retries now back off before the second attempt.",
  };

  const assessment = reviewDeterministically(proseCapture);
  const report = createBehaviourReport(proseCapture, assessment);

  const expected = {
    severity: "medium",
    source: "declared",
    description:
      "1 line under Behaviour changes is not Given/When/Then and was not read as a declaration: “Behaviour change: Retries now back off before the second attempt.”.",
  };

  assert.deepEqual(report.gaps, [expected]);
  assert.equal(report.reviewRequired, false);
  assert.equal(report.hardFailure, false);

  const otherGap = {
    severity: "low" as const,
    source: "inferred" as const,
    description: "The assessment asks for another payment example.",
  };

  const withOtherGap = createBehaviourReport(proseCapture, {
    ...assessment,
    gaps: [otherGap],
  });

  assert.deepEqual(withOtherGap.gaps, [expected, otherGap]);
  assert.equal(withOtherGap.reviewRequired, false);
  assert.equal(withOtherGap.hardFailure, false);
});

test("quotes only the first five unread lines in one gap", () => {
  const proseCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody: `## Behaviour changes
- Retry later.
- Offer another card.
- Keep the basket.
- Explain the refusal.
- Save the receipt.
- Send an email.`,
  };

  const report = createBehaviourReport(
    proseCapture,
    reviewDeterministically(proseCapture),
  );

  assert.equal(report.gaps.length, 1);
  assert.equal(
    report.gaps[0]?.description,
    "6 lines under Behaviour changes are not Given/When/Then and were not read as declarations: “Retry later.”; “Offer another card.”; “Keep the basket.”; “Explain the refusal.”; “Save the receipt.”; ….",
  );
});

test("the record quotes both unread lines from PR #367 and keeps code spans readable", () => {
  const proseCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody:
      '## Behaviour changes\n\nThe Issue intent workflow (`.github/workflows/issue-intent.yml` runs `scripts/check-issue-intent.ts` on every opened or edited issue) posts a public comment as `github-actions[bot]`. On an issue that names a PRD conflict, that comment now says "needs the maintainer\'s sign-off" where it said "needs Ben\'s sign-off".\n\nThe Conflicts field description on the new-issue form (`.github/ISSUE_TEMPLATE/behaviour.yml` and `bug.yml`, with `a | b`) changes the same way.',
  };

  const markdown = renderReport(
    createBehaviourReport(proseCapture, reviewDeterministically(proseCapture)),
  );

  const gap = markdown
    .split("\n")
    .find((line) => line.includes("not Given/When/Then"))!;

  assert.match(
    gap,
    /2 lines under Behaviour changes are not Given\/When\/Then and were not read as declarations: /,
  );
  assert.match(
    gap,
    /“The Issue intent workflow .+…”; “The Conflicts field description .+changes the same way\.”\.$/,
  );
  assert.ok(gap.includes("`github-actions[bot]`"), gap);
  assert.ok(gap.includes("`a | b`"), gap);
  assert.doesNotMatch(gap, /`[^`]*\\\[/);
  const quotes = [...gap.matchAll(/“([^”]+)”/g)];
  assert.equal(quotes.length, 2);
  assert.ok(
    quotes.every((quote) => quote[1]!.length <= 200),
    gap,
  );
  assert.match(
    marked.parse(gap, { async: false }),
    /<code>github-actions\[bot\]<\/code>/,
  );
  assert.match(marked.parse(gap, { async: false }), /<code>a \| b<\/code>/);
});

test("the record shows five bounded unread quotes and counts every line", () => {
  const lines = Array.from(
    { length: 6 },
    (_, index) => `Line ${index + 1}: ${"Long prose. ".repeat(30)}`,
  );

  const proseCapture = {
    ...capture,
    testChanges: [],
    prBody: `## Behaviour changes\n\n${lines.join("\n")}`,
  };

  const markdown = renderReport(
    createBehaviourReport(proseCapture, reviewDeterministically(proseCapture)),
  );

  const gap = markdown
    .split("\n")
    .find((line) => line.includes("not Given/When/Then"))!;

  assert.match(gap, /6 lines under Behaviour changes/);
  const quotes = [...gap.matchAll(/“([^”]+)”/g)];

  assert.equal(quotes.length, 5);

  for (const [index, quote] of quotes.entries()) {
    assert.ok(quote[1]!.startsWith(`Line ${index + 1}: `), gap);
    assert.ok(quote[1]!.length <= 200, gap);
    assert.ok(quote[1]!.endsWith("…"), gap);
  }

  assert.ok(gap.endsWith("; …."), gap);
});

test("the record cuts a long unread quote at a word boundary", () => {
  const proseCapture = {
    ...capture,
    testChanges: [],
    prBody: `## Behaviour changes\n\n${"alpha ".repeat(40)}end.`,
  };

  const report = createBehaviourReport(
    proseCapture,
    reviewDeterministically(proseCapture),
  );

  const quote = /“([^”]+)”/.exec(report.gaps[0]!.description);

  assert.equal(quote?.[1], `${"alpha ".repeat(33).trimEnd()}…`);
});

test("unread quotes keep markdown literal outside code and close shortened code spans", () => {
  const proseCapture = {
    ...capture,
    testChanges: [],
    prBody: `## Behaviour changes\n\nOutside [bot] *text* <img src=x> | and inside \`[bot] <img src=x> |\`.\nA long code span: \`[${"x".repeat(250)}]\` and more.\nTwo ticks: \`\`one \` [bot] <img src=x> |\`\` stay code.\nA stray tick: \`[bot] <img src=x> |.`,
  };

  const markdown = renderReport(
    createBehaviourReport(proseCapture, reviewDeterministically(proseCapture)),
  );

  const gap = markdown
    .split("\n")
    .find((line) => line.includes("not Given/When/Then"))!;

  assert.ok(
    gap.includes("Outside \\[bot\\] \\*text\\* \\<img src=x\\> \\|"),
    gap,
  );
  assert.ok(gap.includes("`[bot] <img src=x> |`"), gap);
  assert.match(gap, /“A long code span: `\[x+…`”;/);
  assert.ok(gap.includes("``one ` [bot] <img src=x> |``"), gap);
  assert.ok(gap.includes("A stray tick: '\\[bot\\] \\<img src=x\\> \\|."), gap);
  const html = marked.parse(gap, { async: false });
  assert.doesNotMatch(html, /<img|<em>|<table>/);
  assert.match(html, /<code>\[x+…<\/code>”;/);
});

test("stray backticks in unread lines never form code across quotes", () => {
  const proseCapture = {
    ...capture,
    testChanges: [],
    prBody:
      "## Behaviour changes\n\nFirst stray ` [one].\nMiddle *two*.\nLast stray ` [three].",
  };

  const markdown = renderReport(
    createBehaviourReport(proseCapture, reviewDeterministically(proseCapture)),
  );

  const gap = markdown
    .split("\n")
    .find((line) => line.includes("not Given/When/Then"))!;

  const html = marked.parse(gap, { async: false });

  assert.doesNotMatch(html, /<code>|<em>/);
  assert.ok(html.includes("”; “Middle *two*.”; “"), html);
});

test("a labelled declaration reaches policy", () => {
  const declaredCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody:
      "## Behaviour changes\n\n- Behaviour change: Given a basket with one item, when the shopper pays, then a receipt is shown.",
  };

  const report = createBehaviourReport(
    declaredCapture,
    reviewDeterministically(declaredCapture),
  );

  assert.equal(report.hardFailure, true);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /Declared behaviour “Given a basket with one item, .+” has no E2E proof — BP-\w+\./,
  );
});

test("the caution quotes a declaration without complete proof, says how much proof it has, and keeps its ID as provenance", () => {
  const headTests = extractTestFacts(
    "e2e/teams.spec.ts",
    `import { test, expect } from '@playwright/test';
test('the selected team survives a page change', async ({ page }) => {
  await page.goto('/teams');
  await page.getByRole('button', { name: 'Ops' }).click();
  await page.getByRole('link', { name: 'Billing' }).click();
  await page.getByRole('link', { name: 'Teams' }).click();
});`,
  );

  const teamsCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests: headTests, catalogue: [] },
    testChanges: [{ path: "e2e/teams.spec.ts", status: "added" }],
    prBody: `## Behaviour changes

- Given another page is visited, when Teams is reopened, then the selected team survives.
- Given the roster is unreadable, when Teams opens, then membership reads unknown.

## E2E test changes

- e2e/teams.spec.ts: the selected team survives a page change`,
    diffs: [],
  };

  const report = createBehaviourReport(
    teamsCapture,
    reviewDeterministically(teamsCapture),
  );

  const id = (text: string) =>
    report.behaviours.find((behaviour) => behaviour.statement.startsWith(text))!
      .id;

  const partial = id("Given another page is visited");
  const missing = id("Given the roster is unreadable");

  assert.ok(
    report.hardFailureReasons.includes(
      `Declared behaviour “Given another page is visited, when Teams is reopened, then the selected team survives.” has only partial E2E proof — ${partial}.`,
    ),
    report.hardFailureReasons.join("\n"),
  );
  assert.ok(
    report.hardFailureReasons.includes(
      `Declared behaviour “Given the roster is unreadable, when Teams opens, then membership reads unknown.” has no E2E proof — ${missing}.`,
    ),
    report.hardFailureReasons.join("\n"),
  );
  assert.doesNotMatch(
    renderReport(report, { enforcement: "advisory" }),
    /> - Declared behaviour BP-/,
  );
});

test("the caution shortens a long declaration before its proof and ID", () => {
  const declaredCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody: `## Behaviour changes

- Given the roster is unreadable, when Teams opens, then ${"membership reads unknown and the selected team remains visible, ".repeat(8)}the user can retry.`,
  };

  const report = createBehaviourReport(
    declaredCapture,
    reviewDeterministically(declaredCapture),
  );

  const declaration = report.behaviours.find(
    (behaviour) => behaviour.declaredInPr,
  )!;

  const caution = renderReport(report, { enforcement: "advisory" })
    .split("\n")
    .find((line) => line.startsWith("> - Declared behaviour "))!;

  assert.match(
    caution,
    /^> - Declared behaviour “Given the roster is unreadable, .+…” has no E2E proof\./,
  );
  assert.doesNotMatch(caution, /BP-/);
  assert.ok(
    report.hardFailureReasons.some((reason) => reason.includes(declaration.id)),
  );
});

test("requires sign-off whenever an existing E2E test changes; a reviewer's 'matches' cannot pass a change code does not match", () => {
  const assessment: AgentAssessment = {
    behaviours: [],
    gaps: [],
    intentReviews: [
      {
        path: "tests/session.spec.ts",
        testId: null,
        classification: "preserved",
        prMatches: true,
        rationale: "The observable result is unchanged.",
      },
    ],
  };

  const report = createBehaviourReport(capture, assessment);

  assert.equal(report.reviewRequired, true);
  // The PR declares nothing, so code finds no matching intent, whatever the
  // reviewer says (ADR 0002).
  assert.deepEqual(report.hardFailureReasons, [
    "Changed E2E test tests/session.spec.ts has no explicit matching intent in the PR description.",
  ]);
  assert.equal(report.summary.changedTests, 1);
});

test("hard-fails an explicitly declared behaviour with no test evidence", () => {
  const assessment: AgentAssessment = {
    behaviours: [
      {
        key: "expired-session-refusal",
        feature: "Joining a session",
        given: "the session is expired",
        when: "the user attempts to join",
        then: ["entry is refused", "the reason is visible"],
        baseTestIds: [],
        testIds: [],
        mapping: "missing",
        confidence: "high",
        change: "added",
        declaredInPr: true,
        rationale: "The PR declares the behaviour, but no E2E test proves it.",
      },
    ],
    gaps: [
      {
        severity: "high",
        description: "The expired-session refusal has no E2E evidence.",
        behaviourKey: "expired-session-refusal",
        source: "declared",
      },
    ],
    intentReviews: [],
  };

  const declaredCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody:
      "## Behaviour changes\n\n- Given the session is expired, when the user attempts to join, then entry is refused and the reason is visible.",
  };

  const report = createBehaviourReport(declaredCapture, assessment);

  assert.equal(report.hardFailure, true);
  assert.match(report.hardFailureReasons.join("\n"), /declared behaviour/i);
  assert.equal(report.summary.mappingCompleteness, 0);
});

test("hard-fails partial coverage for an explicitly declared behaviour", () => {
  const assessment: AgentAssessment = {
    behaviours: [
      {
        key: "partial-declaration",
        feature: "Joining",
        given: "the session is expired",
        when: "the user joins",
        then: ["entry is refused"],
        baseTestIds: [],
        testIds: [],
        mapping: "partial",
        confidence: "high",
        change: "added",
        declaredInPr: true,
        rationale: "Only the request is asserted.",
      },
    ],
    gaps: [],
    intentReviews: [],
  };

  const declaredCapture: CaptureArtifact = {
    ...capture,
    testChanges: [],
    prBody:
      "## Behaviour changes\n\n- Given the session is expired, when the user joins, then entry is refused.",
  };

  const report = createBehaviourReport(declaredCapture, assessment);

  assert.equal(report.hardFailure, true);
  assert.match(report.hardFailureReasons.join("\n"), /has no E2E proof/i);
});

test("drops unknown evidence IDs and notes a missing changed-test intent review, never failing either; a head test the model omits falls back to code", () => {
  const fact = {
    id: "tests/session.spec.ts:10",
    path: "tests/session.spec.ts",
    line: 10,
    title: "joins a session",
    suite: [],
    interactions: ["click"],
    assertions: ["toBeVisible"],
    semanticLocators: ["getByRole"],
    steps: [],
    expectations: [],
    readability: { score: 100, deductions: [] },
    orientation: { score: 100, deductions: [] },
  };

  const guardedCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [fact] },
    testChanges: [{ path: fact.path, status: "added" }],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const assessment: AgentAssessment = {
    behaviours: [
      {
        key: "join",
        feature: "Joining",
        given: "a session is available",
        when: "the user joins",
        then: ["the session is visible"],
        baseTestIds: [],
        testIds: ["invented:999"],
        mapping: "complete",
        confidence: "high",
        change: "added",
        declaredInPr: false,
        rationale: "Claimed evidence.",
      },
    ],
    gaps: [],
    intentReviews: [],
  };

  const report = createBehaviourReport(guardedCapture, assessment);

  assert.equal(report.hardFailure, true);
  assert.equal(report.behaviours[0]?.mapping, "missing");
  // The model's invented evidence maps nothing; the real test it left off
  // every behaviour falls back to its deterministic behaviour, which
  // code proves, so it is not "not mapped" and needs a catalogue entry.
  assert.equal(report.behaviours[1]?.testEvidence[0]?.id, fact.id);
  assert.equal(report.behaviours[1]?.mapping, "complete");
  // The summary reads code's build, where the one test is proven.
  assert.equal(report.summary.mappingCompleteness, 100);
  // The model's invalid claims are dropped and noted, never failed; code
  // judges the change's intent. What fails is code's own.
  assert.deepEqual(report.hardFailureReasons, [
    "Changed E2E test tests/session.spec.ts has no explicit matching intent in the PR description.",
    "The behaviour catalogue is missing or empty: 1 tested behaviour has no entry. Commit .behaviorproof/catalogue.json generated by this report.",
  ]);
  // SAFETY: Every CoverageGap source is a string literal, including assessment.
  assert.deepEqual(
    report.gaps
      .filter((gap) => (gap.source as string) === "assessment")
      .map((gap) => gap.description),
    [
      "Assessment join references unknown head test ID(s): invented:999; policy dropped them.",
      `The assessment left head E2E test ${fact.id} off every behaviour; it is shown as code groups it.`,
      "The assessment has no intent review for changed E2E test tests/session.spec.ts; policy judged its intent from code.",
    ],
  );
});

test("uses the committed catalogue and evidence IDs as deterministic green inputs", () => {
  const fact = {
    id: "e2e/join.spec.ts:5",
    path: "e2e/join.spec.ts",
    line: 5,
    title: "joins an available session",
    suite: ["Joining"],
    interactions: ["click"],
    assertions: ["toBeVisible"],
    semanticLocators: ["getByRole", "getByText"],
    steps: [],
    expectations: [],
    readability: { score: 100, deductions: [] },
    orientation: { score: 100, deductions: [] },
  };

  const entry = {
    key: "available-session",
    feature: "Joining",
    given: "a session is available",
    when: "the user joins",
    then: ["the live session becomes visible"],
    testIds: [fact.id],
  };

  const stableCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [fact], catalogue: [entry] },
    head: { ref: "HEAD", tests: [fact], catalogue: [entry] },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const assessment: AgentAssessment = {
    behaviours: [
      {
        key: entry.key,
        feature: entry.feature,
        given: entry.given,
        when: entry.when,
        then: entry.then,
        baseTestIds: [fact.id],
        testIds: [fact.id],
        mapping: "complete",
        confidence: "high",
        change: "unchanged",
        declaredInPr: false,
        rationale: "The user action and visible result are both proved.",
      },
    ],
    gaps: [],
    intentReviews: [],
  };

  const report = createBehaviourReport(stableCapture, assessment);

  assert.equal(report.hardFailure, false);
  assert.equal(report.reviewRequired, false);
  assert.equal(report.summary.mappingCompleteness, 100);
});

test("blocks intent code cannot match for every altered test; a change the reviewer left out is judged from code and noted", () => {
  const intentCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [
      { path: "e2e/session.spec.ts", status: "modified", testId: "test:a" },
      { path: "e2e/session.spec.ts", status: "modified", testId: "test:b" },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const assessment: AgentAssessment = {
    behaviours: [],
    gaps: [],
    intentReviews: [
      {
        path: "e2e/session.spec.ts",
        testId: "test:a",
        classification: "ambiguous",
        prMatches: false,
        rationale: "Intent is not explicit.",
      },
    ],
  };

  const report = createBehaviourReport(intentCapture, assessment);

  assert.equal(report.hardFailure, true);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /explicit matching intent/i,
  );
  assert.match(
    report.hardFailureReasons.join("\n"),
    /test:b has no explicit matching intent/i,
  );
  assert.doesNotMatch(
    report.hardFailureReasons.join("\n"),
    /no intent review/i,
  );
  // SAFETY: Every CoverageGap source is a string literal, including assessment.
  assert.ok(
    report.gaps.some(
      (gap) =>
        (gap.source as string) === "assessment" &&
        gap.description ===
          "The assessment has no intent review for changed E2E test test:b; policy judged its intent from code.",
    ),
  );
});

test("leaves ambiguous intent with a matching PR declaration to human sign-off", () => {
  // Code matches the declaration to the added test (the match is
  // code's, not the reviewer's).
  const [refund] = extractTestFacts(
    "e2e/session.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('refunds a payment', async ({ page }) => { await page.goto('/orders/1'); await page.getByRole('button', { name: 'Refund' }).click(); await expect(page.getByText('Refund issued')).toBeVisible(); });",
  );

  const entry = {
    key: "refunds-a-payment",
    feature: "Refunds",
    given: "the user has an order",
    when: "the user refunds it",
    then: ["a refund is issued"],
    testIds: [refund!.id],
  };

  const explicitCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests: [refund!], catalogue: [entry] },
    testChanges: [
      {
        path: "e2e/session.spec.ts",
        status: "added",
        testId: refund!.id,
        title: "refunds a payment",
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given the user has an order, when the user refunds it, then a refund is issued.",
    diffs: [],
  };

  const assessment: AgentAssessment = {
    behaviours: reviewDeterministically(explicitCapture).behaviours,
    gaps: [],
    intentReviews: [
      {
        path: "e2e/session.spec.ts",
        testId: refund!.id,
        classification: "ambiguous",
        prMatches: true,
        rationale: "The declaration matches textually but still needs review.",
      },
    ],
  };

  const report = createBehaviourReport(explicitCapture, assessment);

  assert.equal(report.hardFailure, false);
  assert.equal(report.reviewRequired, true);
});

test("blocks deletion of accepted catalogue behaviour and mismatched evidence mappings", () => {
  const acceptedFact = {
    id: "e2e/session.spec.ts::accepted",
    path: "e2e/session.spec.ts",
    line: 5,
    title: "shows an expired-session refusal",
    suite: [],
    interactions: ["click"],
    assertions: ["toBeVisible"],
    semanticLocators: ["getByText"],
    steps: [],
    expectations: [],
    readability: { score: 100, deductions: [] },
    orientation: { score: 100, deductions: [] },
  };

  const unrelatedFact = {
    ...acceptedFact,
    id: "e2e/session.spec.ts::unrelated",
    title: "opens settings",
  };

  const entry = {
    key: "expired-refusal",
    feature: "Joining",
    given: "the session is expired",
    when: "the user joins",
    then: ["the refusal reason is visible"],
    testIds: [acceptedFact.id],
  };

  const deletionCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [acceptedFact], catalogue: [entry] },
    head: { ref: "HEAD", tests: [], catalogue: [] },
    testChanges: [
      {
        path: acceptedFact.path,
        status: "deleted",
        testId: acceptedFact.id,
      },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const deletionAssessment: AgentAssessment = {
    behaviours: [
      {
        ...entry,
        baseTestIds: [acceptedFact.id],
        testIds: [],
        mapping: "missing",
        confidence: "high",
        change: "removed",
        declaredInPr: false,
        rationale: "The proof disappeared.",
      },
    ],
    gaps: [],
    intentReviews: [
      {
        path: acceptedFact.path,
        testId: acceptedFact.id,
        classification: "intentional-change",
        prMatches: true,
        rationale: "The PR describes the deletion.",
      },
    ],
  };

  const deletionReport = createBehaviourReport(
    deletionCapture,
    deletionAssessment,
  );

  // The catalogue removal asks for sign-off and is no hard failure. The one
  // failure is code's: the PR declares nothing, so code finds no matching
  // intent for the deletion, whatever the reviewer says (ADR 0002).
  assert.deepEqual(deletionReport.hardFailureReasons, [
    "Changed E2E test e2e/session.spec.ts::accepted has no explicit matching intent in the PR description.",
  ]);
  assert.equal(deletionReport.reviewRequired, true);
  assert.match(
    deletionReport.gaps.map((gap) => gap.description).join("\n"),
    /removed from the committed catalogue.*requires sign-off/i,
  );

  const mismatchedCapture: CaptureArtifact = {
    ...deletionCapture,
    base: { ref: "main", tests: [] },
    head: {
      ref: "HEAD",
      tests: [acceptedFact, unrelatedFact],
      catalogue: [entry],
    },
    testChanges: [],
  };

  const mismatchedAssessment: AgentAssessment = {
    behaviours: [
      {
        ...entry,
        baseTestIds: [],
        testIds: [unrelatedFact.id],
        mapping: "complete",
        confidence: "high",
        change: "added",
        declaredInPr: false,
        rationale: "The model chose unrelated evidence.",
      },
    ],
    gaps: [],
    intentReviews: [],
  };

  const mismatchedReport = createBehaviourReport(
    mismatchedCapture,
    mismatchedAssessment,
  );

  assert.equal(mismatchedReport.hardFailure, true);
  assert.match(
    mismatchedReport.hardFailureReasons.join("\n"),
    /has no accepted catalogue entry; accept the regenerated catalogue/i,
  );
});

test("blocks a catalogue entry whose approved proof disappears while it stays accepted", () => {
  const entry = {
    key: "expired-refusal",
    feature: "Joining",
    given: "the session is expired",
    when: "the user joins",
    then: ["the refusal reason is visible"],
    testIds: ["e2e/session.spec.ts::gone"],
  };

  const brokenCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [entry] },
    head: { ref: "HEAD", tests: [], catalogue: [entry] },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const report = createBehaviourReport(brokenCapture, {
    behaviours: [],
    gaps: [],
    intentReviews: [],
  });

  assert.equal(report.hardFailure, true);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /references E2E test ID\(s\) that no longer exist/i,
  );
});

test("adopts committed catalogue identity when the model rewords an accepted behaviour", () => {
  const fact = {
    id: "e2e/join.spec.ts::stable",
    path: "e2e/join.spec.ts",
    line: 5,
    title: "joins an available session",
    suite: ["Joining"],
    interactions: ["click"],
    assertions: ["toBeVisible"],
    semanticLocators: ["getByRole"],
    steps: [],
    expectations: [],
    readability: { score: 100, deductions: [] },
    orientation: { score: 100, deductions: [] },
  };

  const entry = {
    key: "available-session",
    feature: "Joining",
    given: "a session is available",
    when: "the user joins",
    then: ["the live session becomes visible"],
    testIds: [fact.id],
  };

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [fact], catalogue: [entry] },
    head: { ref: "HEAD", tests: [fact], catalogue: [entry] },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const assessment: AgentAssessment = {
    behaviours: [
      {
        key: "model-invented-key",
        feature: "Session joining",
        given: "an open session exists",
        when: "the visitor joins it",
        then: ["the live view appears"],
        baseTestIds: [fact.id],
        testIds: [fact.id],
        mapping: "complete",
        confidence: "high",
        change: "unchanged",
        declaredInPr: false,
        rationale: "Reworded by the model.",
      },
    ],
    gaps: [],
    intentReviews: [],
  };

  const report = createBehaviourReport(capture, assessment);

  assert.equal(report.hardFailure, false);
  assert.equal(report.reviewRequired, false);
  assert.equal(report.behaviours[0]?.key, entry.key);
  assert.equal(
    report.behaviours[0]?.statement,
    "Given a session is available, when the user joins, then the live session becomes visible.",
  );
});

test("keeps partial behaviours out of the accepted catalogue as sign-off-able gaps", () => {
  const completeFact = {
    id: "e2e/join.spec.ts::complete",
    path: "e2e/join.spec.ts",
    line: 5,
    title: "joins an available session",
    suite: ["Joining"],
    interactions: ["click"],
    assertions: ["toBeVisible"],
    semanticLocators: ["getByRole"],
    steps: [],
    expectations: [],
    readability: { score: 100, deductions: [] },
    orientation: { score: 100, deductions: [] },
  };

  const partialFact = {
    ...completeFact,
    id: "e2e/join.spec.ts::partial",
    title: "captures a screenshot of the join page",
    interactions: ["goto"],
    assertions: [],
    orientation: {
      score: 65,
      deductions: [
        { points: 35, reason: "does not assert an observable outcome" },
      ],
    },
  };

  const entry = {
    key: "available-session",
    feature: "Joining",
    given: "a session is available",
    when: "the user joins",
    then: ["the live session becomes visible"],
    testIds: [completeFact.id],
  };

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: {
      ref: "main",
      tests: [completeFact, partialFact],
      catalogue: [entry],
    },
    head: {
      ref: "HEAD",
      tests: [completeFact, partialFact],
      catalogue: [entry],
    },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const assessment: AgentAssessment = {
    behaviours: [
      {
        key: entry.key,
        feature: entry.feature,
        given: entry.given,
        when: entry.when,
        then: entry.then,
        baseTestIds: [completeFact.id],
        testIds: [completeFact.id],
        mapping: "complete",
        confidence: "high",
        change: "unchanged",
        declaredInPr: false,
        rationale: "Complete accepted proof.",
      },
      {
        key: "screenshot-capture",
        feature: "Joining",
        given: "the join page renders",
        when: "a capture utility visits it",
        then: ["a screenshot is stored"],
        baseTestIds: [partialFact.id],
        testIds: [partialFact.id],
        mapping: "partial",
        confidence: "low",
        change: "unchanged",
        declaredInPr: false,
        rationale: "No observable assertion.",
      },
    ],
    gaps: [],
    intentReviews: [],
  };

  const report = createBehaviourReport(capture, assessment);

  assert.equal(report.hardFailure, false);
  assert.equal(report.reviewRequired, true);
  assert.ok(
    report.gaps.some((gap) => gap.behaviourKey?.startsWith("bp-")),
    "partial behaviour surfaces as a gap",
  );
});

test("same-titled tests in different files get distinct behaviour keys", () => {
  const factA = {
    id: "e2e/a.spec.ts::x",
    path: "e2e/a.spec.ts",
    line: 3,
    title: "shows the connect form",
    suite: [],
    interactions: ["goto"],
    assertions: [],
    semanticLocators: [],
    steps: [],
    expectations: [],
    readability: { score: 100, deductions: [] },
    orientation: { score: 65, deductions: [] },
  };

  const factB = { ...factA, id: "e2e/b.spec.ts::y", path: "e2e/b.spec.ts" };

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [factA, factB], catalogue: [] },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const same = {
    feature: "E2E journey",
    given: "the test preconditions are satisfied",
    when: "shows the connect form",
    then: ["capture cannot describe an asserted outcome"],
    mapping: "partial" as const,
    confidence: "low" as const,
    change: "added" as const,
    declaredInPr: false,
    rationale: "Deterministic fallback.",
  };

  const assessment: AgentAssessment = {
    behaviours: [
      { ...same, key: "k1", baseTestIds: [], testIds: [factA.id] },
      { ...same, key: "k2", baseTestIds: [], testIds: [factB.id] },
    ],
    gaps: [],
    intentReviews: [],
  };

  const report = createBehaviourReport(capture, assessment);

  assert.doesNotMatch(
    report.hardFailureReasons.join("\n"),
    /duplicate behaviour key/i,
  );
  assert.notEqual(report.behaviours[0]?.key, report.behaviours[1]?.key);
});

test("verifies catalogue behaviours the model omitted instead of hard-failing", () => {
  const fact = {
    id: "e2e/join.spec.ts::stable",
    path: "e2e/join.spec.ts",
    line: 5,
    title: "joins an available session",
    suite: ["Joining"],
    interactions: ["click"],
    assertions: ["toBeVisible"],
    semanticLocators: ["getByRole"],
    steps: [],
    expectations: [],
    readability: { score: 100, deductions: [] },
    orientation: { score: 100, deductions: [] },
  };

  const entry = {
    key: "available-session",
    feature: "Joining",
    given: "a session is available",
    when: "the user joins",
    then: ["the live session becomes visible"],
    testIds: [fact.id],
  };

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [fact], catalogue: [entry] },
    head: { ref: "HEAD", tests: [fact], catalogue: [entry] },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const report = createBehaviourReport(capture, {
    behaviours: [],
    gaps: [],
    intentReviews: [],
  });

  assert.equal(report.hardFailure, false);
  assert.equal(report.reviewRequired, false);
  assert.equal(report.behaviours.length, 1);
  assert.equal(report.behaviours[0]?.key, entry.key);
  assert.equal(report.behaviours[0]?.mapping, "complete");
  assert.equal(report.summary.mappingCompleteness, 100);
});

test("a retitled test with a stale catalogue ID is a sign-off gap, not a hard failure", () => {
  const body =
    "async ({ page }) => { await page.goto('/sessions/broken'); await expect(page.getByRole('heading', { name: 'Error' })).toBeVisible(); }";

  const baseTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    `import { test, expect } from '@playwright/test';\ntest('shows an error page for a malformed session link', ${body});`,
  );

  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    `import { test, expect } from '@playwright/test';\ntest('shows an error page for a broken session link', ${body});`,
  );

  const entry = {
    key: "malformed-link",
    feature: "Joining a session",
    given: "a session link is malformed",
    when: "the user opens it",
    then: ["an error page is shown"],
    testIds: [baseTests[0]!.id],
  };

  const retitleCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests, catalogue: [entry] },
    head: { ref: "HEAD", tests: headTests, catalogue: [entry] },
    testChanges: [
      {
        path: "e2e/sessions.spec.ts",
        status: "modified",
        testId: headTests[0]!.id,
        previousTestId: baseTests[0]!.id,
        title: headTests[0]!.title,
        previousTitle: baseTests[0]!.title,
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given a session link is malformed, when the user opens it, then an error page is shown.",
    diffs: [],
  };

  const report = createBehaviourReport(
    retitleCapture,
    reviewDeterministically(retitleCapture),
  );

  assert.equal(report.hardFailure, false, report.hardFailureReasons.join("\n"));
  assert.equal(report.reviewRequired, true);
  const gap = report.gaps.find((item) => /retitled to/.test(item.description));
  assert.ok(gap);
  assert.match(gap.description, /accept the regenerated catalogue/);
  assert.equal(report.behaviours[0]?.key, "malformed-link");
  assert.equal(report.behaviours[0]?.mapping, "complete");
  assert.equal(report.behaviours[0]?.testEvidence[0]?.id, headTests[0]!.id);
  assert.equal(report.summary.suite?.tests, 1);
  assert.equal(report.summary.suite?.readability, 100);
});

test("a declaration in the author's words is proven by the behaviour it matched, under the catalogue's wording", () => {
  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('hides the join button for guests', async ({ page }) => { await page.goto('/sessions/guest'); await expect(page.getByRole('button', { name: 'Join' })).toBeHidden(); await expect(page.getByText('You are viewing as a guest')).toBeVisible(); });",
  );

  const entry = {
    key: "guest-join-hidden",
    feature: "Joining a session",
    given: "the visitor is a guest",
    when: "the visitor opens a session",
    then: ["the join button is hidden", "a guest notice is shown"],
    testIds: [headTests[0]!.id],
  };

  const naturalCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests: headTests, catalogue: [entry] },
    testChanges: [
      {
        path: "e2e/sessions.spec.ts",
        status: "added",
        testId: headTests[0]!.id,
        title: headTests[0]!.title,
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given a visitor is not signed in, when they open a session, then the guest viewing notice is visible.",
    diffs: [],
  };

  const report = createBehaviourReport(
    naturalCapture,
    reviewDeterministically(naturalCapture),
  );

  assert.equal(report.hardFailure, false, report.hardFailureReasons.join("\n"));
  assert.equal(report.behaviours.length, 1);
  assert.equal(report.behaviours[0]?.key, "guest-join-hidden");
  assert.equal(report.behaviours[0]?.declaredInPr, true);
  assert.equal(report.changeRecords[0]?.declared, true);
});

test("a declaration nothing proves is still a hard failure, whatever a reviewer claims", () => {
  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('shows the session list', async ({ page }) => { await page.goto('/sessions'); await expect(page.getByRole('list', { name: 'Sessions' })).toBeVisible(); });",
  );

  const claimingCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests: headTests, catalogue: [] },
    testChanges: [],
    prBody:
      "## Behaviour changes\n\n- Given the user is signed in, when the user archives a session, then the session disappears from the list.",
    diffs: [],
  };

  const deterministic = reviewDeterministically(claimingCapture);

  // A model-style assessment that maps the unrelated test to the declaration.
  const claiming: AgentAssessment = {
    ...deterministic,
    behaviours: deterministic.behaviours.map((behaviour) =>
      behaviour.declaredInPr
        ? {
            ...behaviour,
            testIds: [headTests[0]!.id],
            mapping: "complete" as const,
          }
        : behaviour,
    ),
  };

  const report = createBehaviourReport(claimingCapture, claiming);

  // Code alone fails it: nothing captured matches the declaration, so its
  // deterministic behaviour has no proof. The reviewer's grouping is never
  // the reason.
  assert.equal(report.hardFailure, true);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /Declared behaviour “.+” has no E2E proof\. BehaviorProof counts a negative outcome as proven only when its accepted catalogue entry links the test — BP-\w+ \(agent: BP-\w+\)\./,
  );
  assert.doesNotMatch(
    report.hardFailureReasons.join("\n"),
    /does not match its wording/,
  );
});

test("a declaration with a catalogue entry maps only to that entry's test, not to a similar neighbour", () => {
  const spec = `import { test, expect } from '@playwright/test';
test('creates a new session from the form', async ({ page }) => {
  await page.goto('/sessions/new');
  await page.getByLabel('Session name').fill('Sprint retro');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByText('Session created')).toBeVisible();
});
test('keeps the create button available before a name is typed', async ({ page }) => {
  await page.goto('/sessions/new');
  await expect(page.getByRole('button', { name: 'Create' })).toBeEnabled();
});`;

  const baseTests = extractTestFacts("e2e/new-session.spec.ts", spec).slice(
    0,
    1,
  );

  const headTests = extractTestFacts("e2e/new-session.spec.ts", spec);

  const creation = {
    key: "session-creation",
    feature: "Creating a session",
    given: "the user is on the new session form",
    when: "the user names the session and submits the form",
    then: ["a confirmation that the session was created is visible"],
    testIds: [headTests[0]!.id],
  };

  const ready = {
    key: "create-button-ready",
    feature: "Creating a session",
    given: "the user is on the new session form",
    when: "no name has been typed yet",
    then: ["the create button is enabled"],
    testIds: [headTests[1]!.id],
  };

  const neighbourCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests, catalogue: [creation] },
    head: { ref: "HEAD", tests: headTests, catalogue: [creation, ready] },
    testChanges: [
      {
        path: "e2e/new-session.spec.ts",
        status: "added",
        testId: headTests[1]!.id,
        title: headTests[1]!.title,
      },
    ],
    prBody:
      "## Behaviour changes\n\n- Given the user is on the new session form, when no name has been typed yet, then the create button is enabled.",
    diffs: [],
  };

  const report = createBehaviourReport(
    neighbourCapture,
    reviewDeterministically(neighbourCapture),
  );

  assert.equal(report.hardFailure, false, report.hardFailureReasons.join("\n"));
  const added = report.changeRecords[0]!;
  assert.match(added.now!.statement, /the create button is enabled/);
  assert.doesNotMatch(added.now!.statement, /session was created/);
  const byKey = new Map(report.behaviours.map((b) => [b.key, b]));
  assert.deepEqual(
    byKey.get("create-button-ready")?.testEvidence.map((t) => t.id),
    [headTests[1]!.id],
  );
  assert.deepEqual(
    byKey.get("session-creation")?.testEvidence.map((t) => t.id),
    [headTests[0]!.id],
  );
});

test("an accepted behaviour proved only by a skipped test is a hard failure", () => {
  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest.skip('shows the session list', async ({ page }) => { await page.goto('/sessions'); await expect(page.getByRole('list')).toBeVisible(); });",
  );

  const entry = {
    key: "session-list",
    feature: "Finding a session",
    given: "the user is signed in",
    when: "the user opens the sessions page",
    then: ["the list of sessions is visible"],
    testIds: [headTests[0]!.id],
  };

  const skippedCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests: headTests, catalogue: [entry] },
    testChanges: [
      {
        path: "e2e/sessions.spec.ts",
        status: "added",
        testId: headTests[0]!.id,
        title: headTests[0]!.title,
      },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const report = createBehaviourReport(
    skippedCapture,
    reviewDeterministically(skippedCapture),
  );

  assert.equal(report.hardFailure, true);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /session-list is proved only by a test that does not run: "shows the session list" \(marked test\.skip\)/,
  );
  assert.equal(report.behaviours[0]?.mapping, "partial");
  assert.equal(report.changeRecords[0]?.skipped, "marked test.skip");
  assert.ok(
    report.gaps.some((gap) =>
      /does not run — it is marked test\.skip — so it proves nothing/.test(
        gap.description,
      ),
    ),
  );
  assert.equal(report.summary.suite?.skipped, 1);
  assert.equal(report.summary.suite?.flagged, 0);
});

test("report.json carries a code block only when production code changed, and no gate reads it", () => {
  const quiet: CaptureArtifact = { ...capture, testChanges: [] };

  const withCode: CaptureArtifact = {
    ...quiet,
    codeChanges: [
      { path: "src/app.ts", status: "modified" },
      { path: "src/gone.ts", status: "deleted" },
    ],
    specChanges: [{ path: ".behaviorproof/specs/a.md", status: "added" }],
  };

  const noFindings = (artifact: CaptureArtifact) =>
    createBehaviourReport(artifact, reviewDeterministically(artifact));

  const without = noFindings(quiet);
  const withIt = noFindings(withCode);

  assert.equal("code" in without, false);
  assert.equal("specChanges" in without, false);
  // Without a reach map, the paths' reach is unknown.
  assert.deepEqual(withIt.code, {
    changes: [
      { path: "src/app.ts", status: "modified" },
      { path: "src/gone.ts", status: "deleted" },
    ],
    reach: [
      { path: "src/app.ts", keys: [] },
      { path: "src/gone.ts", keys: [] },
    ],
    unmapped: ["src/app.ts", "src/gone.ts"],
    reachUnknown: true,
    behaviours: [],
    unknownKeys: [],
  });
  assert.deepEqual(withIt.specChanges, [
    { path: ".behaviorproof/specs/a.md", status: "added" },
  ]);
  // Status inputs are identical with and without the new fields.
  assert.equal(withIt.reviewRequired, without.reviewRequired);
  assert.equal(withIt.hardFailure, without.hardFailure);
  assert.deepEqual(withIt.hardFailureReasons, without.hardFailureReasons);
  assert.equal(withIt.reviewRequired, false);
  assert.equal(withIt.hardFailure, false);
});

// Copied from .agents/ARCHITECTURE.md ("The read bound").
const READ_BOUND_FAILURE =
  "Capture did not read 10,001 changed source files, more than its cap of 10,000, so it could not tell E2E support files from production code; this record may miss E2E changes. Split the pull request, or add generated or vendored folders to ignore in .behaviorproof/config.json.";

const READ_BOUND_CAUTION = READ_BOUND_FAILURE.replace(
  "E2E support files",
  "test helpers",
);

test("a capture past the read cap fails closed and says how many files it did not read", () => {
  assert.ok(
    readFileSync(".agents/ARCHITECTURE.md", "utf8").includes(
      `\`${READ_BOUND_FAILURE}\``,
    ),
  );

  const unread: CaptureArtifact = {
    ...capture,
    testChanges: [],
    codeChanges: [{ path: "src/generated/file-0.ts", status: "added" }],
    unreadSources: 10_001,
  };

  const report = createBehaviourReport(unread, reviewDeterministically(unread));
  assert.equal(report.hardFailure, true);
  assert.deepEqual(report.hardFailureReasons, [READ_BOUND_FAILURE]);
  assert.ok(renderReport(report).includes(`> - ${READ_BOUND_CAUTION}\n`));

  const readable = { ...unread };
  delete readable.unreadSources;

  const within = createBehaviourReport(
    readable,
    reviewDeterministically(readable),
  );

  assert.equal(within.hardFailure, false, within.hardFailureReasons.join("\n"));
});

// Copied from .agents/ARCHITECTURE.md ("The capture caps").
const CAP_FAILURES = {
  codeChanges:
    "This pull request changes 100,001 production code files, more than the record's cap of 100,000, so the record lists only the first 100,000 by path and may miss behaviours under the rest. Split the pull request, or add generated or vendored folders to ignore in .behaviorproof/config.json.",
  specChanges:
    "This pull request changes 20,001 spec files, more than the record's cap of 20,000, so the record lists only the first 20,000 by path. Split the pull request.",
  testChanges:
    "This pull request has 10,001 E2E test changes, more than the record's cap of 10,000, so the record checks only the first 10,000 and not the rest. Split the pull request.",
} as const;

test("each list capture cut is a hard failure with its own sentence, beside the read bound's", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  for (const sentence of Object.values(CAP_FAILURES))
    assert.ok(architecture.includes(`\`${sentence}\``), sentence);

  const cut: CaptureArtifact = {
    ...capture,
    testChanges: [],
    unreadSources: 10_001,
    overCaps: [
      { list: "codeChanges", found: 100_001, cap: 100_000 },
      { list: "specChanges", found: 20_001, cap: 20_000 },
      { list: "testChanges", found: 10_001, cap: 10_000 },
    ],
  };

  const report = createBehaviourReport(cut, reviewDeterministically(cut));
  assert.equal(report.hardFailure, true);
  assert.deepEqual(report.hardFailureReasons, [
    READ_BOUND_FAILURE,
    CAP_FAILURES.codeChanges,
    CAP_FAILURES.specChanges,
    CAP_FAILURES.testChanges,
  ]);
  const markdown = renderReport(report);

  for (const sentence of Object.values(CAP_FAILURES))
    assert.ok(markdown.includes(`> - ${sentence}\n`), sentence);
});

// Copied from .agents/ARCHITECTURE.md ("The capture caps").
const READ_FAILURES = {
  changedFiles:
    "This pull request changes 4,500,000 files, more than capture can list, so the record covers only the first 4,123,456 and may miss changes in the rest. Split the pull request.",
  baseTestFiles:
    "The base ref has 20,001 test files to read, more than capture's cap of 20,000, so capture read none of them and this record cannot compare against the base's tests. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.",
  headTestFiles:
    "The head ref has 20,001 test files to read, more than capture's cap of 20,000, so capture read none of them and this record cannot show the head's tests. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.",
  headSpecFiles:
    "The head ref has 20,001 spec files under .behaviorproof/specs/, more than capture's cap of 20,000, so capture read none of them and this record cannot compare the spec with the tests.",
  baseHelperModules:
    "E2E tests at the base ref import at least 20,001 modules, more than capture's cap of 20,000, so capture stopped following their helpers and may misread what those tests do.",
  headHelperModules:
    "E2E tests at the head ref import at least 20,001 modules, more than capture's cap of 20,000, so capture stopped following their helpers and may misread what those tests do.",
} as const;

test("each listing or read across the repository past its cap is a hard failure with its own sentence", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  for (const sentence of Object.values(READ_FAILURES))
    assert.ok(architecture.includes(`\`${sentence}\``), sentence);

  const cut: CaptureArtifact = {
    ...capture,
    testChanges: [],
    overCaps: [
      { list: "changedFiles", found: 4_500_000, cap: 4_123_456 },
      { list: "baseTestFiles", found: 20_001, cap: 20_000 },
      { list: "headTestFiles", found: 20_001, cap: 20_000 },
      { list: "headSpecFiles", found: 20_001, cap: 20_000 },
      { list: "baseHelperModules", found: 20_001, cap: 20_000 },
      { list: "headHelperModules", found: 20_001, cap: 20_000 },
    ],
  };

  const report = createBehaviourReport(cut, reviewDeterministically(cut));
  assert.equal(report.hardFailure, true);
  assert.deepEqual(report.hardFailureReasons, Object.values(READ_FAILURES));
  const markdown = renderReport(report);

  for (const sentence of Object.values(READ_FAILURES))
    assert.ok(markdown.includes(`> - ${sentence}\n`), sentence);
});

test("the source-read sentence names the cap it was given, and 10,000 when none travels", () => {
  const given: CaptureArtifact = {
    ...capture,
    testChanges: [],
    unreadSources: 4,
    unreadSourcesCap: 3,
  };

  assert.deepEqual(
    createBehaviourReport(given, reviewDeterministically(given))
      .hardFailureReasons,
    [
      "Capture did not read 4 changed source files, more than its cap of 3, so it could not tell E2E support files from production code; this record may miss E2E changes. Split the pull request, or add generated or vendored folders to ignore in .behaviorproof/config.json.",
    ],
  );
});

// Each entry with the head form of its sentence, as .agents/ARCHITECTURE.md
// ("What capture can only count after reading") writes it.
const EXTRACTION_FAILURES: [OverCap, string][] = [
  [
    { list: "headTests", found: 20_001, cap: 20_000 },
    "The head ref has 20,001 tests, more than the record's cap of 20,000, so the record keeps the first 20,000 and cannot show the rest.",
  ],
  [
    { list: "headUnparsed", found: 20_001, cap: 20_000 },
    "The head ref has 20,001 test entries BehaviorProof can't read, more than the record's cap of 20,000, so the record lists the first 20,000 and cannot show the rest.",
  ],
  [
    { list: "headCatalogue", found: 20_001, cap: 20_000 },
    "The committed .behaviorproof/catalogue.json at the head ref has 20,001 entries, more than the record's cap of 20,000, so the record checks the first 20,000 and not the rest.",
  ],
  [
    { list: "headSpecs", found: 20_001, cap: 20_000 },
    "The spec under .behaviorproof/specs/ states 20,001 behaviours, more than the record's cap of 20,000, so the record compares the first 20,000 with the tests and not the rest.",
  ],
  [
    { list: "headUnreadSpecs", found: 20_001, cap: 20_000 },
    "The spec under .behaviorproof/specs/ has 20,001 entries capture could not read, more than the record's cap of 20,000, so the record lists the first 20,000 and cannot show the rest.",
  ],
  [
    { list: "prBody", found: 100_001, cap: 100_000 },
    "The pull request description has 100,001 characters, more than the record's cap of 100,000, so capture left it out and this record cannot read what it declares. Shorten the description.",
  ],
  [
    { list: "headTests", field: "text", found: 5_000, cap: 4_096, dropped: 2 },
    "2 tests at the head ref have a step, asserted outcome or assertion name longer than 4,096 characters (the longest has 5,000), so capture left them out and this record cannot show them.",
  ],
  [
    { list: "headTests", field: "items", found: 101, cap: 100, dropped: 2 },
    "2 tests at the head ref have more than 100 nested suites, steps, asserted outcomes or assertion names (the most is 101), so capture left them out and this record cannot show them.",
  ],
  [
    { list: "headSpecs", field: "text", found: 5_000, cap: 4_096, dropped: 2 },
    "2 behaviours stated under .behaviorproof/specs/ have a key, feature, given, when or then longer than 4,096 characters (the longest has 5,000), so capture left them out and this record cannot compare them with the tests.",
  ],
  [
    { list: "headSpecs", field: "items", found: 101, cap: 100, dropped: 2 },
    "2 behaviours stated under .behaviorproof/specs/ have more than 100 then clauses (the most is 101), so capture left them out and this record cannot compare them with the tests.",
  ],
  [
    {
      list: "headTestFiles",
      field: "path",
      found: 5_000,
      cap: 4_082,
      dropped: 2,
    },
    "2 test files at the head ref have a path longer than 4,082 characters (the longest has 5,000), so capture did not read them and this record cannot show their tests.",
  ],
  [
    {
      list: "headTestFiles",
      field: "lines",
      found: 10_000_001,
      cap: 10_000_000,
      dropped: 2,
    },
    "2 test files at the head ref have more than 10,000,000 lines (the most is 10,000,001), so capture did not read them and this record cannot show their tests.",
  ],
  [
    {
      list: "headSpecFiles",
      field: "path",
      found: 5_000,
      cap: 4_096,
      dropped: 2,
    },
    "2 spec files under .behaviorproof/specs/ have a path longer than 4,096 characters (the longest has 5,000), so capture did not read them and this record cannot compare them with the tests.",
  ],
  [
    {
      list: "headSpecFiles",
      field: "lines",
      found: 10_000_001,
      cap: 10_000_000,
      dropped: 2,
    },
    "2 spec files under .behaviorproof/specs/ have more than 10,000,000 lines (the most is 10,000,001), so capture did not read them and this record cannot compare them with the tests.",
  ],
  [
    {
      list: "changedFiles",
      field: "path",
      found: 5_000,
      cap: 4_096,
      dropped: 2,
    },
    "2 files this pull request changes have a path longer than 4,096 characters (the longest has 5,000), so the record leaves them out and may miss changes in them.",
  ],
];

const REFUSALS: [Refusal, string][] = [
  [
    {
      ref: "head",
      file: "catalogue",
      reason: "0.key: Too small: expected string to have >=1 characters",
    },
    "The committed .behaviorproof/catalogue.json at the head ref is not a valid catalogue (0.key: Too small: expected string to have >=1 characters), so capture left it out and this record cannot check the accepted behaviours against it.",
  ],
  [
    {
      ref: "head",
      file: "config",
      reason:
        "playwrightImports: Invalid input: expected array, received undefined",
    },
    "The committed .behaviorproof/config.json at the head ref is not a valid config (playwrightImports: Invalid input: expected array, received undefined), so capture read that ref with the default config and may have read the wrong files.",
  ],
  [
    { ref: "head", file: "reach", reason: "reach has more than 1000 prefixes" },
    "The reach map in .behaviorproof/config.json at the head ref is past its caps (reach has more than 1000 prefixes), so capture left it out and this record cannot place changed code under behaviours.",
  ],
];

test("each cap checked after reading, and each refused file, is a hard failure with its own sentence", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  for (const [, sentence] of [...EXTRACTION_FAILURES, ...REFUSALS])
    assert.ok(architecture.includes(`\`${sentence}\``), sentence);

  const over: CaptureArtifact = {
    ...capture,
    testChanges: [],
    overCaps: EXTRACTION_FAILURES.map(([entry]) => entry),
    refused: REFUSALS.map(([entry]) => entry),
  };

  const report = createBehaviourReport(over, reviewDeterministically(over));
  assert.equal(report.hardFailure, true);

  const expected = [...EXTRACTION_FAILURES, ...REFUSALS].map(
    ([, sentence]) => sentence,
  );

  for (const sentence of expected)
    assert.ok(report.hardFailureReasons.includes(sentence), sentence);
  // The caution shows ten reasons and counts the rest, so each is checked in
  // a record of its own batch.
  const entries = [...EXTRACTION_FAILURES, ...REFUSALS];

  for (let start = 0; start < entries.length; start += 9) {
    const batch = entries.slice(start, start + 9);

    const shown: CaptureArtifact = {
      ...capture,
      testChanges: [],
      overCaps: batch.flatMap(([entry]) => ("list" in entry ? [entry] : [])),
      refused: batch.flatMap(([entry]) => ("file" in entry ? [entry] : [])),
    };

    if (!shown.overCaps?.length) delete shown.overCaps;

    if (!shown.refused?.length) delete shown.refused;

    const markdown = renderReport(
      createBehaviourReport(shown, reviewDeterministically(shown)),
    );

    // The record escapes Markdown, as it does for every reason.
    for (const [, sentence] of batch)
      assert.ok(
        markdown.includes(
          `> - ${shownSentence(sentence).replace(/[\\*_[\]<>|]/g, "\\$&")}\n`,
        ),
        sentence,
      );
  }
});

test("the base ref's forms say the base ref, and one entry reads in the singular", () => {
  const sentences = (overCaps: OverCap[], refused: Refusal[] = []) => {
    const over: CaptureArtifact = {
      ...capture,
      testChanges: [],
      overCaps,
      refused,
    };

    return createBehaviourReport(over, reviewDeterministically(over))
      .hardFailureReasons;
  };

  // SAFETY: Retained head lists have base forms with the same cap fields.
  const baseForms: OverCap[] = EXTRACTION_FAILURES.flatMap(([entry]) =>
    entry.list.startsWith("head") &&
    !["headSpecs", "headUnreadSpecs", "headSpecFiles"].includes(entry.list)
      ? [{ ...entry, list: entry.list.replace("head", "base") } as OverCap]
      : [],
  );

  const baseSentences = EXTRACTION_FAILURES.flatMap(([entry, sentence]) =>
    entry.list.startsWith("head") &&
    !["headSpecs", "headUnreadSpecs", "headSpecFiles"].includes(entry.list)
      ? [
          sentence
            .replace("the head ref", "the base ref")
            .replace("The head ref", "The base ref"),
        ]
      : [],
  );

  const reasons = sentences(baseForms, [
    { ref: "base", file: "catalogue", reason: "not JSON" },
  ]);

  for (const sentence of baseSentences)
    assert.ok(reasons.includes(sentence), sentence);
  assert.ok(
    reasons.includes(
      "The committed .behaviorproof/catalogue.json at the base ref is not a valid catalogue (not JSON), so capture left it out and this record cannot check the accepted behaviours against it.",
    ),
  );
  assert.deepEqual(
    sentences([
      {
        list: "headTests",
        field: "text",
        found: 5_000,
        cap: 4_096,
        dropped: 1,
      },
      {
        list: "changedFiles",
        field: "path",
        found: 5_000,
        cap: 4_096,
        dropped: 1,
      },
    ]).filter((reason) => /^1 /.test(reason)),
    [
      "1 test at the head ref has a step, asserted outcome or assertion name longer than 4,096 characters (the longest has 5,000), so capture left it out and this record cannot show it.",
      "1 file this pull request changes has a path longer than 4,096 characters (the longest has 5,000), so the record leaves it out and may miss changes in it.",
    ],
  );
});

test("capture's own reasons lead the hard failures, so the caution shows why the record is incomplete before anything else", () => {
  // Twelve accepted behaviours whose tests are gone: more than the ten
  // reasons the caution shows.
  const lost: CaptureArtifact = {
    ...capture,
    testChanges: [],
    head: {
      ...capture.head,
      catalogue: Array.from({ length: 12 }, (_, index) => ({
        key: `lost-${index}`,
        feature: "Joining",
        given: "a session",
        when: "the user joins",
        then: ["the session is live"],
        testIds: [`e2e/gone.spec.ts::${index}`],
      })),
    },
    unreadSources: 10_001,
    overCaps: [{ list: "headTests", found: 20_001, cap: 20_000 }],
    refused: [{ ref: "base", file: "catalogue", reason: "not JSON" }],
  };

  const report = createBehaviourReport(lost, reviewDeterministically(lost));

  const capture3 = [
    READ_BOUND_FAILURE,
    "The head ref has 20,001 tests, more than the record's cap of 20,000, so the record keeps the first 20,000 and cannot show the rest.",
    "The committed .behaviorproof/catalogue.json at the base ref is not a valid catalogue (not JSON), so capture left it out and this record cannot check the accepted behaviours against it.",
  ];

  assert.deepEqual(report.hardFailureReasons.slice(0, 3), capture3);
  const markdown = renderReport(report);

  for (const sentence of [READ_BOUND_CAUTION, ...capture3.slice(1)])
    assert.ok(markdown.includes(`> - ${sentence}\n`), sentence);
});

// Files capture could not read whole (.agents/ARCHITECTURE.md, "What
// capture cannot read whole").
const READ_CAP = { found: 12_000_000, cap: 10_485_760 };

const UNREADABLE: [OverCap | Refusal, string][] = [
  [
    {
      list: "headTestFiles",
      field: "bytes",
      ...READ_CAP,
      dropped: 1,
      path: "e2e/huge.spec.ts",
    },
    "1 test file at the head ref is larger than capture's read of 10,485,760 bytes (e2e/huge.spec.ts has 12,000,000 bytes), so capture did not read it and this record cannot show its tests.",
  ],
  [
    {
      list: "headTestFiles",
      field: "bytes",
      ...READ_CAP,
      dropped: 2,
      path: "e2e/huge.spec.ts",
    },
    "2 test files at the head ref are larger than capture's read of 10,485,760 bytes (the largest, e2e/huge.spec.ts, has 12,000,000 bytes), so capture did not read them and this record cannot show their tests.",
  ],
  [
    {
      list: "headSpecFiles",
      field: "bytes",
      ...READ_CAP,
      dropped: 1,
      path: ".behaviorproof/specs/huge.md",
    },
    "1 spec file under .behaviorproof/specs/ is larger than capture's read of 10,485,760 bytes (.behaviorproof/specs/huge.md has 12,000,000 bytes), so capture did not read it and this record cannot compare it with the tests.",
  ],
  [
    {
      list: "headHelperModules",
      field: "bytes",
      ...READ_CAP,
      dropped: 1,
      path: "e2e/support/huge.ts",
    },
    "1 module that E2E tests at the head ref import is larger than capture's read of 10,485,760 bytes (e2e/support/huge.ts has 12,000,000 bytes), so capture did not follow it and may misread what those tests do.",
  ],
  [
    {
      list: "changedFiles",
      field: "bytes",
      ...READ_CAP,
      dropped: 1,
      path: "src/huge.ts",
    },
    "1 changed source file is larger than capture's read of 10,485,760 bytes (src/huge.ts has 12,000,000 bytes), so capture could not tell whether it is an E2E support file; this record may miss E2E changes.",
  ],
  [
    {
      ref: "head",
      file: "test",
      path: "e2e/a.spec.ts",
      reason: "bad object feature:e2e/a.spec.ts",
    },
    "Capture could not read the test file e2e/a.spec.ts at the head ref (bad object feature:e2e/a.spec.ts), so this record cannot show its tests.",
  ],
  [
    {
      ref: "head",
      file: "test",
      path: "e2e/a.spec.ts",
      reason: "bad object feature:e2e/a.spec.ts",
      files: 3,
    },
    "Capture could not read 3 test files at the head ref, the first e2e/a.spec.ts (bad object feature:e2e/a.spec.ts), so this record cannot show their tests.",
  ],
  [
    {
      ref: "head",
      file: "spec",
      path: ".behaviorproof/specs/a.md",
      reason: "bad object feature:.behaviorproof/specs/a.md",
    },
    "Capture could not read the spec file .behaviorproof/specs/a.md at the head ref (bad object feature:.behaviorproof/specs/a.md), so this record cannot compare it with the tests.",
  ],
  [
    {
      ref: "head",
      file: "module",
      path: "e2e/support/page.ts",
      reason: "bad object feature:e2e/support/page.ts",
    },
    "Capture could not read the module e2e/support/page.ts at the head ref (bad object feature:e2e/support/page.ts), so capture did not follow it and may misread what the tests that import it do.",
  ],
  [
    {
      ref: "head",
      file: "source",
      path: "src/page.ts",
      reason: "bad object feature:src/page.ts",
    },
    "Capture could not read the changed source file src/page.ts at the head ref (bad object feature:src/page.ts), so capture could not tell whether it is an E2E support file; this record may miss E2E changes.",
  ],
  [
    {
      ref: "head",
      file: "catalogue",
      path: ".behaviorproof/catalogue.json",
      reason: "it has 12,000,000 bytes, more than capture's read of 10,485,760",
    },
    "Capture could not read .behaviorproof/catalogue.json at the head ref (it has 12,000,000 bytes, more than capture's read of 10,485,760), so capture left it out and this record cannot check the accepted behaviours against it.",
  ],
  [
    {
      ref: "head",
      file: "config",
      path: ".behaviorproof/config.json",
      reason: "it has 12,000,000 bytes, more than capture's read of 10,485,760",
    },
    "Capture could not read .behaviorproof/config.json at the head ref (it has 12,000,000 bytes, more than capture's read of 10,485,760), so capture read that ref with the default config and may have read the wrong files.",
  ],
];

test("each file capture could not read whole is a hard failure with its own sentence, naming the file", () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  for (const [, sentence] of UNREADABLE)
    assert.ok(architecture.includes(`\`${sentence}\``), sentence);

  for (let start = 0; start < UNREADABLE.length; start += 9) {
    const batch = UNREADABLE.slice(start, start + 9);

    const shown: CaptureArtifact = {
      ...capture,
      testChanges: [],
      overCaps: batch.flatMap(([entry]) => ("list" in entry ? [entry] : [])),
      refused: batch.flatMap(([entry]) => ("file" in entry ? [entry] : [])),
    };

    if (!shown.overCaps?.length) delete shown.overCaps;

    if (!shown.refused?.length) delete shown.refused;
    const report = createBehaviourReport(shown, reviewDeterministically(shown));
    assert.equal(report.hardFailure, true);
    assert.deepEqual(
      report.hardFailureReasons.slice(0, batch.length),
      batch.map(([, sentence]) => sentence),
    );
    const markdown = renderReport(report);

    for (const [, sentence] of batch)
      assert.ok(
        markdown.includes(
          `> - ${shownSentence(sentence).replace(/[\\*_[\]<>|]/g, "\\$&")}\n`,
        ),
        sentence,
      );
  }
});

test("the base ref's and plural forms of the unreadable-file sentences", () => {
  assert.equal(
    overCapReason({
      list: "baseHelperModules",
      field: "bytes",
      ...READ_CAP,
      dropped: 2,
      path: "lib/a.ts",
    }),
    "2 modules that E2E tests at the base ref import are larger than capture's read of 10,485,760 bytes (the largest, lib/a.ts, has 12,000,000 bytes), so capture did not follow them and may misread what those tests do.",
  );
  assert.equal(
    overCapReason({
      list: "changedFiles",
      field: "bytes",
      ...READ_CAP,
      dropped: 3,
      path: "src/a.ts",
    }),
    "3 changed source files are larger than capture's read of 10,485,760 bytes (the largest, src/a.ts, has 12,000,000 bytes), so capture could not tell whether they are E2E support files; this record may miss E2E changes.",
  );
  assert.equal(
    overCapReason({
      list: "headSpecFiles",
      field: "bytes",
      ...READ_CAP,
      dropped: 2,
      path: ".behaviorproof/specs/a.md",
    }),
    "2 spec files under .behaviorproof/specs/ are larger than capture's read of 10,485,760 bytes (the largest, .behaviorproof/specs/a.md, has 12,000,000 bytes), so capture did not read them and this record cannot compare them with the tests.",
  );

  // SAFETY: Callers pass spec, module, source or test, all file refusals.
  const many = (file: Refusal["file"], ref: "base" | "head" = "base") =>
    refusalReason({
      ref,
      file,
      path: "x.ts",
      reason: "r",
      files: 2,
    } as Refusal);

  assert.equal(
    many("spec", "head"),
    "Capture could not read 2 spec files at the head ref, the first x.ts (r), so this record cannot compare them with the tests.",
  );
  assert.equal(
    many("module"),
    "Capture could not read 2 modules at the base ref, the first x.ts (r), so capture did not follow them and may misread what the tests that import them do.",
  );
  assert.equal(
    many("source"),
    "Capture could not read 2 changed source files at the base ref, the first x.ts (r), so capture could not tell whether they are E2E support files; this record may miss E2E changes.",
  );
  assert.equal(
    many("test"),
    "Capture could not read 2 test files at the base ref, the first x.ts (r), so this record cannot show their tests.",
  );
});

test("when two catalogue entries share a behaviour's tests equally, the one listed first gives it its identity", () => {
  const headTests = extractTestFacts(
    "e2e/sessions.spec.ts",
    "import { test, expect } from '@playwright/test';\ntest('joins a live session', async ({ page }) => { await page.goto('/sessions/live'); await page.getByRole('button', { name: 'Join' }).click(); await expect(page.getByText('Live')).toBeVisible(); });",
  );

  const entry = (key: string, given: string) => ({
    key,
    feature: "Joining a session",
    given,
    when: "the user joins it",
    then: ["the session is live"],
    testIds: [headTests[0]!.id],
  });

  const catalogue = [
    entry("first-listed", "a session is live"),
    entry("second-listed", "a session has started"),
  ];

  const sharedCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: headTests, catalogue },
    head: { ref: "HEAD", tests: headTests, catalogue },
    testChanges: [],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const assessment: AgentAssessment = {
    behaviours: [
      {
        key: "joining",
        feature: "Joining a session",
        given: "a session",
        when: "the user joins",
        then: ["it is live"],
        baseTestIds: [],
        testIds: [headTests[0]!.id],
        mapping: "complete",
        confidence: "high",
        change: "unchanged",
        declaredInPr: false,
        rationale: "The test joins and sees the session live.",
      },
    ],
    gaps: [],
    intentReviews: [],
  };

  const report = createBehaviourReport(sharedCapture, assessment);

  assert.deepEqual(
    report.behaviours.map((behaviour) => behaviour.key),
    ["first-listed", "second-listed"],
  );
  assert.equal(report.behaviours[0]?.given, "a session is live");
});

test("when an assessment reviews one changed test twice, the record shows its first review", () => {
  const assessment: AgentAssessment = {
    behaviours: [],
    gaps: [],
    intentReviews: [
      {
        path: "tests/session.spec.ts",
        testId: null,
        classification: "preserved",
        prMatches: false,
        rationale: "The observable result is unchanged.",
      },
      {
        path: "tests/session.spec.ts",
        testId: null,
        classification: "intentional-change",
        prMatches: false,
        rationale: "The test now proves a different outcome.",
      },
    ],
  };

  const report = createBehaviourReport(capture, assessment);

  assert.equal(report.changeRecords[0]?.intent, "preserved");
});

test("each missing proof gives one gap, keyed to a behaviour the report lists", () => {
  const headTests = extractTestFacts(
    "e2e/rota.spec.ts",
    `import { test } from '@playwright/test';
test('a swapped shift moves to the new owner', async ({ page }) => {
  await page.goto('/rota');
  await page.getByRole('button', { name: 'Swap shift' }).click();
});`,
  );

  const rotaCapture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [], catalogue: [] },
    head: { ref: "HEAD", tests: headTests, catalogue: [] },
    testChanges: [{ path: "e2e/rota.spec.ts", status: "added" }],
    prBody: `## Behaviour changes

- Given payroll is closed, when Payslips opens, then totals read final.`,
    diffs: [],
  };

  const assessment = reviewDeterministically(rotaCapture);
  const report = createBehaviourReport(rotaCapture, assessment);
  const keys = new Set(report.behaviours.map((behaviour) => behaviour.key));
  const keyed = report.gaps.filter((gap) => gap.behaviourKey !== undefined);

  assert.equal(assessment.gaps.length, 2);
  assert.deepEqual(
    keyed.map((gap) => gap.description),
    assessment.gaps.map((gap) => gap.description),
  );
  assert.deepEqual(
    keyed.filter((gap) => !keys.has(gap.behaviourKey!)),
    [],
  );
});

test("an accepted catalogue entry with no test IDs still fails when unread scopes are filtered", () => {
  const entry = {
    key: "reading",
    feature: "Reading",
    given: "text exists",
    when: "the user reads",
    then: ["text is read"],
    testIds: [],
  };

  const input: CaptureArtifact = {
    ...capture,
    base: { ref: "main", tests: [], catalogue: [entry] },
    head: { ref: "HEAD", tests: [], catalogue: [entry] },
    testChanges: [],
  };

  const report = createBehaviourReport(input, reviewDeterministically(input));
  assert.equal(report.hardFailure, true);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /no longer has complete E2E proof/,
  );
});

// Catalogue reasons (the CAUTION box): one line for a missing catalogue,
// one line per test only up to three, and always after the pull request's
// own findings.
const catalogueSuite = (titles: string[]) =>
  extractTestFacts(
    "e2e/catalogue.spec.ts",
    `import { test, expect } from "@playwright/test";
${titles
  .map(
    (title) => `test(${JSON.stringify(title)}, async ({ page }) => {
  await page.getByRole("button", { name: ${JSON.stringify(title)} }).click();
  await expect(page.getByRole("status")).toHaveText(${JSON.stringify(title)});
});`,
  )
  .join("\n")}`,
  );

const cautionOf = (report: ReturnType<typeof createBehaviourReport>) =>
  (/> \[!CAUTION\][\s\S]*?\n\n/.exec(`${renderReport(report)}\n\n`)?.[0] ?? "")
    .split("\n")
    .filter((line) => line.startsWith("> - "));

const emptyAssessment: AgentAssessment = {
  behaviours: [],
  intentReviews: [],
  gaps: [],
};

test("a missing catalogue is one reason after the pull request's own findings, never one line per test", () => {
  const tests = catalogueSuite([
    "a guest joins a session",
    "a host ends a session",
    "a guest leaves a session",
    "a host mutes a guest",
  ]);

  const report = createBehaviourReport(
    {
      schemaVersion: 1,
      base: { ref: "main", tests: [] },
      head: { ref: "HEAD", tests },
      testChanges: [{ path: "e2e/catalogue.spec.ts", status: "added" }],
      prBody: "## Behaviour changes\n\nNone",
      diffs: [],
    },
    emptyAssessment,
  );

  assert.equal(report.hardFailure, true);
  assert.deepEqual(report.hardFailureReasons, [
    "Changed E2E test e2e/catalogue.spec.ts has no explicit matching intent in the PR description.",
    "The behaviour catalogue is missing or empty: 4 tested behaviours have no entry. Commit .behaviorproof/catalogue.json generated by this report.",
  ]);
  // Each behaviour's ID stays in report.json, beside the reason.
  assert.deepEqual(
    report.uncatalogued?.map((entry) => [entry.title, entry.path]),
    tests.map((fact) => [fact.title, fact.path]),
  );
  assert.ok(report.uncatalogued?.every((entry) => /^BP-/.test(entry.id)));
  assert.equal(cautionOf(report).length, 2);
  assert.match(
    cautionOf(report)[1]!,
    /^> - The behaviour catalogue is missing or empty/,
  );
});

test("more than three tests with no catalogue entry share one reason that names the first three", () => {
  const tests = catalogueSuite([
    "a guest joins a session",
    "a host ends a session",
    "a guest leaves a session",
    "a host mutes a guest",
    "a host unmutes a guest",
    "a guest raises a hand",
    "a host lowers a hand",
  ]);

  const catalogue = [
    {
      key: "join",
      feature: "Joining",
      given: "a session is open",
      when: "a guest joins",
      then: ["the session is shown"],
      testIds: [tests[0]!.id],
    },
  ];

  const report = createBehaviourReport(
    {
      schemaVersion: 1,
      base: { ref: "main", tests, catalogue },
      head: { ref: "HEAD", tests, catalogue },
      testChanges: [],
      prBody: "## Behaviour changes\n\nNone",
      diffs: [],
    },
    emptyAssessment,
  );

  assert.equal(report.hardFailure, true);
  assert.deepEqual(report.hardFailureReasons, [
    '6 tested behaviours have no accepted catalogue entry ("a host ends a session", "a guest leaves a session", "a host mutes a guest" and 3 more); accept the regenerated catalogue to add them.',
  ]);
});

test("up to three tests with no catalogue entry keep a line each, and two with one title are told apart", () => {
  const tests = extractTestFacts(
    "e2e/catalogue.spec.ts",
    `import { test, expect } from "@playwright/test";
test("a guest joins a session", async ({ page }) => {
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("status")).toHaveText("Joined");
});
test.describe("signed in", () => {
  test("sign in never connects and says why", async ({ page }) => {
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText("Already signed in");
  });
});
test.describe("signed out", () => {
  test("sign in never connects and says why", async ({ page }) => {
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText("No network");
  });
});`,
  );

  const catalogue = [
    {
      key: "join",
      feature: "Joining",
      given: "a session is open",
      when: "a guest joins",
      then: ["the session is shown"],
      testIds: [tests[0]!.id],
    },
  ];

  const report = createBehaviourReport(
    {
      schemaVersion: 1,
      base: { ref: "main", tests: [] },
      head: { ref: "HEAD", tests, catalogue },
      testChanges: [],
      prBody: "## Behaviour changes\n\nNone",
      diffs: [],
    },
    emptyAssessment,
  );

  const ids = (suite: string) =>
    report.behaviours.find((behaviour) =>
      behaviour.testEvidence.some((fact) => fact.suite.includes(suite)),
    )!.id;

  assert.deepEqual(report.hardFailureReasons, [
    `Test "sign in never connects and says why" (e2e/catalogue.spec.ts, in "signed in") has no accepted catalogue entry; accept the regenerated catalogue to add ${ids("signed in")}.`,
    `Test "sign in never connects and says why" (e2e/catalogue.spec.ts, in "signed out") has no accepted catalogue entry; accept the regenerated catalogue to add ${ids("signed out")}.`,
  ]);
});

test("a catalogue the pull request removes, or one capture cannot read, is never called not there yet", () => {
  const tests = catalogueSuite(["a guest joins a session"]);

  const catalogue = [
    {
      key: "join",
      feature: "Joining",
      given: "a session is open",
      when: "a guest joins",
      then: ["the session is shown"],
      testIds: [tests[0]!.id],
    },
  ];

  const removed = createBehaviourReport(
    {
      schemaVersion: 1,
      base: { ref: "main", tests, catalogue },
      head: { ref: "HEAD", tests, catalogue: [] },
      testChanges: [],
      prBody: "## Behaviour changes\n\nNone",
      diffs: [],
    },
    emptyAssessment,
  );

  assert.equal(
    removed.hardFailureReasons.at(-1),
    "The accepted behaviour catalogue was removed or emptied by this pull request: 1 tested behaviour has no entry. Restore .behaviorproof/catalogue.json, or commit the one generated by this report.",
  );

  const unreadable = createBehaviourReport(
    {
      schemaVersion: 1,
      base: { ref: "main", tests: [] },
      head: { ref: "HEAD", tests, catalogue: [] },
      refused: [{ ref: "head", file: "catalogue", reason: "not JSON" }],
      testChanges: [],
      prBody: "## Behaviour changes\n\nNone",
      diffs: [],
    },
    emptyAssessment,
  );

  assert.equal(
    unreadable.hardFailureReasons.at(-1),
    "The accepted behaviour catalogue could not be read. Fix .behaviorproof/catalogue.json, or commit the one generated by this report.",
  );
});

const joinEntry = (id: string) => [
  {
    key: "join",
    feature: "Joining",
    given: "a session is open",
    when: "a guest joins",
    then: ["the session is shown"],
    testIds: [id],
  },
];

const playwright = (path: string, titles: string[]) =>
  extractTestFacts(
    path,
    `import { test, expect } from "@playwright/test";
${titles
  .map(
    (title, index) => `test(${JSON.stringify(title)}, async ({ page }) => {
  await page.getByRole("button", { name: "Action ${index}" }).click();
  await expect(page.getByRole("status")).toHaveText("Done ${index}");
});`,
  )
  .join("\n")}`,
  );

test("a folded line names a shown title's path when a test beyond the first three shares it", () => {
  const first = playwright("e2e/a.spec.ts", [
    "a guest joins a session",
    "a host ends a session",
    "the host mutes every guest",
    "a guest leaves a session",
  ]);

  const second = playwright("e2e/b.spec.ts", [
    "a guest raises a hand",
    "the host mutes every guest",
  ]);

  const tests = [...first, ...second];
  const catalogue = joinEntry(first[0]!.id);

  const report = createBehaviourReport(
    {
      schemaVersion: 1,
      base: { ref: "main", tests: [] },
      head: { ref: "HEAD", tests, catalogue },
      testChanges: [],
      prBody: "## Behaviour changes\n\nNone",
      diffs: [],
    },
    emptyAssessment,
  );

  assert.deepEqual(report.hardFailureReasons, [
    '5 tested behaviours have no accepted catalogue entry ("a host ends a session", "the host mutes every guest" (e2e/a.spec.ts), "a guest leaves a session" and 2 more); accept the regenerated catalogue to add them.',
  ]);
  assert.equal(report.uncatalogued?.length, 5);
});

test("two long titles that read the same once cut are told apart by line", () => {
  const stem = "a guest joins a session and sees ".concat(
    "every name ".repeat(12),
  );

  const tests = playwright("e2e/a.spec.ts", [
    "a host ends a session",
    `${stem}first`,
    `${stem}second`,
  ]);

  const report = createBehaviourReport(
    {
      schemaVersion: 1,
      base: { ref: "main", tests: [] },
      head: { ref: "HEAD", tests, catalogue: joinEntry(tests[0]!.id) },
      testChanges: [],
      prBody: "## Behaviour changes\n\nNone",
      diffs: [],
    },
    emptyAssessment,
  );

  const labels = report.hardFailureReasons.map(
    (reason) => /\(([^()]*)\) has no accepted/.exec(reason)?.[1],
  );

  assert.deepEqual(labels, [
    `e2e/a.spec.ts:${tests[1]!.line}`,
    `e2e/a.spec.ts:${tests[2]!.line}`,
  ]);
});

test("a declared behaviour with no E2E test quotes the PR's stated proof", () => {
  const artifact = {
    ...capture,
    testChanges: [],
    prBody:
      "## Behaviour changes\n\nGiven a guest, when they join, then access is refused. Proof: manual review of the sign-in screen.",
  };

  const report = createBehaviourReport(
    artifact,
    reviewDeterministically(artifact),
  );

  assert.ok(report);
  assert.match(
    JSON.stringify(report),
    /The PR says: “manual review of the sign-in screen”/,
  );

  assert.match(
    renderReport(report),
    /> The PR says: “manual review of the sign-in screen”/,
  );
});

test("a #412 declaration quotes proof containing and", () => {
  const artifact = {
    ...capture,
    testChanges: [],
    prBody:
      "## Behaviour changes\n\nGiven a provider, when they request access, then access is refused and the screen explains why. Proof: screenshots and `ProviderAccessTests`; manual review.",
  };

  const report = createBehaviourReport(
    artifact,
    reviewDeterministically(artifact),
  );

  assert.ok(report);

  const record = renderReport(report);
  assert.match(
    record,
    /> The PR says: “screenshots and `ProviderAccessTests`; manual review”/,
  );

  assert.equal((record.match(/> - Declared behaviour/g) ?? []).length, 1);
});

test("missing proof cautions hide plain and agent behaviour IDs before quotes", () => {
  for (const id of [" — BP-8881750F", " — BP-8881750F (agent: BP-8881750F)"]) {
    const artifact = {
      ...capture,
      testChanges: [],
      prBody:
        "## Behaviour changes\n\nGiven a provider, when they request access, then access is refused. Proof: manual review.",
    };

    const report = createBehaviourReport(
      artifact,
      reviewDeterministically(artifact),
    );

    assert.ok(report);
    const reason = `Declared behaviour “access is refused” has no E2E proof${id}. The PR says: “manual review”.`;
    report.hardFailureReasons = [reason];
    report.cautionDetails = {
      0: {
        kind: "unproven",
        noProof: true,
        quoteAt: reason.indexOf(" The PR says: "),
      },
    };
    const record = renderReport(report);

    const caution = record
      .split("\n")
      .find((line) => line.startsWith("> - Declared behaviour"));

    assert.ok(caution);
    assert.doesNotMatch(caution, /BP-/);
    assert.match(record, /> The PR says: “manual review”/);
  }
});

test.each([
  [[14], "ran a Then step at line 14 with no assertion behind it."],
  [
    [14, 15],
    "ran Then steps at lines 14 and 15 with no assertion behind them.",
  ],
  [
    [14, 15, 16, 17, 18, 19, 20],
    "ran Then steps at lines 14, 15, 16, 17 and 18, and 2 more with no assertion behind them.",
  ],
] as const)(
  "passed Then parts without assertions give one gap: %s",
  (lines, ending) => {
    const { report, text } = runCheckedCase(
      "@events",
      "passed",
      lines.map((line, index) => ({
        line,
        keyword: "Then",
        outcome: "passed",
        ...(index ? { asserted: 0 } : {}),
      })),
    );

    const description = `Test "pays by card" (features/payment.feature) ${ending}`;
    assert.deepEqual(report.gaps, [
      { severity: "medium", description, source: "results" },
    ]);
    assert.ok(text.slice(text.indexOf("<details>")).includes(ending));
    assert.match(text, /New behaviours proven by E2E/);
    assert.equal(report.hardFailure, runCheckedCase().report.hardFailure);
  },
);

test("only passed unasserted Then parts give the new gap", () => {
  const { report, text } = runCheckedCase("@events", "passed", [
    { line: 13, keyword: "Given", outcome: "passed" },
    { line: 14, keyword: "Then", outcome: "failed" },
    { line: 15, keyword: "Then", outcome: "did-not-run" },
    { line: 16, keyword: "Then", outcome: "unbuilt" },
    { line: 17, keyword: "Then", outcome: "passed", asserted: 1 },
    { line: 18, keyword: "Then", outcome: "passed", asserted: 2 },
  ]);

  assert.deepEqual(report.gaps, []);
  assert.ok(text.includes("ran · 3 fields asserted"));
});

// The simplest case (10 Dec 2026): a pull request changes app code and the
// test that checks it, and says so in its body. The record reads as plain
// Was and Now, and only an undeclared change is called out.
function checkoutChange(prBody: string): CaptureArtifact {
  const checkout = (message: string) =>
    extractTestFacts(
      "e2e/checkout.spec.ts",
      `import { test, expect } from '@playwright/test';\ntest('a guest pays and sees the payment confirmed', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Pay' }).click(); await expect(page.getByText('${message}')).toBeVisible(); });`,
    );

  const baseTests = checkout("Payment complete");
  const headTests = checkout("Payment received. We emailed your receipt.");

  const catalogue = [
    {
      key: "guest-payment",
      feature: "Checkout",
      given: "the guest is at checkout",
      when: "the guest pays",
      then: ["they see the payment confirmed"],
      testIds: [baseTests[0]!.id],
    },
  ];

  return {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests, catalogue },
    head: { ref: "HEAD", tests: headTests, catalogue },
    testChanges: [
      {
        path: "e2e/checkout.spec.ts",
        status: "modified",
        testId: headTests[0]!.id,
        title: headTests[0]!.title,
      },
    ],
    prBody,
    diffs: [],
  };
}

const DECLARED_PAYMENT =
  'Given the guest is at checkout, when the guest pays, then they see "Payment received. We emailed your receipt."';

test("a declared change to a test's check reads as the accepted Was and the declared Now, with no rule number", () => {
  const changed = checkoutChange(
    `## Behaviour changes\n\n- ${DECLARED_PAYMENT}`,
  );

  const report = createBehaviourReport(
    changed,
    reviewDeterministically(changed),
  );

  const record = report.changeRecords[0]!;

  assert.equal(record.declared, true);
  // The quoted text ends its own sentence, so no second full stop follows.
  assert.equal(record.now?.statement, DECLARED_PAYMENT);
  assert.equal(record.contract?.breaksContract, true);

  const markdown = renderReport(report, { enforcement: "advisory" });

  assert.ok(
    markdown.includes(
      "  - **Was:** Given the guest is at checkout, when the guest pays, then they see the payment confirmed.",
    ),
    markdown,
  );
  assert.ok(
    markdown.includes(
      '  - **Now:** Given the guest is at checkout, when the guest pays, then they see "Payment received. We emailed your receipt."',
    ),
    markdown,
  );
  assert.ok(
    markdown.includes(
      '  - − no longer proves: the "Payment complete" text is visible',
    ),
    markdown,
  );
  assert.ok(
    markdown.includes(
      '  - \\+ now proves: the "Payment received. We emailed your receipt." text is visible',
    ),
    markdown,
  );
  // The − and + lines say it; no sentence repeats them.
  assert.ok(!markdown.includes("proves something different"), markdown);
  assert.doesNotMatch(
    markdown,
    /P8|one title, one contract|under the same title|does not say so/,
  );
});

test("an undeclared change to a test's check says in plain words that the pull request does not say so", () => {
  const changed = checkoutChange(
    "## Behaviour changes\n\n- Given a shopper opens the help page, when they search, then results appear.",
  );

  const report = createBehaviourReport(
    changed,
    reviewDeterministically(changed),
  );

  const record = report.changeRecords[0]!;

  assert.equal(record.declared, false);
  assert.equal(record.contract?.breaksContract, true);
  assert.equal(record.now?.source, "head-test");

  const markdown = renderReport(report, { enforcement: "advisory" });

  assert.ok(
    markdown.includes(
      "  - The test proves something different under the same title, and the pull request does not say so.",
    ),
    markdown,
  );
  assert.doesNotMatch(markdown, /P8|one title, one contract/);
});

// Two tests in one spec. The PR declares only the PayPal one, so the gate
// gives the declaration to the PayPal test alone. The card test keeps the
// sentence built from it, and its change reads as undeclared.
function twoPayments(status: "modified" | "added"): CaptureArtifact {
  const spec = (card: string, paypal: string | undefined) =>
    extractTestFacts(
      "e2e/checkout.spec.ts",
      `import { test, expect } from '@playwright/test';\ntest('a guest pays by card and sees the payment confirmed', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Pay by card' }).click(); await expect(page.getByText('${card}')).toBeVisible(); });\n${paypal ? `test('a guest pays by paypal and sees the payment confirmed', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Pay by PayPal' }).click(); await expect(page.getByText('${paypal}')).toBeVisible(); });\n` : ""}`,
    );

  const baseTests = spec(
    "Payment complete",
    status === "modified" ? "PayPal payment complete" : undefined,
  );

  const headTests = spec("Payment received", "PayPal payment received");

  const catalogue = baseTests.map((fact, index) => ({
    key: index ? "paypal-payment" : "card-payment",
    feature: "Checkout",
    given: "the guest is at checkout",
    when: index ? "the guest pays by paypal" : "the guest pays by card",
    then: ["they see the payment confirmed"],
    testIds: [fact.id],
  }));

  return {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests, catalogue },
    head: { ref: "HEAD", tests: headTests, catalogue },
    testChanges: headTests.map((fact, index) => ({
      path: "e2e/checkout.spec.ts",
      status: index === 1 && status === "added" ? "added" : "modified",
      testId: fact.id,
      title: fact.title,
    })),
    prBody:
      '## Behaviour changes\n\n- Given the guest is at checkout, when the guest pays by paypal, then they see "PayPal payment received".',
    diffs: [],
  };
}

for (const status of ["modified", "added"] as const)
  test(`a declaration the gate gave to the PayPal test (${status}) never becomes the changed card test's Now`, () => {
    const changed = twoPayments(status);

    const report = createBehaviourReport(
      changed,
      reviewDeterministically(changed),
    );

    const card = report.changeRecords.find((record) =>
      record.title.includes("by card"),
    )!;

    assert.equal(card.now?.source, "head-test");
    assert.doesNotMatch(card.now!.statement, /paypal|PayPal/);

    const markdown = renderReport(report, { enforcement: "advisory" });
    const start = markdown.indexOf('- **"a guest pays by card');

    const entry = markdown.slice(start, markdown.indexOf("<details>", start));

    assert.doesNotMatch(entry, /paypal|PayPal/, entry);
    assert.match(
      entry,
      /^ {2}- \*\*Now:\*\* .+, then the "Payment received" text is visible\.$/m,
      entry,
    );

    // The PayPal test still shows the declared sentence.
    assert.match(
      markdown,
      /pays by paypal, (?:\*\*then\*\*|then) they see "PayPal payment received"\./,
      markdown,
    );
  });

// The badge agrees with the gate's own match: the gate gives the PayPal
// declaration to the PayPal test only, so the card test's change reads as
// undeclared. Gaps, failures and sign-off stay as the gate decided them.
for (const status of ["modified", "added"] as const)
  test(`a changed test the gate gave no declaration reads as undeclared (PayPal test ${status})`, () => {
    const changed = twoPayments(status);

    const report = createBehaviourReport(
      changed,
      reviewDeterministically(changed),
    );

    const card = report.changeRecords.find((record) =>
      record.title.includes("by card"),
    )!;

    const paypal = report.changeRecords.find((record) =>
      record.title.includes("by paypal"),
    )!;

    assert.equal(card.declared, false);
    assert.equal(paypal.declared, true);
    assert.equal(
      report.behaviours.find((behaviour) => behaviour.key === "card-payment")
        ?.declaredInPr,
      false,
    );
    // The gate reads the same rule as the badge, so it names the card
    // change as undeclared too. An undeclared change has no gap of its own.
    assert.deepEqual(report.gaps, []);
    assert.deepEqual(
      report.hardFailureReasons.filter((reason) => reason.includes("by card")),
      [
        'Changed E2E test "a guest pays by card and sees the payment confirmed" (e2e/checkout.spec.ts) has no explicit matching intent in the PR description.',
      ],
    );
    assert.equal(report.hardFailure, true);
    assert.equal(report.reviewRequired, true);

    const markdown = renderReport(report, { enforcement: "advisory" });
    const start = markdown.indexOf('- **"a guest pays by card');
    const entry = markdown.slice(start, markdown.indexOf("<details>", start));

    assert.ok(
      entry.startsWith(
        '- **"a guest pays by card and sees the payment confirmed"** · changed · **undeclared** · ',
      ),
      entry,
    );
    assert.ok(
      entry.includes(
        "\n  - The test proves something different under the same title, and the pull request does not say so.\n",
      ),
      entry,
    );
    assert.match(
      markdown,
      /- \*\*"a guest pays by paypal and sees the payment confirmed"\*\* · changed · declared · |"a guest pays by paypal and sees the payment confirmed" · declared<\/sub>/,
    );
  });

// Both tests change their message to the same "Payment received", as in
// the #696 review. One declaration can cover both changes.
function samePayment(declaration: string): CaptureArtifact {
  const spec = (message: string) =>
    extractTestFacts(
      "e2e/checkout.spec.ts",
      `import { test, expect } from '@playwright/test';\ntest('a guest pays by card and sees the payment confirmed', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Pay by card' }).click(); await expect(page.getByText('${message}')).toBeVisible(); });\ntest('a guest pays by paypal and sees the payment confirmed', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Pay by PayPal' }).click(); await expect(page.getByText('${message}')).toBeVisible(); });\n`,
    );

  const baseTests = spec("Payment complete");
  const headTests = spec("Payment received");

  const catalogue = baseTests.map((fact, index) => ({
    key: index ? "paypal-payment" : "card-payment",
    feature: "Checkout",
    given: "the guest is at checkout",
    when: index ? "the guest pays by paypal" : "the guest pays by card",
    then: ["they see the payment confirmed"],
    testIds: [fact.id],
  }));

  return {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests, catalogue },
    head: { ref: "HEAD", tests: headTests, catalogue },
    testChanges: headTests.map((fact) => ({
      path: "e2e/checkout.spec.ts",
      status: "modified",
      testId: fact.id,
      title: fact.title,
    })),
    prBody: `## Behaviour changes\n\n- ${declaration}`,
    diffs: [],
  };
}

const COVERS_BOTH = [
  [
    "names both tests",
    'Given the guest is at checkout, when the guest pays by card or by paypal, then they see "Payment received".',
  ],
  [
    "names neither test",
    'Given the guest is at checkout, when the guest pays, then they see "Payment received".',
  ],
] as const;

for (const [name, declaration] of COVERS_BOTH)
  test(`one declaration that ${name} reads as declared on both changed tests`, () => {
    const changed = samePayment(declaration);

    const report = createBehaviourReport(
      changed,
      reviewDeterministically(changed),
    );

    assert.deepEqual(
      report.changeRecords.map((record) => record.declared),
      [true, true],
    );
    assert.deepEqual(report.gaps, []);
    assert.equal(report.hardFailure, false, report.hardFailureReasons.join());

    const markdown = renderReport(report, { enforcement: "advisory" });

    for (const title of [
      "a guest pays by card and sees the payment confirmed",
      "a guest pays by paypal and sees the payment confirmed",
    ])
      assert.ok(
        markdown.includes(`- **"${title}"** · changed · declared · `),
        markdown,
      );
    assert.doesNotMatch(
      markdown,
      /undeclared|does not say so|not declared in the PR description/i,
      markdown,
    );
    assert.ok(
      report.hardFailureReasons.every(
        (reason) => !reason.includes("no explicit matching intent"),
      ),
    );
  });

// A declaration's words reach a test, but the assessment's own intent
// review says the PR does not declare its change: the record keeps it
// undeclared. The words alone never make a change declared.
test("a reviewer's intent review cannot change whether a change reads as declared: the badge follows the gate's one rule", () => {
  const changed = samePayment(COVERS_BOTH[1][1]);
  const deterministic = reviewDeterministically(changed);
  const paypal = changed.head.tests[1]!;

  const assessment: AgentAssessment = {
    ...deterministic,
    intentReviews: deterministic.intentReviews.map((review) =>
      review.testId === paypal.id
        ? {
            path: review.path,
            testId: review.testId,
            classification: "undeclared-change" as const,
            prMatches: false,
            rationale: "The reviewer read no declaration of this change.",
          }
        : review,
    ),
  };

  const report = createBehaviourReport(changed, assessment);

  // The gate reads only the deterministic review (ADR 0002), and the badge
  // reads the same rule, so a reviewer's "no" moves neither.
  assert.deepEqual(
    report.changeRecords.map((record) => record.declared),
    [true, true],
  );
  assert.equal(report.hardFailure, false, report.hardFailureReasons.join());
  assert.doesNotMatch(
    renderReport(report, { enforcement: "advisory" }),
    /undeclared|not declared in the PR description/,
  );
});

// Card and PayPal tests, each with accepted wording. Each test's message at
// base and head, and the PR body's one declaration. A test whose message
// moves is a modified test; the other is untouched.
const PAYPAL_SENTENCE =
  'Given the guest is at checkout, when the guest pays by paypal, then they see "PayPal payment received".';

function paymentPair(
  base: readonly [string, string],
  head: readonly [string, string],
  declaration = PAYPAL_SENTENCE,
): CaptureArtifact {
  const spec = ([card, paypal]: readonly [string, string]) =>
    extractTestFacts(
      "e2e/checkout.spec.ts",
      `import { test, expect } from '@playwright/test';\ntest('a guest pays by card and sees the payment confirmed', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Pay by card' }).click(); await expect(page.getByText('${card}')).toBeVisible(); });\ntest('a guest pays by paypal and sees the payment confirmed', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Pay by PayPal' }).click(); await expect(page.getByText('${paypal}')).toBeVisible(); });\n`,
    );

  const baseTests = spec(base);
  const headTests = spec(head);

  const catalogue = baseTests.map((fact, index) => ({
    key: index ? "paypal-payment" : "card-payment",
    feature: "Checkout",
    given: "the guest is at checkout",
    when: index ? "the guest pays by paypal" : "the guest pays by card",
    then: ["they see the payment confirmed"],
    testIds: [fact.id],
  }));

  return {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests, catalogue },
    head: { ref: "HEAD", tests: headTests, catalogue },
    testChanges: headTests.flatMap((fact, index) =>
      base[index] === head[index]
        ? []
        : [
            {
              path: "e2e/checkout.spec.ts",
              status: "modified" as const,
              testId: fact.id,
              title: fact.title,
            },
          ],
    ),
    prBody: `## Behaviour changes\n\n- ${declaration}`,
    diffs: [],
  };
}

const CARD = "a guest pays by card and sees the payment confirmed";
const PAYPAL = "a guest pays by paypal and sees the payment confirmed";

const CARD_NOT_DECLARED = `> - **1 changed test not declared in the PR description:** "${CARD}".`;

const CARD_REASON = `Changed E2E test "${CARD}" (e2e/checkout.spec.ts) has no explicit matching intent in the PR description.`;

// The gate and the badge read one rule: a change the PR body does not
// declare reads undeclared, is named in the caution, fails blocking mode
// and needs sign-off in advisory mode. An undeclared change has no gap of
// its own, as on main. The PayPal sentence stays declared and proven.
const UNDECLARED_CARD = [
  [
    "both tests change and the PR declares only the PayPal change",
    paymentPair(
      ["Payment complete", "Payment complete"],
      ["Payment received", "PayPal payment received"],
    ),
  ],
] as const;

for (const [name, changed] of UNDECLARED_CARD)
  test(`the gate and the badge both call the card change undeclared when ${name}`, () => {
    const report = createBehaviourReport(
      changed,
      reviewDeterministically(changed),
    );

    const card = report.changeRecords.find(({ title }) => title === CARD)!;
    const paypal = report.changeRecords.find(({ title }) => title === PAYPAL);

    assert.equal(card.declared, false);
    assert.deepEqual(
      report.hardFailureReasons.filter((reason) =>
        reason.startsWith("Changed E2E test"),
      ),
      [CARD_REASON],
    );
    assert.equal(report.hardFailure, true);
    assert.equal(report.reviewRequired, true);
    assert.deepEqual(report.gaps, []);
    assert.deepEqual(report.declarationProof, { declared: 1, proven: 1 });

    // The PayPal sentence is untouched by all of it.
    if (paypal) {
      assert.equal(paypal.declared, true);
      assert.equal(paypal.now?.statement, PAYPAL_SENTENCE);
    }

    const advisory = renderReport(report, { enforcement: "advisory" });
    const blocking = renderReport(report, { enforcement: "blocking" });

    for (const markdown of [advisory, blocking]) {
      assert.ok(markdown.includes(`\n${CARD_NOT_DECLARED}\n`), markdown);
      assert.ok(
        markdown.includes(`- **"${CARD}"** · changed · **undeclared** · `),
      );
      assert.doesNotMatch(markdown, new RegExp(`"${PAYPAL}"\\.`));
    }

    assert.match(advisory, /^\*\*.*\*\* · advisory$/m);
    assert.match(
      blocking,
      /^\*\*.*\*\* · blocking: cannot be approved until repaired$/m,
    );
  });

// Safety first: a change the description plainly declares never reads
// undeclared. Here an untouched test's title fits the sentence better, but
// the changed test says "welcome back", which the other test does not, so
// the sentence still reaches it. Only every word and more outmatches.
test("a plainly declared change stays declared beside an untouched test whose title fits the sentence better", () => {
  const source = (greeting: string) =>
    extractTestFacts(
      "e2e/dashboard.spec.ts",
      `import { test, expect } from '@playwright/test';\ntest('renders the dashboard', async ({ page }) => { await page.goto('/dashboard'); await expect(page.getByText('${greeting}')).toBeVisible(); });\ntest('a signed-in user opens the dashboard', async ({ page }) => { await page.goto('/dashboard'); await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible(); });\n`,
    );

  const baseTests = source("Hello");
  const headTests = source("Welcome back");

  const changed: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests },
    head: { ref: "HEAD", tests: headTests },
    testChanges: [
      {
        path: "e2e/dashboard.spec.ts",
        status: "modified",
        testId: headTests[0]!.id,
        title: headTests[0]!.title,
      },
    ],
    prBody:
      '## Behaviour changes\n\n- Given a signed-in user, when they open the dashboard, then they see "Welcome back".',
    diffs: [],
  };

  const report = createBehaviourReport(
    changed,
    reviewDeterministically(changed),
  );

  assert.equal(report.changeRecords[0]?.declared, true);
  assert.ok(
    report.hardFailureReasons.every(
      (reason) => !reason.includes("no explicit matching intent"),
    ),
    report.hardFailureReasons.join("\n"),
  );
});

// Two new tests share one sentence: both are declared, as on main. A gate
// that read only its one-to-one assignment would call one undeclared.
test("two added tests that one sentence covers both read declared, and the gate agrees", () => {
  const tests = extractTestFacts(
    "e2e/checkout.spec.ts",
    `import { test, expect } from '@playwright/test';\ntest('a guest pays by card and sees the payment confirmed', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Pay by card' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });\ntest('a guest pays by paypal and sees the payment confirmed', async ({ page }) => { await page.goto('/'); await page.getByRole('button', { name: 'Pay by PayPal' }).click(); await expect(page.getByText('Payment complete')).toBeVisible(); });\n`,
  );

  const added: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests },
    testChanges: tests.map((fact) => ({
      path: fact.path,
      status: "added",
      testId: fact.id,
      title: fact.title,
    })),
    prBody:
      '## Behaviour changes\n\n- Given the guest is at checkout, when the guest pays, then they see "Payment complete".',
    diffs: [],
  };

  const report = createBehaviourReport(added, reviewDeterministically(added));

  assert.deepEqual(
    report.changeRecords.map((record) => record.declared),
    [true, true],
  );
  assert.ok(
    report.hardFailureReasons.every(
      (reason) => !reason.includes("no explicit matching intent"),
    ),
    report.hardFailureReasons.join("\n"),
  );
  assert.doesNotMatch(
    renderReport(report, { enforcement: "advisory" }),
    /undeclared|not declared in the PR description/,
  );
});

// Each file's spec source at base and head. A test whose source moves is a
// modified test, one only in the head is added, and the rest are untouched.
// Every base test has accepted wording of its own.
type SpecFile = { path: string; base: string; head: string };

const PLAYWRIGHT = "import { test, expect } from '@playwright/test';\n";

const payTest = (title: string, button: string, message: string, url = "/") =>
  `test('${title}', async ({ page }) => { await page.goto('${url}'); await page.getByRole('button', { name: '${button}' }).click(); await expect(page.getByText('${message}')).toBeVisible(); });\n`;

function specCase(files: SpecFile[], declaration: string): CaptureArtifact {
  const read = (side: "base" | "head") =>
    files.flatMap((file) =>
      extractTestFacts(file.path, PLAYWRIGHT + file[side]),
    );

  const baseTests = read("base");
  const headTests = read("head");

  const catalogue = baseTests.map((fact, index) => ({
    key: `payment-${index}`,
    feature: "Checkout",
    given: "the guest is at checkout",
    when: "the guest pays",
    then: [`confirmation ${index} is shown`],
    testIds: [fact.id],
  }));

  return {
    schemaVersion: 1,
    base: { ref: "main", tests: baseTests, catalogue },
    head: { ref: "HEAD", tests: headTests, catalogue },
    testChanges: headTests.flatMap((fact) => {
      const before = baseTests.find(({ id }) => id === fact.id);

      return before?.sourceHash === fact.sourceHash
        ? []
        : [
            {
              path: fact.path,
              status: before ? ("modified" as const) : ("added" as const),
              testId: fact.id,
              title: fact.title,
            },
          ];
    }),
    prBody: `## Behaviour changes\n\n- ${declaration}`,
    diffs: [],
  };
}

const CARD_SENTENCE =
  'Given the guest is at checkout, when the guest pays by card, then they see "Payment received".';

const desktop = (message: string) =>
  payTest(CARD, "Pay by card", message) +
  payTest(PAYPAL, "Pay by PayPal", "Payment complete");

// The #700 review's false alarms. The card sentence declares each change
// word for word. A word only the sentence's Given has ("checkout") never
// makes one test outmatch another, and an untouched test never competes.
const PLAINLY_DECLARED = [
  [
    "an untouched saved-card test also says the sentence and has checkout in its title (review case A)",
    [
      {
        path: "e2e/checkout.spec.ts",
        base:
          desktop("Payment complete") +
          payTest(
            "a returning guest at checkout pays by saved card and sees the payment received",
            "Pay by saved card",
            "Payment received",
          ),
        head:
          desktop("Payment received") +
          payTest(
            "a returning guest at checkout pays by saved card and sees the payment received",
            "Pay by saved card",
            "Payment received",
          ),
      },
    ],
  ],
  [
    "its changed mobile twin has checkout in its title (review case D)",
    [
      {
        path: "e2e/checkout.spec.ts",
        base: desktop("Payment complete"),
        head: desktop("Payment received"),
      },
      {
        path: "e2e/mobile.spec.ts",
        base: payTest(
          "on mobile, a guest at checkout pays by card and sees the payment confirmed",
          "Pay by card",
          "Payment complete",
        ),
        head: payTest(
          "on mobile, a guest at checkout pays by card and sees the payment confirmed",
          "Pay by card",
          "Payment received",
        ),
      },
    ],
  ],
  [
    "its changed mobile twin opens /checkout (review case D2)",
    [
      {
        path: "e2e/checkout.spec.ts",
        base: desktop("Payment complete"),
        head: desktop("Payment received"),
      },
      {
        path: "e2e/mobile/checkout.spec.ts",
        base: payTest(CARD, "Pay by card", "Payment complete", "/checkout"),
        head: payTest(CARD, "Pay by card", "Payment received", "/checkout"),
      },
    ],
  ],
] as const;

for (const [name, files] of PLAINLY_DECLARED)
  test(`a card change the card sentence declares reads declared and passes when ${name}`, () => {
    const changed = specCase([...files], CARD_SENTENCE);

    const report = createBehaviourReport(
      changed,
      reviewDeterministically(changed),
    );

    assert.ok(report.changeRecords.length > 0);
    assert.ok(
      report.changeRecords.every(({ declared }) => declared),
      report.changeRecords.map((r) => `${r.title}: ${r.declared}`).join("\n"),
    );
    assert.equal(report.hardFailure, false, report.hardFailureReasons.join());

    const advisory = renderReport(report, { enforcement: "advisory" });
    const blocking = renderReport(report, { enforcement: "blocking" });

    for (const markdown of [advisory, blocking])
      assert.doesNotMatch(
        markdown,
        /undeclared|not declared in the PR description/,
        markdown,
      );
    assert.match(blocking, /^\*\*.*\*\* · blocking: waiting for approval$/m);
  });

// A known limit, kept on purpose: an untouched test never outmatches a
// changed one. Word sets cannot tell "paypal against card" from "checkout
// against nothing", and a false "declared" is the safer mistake.
test("only the card test changes and an untouched PayPal test already says the PayPal sentence: the card change reads declared", () => {
  const changed = paymentPair(
    ["Payment complete", "PayPal payment received"],
    ["Payment received", "PayPal payment received"],
  );

  const report = createBehaviourReport(
    changed,
    reviewDeterministically(changed),
  );

  assert.deepEqual(
    report.changeRecords.map(({ title, declared }) => [title, declared]),
    [[CARD, true]],
  );
  assert.equal(report.hardFailure, false, report.hardFailureReasons.join());
});

// The gate proves the PayPal sentence with the card test when the PayPal
// test is skipped, so the card change is the declared one even though the
// PayPal test's words outmatch it.
test("the test the gate gives a sentence to reads declared, even when another changed test's words outmatch it", () => {
  const changed = specCase(
    [
      {
        path: "e2e/checkout.spec.ts",
        base:
          payTest(CARD, "Pay by card", "Payment complete") +
          payTest(PAYPAL, "Pay by PayPal", "Payment complete"),
        head:
          payTest(CARD, "Pay by card", "Payment received") +
          payTest(PAYPAL, "Pay by PayPal", "PayPal payment received").replace(
            "test(",
            "test.skip(",
          ),
      },
    ],
    PAYPAL_SENTENCE,
  );

  const report = createBehaviourReport(
    changed,
    reviewDeterministically(changed),
  );

  const card = report.changeRecords.find(({ title }) => title === CARD)!;

  assert.equal(card.declared, true);
  assert.equal(card.now?.statement, PAYPAL_SENTENCE);
  assert.ok(
    report.hardFailureReasons.every((reason) => !reason.includes(`"${CARD}"`)),
    report.hardFailureReasons.join("\n"),
  );
});

// A catalogue entry that links tests to the sentence's exact wording always
// declares them, whatever the words of other tests.
test("a test the catalogue links to the declared wording reads declared, even when another changed test's words outmatch it", () => {
  const changed = paymentPair(
    ["Payment complete", "Payment complete"],
    ["Payment received", "PayPal payment received"],
  );

  const linked = {
    key: "paypal-received",
    feature: "Checkout",
    given: "the guest is at checkout",
    when: "the guest pays by paypal",
    then: ['they see "PayPal payment received"'],
    testIds: changed.head.tests.map(({ id }) => id),
  };

  const withLink: CaptureArtifact = {
    ...changed,
    head: {
      ...changed.head,
      catalogue: [...(changed.head.catalogue ?? []), linked],
    },
  };

  const report = createBehaviourReport(
    withLink,
    reviewDeterministically(withLink),
  );

  assert.deepEqual(
    report.changeRecords.map(({ title, declared }) => [title, declared]),
    [
      [CARD, true],
      [PAYPAL, true],
    ],
  );
  assert.ok(
    report.hardFailureReasons.every(
      (reason) => !reason.includes("no explicit matching intent"),
    ),
    report.hardFailureReasons.join("\n"),
  );
});
