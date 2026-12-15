import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";

import { parseCaptureArtifact } from "../src/artifact.js";
import { overCapReason } from "../src/caps.js";
import {
  CAPTURE_LIMITS,
  captureRepository,
  captureSuite,
} from "../src/capture.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

// A repository that opts in to reading Cucumber `.feature` files.
const CUCUMBER = JSON.stringify({
  playwrightImports: ["@playwright/test"],
  cucumber: true,
});

// A git repository in a fresh folder, removed when the test ends. It opts in
// to Cucumber unless `config` says otherwise; null commits no config file.
function repository(
  t: TestContext,
  files: Record<string, string>,
  config: string | null = CUCUMBER,
): string {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-feature-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  write(cwd, {
    ...(config === null ? {} : { ".behaviorproof/config.json": config }),
    ...files,
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");

  return cwd;
}

function write(cwd: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  }
}

function commit(cwd: string, files: Record<string, string>) {
  write(cwd, files);
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");

  return captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });
}

const PAYMENT = `@http
Feature: Payments
  Scenario: Pays by card
    When the customer pays by card
    Then a PaymentCompleted event is emitted
`;

test("a changed .feature file is a test file, not production code", (t) => {
  const cwd = repository(t, {
    "src/pay.ts": "export const pay = () => 1;\n",
    "features/payment.feature": PAYMENT,
  });

  const capture = commit(cwd, {
    "features/payment.feature": `${PAYMENT}
  Scenario: Refunds a card payment
    When the customer asks for a refund
    Then a RefundIssued event is emitted
`,
  });

  assert.equal(capture.codeChanges, undefined);
  assert.deepEqual(
    capture.head.tests.map((fact) => [fact.title, fact.needsResults]),
    [
      ["Pays by card", true],
      ["Refunds a card payment", true],
    ],
  );
  assert.deepEqual(
    capture.testChanges.map(({ path, status, title }) => ({
      path,
      status,
      title,
    })),
    [
      {
        path: "features/payment.feature",
        status: "added",
        title: "Refunds a card payment",
      },
    ],
  );
  assert.deepEqual(
    parseCaptureArtifact(JSON.parse(JSON.stringify(capture))),
    capture,
  );
});

test("without cucumber: true, a changed .feature file is production code and capture reads no scenario, as before", (t) => {
  for (const config of [
    null,
    JSON.stringify({ playwrightImports: ["@playwright/test"] }),
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      cucumber: false,
    }),
  ]) {
    const cwd = repository(t, { "features/payment.feature": PAYMENT }, config);

    const capture = commit(cwd, {
      "features/payment.feature": `${PAYMENT}
  Scenario: Refunds a card payment
    When the customer asks for a refund
    Then a RefundIssued event is emitted
`,
    });

    assert.deepEqual(capture.codeChanges, [
      { path: "features/payment.feature", status: "modified" },
    ]);
    assert.deepEqual(capture.head.tests, []);
    assert.deepEqual(capture.head.unparsed, []);
    assert.deepEqual(capture.testChanges, []);
    assert.equal(capture.head.cdcScenarios, undefined);
  }
});

test("scenarios that wait for results never make an empty accepted catalogue a hard failure", (t) => {
  const cwd = repository(t, {
    ".behaviorproof/catalogue.json": "[]\n",
    "src/pay.ts": "export const pay = () => 1;\n",
    "features/payment.feature": PAYMENT,
  });

  // A code-only pull request, then one that adds a scenario.
  for (const files of [
    { "src/pay.ts": "export const pay = () => 2;\n" },
    {
      "features/payment.feature": `${PAYMENT}
  Scenario: Refunds a card payment
    When the customer asks for a refund
    Then a RefundIssued event is emitted
`,
    },
  ]) {
    const capture = commit(cwd, files);

    const report = createBehaviourReport(
      capture,
      reviewDeterministically(capture),
    );

    assert.deepEqual(
      report.hardFailureReasons.filter((reason) => /catalogue/i.test(reason)),
      [],
    );
  }
});

test("with no test results set up, a new scenario says it cannot be proven, never that results are on their way", (t) => {
  const cwd = repository(t, { "features/payment.feature": PAYMENT });

  const capture = commit(cwd, {
    "features/payment.feature": `${PAYMENT}
  Scenario: Refunds a card payment
    When the customer asks for a refund
    Then a RefundIssued event is emitted
`,
  });

  const record = renderReport(
    createBehaviourReport(capture, reviewDeterministically(capture)),
    { enforcement: "blocking" },
  );

  assert.match(
    record,
    / · Test results are not set up, so this cannot be proven<\/sub>/,
  );
  assert.doesNotMatch(record, /No test results for this commit yet/);
});

test("a @cdc scenario is listed apart on the head ref and is never a test fact", (t) => {
  const cwd = repository(t, { "features/payment.feature": PAYMENT });

  const capture = commit(cwd, {
    "features/ledger.feature": `@cdc
Feature: Ledger
  Scenario: Writes a ledger row
    When the customer pays by card
    Then the ledger has a row
`,
  });

  assert.deepEqual(
    capture.head.tests.map((fact) => fact.title),
    ["Pays by card"],
  );
  assert.deepEqual(capture.head.cdcScenarios, [
    {
      path: "features/ledger.feature",
      line: 3,
      suite: ["Ledger"],
      title: "Writes a ledger row",
    },
  ]);
  assert.deepEqual(capture.testChanges, []);
  assert.equal(capture.codeChanges, undefined);
  assert.deepEqual(
    parseCaptureArtifact(JSON.parse(JSON.stringify(capture))),
    capture,
  );
  assert.deepEqual(
    captureSuite({ cwd, ref: "HEAD" }).cdcScenarios,
    capture.head.cdcScenarios,
  );
});

test("a feature file in another language is named once as unparsed and claims no test change", (t) => {
  const cwd = repository(t, { "features/payment.feature": PAYMENT });

  const capture = commit(cwd, {
    "features/payment.feature": `# language: fr
Fonctionnalité: Paiements
  Scénario: Paie par carte
    Quand le client paie par carte
    Alors un événement est émis
`,
  });

  assert.deepEqual(capture.head.tests, []);
  assert.deepEqual(capture.head.unparsed, [
    {
      path: "features/payment.feature",
      line: 1,
      reason:
        'feature file is in language "fr", and capture reads English keywords only, so its scenarios cannot be read',
      changed: true,
      inSuite: true,
    },
  ]);
  assert.deepEqual(capture.testChanges, []);
  assert.equal(capture.codeChanges, undefined);
});

test("a feature file whose table rows are uneven is named as unparsed, never called a tidy-up", (t) => {
  const outline = (row: string) => `Feature: Payments
  Scenario Outline: Pays by <method>
    When the customer pays by <method>
    Then the receipt is visible
    Examples:
      | method | amount |
      ${row}
`;

  const cwd = repository(t, {
    "features/payment.feature": outline("| card | 5 |"),
  });

  const capture = commit(cwd, {
    "features/payment.feature": outline("| card |"),
  });

  assert.deepEqual(capture.head.tests, []);
  assert.deepEqual(capture.head.unparsed, [
    {
      path: "features/payment.feature",
      line: 7,
      reason: "feature file does not parse, so its scenarios cannot be read",
      changed: true,
      inSuite: true,
    },
  ]);
  assert.deepEqual(capture.testChanges, []);

  const record = renderReport(
    createBehaviourReport(capture, reviewDeterministically(capture)),
    { enforcement: "blocking" },
  );

  assert.match(
    record,
    /feature file does not parse, so its scenarios cannot be read/,
  );
  assert.doesNotMatch(record, /tidied/);
});

test("a repository with no .feature file gets no new field", (t) => {
  const cwd = repository(t, { "src/pay.ts": "export const pay = () => 1;\n" });

  const capture = commit(cwd, {
    "src/pay.ts": "export const pay = () => 2;\n",
  });

  assert.equal("cdcScenarios" in capture.head, false);
  assert.equal("cdcScenarios" in capture.base, false);
  assert.deepEqual(capture.codeChanges, [
    { path: "src/pay.ts", status: "modified" },
  ]);
});

test("@cdc scenarios past the cap keep the first ones and name the cap", (t) => {
  const cwd = repository(t, { "src/pay.ts": "export const pay = () => 1;\n" });
  write(cwd, {
    "features/ledger.feature": `@cdc
Feature: Ledger
  Scenario: Writes a ledger row
    When the customer pays by card
    Then the ledger has a row

  Scenario: Writes an audit row
    When the customer pays by card
    Then the audit log has a row
`,
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");

  const capture = captureRepository(
    { cwd, baseRef: "main", headRef: "HEAD", prBody: "" },
    { ...CAPTURE_LIMITS, refEntries: 1 },
  );

  assert.deepEqual(
    capture.head.cdcScenarios?.map((scenario) => scenario.title),
    ["Writes a ledger row"],
  );
  assert.deepEqual(capture.overCaps, [
    { list: "headCdcScenarios", found: 2, cap: 1 },
  ]);
  assert.equal(
    overCapReason(capture.overCaps[0]!),
    "The head ref has 2 @cdc scenarios, more than the record's cap of 1, so the record lists the first 1 and cannot show the rest.",
  );
});

test("a scenario whose Background and own steps pass the item cap is left out and counted, like any test", (t) => {
  const cwd = repository(t, { "src/pay.ts": "export const pay = () => 1;\n" });
  write(cwd, {
    "features/payment.feature": `Feature: Payments
  Background:
    Given a registered customer
    And a saved card

  Scenario: Pays by card
    When the customer pays by card
    Then a PaymentCompleted event is emitted

  Scenario: Pays
    Then a PaymentCompleted event is emitted
`,
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "head");

  const capture = captureRepository(
    { cwd, baseRef: "main", headRef: "HEAD", prBody: "" },
    { ...CAPTURE_LIMITS, items: 3 },
  );

  assert.deepEqual(
    capture.head.tests.map((fact) => fact.title),
    ["Pays"],
  );
  assert.deepEqual(capture.overCaps, [
    { list: "headTests", field: "items", found: 4, cap: 3, dropped: 1 },
  ]);
});

test("captureSuite stops on @cdc scenarios past the cap, as on every other list", (t) => {
  const cwd = repository(t, {
    "features/ledger.feature": `@cdc
Feature: Ledger
  Scenario: Writes a ledger row
    Then the ledger has a row

  Scenario: Writes an audit row
    Then the audit log has a row
`,
  });

  assert.throws(
    () =>
      captureSuite({ cwd, ref: "HEAD" }, { ...CAPTURE_LIMITS, refEntries: 1 }),
    /2 @cdc scenarios, more than the record's cap of 1/,
  );
});

test("a @cdc title past the text cap is cut with a marker, like any display text", (t) => {
  const title = `Writes ${"a very long ledger row ".repeat(10)}`.trim();

  const cwd = repository(t, {
    "features/ledger.feature": `@cdc
Feature: Ledger
  Scenario: ${title}
    Then the ledger has a row
`,
  });

  const cut = captureSuite(
    { cwd, ref: "HEAD" },
    { ...CAPTURE_LIMITS, text: 120 },
  ).cdcScenarios?.[0]?.title;

  assert.equal(cut?.length, 120);
  assert.match(
    cut ?? "",
    /^Writes a very long ledger row .*… \[cut from 236 characters, sha256 [0-9a-f]{12}\]$/,
  );
});

test("a feature file is found whatever the case of its extension", (t) => {
  const cwd = repository(t, { "features/PAYMENT.FEATURE": PAYMENT });

  assert.deepEqual(
    captureSuite({ cwd, ref: "HEAD" }).tests.map((fact) => [
      fact.path,
      fact.title,
    ]),
    [["features/PAYMENT.FEATURE", "Pays by card"]],
  );
});

test("a feature file the head config newly ignores is counted at the base, its scenarios past the item cap included", (t) => {
  const cwd = repository(t, {
    "features/payment.feature": `Feature: Payments
  Background:
    Given a registered customer
    And a saved card

  Scenario: Pays by card
    When the customer pays by card
    Then a PaymentCompleted event is emitted

  Scenario: Pays
    Then a PaymentCompleted event is emitted

  Scenario:
    Then a PaymentCompleted event is emitted
`,
  });

  write(cwd, {
    ".behaviorproof/config.json": JSON.stringify({
      playwrightImports: ["@playwright/test"],
      cucumber: true,
      ignore: ["features/"],
    }),
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "ignore features");

  const capture = captureRepository(
    { cwd, baseRef: "main", headRef: "HEAD", prBody: "" },
    { ...CAPTURE_LIMITS, items: 3 },
  );

  assert.deepEqual(capture.base.tests, []);
  assert.deepEqual(capture.base.newlyIgnored, [
    { path: "features/payment.feature", tests: 3 },
  ]);
  assert.equal(capture.overCaps, undefined);
});

test("a nameless @cdc scenario is listed apart, not as an unread test entry, and the record still parses", (t) => {
  const cwd = repository(t, { "features/payment.feature": PAYMENT });

  const capture = commit(cwd, {
    "features/ledger.feature": `@cdc
Feature: Ledger
  Scenario:
    Then the ledger has a row
`,
  });

  assert.deepEqual(capture.head.unparsed, []);
  assert.deepEqual(capture.head.cdcScenarios, [
    { path: "features/ledger.feature", line: 3, suite: ["Ledger"], title: "" },
  ]);
  assert.deepEqual(
    parseCaptureArtifact(JSON.parse(JSON.stringify(capture))),
    capture,
  );
});

test("repository capture keeps a scenario's key tag in its head fact", (t) => {
  const cwd = repository(t, { "features/payment.feature": PAYMENT });

  const capture = commit(cwd, {
    "features/payment.feature": PAYMENT.replace(
      "  Scenario:",
      "  @key:pays-by-card\n  Scenario:",
    ),
  });

  assert.equal(capture.head.tests[0]?.keyTag, "pays-by-card");
  assert.equal(
    parseCaptureArtifact(JSON.parse(JSON.stringify(capture))).head.tests[0]
      ?.keyTag,
    "pays-by-card",
  );
});

test("capture preserves edge tags and refuses invalid edge lists", (t) => {
  const cwd = repository(t, { "features/payment.feature": PAYMENT });

  const capture = commit(cwd, {
    "features/payment.feature": `@events\n${PAYMENT}`,
  });

  assert.deepEqual(capture.head.tests[0]!.edges, ["Event", "API"]);
  assert.deepEqual(parseCaptureArtifact(capture).head.tests[0]!.edges, [
    "Event",
    "API",
  ]);

  for (const edges of [["UI"], ["Event", "Event"], [], ["API", "API"]]) {
    assert.throws(() =>
      parseCaptureArtifact({
        ...capture,
        head: { ...capture.head, tests: [{ ...capture.head.tests[0], edges }] },
      }),
    );
  }
});

test.for(["Feature", "Rule"])(
  "capture detects inherited %s edge changes without a source hash change",
  (scope, t) => {
    const source = (tags: string) =>
      `${scope === "Feature" ? tags : ""}\nFeature: Payments\n${scope === "Rule" ? `  ${tags}\n  Rule: Card payments\n` : ""}  Scenario: Pays by card\n    When the customer pays by card\n    Then a PaymentCompleted event is emitted\n`;

    const cwd = repository(t, {
      "features/payment.feature": source("@events @http"),
    });

    const capture = commit(cwd, {
      "features/payment.feature": source("@http"),
    });

    const base = capture.base.tests[0]!;
    const head = capture.head.tests[0]!;
    assert.equal(head.id, base.id);
    assert.equal(head.sourceHash, base.sourceHash);
    assert.deepEqual(base.edges, ["Event", "API"]);
    assert.deepEqual(head.edges, ["API"]);
    assert.ok(
      capture.testChanges.some(
        (change) => change.testId === head.id && change.status === "modified",
      ),
    );
  },
);

test("changing only a Feature tag prevents agreement with none", (t) => {
  const file = "features/payment.feature";
  const cwd = repository(t, { [file]: PAYMENT.replace("@http", "@smoke") });

  const input = commit(cwd, {
    [file]: PAYMENT.replace("@http", "@manual"),
    ".github/workflows/ci.yml": "name: test\n",
  });

  input.prBody = "## Behaviour changes\n\nNone";
  assert.deepEqual(input.testChanges, []);

  const record = renderReport(
    createBehaviourReport(input, reviewDeterministically(input)),
  );

  assert.match(record, /^\*\*Behaviour change is not established/m);
});

// Deliberately ignored files are no read failure, but capture did not read
// them, so the record does not agree with "none" either, as in the short
// record.
test("changing only deliberately ignored unit tests reports no read failure and no agreement", (t) => {
  const file = "test/unit.spec.ts";

  const cwd = repository(
    t,
    { [file]: "export const before = 1;\n" },
    JSON.stringify({ ignore: ["test/"] }),
  );

  const input = commit(cwd, {
    [file]: "export const after = 2;\n",
    ".github/workflows/ci.yml": "name: test\n",
  });

  input.prBody = "## Behaviour changes\n\nNone";
  assert.equal(input.refused, undefined);
  assert.equal(input.overCaps, undefined);

  const record = renderReport(
    createBehaviourReport(input, reviewDeterministically(input)),
  );

  assert.match(record, /^\*\*Behaviour change is not established\.\*\*/m);
  assert.doesNotMatch(record, /could not read/);
});

// The report still marks the narrowed scope. A PR that changes only setup and
// CI files shows main's compact record, which carries no full-record headline.
test("disabling Cucumber marks the test scope as changed when the feature file stays identical", (t) => {
  const cwd = repository(t, { "features/payment.feature": PAYMENT });

  const input = commit(cwd, {
    ".behaviorproof/config.json": JSON.stringify({ cucumber: false }),
    ".github/workflows/ci.yml": "name: test\n",
  });

  input.prBody = "## Behaviour changes\n\nNone";
  assert.equal(input.narrowedTestScope, true);

  const report = createBehaviourReport(input, reviewDeterministically(input));

  assert.equal(report.testScopeChanged, true);
  assert.match(renderReport(report), /^No production code or E2E changes\./m);
});
