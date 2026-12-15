// CI docs or setup changes group files in a short display and name pending catalogue wording.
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

const root = mkdtempSync(path.join(tmpdir(), "behaviorproof-cli-compact-"));
let sequence = 0;

const source = `import {test,expect} from '@playwright/test';
test('pays for an order', async ({page}) => {
 await page.goto('/orders'); await page.getByRole('button',{name:'Pay'}).click();
 await expect(page.getByText('Paid')).toBeVisible();
});`;

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function put(cwd: string, file: string, text: string) {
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
  });

  assert.equal(result.status, expectedExit, result.stderr);
}

function capture(cwd: string, base: string, body = "None") {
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
    head: { tests: { id: string }[]; unparsed?: unknown[] };
    changedFileCount?: number;
  } = JSON.parse(readFileSync(file, "utf8"));

  return { artifact, out, file, head };
}

function record(cwd: string, base: string, body = "None", expectedExit = 1) {
  const captured = capture(cwd, base, body);
  command(
    [
      "report",
      "--cwd",
      cwd,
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
    ],
    expectedExit,
  );

  const report: {
    hardFailure: boolean;
    reviewRequired: boolean;
    unparsed: unknown[];
    noBehaviourChangeDeclared?: boolean;
    uncatalogued?: unknown[];
    behaviours: { declaredInPr: boolean; mapping: string }[];
  } = JSON.parse(readFileSync(path.join(captured.out, "report.json"), "utf8"));

  return {
    ...captured,
    report,
    md: readFileSync(path.join(captured.out, "report.md"), "utf8"),
  };
}

function fixture(name: string) {
  const cwd = path.join(root, name);
  mkdirSync(cwd);
  git(cwd, "init", "-q", "-b", "main");
  git(cwd, "config", "user.name", "Product test");
  git(cwd, "config", "user.email", "product-test@example.invalid");
  put(cwd, "e2e/orders.spec.ts", source);
  put(
    cwd,
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"] }),
  );
  const first = commit(cwd, "source input");
  const facts = capture(cwd, first).artifact.head.tests;
  assert.equal(facts.length, 1);

  const entry = {
    key: "paid-order",
    feature: "Checkout",
    given: "an order is open",
    when: "the user pays",
    then: ["the order is paid"],
    testIds: [facts[0]!.id],
  };

  put(cwd, ".behaviorproof/catalogue.json", JSON.stringify([entry]));
  const base = commit(cwd, "fixture accepted baseline");

  return { cwd, base, entry };
}

try {
  const grouped = fixture("grouped");
  put(grouped.cwd, ".github/workflows/ci.yml", "name: CI\non: pull_request\n");
  put(grouped.cwd, "docs/guide.md", "# Guide\n");
  put(grouped.cwd, "docs/quality.md", "# Checks\n");
  put(
    grouped.cwd,
    ".behaviorproof/config.json",
    JSON.stringify({
      playwrightImports: ["@playwright/test"],
      assessment: { enabled: false },
    }),
  );
  const groupedHead = commit(grouped.cwd, "CI docs and setup");
  const short = record(grouped.cwd, grouped.base, "None", 0);
  assert.equal(short.artifact.changedFileCount, 4);
  assert.equal(short.report.hardFailure, false);
  assert.equal(short.report.reviewRequired, false);
  assert.match(short.md, /No production code or E2E changes/);
  assert.match(short.md, /This matches the PR's "Behaviour change: none"/);
  assert.match(short.md, /CI, 1 file/);
  assert.match(short.md, /docs, 2 files/);
  assert.match(short.md, /BehaviorProof setup, 1 file/);
  assert.doesNotMatch(short.md, /<details>/);
  assert.ok(
    short.md
      .replace(/<!--.*?-->\n/g, "")
      .trim()
      .split("\n")
      .filter(Boolean).length <= 2,
  );

  for (const kind of ["wording", "addition"] as const) {
    const changed = fixture(kind);

    const proposed =
      kind === "wording"
        ? [{ ...changed.entry, given: "an order is ready" }]
        : [changed.entry, { ...changed.entry, key: "paid-order-alias" }];

    put(changed.cwd, ".behaviorproof/catalogue.json", JSON.stringify(proposed));
    commit(changed.cwd, "propose catalogue edit");
    const result = record(changed.cwd, changed.base);
    assert.equal(result.report.reviewRequired, true);
    assert.equal(result.report.hardFailure, false);
    assert.match(
      result.md,
      kind === "wording"
        ? /1 accepted wording changed/
        : /1 accepted behaviour added/,
    );
    assert.match(result.md, /- \[ \] \*\*Approve catalogue changes\*\*/);
    assert.doesNotMatch(result.md, /<details>/);
  }

  const pending = fixture("pending-wording");
  put(
    pending.cwd,
    "e2e/orders.spec.ts",
    source +
      source
        .replace(/^import[^\n]*\n/, "")
        .replaceAll("pays for an order", "ships an order")
        .replaceAll("'Pay'", "'Ship'")
        .replaceAll("'Paid'", "'Shipped'"),
  );
  const pendingBase = commit(pending.cwd, "uncatalogued whole-suite test");
  put(pending.cwd, "docs/guide.md", "# Guide\n");
  commit(pending.cwd, "docs only");
  const words = record(pending.cwd, pendingBase);
  assert.equal(words.report.reviewRequired, true);
  assert.equal(words.report.hardFailure, true);
  assert.equal(words.report.uncatalogued?.length, 1);
  assert.match(
    words.md,
    /This record failed because 1 tested behaviour is missing from the catalogue: "ships an order" \(`e2e\/orders\.spec\.ts`\)\. To clear it before approval, accept its wording: commit the catalogue this run generated\./,
  );
  assert.match(words.md, /behaviorproof-hard-failure/);
  assert.doesNotMatch(words.md, /<details>|\*\*Approve catalogue changes\*\*/);

  const newTest = fixture("declared-new-test");
  put(
    newTest.cwd,
    "e2e/orders.spec.ts",
    source +
      source
        .replace(/^import[^\n]*\n/, "")
        .replaceAll("pays for an order", "ships an order")
        .replaceAll("'Pay'", "'Ship'")
        .replaceAll("'Paid'", "'Shipped'"),
  );
  const changedSource = commit(newTest.cwd, "new source test");
  const newFacts = capture(newTest.cwd, changedSource).artifact.head.tests;
  assert.equal(newFacts.length, 2);
  put(
    newTest.cwd,
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      newTest.entry,
      {
        key: "shipped-order",
        feature: "Checkout",
        given: "an order is open",
        when: "the user ships",
        then: ["the order is shipped"],
        testIds: [newFacts[1]!.id],
      },
    ]),
  );
  commit(newTest.cwd, "propose new wording");

  const declared = record(
    newTest.cwd,
    newTest.base,
    "- Given an order is open, when the user ships, then the order is shipped.",
  );

  assert.equal(
    declared.report.behaviours.filter(
      (item) => item.declaredInPr && item.mapping === "complete",
    ).length,
    1,
  );
  assert.equal(declared.report.hardFailure, false);
  assert.equal(declared.report.reviewRequired, true);
  assert.match(declared.md, /blocking: waiting for approval/);
  assert.match(declared.md, /- \[ \] \*\*Approve catalogue changes\*\*/);

  for (const kind of [
    "catalogue-removal",
    "missing-proof",
    "none-disagrees",
  ] as const) {
    const changed = fixture(kind);

    if (kind === "catalogue-removal")
      put(changed.cwd, ".behaviorproof/catalogue.json", "[]");
    else if (kind === "missing-proof")
      put(
        changed.cwd,
        "e2e/orders.spec.ts",
        "import {test} from '@playwright/test';\ntest(dynamicTitle, async () => {});\n",
      );
    else
      put(
        changed.cwd,
        "e2e/orders.spec.ts",
        source.replace("'Paid'", "'Payment refused'"),
      );
    commit(changed.cwd, "loss or contract disagreement");
    const result = record(changed.cwd, changed.base);
    assert.equal(result.report.reviewRequired, true);
    assert.doesNotMatch(result.md, /No production code or E2E changes/);
    assert.match(result.md, /<details>/);

    if (kind === "catalogue-removal") assert.match(result.md, /1 removed/);
    else {
      assert.equal(result.report.hardFailure, true);
      assert.match(result.md, /behaviorproof-hard-failure/);
      assert.match(result.md, /blocking: cannot be approved until repaired/);
      assert.doesNotMatch(result.md, /\*\*Approve catalogue changes\*\*/);
    }

    if (kind === "none-disagrees") {
      assert.equal(result.report.noBehaviourChangeDeclared, true);
      assert.match(result.md, /which says no behaviour changes/);
    }
  }

  const unread = fixture("entirely-unread");
  put(
    unread.cwd,
    "e2e/orders.spec.ts",
    "import {test} from '@playwright/test';\ntest(dynamicTitle, async () => {});\n",
  );
  put(unread.cwd, ".behaviorproof/catalogue.json", "[]");
  const unreadBase = commit(unread.cwd, "entirely unread baseline");
  put(unread.cwd, "docs/guide.md", "# Guide\n");
  commit(unread.cwd, "docs beside unread suite");
  const warning = record(unread.cwd, unreadBase);
  assert.equal(warning.artifact.head.tests.length, 0);
  assert.ok(warning.report.unparsed.length > 0);
  assert.match(warning.md, /no E2E tests were captured · 1 unread/);
  assert.equal(warning.report.reviewRequired, true);
  assert.doesNotMatch(warning.md, /No production code or E2E changes/);
  assert.match(warning.md, /<details>/);
  process.stdout.write(
    `CLI compact proof passed for fixture ${grouped.base}..${groupedHead}\n`,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
