import { readFeature } from "../src/gherkin.js";
import { reportDigest } from "../src/cli-output.js";

import { paginateReport } from "../src/github-report.js";
import { readFileSync } from "node:fs";
import { readScriptTest } from "../src/script-tests.js";
import assert from "node:assert/strict";
import { test } from "vitest";
import { extractTestFacts } from "../src/extract.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact } from "../src/types.js";

const source = `import {test,expect} from '@playwright/test';
test('pays by card', async ({page})=> {
 await page.goto('/checkout'); await page.getByRole('button',{name:'Pay'}).click();
 await expect(page.getByText('Payment complete')).toBeVisible();
});`;

const declaration =
  "- Given checkout, when the guest pays by card, then payment completes.";

const missing =
  "- Given Settings, when the guest opens providers, then a provider list appears. Proof: a screenshot.";

function capture(body = declaration): CaptureArtifact {
  const tests = extractTestFacts("e2e/payment.spec.ts", source);

  return {
    schemaVersion: 1,
    changedE2EFile: false,
    base: { ref: "main", tests: [], catalogue: [] },
    head: {
      ref: "HEAD",
      tests,
      catalogue: [
        {
          key: "pays",
          feature: "Payment",
          given: "checkout",
          when: "the guest pays by card",
          then: ["payment completes"],
          testIds: [tests[0]!.id],
        },
      ],
    },
    testChanges: [
      {
        path: "e2e/payment.spec.ts",
        status: "added",
        testId: tests[0]!.id,
        title: tests[0]!.title,
      },
    ],
    prBody: `## Behaviour changes\n\n${body}`,
    diffs: [],
  };
}

function report(input: CaptureArtifact) {
  return createBehaviourReport(input, reviewDeterministically(input));
}

test("the headline answers first with deterministic proven and declared counts", () => {
  const result = report(capture(`${declaration}\n${missing}`));
  assert.deepEqual(result.declarationProof, { declared: 2, proven: 1 });
  const text = renderReport(result, { enforcement: "blocking" });
  assert.match(
    text,
    /^\*\*E2E tests prove 1 of 2 behaviours the PR says changed\.\*\* · blocking: cannot be approved until repaired/m,
  );
  assert.ok(text.indexOf("E2E tests prove") < text.indexOf("[!CAUTION]"));
  assert.match(text, /The PR says:.*screenshot/);
  assert.match(text, /1 new behaviour proven by E2E/);
  assert.equal(result.hardFailure, true);
  assert.equal(result.reviewRequired, true);
  assert.doesNotMatch(text, /- \[ \] \*\*Approve catalogue changes/);
});

test("model complete claims cannot inflate the declared proof count", () => {
  const input = capture(`${declaration}\n${missing}`);
  const assessment = reviewDeterministically(input);

  for (const behaviour of assessment.behaviours) {
    behaviour.mapping = "complete";
    behaviour.testIds = [input.head.tests[0]!.id];
  }

  const result = createBehaviourReport(input, assessment);
  assert.deepEqual(result.declarationProof, { declared: 2, proven: 1 });
  assert.equal(result.hardFailure, true);
  assert.match(
    renderReport(result),
    /E2E tests prove 1 of 2 behaviours the PR says changed/,
  );
});

test("pending and skipped proof never count as proven declarations", () => {
  const pending = capture();
  pending.head.tests[0]!.needsResults = true;
  const waiting = report(pending);
  assert.deepEqual(waiting.declarationProof, { declared: 1, proven: 0 });
  assert.match(renderReport(waiting), /Behaviour change is not established/);
  const skipped = capture();
  skipped.head.tests[0]!.skipped = "skip";
  const stopped = report(skipped);
  assert.deepEqual(stopped.declarationProof, { declared: 1, proven: 0 });
  assert.equal(stopped.hardFailure, true);
});

test("none declarations retain disagreement and unchanged evidence stays quiet", () => {
  const contradiction = report(capture("None"));
  assert.deepEqual(contradiction.declarationProof, {
    declared: 0,
    proven: 0,
    none: true,
  });
  assert.equal(contradiction.hardFailure, true);
  assert.match(
    renderReport(contradiction),
    /Behaviour change is not established/,
  );
  const unchanged = capture();
  unchanged.base = structuredClone(unchanged.head);
  unchanged.testChanges = [];
  unchanged.githubChanges = [
    { path: ".github/CODEOWNERS", status: "modified" },
  ];
  const stable = report(unchanged);
  assert.deepEqual(stable.declarationProof, { declared: 1, proven: 1 });
  assert.match(
    renderReport(stable),
    /E2E tests prove 1 of 1 behaviours the PR says changed/,
  );
});

test("passed results count as proof and failed results do not", () => {
  for (const [outcome, proven] of [
    ["passed", 1],
    ["failed", 0],
  ] as const) {
    const input = capture();
    input.head.tests[0]!.needsResults = true;

    const result = createBehaviourReport(
      input,
      reviewDeterministically(input),
      { readable: true, rows: [{ testId: input.head.tests[0]!.id, outcome }] },
    );

    assert.deepEqual(result.declarationProof, { declared: 1, proven });
    assert.equal(result.reviewRequired, true);
    assert.equal(result.hardFailure, false);
    assert.ok(
      renderReport(result).includes(
        proven
          ? "E2E tests prove 1 of 1 behaviours the PR says changed"
          : "Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour",
      ),
    );
  }
});

test("script code capture cannot interpret keeps the headline uncertain", () => {
  const file = "scripts/checkout-e2e.ts";

  const code = `/** Checkout stays visible. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('/checkout');
assert.equal(await page.title(), 'Checkout', 'checkout stays visible');
const reportFolder = 'before';`;

  const before = readScriptTest(file, code).facts[0]!;

  const after = readScriptTest(file, code.replace("'before'", "'after'"))
    .facts[0]!;

  const input: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [before] },
    head: { ref: "HEAD", tests: [after] },
    testChanges: [
      {
        path: file,
        status: "modified",
        testId: after.id,
        scriptCodeChanged: true,
      },
    ],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const result = report(input);
  assert.equal(result.changeRecords[0]!.contract!.verdict, "code-changed");
  assert.match(
    renderReport(result),
    /^\*\*Behaviour change is not established/m,
  );
  assert.doesNotMatch(renderReport(result), /^\*\*Behaviour changed:/m);

  const added = capture();
  input.head.tests.push(...added.head.tests);
  input.head.catalogue = added.head.catalogue!;
  input.testChanges.push(...added.testChanges);
  const mixed = report(input);
  assert.equal(mixed.changeRecords.length, 2);
  assert.match(
    renderReport(mixed),
    /^\*\*Behaviour change is not established/m,
  );
});

test("unreadable outcomes cannot establish a behaviour change", () => {
  const file = "e2e/checkout.spec.ts";

  const before = extractTestFacts(
    file,
    `import {test} from '@playwright/test';
test('opens checkout', async ({page}) => {await page.goto('/checkout'); const folder = 'before';});`,
  )[0]!;

  const after = extractTestFacts(
    file,
    `import {test} from '@playwright/test';
test('opens checkout', async ({page}) => {await page.goto('/checkout'); const folder = 'after';});`,
  )[0]!;

  const input: CaptureArtifact = {
    schemaVersion: 1,
    base: { ref: "main", tests: [before] },
    head: { ref: "HEAD", tests: [after] },
    testChanges: [{ path: file, status: "modified", testId: after.id }],
    prBody: "## Behaviour changes\n\nNone",
    diffs: [],
  };

  const result = report(input);
  assert.equal(result.changeRecords[0]!.contract!.outcomesUnreadable, true);
  assert.match(
    renderReport(result),
    /^\*\*Behaviour change is not established/m,
  );
  assert.doesNotMatch(renderReport(result), /^\*\*Behaviour changed:/m);
});

test("the demo image input shows the current report headline", () => {
  const md = readFileSync("docs/proof/demo-report/report.md", "utf8");
  const html = readFileSync("docs/proof/demo-report/report.html", "utf8");
  assert.match(
    md,
    /^\*\*Behaviour changed: No behaviour changes are declared\.\*\* · advisory/m,
  );
  assert.ok(
    html.includes(
      "<strong>Behaviour changed: No behaviour changes are declared.</strong> · advisory",
    ),
  );
});

test.each(["no assertion", "did not run"])(
  "an added test with %s leaves the answer uncertain",
  (kind) => {
    const input = capture();
    const fact = input.head.tests[0]!;

    if (kind === "no assertion") fact.assertions = [];
    else fact.needsResults = true;

    assert.match(
      renderReport(report(input)),
      /^\*\*Behaviour change is not established/m,
    );
  },
);

test("a refused test file prevents a no-change answer", () => {
  const input = capture("None");
  input.head.tests = [];
  input.head.catalogue = [];
  input.testChanges = [];
  input.refused = [
    {
      ref: "head",
      file: "source",
      path: "e2e/payment.spec.ts",
      reason: "over the read limit",
    },
  ];
  const result = report(input);
  assert.deepEqual(result.changeRecords, []);
  assert.deepEqual(result.unparsed, []);
  assert.match(
    renderReport(result),
    /^\*\*Behaviour change is not established:/m,
  );
});

test("an unread declaration is visible in the answer", () => {
  const text = renderReport(report(capture("- Checkout changed.")));
  assert.match(
    text,
    /the PR body has text BehaviorProof could not read as Given\/When\/Then/,
  );
});

test("a discarded PR description is visible in the answer", () => {
  const input = capture();
  input.prBody = "";
  input.overCaps = [{ list: "prBody", found: 20000, cap: 10000 }];
  assert.match(
    renderReport(report(input)),
    /BehaviorProof could not read the PR description/,
  );
});

test("the waiting state guide quotes the current opening", () => {
  const guide = readFileSync("docs/STATES.md", "utf8");

  const record = readFileSync(
    "docs/proof/dogfood/16-results-waiting.md",
    "utf8",
  );

  const opening = record.split("\n").find((line) => line.startsWith("**"))!;
  assert.ok(guide.includes(opening.replaceAll("**", "")));
});

test("a mixed declaration gives the proof count and explains the unchecked line", () => {
  const input = capture(
    `${declaration}\n- Behaviour change: checkout now opens faster.`,
  );

  assert.match(
    renderReport(report(input)),
    /^\*\*E2E tests prove 1 of 1 behaviours the PR says changed, and the PR body has text BehaviorProof could not read as Given\/When\/Then\./m,
  );
});

test.each([
  ["", undefined],
  [
    "Behaviour change: none in SampleApp.",
    "which agrees with the PR’s declaration of none.",
  ],
  [
    "Nothing changes — docs only.",
    "which agrees with the PR’s declaration of none.",
  ],
])(
  "unchanged evidence answers the declaration %j in a separate sentence",
  (body, expected) => {
    const input = capture(body);
    input.base = structuredClone(input.head);
    input.testChanges = [];
    input.githubChanges = [{ path: ".github/CODEOWNERS", status: "modified" }];

    const opening = renderReport(report(input))
      .split("\n")
      .find((line) => line.startsWith("**"));

    assert.equal(
      opening,
      expected
        ? `**The E2E evidence shows no behaviour change, ${expected}** · advisory`
        : "**Behaviour change is not established.** · advisory",
    );
  },
);

test("an explicit none declaration leaves the one-line record byte for byte", () => {
  const input = capture("None");
  input.base = structuredClone(input.head);
  input.testChanges = [];

  const record = renderReport(report(input));

  assert.equal(
    paginateReport(record)[0],
    "<!-- behaviorproof-report -->\n<!-- behaviorproof-report-page:1 -->\nNo production code or E2E changes.",
  );
});

test.each(["skipped", "assertion-free", "proven"])(
  "deleting a %s test reflects its base proof",
  (kind) => {
    const input = capture("None");
    const fact = input.head.tests[0]!;

    if (kind === "skipped") fact.skipped = "skip";
    else if (kind === "assertion-free") fact.assertions = [];

    input.base.tests = [fact];
    input.head.tests = [];
    input.head.catalogue = [];
    input.testChanges[0]!.status = "deleted";

    const text = renderReport(report(input));
    assert.match(
      text,
      kind === "proven"
        ? /^\*\*Behaviour changed:/m
        : /^\*\*Behaviour change is not established/m,
    );
  },
);

test("a capture cap prevents agreement with an explicit none", () => {
  const input = capture("None");
  input.base = structuredClone(input.head);
  input.testChanges = [];
  input.overCaps = [{ list: "changedFiles", found: 1001, cap: 1000 }];

  assert.match(
    renderReport(report(input)),
    /^\*\*Behaviour change is not established:/m,
  );
});

test("reviewer gaps cannot add unchecked declarations to the opening", () => {
  const input = capture();
  const assessment = reviewDeterministically(input);
  assessment.gaps.push({
    severity: "medium",
    source: "declared",
    description:
      "3 lines under Behaviour changes are not Given/When/Then and were not read as declarations.",
  });

  const text = renderReport(createBehaviourReport(input, assessment));
  const opening = text.split("\n").find((line) => line.startsWith("**"));
  assert.equal(
    opening,
    "**E2E tests prove 1 of 1 behaviours the PR says changed.** · advisory",
  );
});

test("the report digest binds an explicit none on a helper-only change", () => {
  const input = capture("");
  input.base = structuredClone(input.head);
  input.testChanges = [
    { path: "e2e/helper.ts", status: "modified", testId: "file:e2e/helper.ts" },
  ];
  const absent = JSON.stringify(report(input));
  input.prBody += "None";
  const explicit = JSON.stringify(report(input));

  assert.notEqual(reportDigest(absent), reportDigest(explicit));
  assert.match(
    renderReport(JSON.parse(explicit)),
    /^\*\*Behaviour change is not established\.\*\* · advisory$/m,
  );
});

test("five proven declarations and an unchecked line fit in one sentence", () => {
  const input = capture(
    `${declaration}\n${missing}\n- Behaviour change: checkout diagnostics changed.`,
  );

  for (const method of ["cash", "voucher", "transfer", "cheque"]) {
    const path = `e2e/${method}.spec.ts`;
    const [fact] = extractTestFacts(path, source.replaceAll("card", method));
    input.head.tests.push(fact!);
    input.head.catalogue!.push({
      key: method,
      feature: "Payment",
      given: "checkout",
      when: `the guest pays by ${method}`,
      then: ["payment completes"],
      testIds: [fact!.id],
    });
    input.testChanges.push({ path, status: "added", testId: fact!.id });
    input.prBody += `\n${declaration.replaceAll("card", method)}`;
  }

  const opening = renderReport(report(input))
    .split("\n")
    .find((line) => line.startsWith("**"));

  assert.equal(
    opening,
    "**E2E tests prove 5 of 6 behaviours the PR says changed, and the PR body has text BehaviorProof could not read as Given/When/Then.** · advisory",
  );
});

test.each([false, true])(
  "nine unread entries only affect the headline when the PR touches one (%s)",
  (changed) => {
    const input = capture(
      "- Behaviour change: None. No app behaviour changes. CI posts one more advisory comment and status on each same-repository PR.",
    );

    const unparsed = Array.from({ length: 9 }, (_, index) => ({
      path: `e2e/standing-${index}.spec.ts`,
      line: 1,
      reason: "test title is not a string literal",
    }));

    input.head.unparsed = unparsed.map((entry, index) =>
      changed && index === 0 ? { ...entry, inSuite: true } : entry,
    );
    input.base = { ...structuredClone(input.head), unparsed };
    input.testChanges = changed
      ? [
          {
            path: unparsed[0]!.path,
            status: "modified",
            testId: `file:${unparsed[0]!.path}`,
          },
        ]
      : [];
    input.githubChanges = [
      { path: ".github/workflows/ci.yml", status: "modified" },
    ];

    const text = renderReport(report(input));
    const opening = text.split("\n").find((line) => line.startsWith("**"));

    assert.equal(
      opening,
      changed
        ? "**Behaviour change is not established: BehaviorProof could not read all the evidence.** · advisory"
        : "**The E2E evidence shows no behaviour change, which agrees with the PR’s declaration of none.** · advisory",
    );

    if (!changed) assert.doesNotMatch(text, /\[!CAUTION\]/);
  },
);

const readableNoChange = "Behaviour change is not established.";

test("deleting an identical test leaves its accepted behaviour proven", () => {
  const input = capture("None");
  input.base = structuredClone(input.head);
  const [duplicate] = extractTestFacts("e2e/duplicate.spec.ts", source);
  input.base.tests.push(duplicate!);
  input.base.catalogue![0]!.testIds.push(duplicate!.id);
  input.testChanges = [
    { path: duplicate!.path, status: "deleted", testId: duplicate!.id },
  ];

  assert.ok(renderReport(report(input)).includes(`**${readableNoChange}**`));
});

test("a deleted script leaving capture scope prevents agreement with none", () => {
  const input = capture("None");
  input.base = structuredClone(input.head);
  input.base.newlyIgnored = [
    { path: "checks/checkout-e2e.ts", tests: 1, scriptScope: true },
  ];
  input.testChanges = [];
  input.githubChanges = [
    { path: ".github/workflows/ci.yml", status: "modified" },
  ];

  assert.ok(renderReport(report(input)).includes(`**${readableNoChange}**`));
});

test("main keeps a separate unparsed proof reference visible", () => {
  const input = capture(`${declaration}\nProof: e2e/payment.spec.ts`);

  const opening = renderReport(report(input))
    .split("\n")
    .find((line) => line.startsWith("**"));

  assert.equal(
    opening,
    "**E2E tests prove 1 of 1 behaviours the PR says changed, and the PR body has text BehaviorProof could not read as Given/When/Then.** · advisory",
  );
});

function quietPullRequest() {
  const input = capture("None");
  input.base = structuredClone(input.head);
  input.testChanges = [];
  input.githubChanges = [{ path: ".github/workflows/ci.yml", status: "added" }];

  return input;
}

function opening(input: CaptureArtifact) {
  return renderReport(report(input))
    .split("\n")
    .find((line) => line.startsWith("**"));
}

const agrees =
  "**The E2E evidence shows no behaviour change, which agrees with the PR’s declaration of none.** · advisory";

const cautious = /^\*\*Behaviour change is not established\b/;

test.each([false, true])(
  "an unread dynamic title affects agreement only in a changed file (%s)",
  (changed) => {
    const input = quietPullRequest();
    const path = "e2e/dynamic.spec.ts";
    input.head.unparsed = [
      { path, line: 1, reason: "dynamic test title cannot be read statically" },
    ];

    if (changed)
      input.testChanges.push({
        path,
        status: "modified",
        testId: `file:${path}`,
      });
    const answer = opening(input)!;

    if (changed) assert.match(answer, cautious);
    else assert.equal(answer, agrees);
  },
);

test.each([false, true])(
  "a newly accepted entry affects agreement only when its test file changes (%s)",
  (changed) => {
    const input = quietPullRequest();
    input.base.catalogue = [];

    if (changed)
      input.testChanges.push({
        path: input.head.tests[0]!.path,
        status: "modified",
        testId: `file:${input.head.tests[0]!.path}`,
      });
    const answer = opening(input)!;

    if (changed) {
      assert.equal(report(input).catalogueEvidence?.changed, true);
      assert.match(answer, cautious);
    } else assert.equal(answer, agrees);
  },
);

test("a head catalogue over its cap prevents agreement", () => {
  const input = quietPullRequest();
  input.base.catalogue = [];
  input.overCaps = [{ list: "headCatalogue", found: 170, cap: 169 }];
  assert.match(opening(input)!, cautious);
});

test("a changed file that capture skipped prevents agreement, as in the short record", () => {
  const input = quietPullRequest();
  assert.equal(opening(input), agrees);
  input.ignoredFileCount = 1;
  assert.match(opening(input)!, cautious);
});

test("copying a test into an existing accepted entry does not establish a changed outcome", () => {
  const input = quietPullRequest();
  const [copy] = extractTestFacts("e2e/copied.spec.ts", source);
  input.head.tests.push(copy!);
  input.head.catalogue![0]!.testIds.push(copy!.id);
  input.testChanges.push({
    path: copy!.path,
    status: "added",
    testId: copy!.id,
  });
  assert.match(opening(input)!, cautious);
});

test("a wrapped Given/When/Then declaration does not count as two changes", () => {
  const input = capture(
    "- Given checkout, when the guest pays,\n  then payment completes.",
  );

  const answer = opening(input)!;
  assert.match(
    answer,
    /PR body has text BehaviorProof could not read as Given\/When\/Then/,
  );
  assert.doesNotMatch(answer, /declared changes/);
});

test("a comment-only change to reach-mapped production code still agrees with none", () => {
  const input = quietPullRequest();
  input.head.reach = { "src/checkout.ts": ["pays"] };
  input.base.reach = input.head.reach;
  input.codeChanges = [
    { path: "src/checkout.ts", status: "modified", commentOnly: true },
  ];
  assert.equal(report(input).code?.behaviours[0]?.key, "pays");
  assert.equal(opening(input), agrees);
});

test("the headline reflects the same declaration match as the record for a negated outcome", () => {
  const input = quietPullRequest();
  input.prBody =
    "## Behaviour changes\n\n- Given checkout, when the user opens checkout, then Checkout is not visible.";

  const [fact] = extractTestFacts(
    "e2e/checkout.spec.ts",
    `
import {test,expect} from "@playwright/test";
test("opens checkout", async ({page}) => {
  await page.goto("/checkout");
  await expect(page.getByText("Checkout")).toBeVisible();
});`,
  );

  input.base = { ref: "main", tests: [fact!] };
  input.head = { ref: "HEAD", tests: [fact!] };
  const result = report(input);
  // The test asserts Checkout is visible, the opposite outcome, so neither
  // the record nor the headline counts it as proof (#610).
  assert.equal(
    result.behaviours.find((behaviour) => behaviour.declaredInPr)?.mapping,
    "missing",
  );
  assert.deepEqual(result.declarationProof, { declared: 1, proven: 0 });
  assert.match(renderReport(result), /prove 0 of 1 declared behaviour/);
});

test.each(["removal", "outcome wording"])(
  "catalogue %s prevents agreement without any E2E file change",
  (change) => {
    const input = quietPullRequest();

    if (change === "removal") input.head.catalogue = [];
    else input.head.catalogue![0]!.then = ["payment is declined"];
    assert.match(opening(input)!, cautious);
  },
);

test("a widened contract proves more under an existing test", () => {
  const input = quietPullRequest();
  const file = input.head.tests[0]!.path;

  const [now] = extractTestFacts(
    file,
    source.replace(
      "await expect(page.getByText('Payment complete')).toBeVisible();",
      "await expect(page.getByText('Payment complete')).toBeVisible(); await expect(page.getByText('Receipt ready')).toBeVisible();",
    ),
  );

  input.head.tests = [now!];
  input.testChanges = [{ path: file, status: "modified", testId: now!.id }];
  assert.equal(report(input).changeRecords[0]!.contract?.verdict, "widened");
  assert.match(opening(input)!, /^\*\*Behaviour changed:/);
});

function newlyProvedDeclaration(body = declaration) {
  const input = capture(body);
  input.head.catalogue = [];
  input.codeChanges = [{ path: "src/payment.ts", status: "modified" }];

  return input;
}

test("a new test proving a parsed PR declaration beside changed production code attributes the claim", () => {
  const input = newlyProvedDeclaration();

  assert.match(
    opening(input)!,
    /^\*\*E2E tests prove 1 of 1 behaviours the PR says changed/,
  );
});

test("a new test and changed production code need a parsed declaration to establish change", () => {
  const input = newlyProvedDeclaration("- Payment now works differently.");

  assert.match(opening(input)!, cautious);
});

test("a new test and changed production code need proof of the parsed declaration", () => {
  const input = newlyProvedDeclaration(missing);

  assert.match(
    opening(input)!,
    /^\*\*Behaviour change is not established: E2E tests prove 0 of 1/,
  );
});

test.each(["ID", "path and title", "existing catalogue entry"])(
  "a test already known by %s cannot establish change through a new declaration",
  (identity) => {
    const input = newlyProvedDeclaration();
    const [fact] = input.head.tests;

    if (identity === "ID")
      input.base.tests = [
        { ...fact!, path: "e2e/old.spec.ts", title: "old title" },
      ];
    else if (identity === "path and title")
      input.base.tests = [{ ...fact!, id: "previous-id" }];
    else {
      const [entry] = capture().head.catalogue!;
      input.base.catalogue = [{ ...entry!, testIds: ["previous-id"] }];
      input.head.catalogue = [entry!];
    }

    assert.match(
      opening(input)!,
      /^\*\*E2E tests prove 1 of 1 behaviours the PR says changed/,
    );
  },
);

test.each(["no code change", "comments only"])(
  "a newly proved declaration with %s does not establish change",
  (kind) => {
    const input = newlyProvedDeclaration();

    input.codeChanges =
      kind === "comments only"
        ? [{ path: "src/payment.ts", status: "modified", commentOnly: true }]
        : [];

    assert.match(
      opening(input)!,
      /^\*\*E2E tests prove 1 of 1 behaviours the PR says changed/,
    );
  },
);

test("proof from an unchanged test does not qualify an unrelated new test", () => {
  const input = newlyProvedDeclaration();
  const [existing] = input.head.tests;

  const [added] = extractTestFacts(
    "e2e/settings.spec.ts",
    `
import { test, expect } from "@playwright/test";
test("opens settings", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByText("Preferences")).toBeVisible();
});`,
  );

  input.base.tests = [existing!];
  input.head.tests.push(added!);
  input.testChanges = [
    { path: added!.path, status: "added", testId: added!.id },
  ];

  assert.match(
    opening(input)!,
    /^\*\*E2E tests prove 1 of 1 behaviours the PR says changed/,
  );
});

test("an older capture cannot establish agreement with none", () => {
  const input = quietPullRequest();

  delete input.changedE2EFile;
  assert.match(opening(input)!, cautious);
});

test("a catalogue entry with no test IDs rules out agreement", () => {
  const input = quietPullRequest();

  input.head.catalogue!.push({
    ...input.head.catalogue![0]!,
    key: "empty",
    testIds: [],
  });
  assert.match(opening(input)!, cautious);
});

test("head-only proof beside an unclassified Python comment attributes change to the declaration", () => {
  const input = newlyProvedDeclaration();

  input.codeChanges = [{ path: "src/payment.py", status: "modified" }];

  assert.match(
    opening(input)!,
    /E2E tests prove 1 of 1 behaviours the PR says changed/,
  );
});

test("Proof labels retain main's Given/When/Then grammar", () => {
  const input = quietPullRequest();

  input.prBody +=
    "\nProof: Given checkout, when the guest pays, then a receipt appears.";
  assert.equal(report(input).declarationProof?.declared, 1);
});

test("a narrowed adapter scope rules out agreement with none", () => {
  const input = quietPullRequest();

  input.narrowedTestScope = true;
  assert.match(opening(input)!, cautious);
});

test("an unpaired test missing from head rules out agreement with none", () => {
  const input = quietPullRequest();

  input.head.tests = [];
  assert.match(opening(input)!, cautious);
});

test("deleting one proof while retitling its surviving catalogue peer does not establish change", () => {
  const input = quietPullRequest();
  const [survivor] = input.head.tests;
  const [deleted] = extractTestFacts("e2e/other.spec.ts", source);

  input.base.tests.push(deleted!);
  input.base.catalogue![0]!.testIds.push(deleted!.id);
  input.head.tests = [{ ...survivor!, id: "retitled", title: "new wording" }];
  input.testChanges = [
    { path: deleted!.path, status: "deleted", testId: deleted!.id },
    {
      path: survivor!.path,
      status: "modified",
      previousTestId: survivor!.id,
      testId: "retitled",
    },
  ];

  assert.match(opening(input)!, cautious);
});

test("an existing proof and a skipped addition do not establish change through a new catalogue entry", () => {
  const input = capture("None");
  const [existing] = input.head.tests;
  const [skipped] = extractTestFacts("e2e/skip.spec.ts", source);

  input.base.tests = [existing!];
  input.head.tests.push({ ...skipped!, skipped: "skip" });
  input.head.catalogue![0]!.testIds.push(skipped!.id);
  input.testChanges = [
    { path: skipped!.path, status: "added", testId: skipped!.id },
  ];

  assert.match(opening(input)!, cautious);
});

test("a differently titled duplicate preserves the evidence when the original is deleted", () => {
  const input = quietPullRequest();
  const [removed] = input.base.tests;

  const [survivor] = extractTestFacts(
    "e2e/other.spec.ts",
    source.replace("pays by card", "completes card payment"),
  );

  input.base.catalogue = [];
  input.head.catalogue = [];
  input.base.tests.push(survivor!);
  input.head.tests = [survivor!];
  input.testChanges = [
    { path: removed!.path, status: "deleted", testId: removed!.id },
  ];

  assert.match(opening(input)!, cautious);
});

test("a passing scenario tagged with an existing catalogue key gives head proof only", () => {
  const input = capture();
  const [entry] = input.head.catalogue!;

  const scenario = `Feature: Payment
  @key:pays
  Scenario: pays by card
    Given checkout
    When the guest pays by card
    Then payment completes
`;

  const [added] = readFeature("features/additional.feature", scenario).facts;
  const [existing] = readFeature("features/payment.feature", scenario).facts;

  input.base.tests = [existing!];
  input.base.catalogue = [{ ...entry!, testIds: [existing!.id] }];
  input.head.tests = [added!, existing!];
  input.head.catalogue = structuredClone(input.base.catalogue);
  input.testChanges = [
    { path: added!.path, status: "added", testId: added!.id },
  ];
  input.codeChanges = [{ path: "src/payment.ts", status: "modified" }];

  const result = createBehaviourReport(input, reviewDeterministically(input), {
    readable: true,
    rows: [
      { testId: added!.id, outcome: "passed" },
      { testId: existing!.id, outcome: "passed" },
    ],
  });

  assert.equal(result.declarationProof?.proven, 1);
  assert.match(
    renderReport(result),
    /^\*\*E2E tests prove 1 of 1 behaviours the PR says changed\./m,
  );
});

test.each(["started", "stopped"] as const)(
  "a test that only %s running does not establish a behaviour change",
  (running) => {
    const skipped = source.replace("test('pays", "test.skip('pays");
    const [plain] = extractTestFacts("e2e/payment.spec.ts", source);
    const [paused] = extractTestFacts("e2e/payment.spec.ts", skipped);
    const input = quietPullRequest();

    input.base.tests = [running === "started" ? paused! : plain!];
    input.head.tests = [running === "started" ? plain! : paused!];
    input.testChanges = [
      {
        path: "e2e/payment.spec.ts",
        status: "modified",
        testId: plain!.id,
      },
    ];

    const result = report(input);

    assert.equal(result.changeRecords[0]?.contract?.running, running);
    assert.doesNotMatch(opening(input)!, /^\*\*Behaviour changed/);
  },
);

test("a skipped copy does not keep a deleted test's behaviour proven", () => {
  const copy = source.replace(
    "test('pays by card'",
    "test.skip('pays by card again'",
  );

  const [plain] = extractTestFacts("e2e/payment.spec.ts", source);
  const [paused] = extractTestFacts("e2e/payment.spec.ts", copy);
  const input = quietPullRequest();

  input.base.tests = [plain!];
  input.head.tests = [paused!];
  input.head.catalogue = [];
  input.testChanges = [
    {
      path: plain!.path,
      status: "deleted",
      testId: plain!.id,
      title: plain!.title,
    },
    {
      path: paused!.path,
      status: "added",
      testId: paused!.id,
      title: paused!.title,
    },
  ];

  assert.match(opening(input)!, /^\*\*Behaviour changed/);
});

test("a skipped test under the same catalogue key does not keep a deleted test's behaviour proven", () => {
  const copy = source.replace(
    "test('pays by card'",
    "test.skip('pays by card again'",
  );

  const [plain] = extractTestFacts("e2e/payment.spec.ts", source);
  const [paused] = extractTestFacts("e2e/payment.spec.ts", copy);
  const input = quietPullRequest();
  const [entry] = input.base.catalogue!;

  input.base.tests = [plain!];
  input.base.catalogue = [{ ...entry!, testIds: [plain!.id] }];
  input.head.tests = [paused!];
  input.head.catalogue = [{ ...entry!, testIds: [plain!.id, paused!.id] }];
  input.testChanges = [
    {
      path: plain!.path,
      status: "deleted",
      testId: plain!.id,
      title: plain!.title,
    },
    {
      path: paused!.path,
      status: "added",
      testId: paused!.id,
      title: paused!.title,
    },
  ];

  assert.equal(paused!.skipped !== undefined, true);
  assert.match(opening(input)!, /^\*\*Behaviour changed/);
});

test("re-enabling a test with an added step and the same outcomes does not establish a behaviour change", () => {
  const skipped = source.replace("test('pays", "test.skip('pays");

  const walked = source.replace(
    "await page.goto('/checkout');",
    "await page.goto('/cart'); await page.goto('/checkout');",
  );

  const [paused] = extractTestFacts("e2e/payment.spec.ts", skipped);
  const [running] = extractTestFacts("e2e/payment.spec.ts", walked);
  const input = quietPullRequest();

  input.base.tests = [paused!];
  input.head.tests = [running!];
  input.testChanges = [
    { path: "e2e/payment.spec.ts", status: "modified", testId: running!.id },
  ];

  const result = report(input);

  assert.equal(result.changeRecords[0]?.contract?.running, "started");
  assert.doesNotMatch(opening(input)!, /^\*\*Behaviour changed/);
});

test("a deleted test's behaviour is not kept proven by a catalogue peer that did not run, nor by a skipped copy with its title", () => {
  const [plain] = extractTestFacts("e2e/payment.spec.ts", source);

  const [sameTitle] = extractTestFacts(
    "e2e/other.spec.ts",
    source.replace("test('pays by card'", "test.skip('pays by card'"),
  );

  const [unrun] = extractTestFacts(
    "e2e/other.spec.ts",
    source.replace("pays by card", "pays by card again"),
  );

  for (const [copy, results] of [
    [sameTitle!, undefined],
    [
      { ...unrun!, needsResults: true },
      { readable: true as const, rows: [] },
    ],
  ] as const) {
    const input = quietPullRequest();
    const [entry] = input.base.catalogue!;

    input.base.tests = [plain!];
    input.base.catalogue = [{ ...entry!, testIds: [plain!.id] }];
    input.head.tests = [copy];
    input.head.catalogue = [{ ...entry!, testIds: [plain!.id, copy.id] }];
    input.testChanges = [
      {
        path: plain!.path,
        status: "deleted",
        testId: plain!.id,
        title: plain!.title,
      },
      { path: copy.path, status: "added", testId: copy.id, title: copy.title },
    ];

    const result = createBehaviourReport(
      input,
      reviewDeterministically(input),
      results,
    );

    // A skipped copy with the deleted test's title proves nothing, so it no
    // longer stands in for the deleted test (#620).
    assert.match(renderReport(result), /^\*\*Behaviour changed/m, copy.title);
  }
});

test("a surviving test that checks a different outcome, or repeats a step or check a different number of times, does not keep a deleted test's behaviour proven", () => {
  const [plain] = extractTestFacts("e2e/payment.spec.ts", source);

  const [other] = extractTestFacts(
    "e2e/other.spec.ts",
    source.replace("pays by card", "refuses a card"),
  );

  const check = (condition: string) => [{ name: "response status", condition }];
  const twiceFirst = (items: string[]) => items.map((_, i) => (i ? 1 : 2));
  const noModules: string[] = [];

  for (const [name, deleted, surviving, loss] of [
    [
      "a different check condition",
      { outcomeChecks: check("status === 201") },
      { outcomeChecks: check("status === 403") },
      true,
    ],
    [
      "the same check condition",
      { outcomeChecks: check("status === 201") },
      { outcomeChecks: check("status === 201") },
      false,
    ],
    [
      "a step written twice",
      { stepCounts: twiceFirst(plain!.steps) },
      {},
      true,
    ],
    [
      "a check written twice",
      { assertionCounts: twiceFirst(plain!.assertions) },
      {},
      true,
    ],
    [
      "an empty module list beside none",
      {},
      { productionModules: noModules },
      false,
    ],
  ] as const) {
    const input = quietPullRequest();

    input.base.tests = [
      { ...plain!, ...deleted },
      { ...other!, ...surviving },
    ];
    input.base.catalogue = [];
    input.head.tests = [{ ...other!, ...surviving }];
    input.head.catalogue = [];
    input.testChanges = [
      {
        path: plain!.path,
        status: "deleted",
        testId: plain!.id,
        title: plain!.title,
      },
    ];

    const result = report(input);

    assert.equal(
      result.changeRecords.some((record) => record.removedBehaviour),
      loss,
      name,
    );

    if (!loss)
      assert.doesNotMatch(
        renderReport(result),
        /^\*\*Behaviour changed/m,
        name,
      );
  }
});

test("an unchanged skipped test is not reported as deleted", () => {
  const skipped = source.replace("test('pays", "test.skip('pays");
  const [paused] = extractTestFacts("e2e/payment.spec.ts", skipped);
  const input = quietPullRequest();

  input.base.tests = [paused!];
  input.head.tests = [paused!];
  input.testChanges = [];

  const result = report(input);

  assert.ok(!result.changeRecords.some((record) => record.removedBehaviour));
  assert.doesNotMatch(renderReport(result), /Deleted test/);
});
