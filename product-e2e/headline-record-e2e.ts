// Full records answer behaviour change first and count declared behaviours with E2E proof.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli =
  process.env.BEHAVIORPROOF_TEST_CLI ??
  fileURLToPath(new URL("../bin/behaviorproof.mjs", import.meta.url));

// Git hooks export repository overrides that would redirect a fixture's Git commands.
const gitEnvironment = { ...process.env };

for (const name of execFileSync("git", ["rev-parse", "--local-env-vars"], {
  encoding: "utf8",
}).split(/\s+/)) {
  delete gitEnvironment[name];
}

const root = mkdtempSync(path.join(tmpdir(), "behaviorproof-cli-headlines-"));
let sequence = 0;

const declaration =
  "- Given checkout, when the guest pays by card, then payment completes.";

const payment = `import {test,expect} from '@playwright/test';
test('pays by card', async ({page}) => {
 await page.goto('/checkout'); await page.getByRole('button',{name:'Pay'}).click();
 await expect(page.getByText('Payment complete')).toBeVisible();
});`;

const script = `// Checkout stays visible.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('/checkout');
assert.equal(await page.title(), 'Checkout');
const reportFolder = 'before';`;

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    env: gitEnvironment,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function put(cwd: string, file: string, text: string | Uint8Array) {
  const target = path.join(cwd, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
}

function commit(cwd: string, message: string) {
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", message);

  return git(cwd, "rev-parse", "HEAD");
}

function command(args: string[], expectedExit = 0) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    env: gitEnvironment,
  });

  assert.equal(result.status, expectedExit, result.stderr);
}

function capture(cwd: string, base: string, body: string) {
  const out = path.join(root, `output-${sequence++}`);
  mkdirSync(out);
  const description = path.join(out, "body.md");
  writeFileSync(description, `## Behaviour changes\n\n${body}\n`);
  const file = path.join(out, "capture.json");
  const head = git(cwd, "rev-parse", "HEAD");
  command([
    "capture",
    "--cwd",
    cwd,
    "--base",
    base,
    "--head",
    head,
    "--pr-body-file",
    description,
    "--out",
    file,
  ]);

  const artifact: {
    head: { tests: { id: string; needsResults?: boolean; skipped?: string }[] };
  } = JSON.parse(readFileSync(file, "utf8"));

  return { artifact, file, out, head };
}

function record(
  cwd: string,
  base: string,
  body = declaration,
  options: { resultsUnavailable?: boolean; expectedExit?: number } = {},
) {
  const captured = capture(cwd, base, body);

  const args = [
    "report",
    "--capture",
    captured.file,
    "--agent",
    "none",
    "--head-sha",
    captured.head,
    "--enforcement",
    "blocking",
    "--out",
    captured.out,
  ];

  if (options.resultsUnavailable) {
    const input = path.join(captured.out, "lookup.json");
    writeFileSync(
      input,
      JSON.stringify({
        workflow: ".github/workflows/acceptance.yml",
        artifact: "cucumber-results",
        repository: "fixture/consumer",
        runs: [],
        artifacts: [],
      }),
    );
    args.push("--results", input);
  }

  command(args, options.expectedExit ?? 1);

  const report: {
    hardFailure: boolean;
    reviewRequired: boolean;
    waiting?: boolean;
    results?: { readable: boolean; reason?: string };
    declarationProof: { declared: number; proven: number };
    changeRecords: {
      contract?: { verdict: string; outcomesUnreadable?: boolean };
    }[];
  } = JSON.parse(readFileSync(path.join(captured.out, "report.json"), "utf8"));

  const md = readFileSync(path.join(captured.out, "report.md"), "utf8");
  const answer = md.split("\n").find((line) => line.startsWith("**"));
  assert.ok(
    answer,
    "a full record must have its answer before other bold content",
  );
  assert.match(md, new RegExp(`behaviorproof-sha:${captured.head}`));
  assert.match(md, /behaviorproof-digest:[a-f0-9]{12}/);

  return { ...captured, report, md, answer };
}

function fixture(name: string) {
  const cwd = path.join(root, name);
  mkdirSync(cwd);
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "config", "user.name", "Product test");
  git(cwd, "config", "user.email", "product-test@example.invalid");
  put(cwd, "README.md", "Disposable source input for the public CLI.\n");
  put(
    cwd,
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      scripts: ["checks/*-e2e.ts"],
      cucumber: true,
    }),
  );

  return { cwd, base: commit(cwd, "empty source baseline") };
}

function paymentFixture(name: string, skipped = false) {
  const item = fixture(name);
  put(
    item.cwd,
    "e2e/payment.spec.ts",
    skipped ? payment.replace("test(", "test.skip(") : payment,
  );
  commit(item.cwd, "payment source");
  const facts = capture(item.cwd, item.base, declaration).artifact.head.tests;
  assert.equal(facts.length, 1);

  const entry = {
    key: "pays",
    feature: "Payment",
    given: "checkout",
    when: "the guest pays by card",
    then: ["payment completes"],
    testIds: [facts[0]!.id],
  };

  put(item.cwd, ".behaviorproof/catalogue.json", JSON.stringify([entry]));
  const head = commit(item.cwd, "proposed payment wording");

  return { ...item, entry, head };
}

try {
  const proven = paymentFixture("proven");
  const full = record(proven.cwd, proven.base);
  assert.deepEqual(full.report.declarationProof, { declared: 1, proven: 1 });
  assert.match(
    full.answer,
    /^\*\*E2E tests prove 1 of 1 behaviours the PR says changed\./,
  );
  assert.equal(full.report.hardFailure, false);
  assert.equal(full.report.reviewRequired, true);
  assert.match(full.answer, /blocking: waiting for approval/);
  assert.match(full.md, /- \[ \] \*\*Approve catalogue changes\*\*/);
  assert.ok(full.md.indexOf("Change counts:") > full.md.indexOf("<details>"));

  const missing = paymentFixture("missing");
  put(
    missing.cwd,
    "docs/screenshot.png",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJQAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  put(
    missing.cwd,
    "unit/orders.test.ts",
    "import {test,expect} from 'vitest';\nfunction csv(orders) { return ['id', ...orders.map(order => order.id)].join('\\n'); }\ntest('exports orders',()=>expect(csv([{id:7}])).toBe('id\\n7'));\n",
  );
  commit(missing.cwd, "non E2E supporting material");

  const unproven = record(
    missing.cwd,
    missing.base,
    `${declaration}\n- Given Settings, when the guest opens providers, then a provider list appears. Proof: docs/screenshot.png.\n- Given Orders, when the guest exports orders, then a CSV is downloaded. Proof: unit/orders.test.ts.`,
  );

  assert.deepEqual(unproven.report.declarationProof, {
    declared: 3,
    proven: 1,
  });
  assert.match(
    unproven.answer,
    /E2E tests prove 1 of 3 behaviours the PR says changed/,
  );
  assert.equal(unproven.artifact.head.tests.length, 1);
  assert.equal(unproven.report.hardFailure, true);
  assert.ok(
    unproven.md.indexOf(unproven.answer) < unproven.md.indexOf("[!CAUTION]"),
  );
  assert.match(unproven.md, /The PR says:.*screenshot/);
  assert.doesNotMatch(unproven.md, /\*\*Approve catalogue changes\*\*/);

  const waiting = fixture("waiting");
  put(
    waiting.cwd,
    "features/payment.feature",
    "Feature: Payment\n  Scenario: pays by card\n    Given checkout\n    When the guest pays by card\n    Then payment completes\n",
  );
  commit(waiting.cwd, "scenario without execution results");

  const waitingFacts = capture(waiting.cwd, waiting.base, declaration).artifact
    .head.tests;

  assert.equal(waitingFacts.length, 1);
  assert.equal(waitingFacts[0]!.needsResults, true);
  put(
    waiting.cwd,
    ".behaviorproof/catalogue.json",
    JSON.stringify([{ ...proven.entry, testIds: [waitingFacts[0]!.id] }]),
  );
  commit(waiting.cwd, "proposed scenario wording");

  const pending = record(waiting.cwd, waiting.base, declaration, {
    resultsUnavailable: true,
  });

  assert.deepEqual(pending.report.declarationProof, { declared: 1, proven: 0 });
  assert.equal(pending.report.waiting, true);
  assert.equal(pending.report.results?.readable, false);
  assert.equal(pending.report.hardFailure, false);
  assert.match(pending.answer, /Behaviour change is not established/);
  assert.match(pending.answer, /blocking: waiting for test results/);
  assert.doesNotMatch(pending.md, /\*\*Approve catalogue changes\*\*/);

  const skipped = paymentFixture("skipped", true);
  const stopped = record(skipped.cwd, skipped.base);
  assert.deepEqual(stopped.report.declarationProof, { declared: 1, proven: 0 });
  assert.ok(stopped.artifact.head.tests[0]!.skipped);
  assert.equal(stopped.report.hardFailure, true);
  assert.match(stopped.answer, /Behaviour change is not established/);
  assert.doesNotMatch(stopped.md, /\*\*Approve catalogue changes\*\*/);

  const contradiction = paymentFixture("none");
  const none = record(contradiction.cwd, contradiction.base, "None");
  assert.deepEqual(none.report.declarationProof, {
    declared: 0,
    proven: 0,
    none: true,
  });
  assert.match(none.answer, /^\*\*Behaviour change is not established/);
  assert.equal(none.report.hardFailure, true);
  assert.match(none.md, /behaviorproof-hard-failure/);

  const unchanged = paymentFixture("unchanged");
  put(
    unchanged.cwd,
    ".behaviorproof/specs/notes.md",
    "# Intent notes\n\nPayment proof is unchanged.\n",
  );
  commit(unchanged.cwd, "advisory spec notes keep a full record");
  const quiet = record(unchanged.cwd, unchanged.head);
  assert.deepEqual(quiet.report.declarationProof, { declared: 1, proven: 1 });
  assert.match(
    quiet.answer,
    /^\*\*E2E tests prove 1 of 1 behaviours the PR says changed/,
  );
  assert.equal(quiet.report.hardFailure, false);
  assert.equal(quiet.report.reviewRequired, true);

  const agrees = record(
    unchanged.cwd,
    unchanged.head,
    "Behaviour change: none in SampleApp.",
    { expectedExit: 0 },
  );

  assert.match(
    agrees.answer,
    /^\*\*The E2E evidence shows no behaviour change, which agrees with the PR’s declaration of none\./,
  );

  const uncertain = fixture("uncertain");
  put(uncertain.cwd, "checks/checkout-e2e.ts", script);
  commit(uncertain.cwd, "source with an asserted outcome");

  const scriptFacts = capture(uncertain.cwd, uncertain.base, "None").artifact
    .head.tests;

  assert.equal(scriptFacts.length, 1);

  const scriptEntry = {
    key: "checkout",
    feature: "Checkout",
    given: "checkout",
    when: "the guest opens checkout",
    then: ["Checkout stays visible"],
    testIds: [scriptFacts[0]!.id],
  };

  put(
    uncertain.cwd,
    ".behaviorproof/catalogue.json",
    JSON.stringify([scriptEntry]),
  );

  const uncertainBase = commit(
    uncertain.cwd,
    "fixture accepted script baseline",
  );

  put(
    uncertain.cwd,
    "checks/checkout-e2e.ts",
    script.replace("'before'", "'after'"),
  );
  commit(uncertain.cwd, "uninterpreted script code change");
  const unknown = record(uncertain.cwd, uncertainBase, "None");
  assert.equal(
    unknown.report.changeRecords[0]!.contract!.verdict,
    "code-changed",
  );
  assert.match(unknown.answer, /^\*\*Behaviour change is not established/);
  assert.doesNotMatch(unknown.answer, /^\*\*Behaviour changed:/);

  const unread = fixture("unreadable-outcomes");

  const noAssertion =
    "import {test} from '@playwright/test';\ntest('opens checkout', async ({page}) => { await page.goto('/checkout'); const folder = 'before'; });";

  put(unread.cwd, "e2e/checkout.spec.ts", noAssertion);
  const unreadBase = commit(unread.cwd, "source with no readable outcome");
  put(
    unread.cwd,
    "e2e/checkout.spec.ts",
    noAssertion.replace("'before'", "'after'"),
  );
  commit(unread.cwd, "change unreadable outcome source");
  const unreadRecord = record(unread.cwd, unreadBase, "None");
  assert.equal(
    unreadRecord.report.changeRecords[0]!.contract!.outcomesUnreadable,
    true,
  );
  assert.match(unreadRecord.answer, /^\*\*Behaviour change is not established/);
  assert.doesNotMatch(unreadRecord.answer, /^\*\*Behaviour changed:/);

  put(uncertain.cwd, "e2e/payment.spec.ts", payment);

  const mixedSource = commit(
    uncertain.cwd,
    "known new test beside uncertain code",
  );

  const mixedFacts = capture(uncertain.cwd, mixedSource, declaration).artifact
    .head.tests;

  const paymentFact = mixedFacts.find((fact) => fact.id !== scriptFacts[0]!.id);
  assert.ok(paymentFact);
  put(
    uncertain.cwd,
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      scriptEntry,
      { ...proven.entry, testIds: [paymentFact.id] },
    ]),
  );
  commit(uncertain.cwd, "proposed mixed source wording");
  const mixed = record(uncertain.cwd, uncertainBase);
  assert.equal(mixed.report.changeRecords.length, 2);
  assert.ok(
    mixed.report.changeRecords.some(
      (item) => item.contract?.verdict === "code-changed",
    ),
  );
  assert.deepEqual(mixed.report.declarationProof, { declared: 1, proven: 1 });
  assert.match(
    mixed.answer,
    /^\*\*E2E tests prove 1 of 1 behaviours the PR says changed/,
  );
  process.stdout.write(
    `CLI headline proof passed for fixture ${proven.base}..${proven.head}\n`,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
