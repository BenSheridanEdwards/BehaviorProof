import assert from "node:assert/strict";
import { test } from "vitest";

import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type {
  CaptureArtifact,
  CatalogueEntry,
  ContractDelta,
} from "../src/types.js";

// The quiet labels and the narrow gate fix, driven through the two
// public seams: policy over a capture artifact, and the rendered record.
// Expected strings are copied from `.agents/ARCHITECTURE.md` ("The record's
// shape", item 4) and from the frozen strings in CONVENTIONS.md.

const PATH = "e2e/session.spec.ts";
const TITLE = "joins a session";

const JOIN = `
  await page.goto('/sessions');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Joined')).toBeVisible();
  await expect(page.getByText('Recording')).toBeVisible();
`;

// One head version per contract verdict, each a single edit to JOIN.
const HEAD: Record<
  Exclude<ContractDelta["verdict"], "code-changed">,
  { title: string; body: string }
> = {
  retitled: { title: "joins an available session", body: JOIN },
  kept: {
    title: TITLE,
    body: `  await page.waitForLoadState('networkidle');\n${JOIN}`,
  },
  "journey-changed": {
    title: TITLE,
    body: JOIN.replace(
      "await page.goto('/sessions');",
      "await page.goto('/sessions');\n  await page.getByLabel('Name').fill('Ada');",
    ),
  },
  widened: {
    title: TITLE,
    body: `${JOIN}  await expect(page.getByText('Live')).toBeVisible();\n`,
  },
  narrowed: {
    title: TITLE,
    body: JOIN.replace(
      "  await expect(page.getByText('Recording')).toBeVisible();\n",
      "",
    ),
  },
  changed: {
    title: TITLE,
    body: JOIN.replace("'Recording'", "'Muted'"),
  },
};

const DECLARATION =
  "## Behaviour changes\n\n- Given a session is open, when the user joins it, then the session is joined.";

const UNDECLARED = "## Behaviour changes\n\nNone";

function fact(title: string, body: string, path = PATH) {
  return extractTestFacts(
    path,
    `import { test, expect } from '@playwright/test';\ntest('${title}', async ({ page }) => {\n${body}\n});\n`,
  )[0]!;
}

function scenario(
  verdict: Exclude<ContractDelta["verdict"], "code-changed">,
  options: {
    declared?: boolean;
    staleCatalogueId?: boolean;
    path?: string;
  } = {},
): CaptureArtifact {
  const path = options.path ?? PATH;
  const base = fact(TITLE, JOIN, path);
  const head = fact(HEAD[verdict].title, HEAD[verdict].body, path);

  const entry = (testId: string): CatalogueEntry => ({
    key: `join-session-${path}`,
    feature: "Joining a session",
    given: "a session is open",
    when: "the user joins it",
    then: ["the session is joined"],
    testIds: [testId],
  });

  return {
    schemaVersion: 1,
    base: { ref: "main", tests: [base], catalogue: [entry(base.id)] },
    head: {
      ref: "HEAD",
      tests: [head],
      catalogue: [entry(options.staleCatalogueId ? base.id : head.id)],
    },
    testChanges: [
      {
        path,
        status: "modified",
        testId: head.id,
        ...(head.id !== base.id ? { previousTestId: base.id } : {}),
        title: head.title,
        previousTitle: base.title,
      },
    ],
    prBody: options.declared ? DECLARATION : UNDECLARED,
    diffs: [],
  };
}

function run(capture: CaptureArtifact) {
  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  return {
    report,
    advisory: renderReport(report, { enforcement: "advisory" }),
    blocking: renderReport(report, { enforcement: "blocking" }),
  };
}

const NO_INTENT = (title: string) =>
  `Changed E2E test "${title}" (${PATH}) has no explicit matching intent in the PR description.`;

const APPROVE = "\n- [ ] **Approve catalogue changes**\n";
const HARD_FAILURE_MARKER = "<!-- behaviorproof-hard-failure -->";

test("a change with no readable outcome on either side is loud, not tidied", () => {
  const path = "tests/notes-sync.test.ts";
  const title = "a failed sync keeps the draft and never reports it saved";

  const notesSync = (assertion: string) => `
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
test('${title}', async () => {
  const page = await (await chromium.launch()).newPage();
  await page.goto('/notes');
  await page.getByRole('button', { name: 'Sync' }).click();
  let saved = await page.getByText(/Saved/).count();
${assertion}
  assert.deepEqual(errors, []);
});`;

  const base = extractTestFacts(
    path,
    notesSync(
      "  assert.equal(saved, 0, 'a failed sync is never reported as saved');",
    ),
  )[0]!;

  const head = extractTestFacts(path, notesSync("  // assertion removed"))[0]!;

  // Keep the accepted behaviour proven independently, so only the changed
  // test's missing declaration can cause a hard failure.
  const companion = fact(
    "a failed sync keeps the draft open",
    `  await page.goto('/notes');
  await page.getByRole('button', { name: 'Sync' }).click();
  await expect(page.getByText('Draft')).toBeVisible();
  await expect(page.getByText('Saved')).toHaveCount(0);`,
    "tests/notes-sync-proof.spec.ts",
  );

  const entry: CatalogueEntry = {
    key: "failed-notes-sync",
    feature: "Syncing notes",
    given: "a draft is open",
    when: "the user syncs it and the sync fails",
    then: ["the draft stays open and is never reported as saved"],
    testIds: [base.id, companion.id],
  };

  const catalogue = [
    entry,
    { ...entry, key: "failed-sync-draft-open", testIds: [companion.id] },
  ];

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [base, companion], catalogue },
    head: { ref: "HEAD", tests: [head, companion], catalogue },
    testChanges: [{ path, status: "modified", testId: head.id, title }],
    prBody: UNDECLARED,
    diffs: [],
  };

  const { report, advisory, blocking } = run(capture);

  assert.equal(report.changeRecords[0]?.contract?.verdict, "changed");
  assert.equal(report.hardFailure, true);
  assert.deepEqual(report.hardFailureReasons, [
    `Changed E2E test "${title}" (${path}) has no explicit matching intent in the PR description.`,
  ]);

  for (const markdown of [advisory, blocking]) {
    assert.match(
      markdown,
      /\*\*"a failed sync keeps the draft and never reports it saved"\*\* · changed · \*\*undeclared\*\* · <sub>/,
    );
    assert.ok(
      markdown.includes(
        "Neither version asserts an outcome capture can read, so the outcome cannot be compared.",
      ),
    );
    assert.doesNotMatch(
      markdown,
      /tidied|Breaks P8|preservation is not proven/,
    );
  }

  assert.match(
    advisory,
    /^- \*\*Change counts:\*\* \*\*1 behaviour changed \(1 undeclared\) · 1 needs a look\*\*$/m,
  );
  assert.ok(!blocking.includes(APPROVE));

  const declared = run({
    ...capture,
    prBody:
      "## Behaviour changes\n\n- Given a draft is open, when the user syncs it and the sync fails, then the draft stays open and is never reported as saved.",
  });

  assert.equal(declared.report.changeRecords[0]?.declared, true);
  assert.equal(declared.report.hardFailure, false);
  assert.deepEqual(declared.report.hardFailureReasons, []);
  assert.equal(declared.report.reviewRequired, true);
  assert.ok(declared.blocking.includes(APPROVE));
});

const QUIET = [
  { verdict: "retitled", label: "renamed" },
  { verdict: "kept", label: "tidied" },
] as const;

for (const { verdict, label } of QUIET) {
  const title = HEAD[verdict].title;

  test(`an undeclared ${verdict} change reads ${label}, is not a hard failure, and still needs sign-off`, () => {
    const { report, advisory, blocking } = run(scenario(verdict));

    assert.equal(report.changeRecords[0]?.contract?.verdict, verdict);
    assert.equal(report.hardFailure, false, report.hardFailureReasons.join());
    assert.deepEqual(report.hardFailureReasons, []);
    assert.equal(report.reviewRequired, true);

    for (const markdown of [advisory, blocking]) {
      assert.ok(
        markdown.includes(
          `- **"${title}"** · ${label} · <sub>\`${PATH}:2\`</sub>`,
        ),
        markdown,
      );
      assert.doesNotMatch(markdown, /\*\*undeclared\*\*/);
      assert.doesNotMatch(markdown, /\(\d+ undeclared\)/);
      assert.doesNotMatch(markdown, /_Undeclared: /);
      assert.doesNotMatch(markdown, /\[!CAUTION\]/);
      assert.doesNotMatch(markdown, / · (retitled|kept) · /);
      assert.ok(!markdown.includes(HARD_FAILURE_MARKER));
    }

    assert.match(advisory, /^## 🧭 BehaviorProof$/m);
    assert.ok(!advisory.includes(APPROVE));
    assert.match(
      blocking,
      /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: waiting for approval$/m,
    );
    assert.ok(blocking.includes(APPROVE));
  });

  test(`a declared ${verdict} change is unaffected apart from the ${label} label`, () => {
    const { report, advisory, blocking } = run(
      scenario(verdict, { declared: true }),
    );

    assert.equal(report.changeRecords[0]?.contract?.verdict, verdict);
    assert.equal(report.changeRecords[0]?.declared, true);
    assert.equal(report.hardFailure, false, report.hardFailureReasons.join());
    assert.equal(report.reviewRequired, true);

    for (const markdown of [advisory, blocking])
      assert.ok(
        markdown.includes(
          `- **"${title}"** · ${label} · declared · <sub>\`${PATH}:2\`</sub>`,
        ),
        markdown,
      );
    assert.match(
      blocking,
      /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: waiting for approval$/m,
    );
    assert.ok(blocking.includes(APPROVE));
  });
}

const MEANING = [
  { verdict: "journey-changed", label: "journey changed" },
  { verdict: "widened", label: "widened" },
  { verdict: "narrowed", label: "narrowed" },
  { verdict: "changed", label: "changed" },
] as const;

for (const { verdict, label } of MEANING) {
  test(`an undeclared ${verdict} change still hard-fails and is badged undeclared`, () => {
    const { report, advisory, blocking } = run(scenario(verdict));

    assert.equal(report.changeRecords[0]?.contract?.verdict, verdict);
    assert.equal(report.hardFailure, true);
    assert.deepEqual(report.hardFailureReasons, [NO_INTENT(TITLE)]);
    assert.equal(report.reviewRequired, true);

    for (const markdown of [advisory, blocking]) {
      assert.ok(
        markdown.includes(
          `- **"${TITLE}"** · ${label} · **undeclared** · <sub>\`${PATH}:2\`</sub>`,
        ),
        markdown,
      );
      assert.match(
        markdown,
        /^- \*\*Change counts:\*\* \*\*1 behaviour changed \(1 undeclared\) · 1 needs a look\*\*$/m,
      );
      assert.match(
        markdown,
        /> - \*\*1 changed test not declared in the PR description, which says no behaviour changes:\*\* "joins a session"\./,
      );
      assert.ok(markdown.includes(HARD_FAILURE_MARKER));
    }

    assert.match(advisory, /^## 🧭 BehaviorProof$/m);
    assert.match(
      blocking,
      /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: cannot be approved until repaired$/m,
    );
    assert.ok(!blocking.includes(APPROVE));
  });
}

test("a quiet change is left out of the undeclared count and the caution block beside a loud one", () => {
  const otherPath = "e2e/other.spec.ts";
  const quiet = scenario("kept");
  const loud = scenario("narrowed", { path: otherPath });

  const capture: CaptureArtifact = {
    ...quiet,
    base: {
      ...quiet.base,
      tests: [...quiet.base.tests, ...loud.base.tests],
      catalogue: [...quiet.base.catalogue!, ...loud.base.catalogue!],
    },
    head: {
      ...quiet.head,
      tests: [...quiet.head.tests, ...loud.head.tests],
      catalogue: [...quiet.head.catalogue!, ...loud.head.catalogue!],
    },
    testChanges: [...quiet.testChanges, ...loud.testChanges],
  };

  const { report, advisory } = run(capture);

  assert.deepEqual(report.hardFailureReasons, [
    `Changed E2E test "${TITLE}" (${otherPath}) has no explicit matching intent in the PR description.`,
  ]);
  assert.match(
    advisory,
    /^- \*\*Change counts:\*\* \*\*1 behaviour changed \(1 undeclared\) · 1 needs a look · 1 tidied\*\*$/m,
  );
  assert.match(
    advisory,
    /> - \*\*1 changed test not declared in the PR description, which says no behaviour changes:\*\* "joins a session"\./,
  );
  assert.equal(advisory.match(/\*\*undeclared\*\*/g)?.length, 1);
});

test("a quiet retitle whose catalogue entry still names the old test ID keeps its sign-off gap", () => {
  const { report, blocking } = run(
    scenario("retitled", { staleCatalogueId: true }),
  );

  assert.equal(report.hardFailure, false, report.hardFailureReasons.join());
  assert.equal(report.reviewRequired, true);
  const gap = report.gaps.find((item) => /retitled to/.test(item.description));
  assert.ok(gap);
  assert.match(gap.description, /accept the regenerated catalogue/);
  assert.match(
    blocking,
    /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: waiting for approval$/m,
  );
  assert.ok(blocking.includes(APPROVE));
});

test("a quiet change does not hide any other hard failure", () => {
  const capture = scenario("kept");
  // The accepted behaviour's only proof stops existing at head: a hard
  // failure the quiet label must never relax.
  capture.head.catalogue = [
    { ...capture.head.catalogue![0]!, testIds: [`${PATH}:missing`] },
  ];

  const { report, blocking } = run(capture);

  assert.equal(report.hardFailure, true);
  assert.match(
    report.hardFailureReasons.join("\n"),
    /references E2E test ID\(s\) that no longer exist/,
  );
  assert.doesNotMatch(
    report.hardFailureReasons.join("\n"),
    /no explicit matching intent/,
  );
  assert.match(
    blocking,
    /^## 🧭 BehaviorProof\n\n\*\*.*\*\* · blocking: cannot be approved until repaired$/m,
  );
  assert.ok(!blocking.includes(APPROVE));
});

test("an undeclared change in a PR that says no behaviour changes is named as a disagreement, not an unread line", () => {
  const capture: CaptureArtifact = {
    ...scenario("narrowed"),
    prBody: "## Behaviour changes\n\n- Behaviour change: none in SampleApp.",
  };

  const { report, advisory, blocking } = run(capture);

  assert.equal(report.hardFailure, true);
  assert.deepEqual(report.hardFailureReasons, [NO_INTENT(TITLE)]);
  assert.equal(
    report.gaps.some((gap) => gap.description.includes("Behaviour changes")),
    false,
  );

  for (const markdown of [advisory, blocking]) {
    assert.match(
      markdown,
      /> - \*\*1 changed test not declared in the PR description, which says no behaviour changes:\*\* "joins a session"\./,
    );
    assert.ok(!markdown.includes("none in SampleApp"), markdown);
  }
});

test("an undeclared change in a PR that declares nothing keeps the plain caution line", () => {
  const { advisory } = run({
    ...scenario("narrowed"),
    prBody: "## Behaviour changes\n\n- Behaviour change:",
  });

  assert.match(
    advisory,
    /> - \*\*1 changed test not declared in the PR description:\*\* "joins a session"\./,
  );
});

test("an undeclared support file in a PR that says no behaviour changes keeps the plain support line", () => {
  const path = "e2e/helpers/session-page.ts";

  const capture: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [] },
    head: { ref: "HEAD", tests: [] },
    testChanges: [
      {
        path,
        status: "modified",
        testId: `file:${path}`,
        title: `Shared Playwright support code in ${path}`,
      },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const { report, advisory } = run(capture);

  assert.equal(report.hardFailure, true);
  assert.equal(report.noBehaviourChangeDeclared, undefined);
  assert.match(
    advisory,
    /> - \*\*1 test helper not declared in the PR description:\*\* `e2e\/helpers\/session-page\.ts`\./,
  );
  assert.doesNotMatch(advisory, /which says no behaviour changes/);
});
